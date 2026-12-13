import type { ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { planningSourcesWithDocument } from "../goal/document.ts";
import { CancelledError, ModelCallError } from "../models/runtime.ts";
import type { BuildEnd, BuildListener } from "../planner/builds.ts";
import type { OtherConcept } from "../planner/draft.ts";
import { generatePlan, PlannerError, type PlanProgress } from "../planner/planner.ts";
import type { ParentTopic } from "../planner/prompt.ts";
import { checkPath, planningRules, planningSources } from "../space/space.ts";
import { plannerKnown } from "../standing/next.ts";
import type { Goal, Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { modelErrorMessage, throttleWriting, type PlanContext } from "./plan-context.ts";

const GenerateSchema = z.strictObject({
  feedback: z.string().trim().max(2000).optional().nullable(),
  /** Only listen to a build that's running (a page back from a reload): never start one. */
  join: z.boolean().optional(),
});

/**
 * POST /plan — build a draft, or listen to the build that's already running. Progress arrives as
 * server-sent events. The build belongs to the gateway (D59): closing the request doesn't stop it,
 * so a reload loses nothing; POST /plan/cancel stops it.
 */
export async function buildDraft(ctx: PlanContext): Promise<void> {
  const { store, goal, builds, res } = ctx;
  const body = GenerateSchema.parse(await readJsonBody(ctx.req));
  const config = await loadConfig(ctx.home);
  // A build that was just cancelled is let finish first, so this request never joins a dying one.
  if (builds.isStopping(goal.id)) await builds.settled(goal.id);
  // Read after the last await: whether to join, answer or start is decided on what is true now.
  const joining = builds.isBuilding(goal.id);
  const starting = !joining && !body.join;
  if (starting && store.concepts(goal.id).length > 0) throw new HttpError(409, "has_plan", "This goal already has a roadmap.");
  if (starting && !config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");

  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  res.flushHeaders(); // a page joining a quiet build learns at once that it's connected
  const listener = eventWriter(res);
  res.on("close", () => builds.leave(goal.id, listener));
  if (body.join && !joining) {
    // It ended while the page was away: say how, without building again.
    reportEndedBuild(ctx, listener);
    res.end();
    return;
  }
  const feedback = body.feedback ?? null;
  await builds.build(goal.id, listener, (signal, onProgress) => runBuild(ctx, config, feedback, signal, onProgress));
  if (!res.writableEnded && !res.destroyed) res.end();
}

/** POST /plan/cancel — stop the build (its model call is aborted; nothing is saved). */
export async function cancelBuild(ctx: PlanContext): Promise<void> {
  const cancelled = ctx.builds.cancel(ctx.goal.id);
  await ctx.builds.settled(ctx.goal.id);
  sendJson(ctx.res, 200, { cancelled });
}

/** Writes each build event to the response as a server-sent event, for as long as the response is open. */
function eventWriter(res: ServerResponse): BuildListener {
  return (e) => {
    if (res.writableEnded || res.destroyed) return;
    const { type, ...data } = e;
    const payload = e.type === "progress" ? e.progress : data;
    res.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
}

/** Tells a page that came back after the build ended how it ended. */
function reportEndedBuild(ctx: PlanContext, listener: BuildListener): void {
  const last = ctx.builds.status(ctx.goal.id).last;
  const draft = ctx.store.currentPlan(ctx.goal.id);
  if (last?.state === "done" && draft?.status === "draft") {
    listener({ type: "done", plan: draft });
    return;
  }
  if (last?.state === "failed") {
    listener({ type: "error", message: last.message, ...(last.problems ? { problems: last.problems } : {}) });
    return;
  }
  if (last?.state === "cancelled") {
    listener({ type: "cancelled" });
    return;
  }
  // Nothing is known of it (the app was restarted while it was building): say so, don't just go quiet.
  listener({ type: "error", message: "The build was interrupted before it finished, so nothing was saved." });
}

/** The build itself: asks the planner for a draft and saves it, and says how that ended. */
async function runBuild(
  ctx: PlanContext,
  config: Config,
  feedback: string | null,
  signal: AbortSignal,
  onProgress: (p: PlanProgress) => void,
): Promise<BuildEnd> {
  const { store, goal } = ctx;
  try {
    const result = await generatePlan({
      streamer: ctx.deps.streamer,
      config,
      goal,
      profile: store.learnerOf(goal.id),
      // A research space is planned from its material, at the depth chosen (RS1).
      // A goal with a course document (D97) is planned from the whole of it, not from the first part typed into the goal's form.
      sources: goal.space ? planningSources(store, goal) : planningSourcesWithDocument(store, goal.id),
      material: planningRules(store, goal),
      ...(checkPath(store, goal) ? { check: checkPath(store, goal)! } : {}),
      feedback,
      known: knownFor(store, goal),
      others: othersFor(store, goal),
      covered: coveredFor(store, goal),
      parent: parentTopic(store, goal),
      signal,
      onProgress: throttleWriting(onProgress),
    });
    if (signal.aborted) return { type: "cancelled" };
    if (!canStillTakeDraft(store, goal)) return { type: "cancelled" };
    const plan = store.saveDraftPlan(goal.id, { ...result, feedback });
    store.addJournal(goal.id, "plan", `Draft roadmap generated by ${result.model}.`);
    return { type: "done", plan };
  } catch (err) {
    // Cancelled: nothing is saved and nothing is logged as a failure.
    if (err instanceof CancelledError || signal.aborted) return { type: "cancelled" };
    if (err instanceof PlannerError) return { type: "error", message: err.message, problems: err.problems };
    if (err instanceof ModelCallError) return { type: "error", message: modelErrorMessage(err) };
    console.error("[gateway] planning failed", err);
    return { type: "error", message: "Planning failed unexpectedly." };
  }
}

/**
 * Nobody may have been watching while the draft was built: the goal can have been deleted, or an
 * earlier draft approved, meanwhile. Then there's nothing to save this draft to.
 */
function canStillTakeDraft(store: Store, goal: Goal): boolean {
  try {
    const now = store.getGoal(goal.slug);
    return now.id === goal.id && store.concepts(goal.id).length === 0;
  } catch {
    return false;
  }
}

/** Topics of the draft being replaced that a goal of the learner's covers (D96): the planner is asked to keep them by name. */
function coveredFor(store: Store, goal: Goal): { title: string; goal: string }[] {
  const plan = store.currentPlan(goal.id);
  if (plan?.status !== "draft") return [];
  const out = [];
  for (const c of plan.plan.draft.concepts) {
    if (!c.coveredBy) continue;
    try {
      out.push({ title: c.title, goal: store.getGoal(c.coveredBy).statement });
    } catch {
      // that goal is gone: nothing covers the topic any more
    }
  }
  return out;
}

/**
 * What the learner's other goals already contain, for the planner (D93): their own concepts, each
 * with a code (not this goal's own family: `sameAsCandidates` leaves it out). Not for a research
 * space, which is read, not planned. A failure here never blocks planning.
 */
function othersFor(store: Store, goal: Goal): OtherConcept[] {
  if (goal.space) return [];
  try {
    const out: OtherConcept[] = [];
    for (const group of store.sameAsCandidates(goal.id)) {
      for (const c of group.concepts) {
        if (out.length >= 150) return out;
        out.push({
          code: `S${out.length + 1}`,
          conceptId: c.id,
          title: c.title,
          goal: group.goal.statement,
          standing: standingOf(c),
        });
      }
    }
    return out;
  } catch (err) {
    console.error(`planner: other goals' concepts skipped: ${(err as Error).message}`);
    return [];
  }
}

/** Where the learner stands on a concept of another goal, in a few words for the planner. */
function standingOf(concept: { status: string; estimate: number | null }): string {
  if (concept.status === "mastered") return "mastered";
  if (concept.estimate === null) return "not started";
  return `in progress, ${Math.round(concept.estimate * 100)}%`;
}

/** What the learner has proven, for the planner; a failure here never blocks planning. */
function knownFor(store: Store, goal: Goal): string | null {
  try {
    return plannerKnown(store, goal);
  } catch (err) {
    console.error(`standing: planner context skipped: ${(err as Error).message}`);
    return null;
  }
}

/** For a sub-goal's planner: where it sits in the roadmap above it (H2). */
function parentTopic(store: Store, goal: Goal): ParentTopic | null {
  if (!goal.parentGoalId || !goal.parentConceptId) return null;
  const siblings = store.concepts(goal.parentGoalId);
  const self = siblings.find((c) => c.id === goal.parentConceptId);
  if (!self) return null;
  return {
    path: [...store.ancestors(goal.id).map((g) => g.statement)],
    title: self.title,
    criteria: self.masteryCriteria,
    earlier: siblings.slice(0, siblings.indexOf(self)).map((c) => c.title).slice(-25),
    later: siblings.slice(siblings.indexOf(self) + 1).map((c) => c.title).slice(0, 25),
  };
}
