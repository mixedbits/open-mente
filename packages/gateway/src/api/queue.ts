import type { IncomingMessage, ServerResponse } from "node:http";
import type { OutputEvent, OutputSnapshot } from "../models/output.ts";
import { z } from "zod";
import { StateError } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { checkStudyable, type SessionDeps } from "./session.ts";
import type { AssessmentDeps } from "./assessments.ts";
import { conceptsForWorksheet, MakeSchema } from "./worksheet-make.ts";
import { worksheetRequest } from "./worksheet-shared.ts";
import { planBuildsFor } from "../planner/builds.ts";
import type { Store } from "../state/store.ts";
import { tutorTurnsFor } from "./tutor-turns.ts";
import { loadConfig, openmenteHome } from "../config.ts";
import { checkCanBuild } from "./plan-build.ts";
import type { LessonQueue } from "../session/queue.ts";
import type { Blueprint } from "../session/blueprint.ts";
import { lessonModeFor } from "../session/guided.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";

const AddSchema = z.strictObject({
  goal: z.string().min(1).max(100),
  conceptId: z.string().min(1).max(64),
  /** What the learner wants the lesson to focus on (H1). */
  context: z.string().trim().max(1000).optional().nullable(),
  /** The lesson is wanted now ("Start lesson", "Study": QS1): it goes ahead of everything that is waiting. */
  front: z.boolean().optional(),
  /** "Build it again" (QL1): a new lesson in place of the one there is on the concept. */
  rebuild: z.boolean().optional(),
  /** Built again (PX3): fresh, the same prompt as last time (with the focus added), or an edited one. */
  prompt: PromptChoiceSchema.optional(),
});
const PracticeSchema = z.strictObject({ sessionId: z.string().min(1).max(64) });
const RewriteSchema = z.strictObject({ sessionId: z.string().min(1).max(64), mode: z.enum(["guided", "written"]) });
const PlanSchema = z.strictObject({
  goal: z.string().min(1).max(100),
  /** What the learner asked to change in the draft there is. */
  feedback: z.string().trim().max(2000).optional().nullable(),
  /** Built again (PX3): fresh, the same prompt as last time (with the changes added), or an edited one. */
  prompt: PromptChoiceSchema.optional(),
});
const CheckpointSchema = z.strictObject({
  goal: z.string().min(1).max(100),
  /** The milestone whose checkpoint to make; none for the starting-point check (PQ2). */
  milestoneId: z.string().min(1).max(80).nullish(),
  /** "I'll answer on my own": required in strict mode and for "no outside help" courses. */
  pledge: z.boolean().optional(),
});
/** A worksheet to make (WQ1): the goal, and what the worksheet form asks for. */
const WorksheetSchema = MakeSchema.extend({ goal: z.string().min(1).max(100) });
/** **Make it again** (PX4): a worksheet's request made again, as a new worksheet, with the prompt chosen. */
const WorksheetAgainSchema = z.strictObject({ worksheet: z.string().min(1).max(100), prompt: PromptChoiceSchema.optional() });
/** **Make a different one** (PX4): a check not started yet made again, fresh or the same as last time (never edited). */
const CheckpointAgainSchema = z.strictObject({ assessment: z.string().min(1).max(100), prompt: PromptChoiceSchema.optional() });
const MoveSchema = z.strictObject({ by: z.union([z.literal(-1), z.literal(1)]) });
const HoldSchema = z.strictObject({ held: z.boolean() });

/**
 * The lesson queue (QU1):
 * GET    /api/lesson-queue              — every learner's queued lessons, and whether the queue is held
 * POST   /api/lesson-queue              — { goal, conceptId, context?, front?, rebuild?, prompt? } add a lesson to the end, or
 *                                         (`front`, QS1) ahead of everything that is waiting; `rebuild` (QL1): though
 *                                         a lesson on the concept is there already, in its place, with the writer's
 *                                         prompt chosen (`prompt`, PX3)
 * POST   /api/lesson-queue/practice     — { sessionId } have the practice problems of a lesson under way made (PQ1)
 * POST   /api/lesson-queue/rewrite      — { sessionId, mode } have a lesson written the other way, kept beside it (FX6)
 * POST   /api/lesson-queue/plan         — { goal, feedback?, prompt? } have the goal's roadmap built (QP1), with the
 *                                         planner's prompt chosen (PX3)
 * POST   /api/lesson-queue/checkpoint   — { goal, milestoneId?, pledge? } have a milestone's checkpoint made (CQ1), or with no
 *                                         milestone the starting-point check (PQ2)
 * POST   /api/lesson-queue/worksheet    — { goal, conceptIds, count, title?, wording? } have a worksheet made (WQ1)
 * POST   /api/lesson-queue/worksheet/again  — { worksheet, prompt? } make it again as a new worksheet (PX4)
 * POST   /api/lesson-queue/checkpoint/again — { assessment, prompt? } make a check not started yet again (PX4)
 * DELETE /api/lesson-queue/:id          — take it out (a lesson it built and nobody started goes with it)
 * POST   /api/lesson-queue/:id/retry    — build a lesson that failed again
 * POST   /api/lesson-queue/:id/move     — { by: -1 | 1 } earlier or later
 * POST   /api/lesson-queue/hold         — { held } while models are being changed
 * GET    /api/lesson-queue/:id/output   — what its build's model calls wrote (QO1), then what they write, as server-sent events
 */
