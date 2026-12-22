import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { FillInDoesntHold, FillInRefused, fillInDraft, fillInEstimate } from "../planner/fill-in.ts";
import { UnreadableReplyError } from "../session/llm.ts";
import { ModelCallError } from "../models/runtime.ts";
import { withUsage } from "../usage/scope.ts";
import { quickEstimate } from "../usage/features.ts";
import { friendlyModelError } from "./setup.ts";
import type { PlanView } from "../state/store-types.ts";
import { dropPdf } from "../goal/pdf.ts";
import { planBuildsFor } from "../planner/builds.ts";
import { linkSpaceSections } from "../space/recommend.ts";
import { linkPath } from "../space/space.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { buildDraft, cancelBuild } from "./plan-build.ts";
import { rethrowStateError, type PlanContext, type PlanDeps } from "./plan-context.ts";
import { redoPlan, redoPreview } from "./plan-redo.ts";
import { draftFromOutline, OutlineSchema, outlineCourse, outlinePages, outlineResources, outlineTimeFit } from "../planner/outline.ts";
import { queueCourseResources } from "../course/resources.ts";
import { applyCourseRows } from "../course/events.ts";
import { dropChosenFiles } from "../course/files.ts";
import { applyLowerTarget, approveExtension, discardExtension, extendPlan, suggestLowerTarget } from "./plan-target.ts";

const SourceSchema = z.strictObject({
  kind: z.enum(["syllabus", "exam_spec", "notes"]),
  title: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().min(20, "Paste at least a few lines.").max(60_000),
});

const SOURCE_TITLE = { syllabus: "Course syllabus", exam_spec: "Exam specification", notes: "Notes" } as const;

const ROUTE = /^\/api\/goals\/([A-Za-z0-9-]+)\/(plan|sources|plan\/cancel|plan\/reopen|plan\/(\d+)\/(?:approve|reject)|plan\/extend|plan\/extend\/(\d+)(?:\/(approve))?|plan\/lower|plan\/lower\/apply|plan\/redo|plan\/outline|plan\/fill-in)$/;

/**
 * Handles `/api/goals/:id/plan*` and `/api/goals/:id/sources`: finds the goal, then hands the request
 * to the route's own function. False: the path or the method isn't one of these routes.
 */
export async function handlePlan(deps: PlanDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const m = ROUTE.exec(path);
  if (!m) return false;
  const [, goalRef, route, draftId, extensionId, extensionAction] = m;
  const store = deps.store;
  if (!store) throw new HttpError(503, "state_unavailable", "Learner state isn't available.");
  const home = deps.home ?? openmenteHome();
  const method = req.method ?? "GET";
  const builds = planBuildsFor(store);
  const goal = goalOr404(store, goalRef!);
  const ctx: PlanContext = { deps, store, goal, home, builds, req, res };

  if (route === "plan" && method === "GET") return done(getPlan(ctx));
  if (route === "sources" && method === "PUT") return done(saveSource(ctx));
  if (route === "plan" && method === "POST") return done(buildDraft(ctx));
  if (route === "plan/cancel" && method === "POST") return done(cancelBuild(ctx));
  if (route === "plan/redo" && method === "GET") return done(redoPreview(ctx));
  if (route === "plan/redo" && method === "POST") return done(redoPlan(ctx));
  if (route === "plan/reopen" && method === "POST") return done(reopenPlan(ctx));
  if (route === "plan/outline" && method === "POST") return done(draftFromCsv(ctx));
  if (route === "plan/fill-in" && method === "GET") return done(fillInCost(ctx));
  if (route === "plan/fill-in" && method === "POST") return done(fillInCsvDraft(ctx));
  if (route === "plan/extend" && method === "POST") return done(extendPlan(ctx));
  if (route === "plan/lower" && method === "POST") return done(suggestLowerTarget(ctx));
  if (route === "plan/lower/apply" && method === "POST") return done(applyLowerTarget(ctx));

  // /plan/extend/:id and /plan/extend/:id/approve
  if (extensionId) {
    const id = Number(extensionId);
    if (extensionAction === "approve" && method === "POST") return done(approveExtension(ctx, id));
    if (!extensionAction && method === "DELETE") return done(discardExtension(ctx, id));
    return false;
  }

  // /plan/:id/approve and /plan/:id/reject
  if (draftId && method === "POST") {
    if (path.endsWith("/reject")) return done(rejectDraft(ctx, Number(draftId)));
    return done(approveDraft(ctx, Number(draftId)));
  }

  return false;
}

