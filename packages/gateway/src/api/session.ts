import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import type { Blueprint } from "../session/blueprint.ts";
import type { SessionRow } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { askTutor } from "./session-ask.ts";
import { addMoreChecks, answerCheck, appealCheck } from "./session-check.ts";
import { completeLesson } from "./session-complete.ts";
import { assetsOf, toHttp, type GoalContext, type LessonContext, type SessionContext, type SessionDeps } from "./session-context.ts";
import { cancelPreparing, currentSession, finishedLessons, prepareSession, rateCard, removeParked } from "./session-goal.ts";
import { reportProblem } from "./session-report.ts";
import { answerStudent, appealTeach, simplify, teach } from "./session-teach.ts";
import { sessionView } from "./session-view.ts";
import { lessonModeRoutes } from "./session-mode.ts";
import { readVersion, restoreVersion } from "./session-versions.ts";
import { lessonConversation, sendTurnEvents, StopSchema, tutorTurnsFor } from "./tutor-turns.ts";

export type { SessionDeps } from "./session-context.ts";
export { checkStudyable, whyNotStudyable } from "./session-goal.ts";

const STEPS = ["warmup", "learn", "check", "practice", "wrapup"] as const;
const StepSchema = z.strictObject({ step: z.enum(STEPS) });
/** The later of two steps in session order (the furthest step reached, so the learner can go back and forth). */
const laterStep = (a: unknown, b: (typeof STEPS)[number]) => (STEPS.indexOf(a as (typeof STEPS)[number]) > STEPS.indexOf(b) ? (a as (typeof STEPS)[number]) : b);

/** The routes of a lesson under way, by the last part of `/api/sessions/:id/…`. */
const LESSON_ROUTES: Record<string, (ctx: LessonContext) => Promise<void>> = {
  check: answerCheck,
  "check-appeal": appealCheck,
  "more-checks": addMoreChecks,
  teach,
  "teach-answer": answerStudent,
  "teach-simplify": simplify,
  "teach-appeal": appealTeach,
  ask: askTutor,
  report: reportProblem,
  restore: restoreVersion,
  complete: completeLesson,
};

/** `/api/goals/:id/session*`, `/api/goals/:id/reviews`, `/api/goals/:id/lessons`, `/api/sessions/:id/*`. */
export async function handleSession(deps: SessionDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const goalRoute = /^\/api\/goals\/([A-Za-z0-9-]+)\/(session|session\/prepare|session\/cancel|session\/parked\/remove|reviews|lessons)$/.exec(path);
  const sessionRoute = /^\/api\/sessions\/([A-Za-z0-9-]+)\/(start|step|check|check-appeal|teach|teach-answer|teach-appeal|teach-simplify|ask|report|restore|more-checks|complete|lesson-mode)$/.exec(path);
  const finishedRoute = /^\/api\/sessions\/([A-Za-z0-9-]+)$/.exec(path);
  const versionRoute = /^\/api\/sessions\/([A-Za-z0-9-]+)\/versions\/(\d{1,4})$/.exec(path);
  const turnRoute = /^\/api\/sessions\/([A-Za-z0-9-]+)\/ask\/(turn|stop|turns\/(\d+))$/.exec(path);
  if (!goalRoute && !sessionRoute && !finishedRoute && !versionRoute && !turnRoute) return false;
  const store = deps.store;
  const preparer = deps.preparer;
  if (!store || !preparer) throw new HttpError(503, "state_unavailable", "Lessons aren't available.");
  const ctx: SessionContext = { deps, store, preparer, home: deps.home ?? openmenteHome(), req, res };
  const method = req.method ?? "GET";

  if (turnRoute) return tutorTurnRoutes(ctx, turnRoute[1]!, turnRoute[2]!, method);
  if (versionRoute) {
    if (method !== "GET") return false;
    let s: SessionRow;
    try {
      s = store.session(versionRoute[1]!);
    } catch (err) {
      toHttp(err);
    }
    sendJson(res, 200, readVersion(store, s, Number(versionRoute[2])));
    return true;
  }
  if (finishedRoute) {
    if (method !== "GET") return false;
    readFinishedLesson(ctx, finishedRoute[1]!);
    return true;
  }
  if (goalRoute) return goalRoutes(ctx, goalRoute[1]!, goalRoute[2]!, method);
  return lessonRoutes(ctx, sessionRoute![1]!, sessionRoute![2]!, method);
}

/**
 * The lesson tutor's turns, the gateway's (JB1): `GET …/ask/turn` (the one under way, or the last that failed),
 * `GET …/ask/turns/:id` (its events so far and the rest, as server-sent events), `POST …/ask/stop` (Stop: the turn
 * under way and any waiting are stopped, and nothing of them is kept).
 */
async function tutorTurnRoutes(ctx: SessionContext, sessionId: string, route: string, method: string): Promise<boolean> {
  try {
    ctx.store.session(sessionId);
  } catch (err) {
    toHttp(err);
  }
  const turns = tutorTurnsFor(ctx.store);
  const conversation = lessonConversation(sessionId);
  if (route === "turn" && method === "GET") {
    sendJson(ctx.res, 200, { turn: turns.current(conversation) });
    return true;
  }
  if (route === "stop" && method === "POST") {
    sendJson(ctx.res, 200, { stopped: turns.stop(conversation, StopSchema.parse(await readJsonBody(ctx.req))) });
    return true;
  }
  if (route.startsWith("turns/") && method === "GET") {
    const id = Number(route.slice("turns/".length));
    await sendTurnEvents(ctx.res, turns, turns.find(conversation, id), turns.endOf(conversation, id));
    return true;
  }
  return false;
}