export async function handleQueue(deps: SessionDeps & AssessmentDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  // GET /api/in-progress — what is being created with the models now (a roadmap, a lesson, the queue's lesson):
  // changing the models cancels it (D107), and the model settings say so first.
  if (path === "/api/in-progress" && req.method === "GET" && deps.store) {
    const store = deps.store;
    const name = (goalId: string) => {
      try {
        return store.getGoal(goalId).statement;
      } catch {
        return null;
      }
    };
    const items: { kind: "roadmap" | "lesson" | "queued" | "checkpoint" | "worksheet"; what: string }[] = [];
    for (const id of planBuildsFor(store).building()) items.push({ kind: "roadmap", what: name(id) ?? "a goal" });
    for (const id of deps.preparer?.preparing() ?? []) items.push({ kind: "lesson", what: name(id) ?? "a goal" });
    const queued = deps.lessonQueue?.building();
    // (A roadmap the queue is building is among the roadmaps above.)
    // (A check with no milestone is the starting-point check: it is named so on the page, from an empty "what".)
    if (queued?.kind === "checkpoint") items.push({ kind: "checkpoint", what: queued.context ? (queued.milestoneTitle ?? "a milestone") : "" });
    else if (queued?.kind === "worksheet") items.push({ kind: "worksheet", what: queued.goalStatement });
    else if (queued && queued.kind !== "plan") items.push({ kind: "queued", what: queued.conceptTitle ?? "a lesson" });
    sendJson(res, 200, { items });
    return true;
  }
  if (path !== "/api/lesson-queue" && !path.startsWith("/api/lesson-queue/")) return false;
  const queue = deps.lessonQueue;
  const store = deps.store;
  if (!queue || !store) throw new HttpError(503, "state_unavailable", "The lesson queue isn't available.");
  const method = req.method ?? "GET";
  try {
    // With the tutor's turns under way (JB1): the sidebar marks their goals, so a change left running is seen to go on.
    if (path === "/api/lesson-queue" && method === "GET") return void sendJson(res, 200, { ...queue.view(), turns: turnsUnderWay(store) }), true;
    if (path === "/api/lesson-queue" && method === "POST") {
      const { goal: ref, conceptId, context, front, rebuild, prompt: choice } = AddSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const goal = store.getGoal(ref);
      checkStudyable(store, goal, conceptId);
      if (choice && choice.how !== "fresh" && !rebuild) throw new HttpError(400, "bad_request", "A prompt is chosen only when a lesson is built again.");
      const focus = context?.trim() || null;
      const prompt = await resolvePromptChoice(deps, store, { kind: "lesson", goal, conceptId }, choice, focus);
      const item = queue.add(goal.id, conceptId, focus, front ?? false, rebuild ?? false, prompt);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/practice" && method === "POST") {
      const { sessionId } = PracticeSchema.parse(await readJsonBody(req));
      const item = queue.addPractice(sessionId);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/rewrite" && method === "POST") {
      const { sessionId, mode } = RewriteSchema.parse(await readJsonBody(req));
      const s = store.session(sessionId);
      const focus = (s.blueprint as Blueprint).focus;
      if (!focus) throw new HttpError(409, "conflict", "This lesson has nothing to teach another way.");
      if (mode === "guided" && !lessonModeFor(store, s.goalId, focus.conceptId).guidable) throw new HttpError(409, "conflict", "This lesson has no reading kept to be guided by.");
      const item = queue.addRewrite(sessionId, mode);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/plan" && method === "POST") {
      const { goal: ref, feedback, prompt: choice } = PlanSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const goal = store.getGoal(ref);
      // A build of it already running (asked for another way) is the one the queue follows: nothing new is started.
      if (!planBuildsFor(store).isBuilding(goal.id)) checkCanBuild(store, goal, await loadConfig(deps.home ?? openmenteHome()));
      const changes = feedback?.trim() || null;
      const prompt = await resolvePromptChoice(deps, store, { kind: "plan", goal }, choice, changes);
      const item = queue.addPlan(goal.id, changes, prompt);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/checkpoint" && method === "POST") {
      const { goal: ref, milestoneId, pledge } = CheckpointSchema.parse(await readJsonBody(req));
      const goal = store.getGoal(ref);
      // Told now, not after the wait: a pledge missing, a checkpoint not open yet, nothing to ask.
      const assessments = deps.assessments;
      if (!assessments) throw new HttpError(503, "state_unavailable", "Checks aren't available.");
      if (!(await loadConfig(deps.home ?? openmenteHome())).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      assessments.check(goal, milestoneId ? "checkpoint" : "diagnostic", milestoneId ?? null, pledge ?? false);
      const item = queue.addCheckpoint(goal.id, milestoneId ?? null);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/worksheet" && method === "POST") {
      const { goal: ref, ...request } = WorksheetSchema.parse(await readJsonBody(req));
      const goal = store.getGoal(ref);
      // Told now, not after the wait: a concept not here or studied elsewhere, no practice for it, too few problems.
      if (!(await loadConfig(deps.home ?? openmenteHome())).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      conceptsForWorksheet({ store, verifier: deps.verifier }, goal, request);
      const item = queue.addWorksheet(goal.id, JSON.stringify(request));
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/worksheet/again" && method === "POST") {
      const { worksheet: ref, prompt: choice } = WorksheetAgainSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const worksheet = store.worksheet(ref);
      const goal = store.getGoal(worksheet.goalId);
      const request = MakeSchema.parse(worksheetRequest(store, worksheet));
      if (!(await loadConfig(deps.home ?? openmenteHome())).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      conceptsForWorksheet({ store, verifier: deps.verifier }, goal, request);
      const prompt = await resolvePromptChoice(deps, store, { kind: "worksheet", goal, worksheetId: worksheet.id }, choice, null);
      const item = queue.addWorksheetAgain(goal.id, worksheet.id, JSON.stringify(request), prompt);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/checkpoint/again" && method === "POST") {
      const { assessment: ref, prompt: choice } = CheckpointAgainSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const assessments = deps.assessments;
      if (!assessments) throw new HttpError(503, "state_unavailable", "Checks aren't available.");
      const open = assessments.get(ref);
      if (open.status !== "open") throw new HttpError(409, "not_open", "This check isn't open: only an open check can be made again.");
      // Once it is started, what it asks is what the answers are measured by: it stays as it is.
      if (assessments.answered(open.id)) throw new HttpError(409, "started", "This check has been started, so it can't be made again.");
      const goal = store.getGoal(open.goalId);
      if (!(await loadConfig(deps.home ?? openmenteHome())).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      // (It was pledged when it was asked for, where a pledge is needed.)
      assessments.check(goal, open.kind, open.milestoneId, true);
      const prompt = await resolvePromptChoice(deps, store, { kind: "checkpoint", goal, assessmentId: open.id }, choice, null);
      const item = queue.addCheckpointAgain(goal.id, open.milestoneId, open.id, prompt);
      return void sendJson(res, 200, { item, ...queue.view() }), true;
    }
    if (path === "/api/lesson-queue/hold" && method === "POST") {
      const { held } = HoldSchema.parse(await readJsonBody(req));
      queue.hold(held);
      return void sendJson(res, 200, queue.view()), true;
    }
    const output = /^\/api\/lesson-queue\/([A-Za-z0-9-]+)\/output$/.exec(path);
    if (output && method === "GET") return void streamOutput(queue, output[1]!, res), true;
    const m = /^\/api\/lesson-queue\/([A-Za-z0-9-]+)(?:\/(retry|move))?$/.exec(path);
    if (!m) return false;
    const id = m[1]!;
    if (!m[2] && method === "DELETE") queue.remove(id);
    else if (m[2] === "retry" && method === "POST") {
      await readJsonBody(req);
      queue.retry(id);
    } else if (m[2] === "move" && method === "POST") queue.move(id, MoveSchema.parse(await readJsonBody(req)).by);
    else return false;
    sendJson(res, 200, queue.view());
    return true;
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
    throw err;
  }
}

/** What a page that stopped reading may leave unread before it is let go of, so it holds neither memory nor the build. */
const MAX_UNREAD = 1_000_000;
const NOTHING_KEPT: OutputSnapshot = { calls: [], trimmed: false, ended: true };

/**
 * The item's model output (QO1): a "record" event with everything kept so far, then each call that starts ("call"),
 * each piece written ("delta") and how each call ended ("call-end"), until the build is over ("end").
 */
function streamOutput(queue: LessonQueue, id: string, res: ServerResponse): void {
  const record = queue.output(id);
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const write = (name: string, data: unknown) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    if (res.writableLength > MAX_UNREAD) res.destroy();
  };
  if (!record || record.ended) {
    // Nothing held in memory (the app was started again since it was built): what the record of its build kept (PX1).
    write("record", record ? record.snapshot() : (queue.keptOutput(id) ?? NOTHING_KEPT));
    write("end", {});
    res.end();
    return;
  }
  write("record", record.snapshot());
  const stop = record.listen((e: OutputEvent) => {
    const { type, ...data } = e;
    write(type, data);
    if (type === "end") res.end();
  });
  res.on("close", stop);
}

/** The goals a tutor's turn is under way in (JB1), by slug, once each: changing the copy or the lesson, or answering. */
function turnsUnderWay(store: Store): { goal: string; changing: boolean }[] {
  const turns: { goal: string; changing: boolean }[] = [];
  for (const turn of tutorTurnsFor(store).underWay()) {
    const slug = store.getGoal(turn.goalId).slug;
    const seen = turns.find((t) => t.goal === slug);
    if (seen) seen.changing ||= turn.changing;
    else turns.push({ goal: slug, changing: turn.changing });
  }
  return turns;
}