/** Waits for a route's function to finish, then reports the request as handled. */
async function done(work: Promise<void> | void): Promise<true> {
  await work;
  return true;
}

function goalOr404(store: Store, ref: string): Goal {
  try {
    return store.getGoal(ref);
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(404, "not_found", err.message);
    throw err;
  }
}

/** A CSV course's draft the planner hasn't filled in yet (SC1b), or null. */
function unfilledCsvDraft(ctx: PlanContext): PlanView | null {
  const plan = ctx.store.currentPlan(ctx.goal.id);
  return plan && plan.status === "draft" && plan.plan.madeFrom === "csv" && !plan.plan.filled ? plan : null;
}

/** GET /plan — current plan (approved, else newest draft) and the goal's sources. */
function getPlan(ctx: PlanContext): void {
  const { store, goal } = ctx;
  sendJson(ctx.res, 200, {
    plan: store.currentPlan(goal.id) ?? null,
    sources: store.sources(goal.id),
    milestones: store.milestones(goal.id),
    build: ctx.builds.status(goal.id),
  });
}

/** GET /plan/fill-in — what filling in this CSV course's draft would cost (SC1b); null when it can't be worked out quickly. */
async function fillInCost(ctx: PlanContext): Promise<void> {
  const draft = unfilledCsvDraft(ctx);
  if (!draft) throw new HttpError(409, "not_csv_draft", "Only a draft made from your CSV, not yet filled in, can be filled in.");
  const config = await loadConfig(ctx.home);
  const openrouter = (ctx.deps as { openrouterPrices?: OpenRouterPrices }).openrouterPrices;
  const estimate = await quickEstimate(() => fillInEstimate({ db: ctx.store.db, config, openrouter }, draft.plan.draft.concepts.length));
  sendJson(ctx.res, 200, { estimate });
}

/**
 * POST /plan/fill-in — the planner fills in a CSV course's draft (SC1b): one call; code keeps the reply only if it
 * has the course's lessons as they are, and saves it as a new draft to review and approve.
 */
/** The goals whose CSV draft the planner is filling in now. */
const filling = new Set<string>();

async function fillInCsvDraft(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const draft = unfilledCsvDraft(ctx);
  if (!draft) throw new HttpError(409, "not_csv_draft", "Only a draft made from your CSV, not yet filled in, can be filled in.");
  if (ctx.builds.status(goal.id).building) throw new HttpError(409, "building", "A roadmap is being built for this goal.");
  // One at a time for a goal: a second press (another tab, a retry) isn't a second paid call.
  if (filling.has(goal.id)) throw new HttpError(409, "filling", "The planner is already filling in this course.");
  filling.add(goal.id);
  let filled: Awaited<ReturnType<typeof fillInDraft>>;
  try {
    const config = await loadConfig(ctx.home);
    filled = await withUsage({ goalId: goal.id }, () => fillInDraft({ streamer: ctx.deps.streamer, config }, draft.plan.draft, goal));
  } catch (e) {
    if (e instanceof FillInRefused) throw new HttpError(422, "lessons_changed", `The planner changed your course's lessons (${e.message}), so nothing was kept. Try again, or keep the draft as it is.`);
    if (e instanceof ModelCallError) throw new HttpError(502, "model_error", friendlyModelError(e.message, e.ref.split("/")[0] ?? "The model"));
    if (e instanceof UnreadableReplyError) throw new HttpError(502, "unreadable", "The planner's reply couldn't be read, so nothing was kept. Try again, or keep the draft as it is.");
    if (e instanceof FillInDoesntHold) throw new HttpError(422, "doesnt_hold", `${e.message} Nothing was kept.`);
    throw e;
  } finally {
    filling.delete(goal.id);
  }
  // Kept only onto the same draft: one approved, rejected or replaced meanwhile isn't brought back.
  const plan = store.db.tx(() => {
    if (store.currentPlan(goal.id)?.id !== draft.id || ctx.builds.status(goal.id).building) return null;
    return store.saveDraftPlan(goal.id, { ...draft.plan, draft: filled.draft, timeFit: outlineTimeFit(filled.draft, goal, store.learnerOf(goal.id)), model: filled.model, filled: true });
  });
  if (!plan) throw new HttpError(409, "draft_changed", "The draft changed while the planner was filling it in, so its fill-in wasn't kept.");
  store.addJournal(goal.id, "plan", `The planner filled in your CSV's ${filled.draft.concepts.length} lessons: what mastering each means, its hours and what it builds on.`);
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { plan });
}