/** GET /api/sessions/:id — a finished lesson, read again as it was taken (LS1): nothing is written or asked of a model. */
function readFinishedLesson(ctx: SessionContext, sessionId: string): void {
  const { store } = ctx;
  let s: SessionRow;
  try {
    s = store.session(sessionId);
  } catch (err) {
    toHttp(err);
  }
  if (s.status !== "done" || !assetsOf(s).lesson) throw new HttpError(404, "not_found", "That lesson isn't finished, so it can't be read here.");
  const goal = store.getGoal(s.goalId);
  sendJson(ctx.res, 200, { session: sessionView(store, s, false), goal: { slug: goal.slug, statement: goal.statement }, endedAt: s.endedAt });
}

/** The `/api/goals/:id/…` routes. False: not one of them (the method doesn't fit the path). */
async function goalRoutes(ctx: SessionContext, goalId: string, route: string, method: string): Promise<boolean> {
  let goal;
  try {
    goal = ctx.store.getGoal(goalId);
  } catch (err) {
    toHttp(err);
  }
  const goalCtx: GoalContext = { ...ctx, goal };
  if (route === "session" && method === "GET") {
    currentSession(goalCtx);
    return true;
  }
  if (route === "session/parked/remove" && method === "POST") {
    await removeParked(goalCtx);
    return true;
  }
  if (route === "session/cancel" && method === "POST") {
    await cancelPreparing(goalCtx);
    return true;
  }
  if (route === "session/prepare" && method === "POST") {
    await prepareSession(goalCtx);
    return true;
  }
  if (route === "lessons" && method === "GET") {
    finishedLessons(goalCtx);
    return true;
  }
  if (route === "reviews" && method === "POST") {
    await rateCard(goalCtx);
    return true;
  }
  return false;
}

/**
 * The `/api/sessions/:id/…` routes: all POST. "start" and "step" first; the rest need a lesson under way and the
 * configuration, except "ask", "report" and "restore", which a finished lesson takes too.
 */
async function lessonRoutes(ctx: SessionContext, sessionId: string, action: string, method: string): Promise<boolean> {
  const { store } = ctx;
  let s: SessionRow;
  try {
    s = store.session(sessionId);
  } catch (err) {
    toHttp(err);
  }
  const goal = store.getGoal(s.goalId);
  // Guided by the reading or written for me (GU2): read, or chosen before the lesson is started.
  if (action === "lesson-mode") {
    await lessonModeRoutes(ctx, s, method);
    return true;
  }
  if (method !== "POST") return false;

  if (action === "start") {
    await startLesson(ctx, s);
    return true;
  }
  // A finished lesson read again (LS3) is open-book: its tutor still answers, in the same conversation, and a problem
  // in its explanation can still be reported (and corrected), and its versions brought back (LC1). Nothing else of it is done again.
  const openBook = s.status === "done" && (action === "ask" || action === "report" || action === "restore");
  if (s.status !== "active" && !openBook) throw new HttpError(409, "not_active", "Start the lesson first.");
  if (action === "step") {
    await moveToStep(ctx, s);
    return true;
  }

  const route = LESSON_ROUTES[action];
  const config = await loadConfig(ctx.home);
  if (!route) return false;
  await route({ ...ctx, session: s, goal, config, llm: { streamer: ctx.deps.streamer, config }, assets: assetsOf(s), bp: s.blueprint as Blueprint });
  return true;
}

/** POST /start — the lesson is under way from now. One that went out of date while waiting isn't started. */
async function startLesson(ctx: SessionContext, ready: SessionRow): Promise<void> {
  const { store } = ctx;
  let s = ready;
  await readJsonBody(ctx.req);
  if (s.status === "ready" && !ctx.preparer.isFresh(s)) throw new HttpError(409, "stale", "This lesson is out of date; preparing a new one.");
  if (s.status !== "ready" && s.status !== "active") throw new HttpError(409, "not_ready", "This lesson isn't ready.");
  if (s.status === "ready") {
    s = store.updateSession(s.id, { status: "active", startedAt: true });
    // Built again (QL1): from now it is the lesson on its concept, and the one it replaces goes.
    const bp = s.blueprint as Blueprint;
    if (bp.focus) store.clearChosenDay(bp.focus.conceptId); // a chosen day is fulfilled once its class is started
    if (bp.replaces && bp.focus) ctx.deps.lessonQueue?.rebuiltStarted(s.goalId, bp.focus.conceptId);
  }
  sendJson(ctx.res, 200, { session: sessionView(store, s, true) });
}

/** POST /step — where the learner is in the lesson, and the furthest step reached. */
async function moveToStep(ctx: SessionContext, s: SessionRow): Promise<void> {
  const { step } = StepSchema.parse(await readJsonBody(ctx.req));
  ctx.store.updateSession(s.id, { progress: { ...s.progress, step, reached: laterStep(s.progress.reached ?? s.progress.step, step) } });
  sendJson(ctx.res, 200, { ok: true });
}
