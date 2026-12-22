import { LESSON_LENGTHS, setLessonLength } from "../session/lesson-length.ts";
import { removePdfFile } from "../goal/pdf.ts";
import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { judgeTopicFit, topicCandidates } from "../goal/fit.ts";
import { chainFor, type Streamer } from "../models/runtime.ts";
import { planBuildsFor } from "../planner/builds.ts";
import type { Store } from "../state/store.ts";
import { estimateCalls } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import {
  goalSummary,
  moveGoalFolderToTrash,
  requireStore,
  stateToHttp,
  trashStamp,
  type LearnerDeps,
  type RouteContext,
} from "./learner-shared.ts";

/** The routes about one concept of a roadmap: `/api/concepts/:id/*`. */
export async function handleConceptRoutes(ctx: RouteContext, path: string, method: string): Promise<boolean> {
  // /api/concepts/:id/covered-by — a topic covered by a goal the learner already has (D96). GET: the goals
  // that could cover it, those whose name fits first. POST { goal }: cover it (a sub-goal made for the topic
  // that has no roadmap yet is removed, its folder to the trash). DELETE: it is a topic of this roadmap again.
  // No model is called.
  const cover = /^\/api\/concepts\/([A-Za-z0-9-]+)\/covered-by$/.exec(path);
  if (cover && method === "GET") {
    await coverCandidates(ctx, requireStore(ctx.deps), cover[1]!);
    return true;
  }
  if (cover && (method === "POST" || method === "DELETE")) {
    await setCoveredBy(ctx, requireStore(ctx.deps), cover[1]!, method);
    return true;
  }

  const fitCheck = /^\/api\/concepts\/([A-Za-z0-9-]+)\/covered-by\/check$/.exec(path);
  if (fitCheck && method === "POST") {
    await checkTopicFit(ctx, requireStore(ctx.deps), fitCheck[1]!);
    return true;
  }

  const length = /^\/api\/concepts\/([A-Za-z0-9-]+)\/lesson-length$/.exec(path);
  if (length && method === "POST") {
    await chooseLessonLength(ctx, requireStore(ctx.deps), length[1]!);
    return true;
  }

  const sub = /^\/api\/concepts\/([A-Za-z0-9-]+)\/subgoal$/.exec(path);
  if (sub && method === "POST") {
    await createSubgoal(ctx, requireStore(ctx.deps), sub[1]!);
    return true;
  }

  // The same concept in two goals (D93). GET …/same-as: what it could be the same as, in the learner's
  // other goals. POST { conceptId }: it is that one, and is studied there from now on. DELETE: studied here again.
  const same = /^\/api\/concepts\/([A-Za-z0-9-]+)\/same-as$/.exec(path);
  if (same && method === "GET") {
    sameAsCandidates(ctx, requireStore(ctx.deps), same[1]!);
    return true;
  }
  if (same && (method === "POST" || method === "DELETE")) {
    await setSameAs(ctx, requireStore(ctx.deps), same[1]!, method);
    return true;
  }

  const size = /^\/api\/concepts\/([A-Za-z0-9-]+)\/size$/.exec(path);
  if (size && method === "POST") {
    await setConceptSize(ctx, requireStore(ctx.deps), size[1]!);
    return true;
  }

  return false;
}

/** GET /api/concepts/:id/covered-by — the goals that could cover the topic, with what asking the tutor to judge them would cost. */
async function coverCandidates({ deps, res, home }: RouteContext, store: Store, conceptId: string): Promise<void> {
  try {
    const config = await loadConfig(home);
    const model = chainFor(config, "tutor")[0] ?? null;
    const found = topicCandidates(store, conceptId);
    const estimate = model && found.candidates.length ? await estimateFitCheck(deps, store, config, found.candidates) : null;
    sendJson(res, 200, { ...found, check: model ? { estimate, model } : null });
  } catch (err) {
    stateToHttp(err);
  }
}

/** What the tutor's check of which goals fit a topic would cost: one call, reading each goal's concepts. */
function estimateFitCheck(deps: LearnerDeps, store: Store, config: Config, candidates: { total: number }[]) {
  const read = candidates.slice(0, 12);
  const namesInput = 300 + read.length * 40;
  const contentInput = 300 + read.reduce((n, g) => n + 40 + Math.min(g.total, 40) * 12, 0);
  return quickEstimate(() =>
    estimateCalls({ db: store.db, config, openrouter: deps.openrouterPrices }, [
      // The names first (little to read, a short answer), then the content of those that could match: none of it, or at most all.
      { purpose: "goals", calls: [1, 1], extraInput: namesInput },
      { purpose: "goals", calls: [0, 1], extraInput: contentInput },
    ]),
  );
}