/** PUT /sources — attach or replace the syllabus / exam spec. */
async function saveSource(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const body = SourceSchema.parse(await readJsonBody(ctx.req));
  const source = store.setSource(goal.id, body.kind, body.title ?? SOURCE_TITLE[body.kind], body.text);
  // A PDF kept with the goal was the document this text replaces. (The page sends this one's own PDF after it.)
  await dropPdf(store, ctx.home, goal.id);
  store.addJournal(goal.id, "source", `${source.title} added (${source.text.length.toLocaleString("en")} characters).`);
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { source });
}

/**
 * POST /plan/outline — a course given as a CSV (SC1, D168): the rows the page read become the draft roadmap,
 * made by code. No model is called; the draft is reviewed and approved as a planner's is.
 */
async function draftFromCsv(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const outline = OutlineSchema.parse(await readJsonBody(ctx.req));
  if (store.concepts(goal.id).length > 0) throw new HttpError(409, "has_plan", "This goal already has a roadmap.");
  if (ctx.builds.status(goal.id).building) throw new HttpError(409, "building", "A roadmap is being built for this goal.");
  const draft = draftFromOutline(outline, goal);
  const plan = store.saveDraftPlan(goal.id, { draft, timeFit: outlineTimeFit(draft, goal, store.learnerOf(goal.id)), model: "", madeFrom: "csv", resources: outlineResources(outline, draft), pages: outlinePages(outline, draft), course: outlineCourse(outline, draft), attempts: 0 });
  store.addJournal(goal.id, "plan", `Draft roadmap made from your CSV: ${draft.concepts.length} lessons in ${draft.milestones.length} groups.`);
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { plan });
}

/** POST /plan/reopen — "Rebuild roadmap": back to the draft review while nothing has been studied. */
async function reopenPlan(ctx: PlanContext): Promise<void> {
  const { deps, store, goal } = ctx;
  // A session being prepared for the old roadmap is now pointless.
  if (deps.preparer?.cancel(goal.id)) await deps.preparer.settled(goal.id);
  try {
    const plan = store.reopenPlan(goal.id);
    await writeGoalWorkspace(store, ctx.home, goal.id);
    // Sort the new concepts into fields and write any new subfield's syllabus (K1), in the background.
    void deps.fields?.prepare();
    sendJson(ctx.res, 200, { plan });
  } catch (err) {
    rethrowStateError(err);
  }
}

/** POST /plan/:id/reject — put a draft aside. No model is called; the goal is back to "Build my roadmap". */
async function rejectDraft(ctx: PlanContext, draftId: number): Promise<void> {
  const { store, goal } = ctx;
  try {
    store.rejectDraft(goal.id, draftId);
    // The plan file said a draft was waiting for review.
    await writeGoalWorkspace(store, ctx.home, goal.id);
    sendJson(ctx.res, 200, { ok: true });
  } catch (err) {
    rethrowStateError(err);
  }
}

/** POST /plan/:id/approve — turn the draft into the goal's concept graph. */
async function approveDraft(ctx: PlanContext, draftId: number): Promise<void> {
  const { deps, store, goal } = ctx;
  try {
    const plan = store.approvePlan(goal.id, draftId);
    // In a research space each concept's reading is the material's sections that teach it.
    linkPath(store, goal, plan.plan.draft);
    // A goal started from a space: each concept cites the sections the goal is about (RN3c).
    linkSpaceSections(store, goal.id);
    // A course from a CSV: its rows' links wait to be downloaded, each for its lesson (SC2a).
    queueCourseResources(store, goal.id, plan.plan);
    // Its due dates, homework and exam rows (SC3).
    applyCourseRows(store, goal.id, plan.plan);
    // (A roadmap the planner made instead has no rows for the files chosen with the CSV.)
    if (plan.plan.madeFrom !== "csv") await dropChosenFiles(store, ctx.home, goal.id);
    await writeGoalWorkspace(store, ctx.home, goal.id);
    // A sub-goal's roadmap changes what its parent's PLAN.md says about the topic.
    if (goal.parentGoalId) await writeGoalWorkspace(store, ctx.home, goal.parentGoalId);
    // Sort the new concepts into fields and write any new subfield's syllabus (K1), in the background.
    void deps.fields?.prepare();
    sendJson(ctx.res, 200, { plan });
  } catch (err) {
    rethrowStateError(err);
  }
}