/** POST and DELETE /api/concepts/:id/covered-by — the topic is covered by another goal, or is a topic of this roadmap again. */
async function setCoveredBy({ req, res, home }: RouteContext, store: Store, conceptId: string, method: "POST" | "DELETE"): Promise<void> {
  try {
    let goalId: string;
    if (method === "POST") {
      const body = z.strictObject({ goal: z.string().min(1).max(200) }).parse(await readJsonBody(req));
      goalId = await coverWithGoal(store, home, conceptId, body.goal);
    } else {
      await readJsonBody(req);
      goalId = store.uncover(conceptId).goalId;
    }
    // A lesson prepared for this goal may rest on where the topic stood.
    store.discardUnstartedSessions(goalId);
    const workspace = await writeGoalWorkspace(store, home, goalId);
    sendJson(res, 200, goalSummary(store, goalId, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}

/** Covers the topic with the goal; a sub-goal made for the topic goes, its folder to the trash. Returns the id of the topic's goal. */
async function coverWithGoal(store: Store, home: string, conceptId: string, goalSlug: string): Promise<string> {
  // A roadmap being built for the sub-goal that goes has nowhere to land: stop the planner first.
  const sub = store.db.get<{ id: string }>("SELECT id FROM goals WHERE parent_concept_id = ?", conceptId);
  const builds = planBuildsFor(store);
  if (sub && builds.cancel(sub.id)) await builds.settled(sub.id);
  const done = store.coverWith(conceptId, goalSlug);
  if (done.removed) {
    await moveGoalFolderToTrash(home, done.removed.slug, trashStamp());
    await removePdfFile(home, done.removed.id);
  }
  return done.goalId;
}

/** POST /api/concepts/:id/covered-by/check — ask the tutor which of the learner's goals fit the topic (D96). One tutor call, kept. */
async function checkTopicFit({ deps, req, res, home }: RouteContext, store: Store, conceptId: string): Promise<void> {
  await readJsonBody(req);
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  try {
    const { goal } = store.conceptWithGoal(conceptId);
    // (The gateway's model runtime: every handler is given it, this one's own needs aside.)
    const streamer = (deps as LearnerDeps & { streamer?: Streamer }).streamer;
    if (!streamer) throw new HttpError(503, "no_model", "The tutor isn't available.");
    await withUsage({ goalId: goal.id }, () => judgeTopicFit({ streamer, config }, store, conceptId));
    sendJson(res, 200, topicCandidates(store, conceptId));
  } catch (err) {
    stateToHttp(err);
  }
}

// POST /api/concepts/:id/subgoal — break a concept down into its own roadmap (H2). No model call:
// the sub-goal's roadmap is planned on its page, like any goal's.
async function createSubgoal({ req, res, home }: RouteContext, store: Store, conceptId: string): Promise<void> {
  const body = z.strictObject({ context: z.string().trim().max(1000).optional().nullable() }).parse(await readJsonBody(req));
  try {
    const goal = store.createSubgoal(conceptId, body.context ?? null);
    // A session prepared for the parent may be about this concept: it's studied in its own roadmap now.
    if (goal.parentGoalId) store.discardUnstartedSessions(goal.parentGoalId);
    const workspace = await writeGoalWorkspace(store, home, goal.id);
    if (goal.parentGoalId) await writeGoalWorkspace(store, home, goal.parentGoalId);
    sendJson(res, 201, goalSummary(store, goal.id, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}

/** GET /api/concepts/:id/same-as — what the concept could be the same as, in the learner's other goals. */
function sameAsCandidates({ res }: RouteContext, store: Store, conceptId: string): void {
  try {
    const { goal } = store.conceptWithGoal(conceptId);
    sendJson(res, 200, { candidates: store.sameAsCandidates(goal.id) });
  } catch (err) {
    stateToHttp(err);
  }
}

/** POST and DELETE /api/concepts/:id/same-as — the concept is the same as one in another goal, or is studied here again. */
async function setSameAs({ req, res, home }: RouteContext, store: Store, conceptId: string, method: "POST" | "DELETE"): Promise<void> {
  try {
    const { goal } = store.conceptWithGoal(conceptId);
    let otherGoalId: string | null = null;
    if (method === "POST") {
      const body = z.strictObject({ conceptId: z.string().min(1).max(80) }).parse(await readJsonBody(req));
      otherGoalId = store.linkSameAs(conceptId, body.conceptId).otherGoalId;
    } else {
      await readJsonBody(req);
      store.unlinkSameAs(conceptId);
    }
    // A lesson prepared about this concept (here), or resting on where the other one stood (there), is out of date.
    store.discardUnstartedSessions(goal.id);
    if (otherGoalId) {
      store.discardUnstartedSessions(otherGoalId);
      await writeGoalWorkspace(store, home, otherGoalId);
    }
    const workspace = await writeGoalWorkspace(store, home, goal.id);
    sendJson(res, 200, goalSummary(store, goal.id, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}

// POST /api/concepts/:id/lesson-length — { length }: how long its lessons are from now (LL1); null, by its study hours.
async function chooseLessonLength({ req, res }: RouteContext, store: Store, conceptId: string): Promise<void> {
  const { length } = z.strictObject({ length: z.enum(LESSON_LENGTHS).nullable() }).parse(await readJsonBody(req));
  try {
    store.conceptWithGoal(conceptId);
    setLessonLength(store, conceptId, length);
    const { concept } = store.conceptWithGoal(conceptId);
    sendJson(res, 200, { lessonLength: concept.lessonLength, autoLength: concept.autoLength });
  } catch (err) {
    stateToHttp(err);
  }
}

// POST /api/concepts/:id/size — { big }: whether a concept is a big topic (H3). Turning it off lets
// it be studied in ordinary sessions; on, it waits for its own roadmap.
async function setConceptSize({ req, res, home }: RouteContext, store: Store, conceptId: string): Promise<void> {
  const body = z.strictObject({ big: z.boolean() }).parse(await readJsonBody(req));
  try {
    const { goal } = store.conceptWithGoal(conceptId);
    store.setBig(conceptId, body.big);
    store.discardUnstartedSessions(goal.id);
    const workspace = await writeGoalWorkspace(store, home, goal.id);
    sendJson(res, 200, goalSummary(store, goal.id, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}
