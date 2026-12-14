import { z } from "zod";
import { CancelledError } from "../models/runtime.ts";
import type { Blueprint } from "../session/blueprint.ts";
import type { PrepareProgress } from "../session/prepare.ts";
import type { Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { errorMessage, type GoalContext } from "./session-context.ts";
import { sessionView } from "./session-view.ts";

const ParkedSchema = z.strictObject({ conceptId: z.string().min(1).max(64) });
const PrepareSchema = z.strictObject({
  regenerate: z.boolean().optional(),
  conceptId: z.string().max(64).optional(),
  /** What the learner wants this session to focus on (H1). */
  context: z.string().trim().max(1000).optional().nullable(),
  /** The lesson page (QL1): take what there is, join what is being prepared, but write no lesson. */
  takeOnly: z.boolean().optional(),
});
const ReviewSchema = z.strictObject({ cardId: z.string().min(1), rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) });

/** Why a lesson can't be made about this concept now (the checks "Study" makes), or null (the lesson queue, QU1). */
export function whyNotStudyable(store: Store, goalId: string, conceptId: string): string | null {
  try {
    checkStudyable(store, store.getGoal(goalId), conceptId);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/**
 * Can a lesson be made about this concept of the goal (or, with none, the roadmap's next)? Throws why not.
 * "Study" a concept of your choosing: relaxed goals may skip around; strict goals keep their locks.
 */
export function checkStudyable(store: Store, goal: { id: string; mode: string }, conceptId: string | null): void {
  const concepts = store.concepts(goal.id);
  if (concepts.length === 0) throw new HttpError(409, "no_roadmap", "Build and approve a roadmap first.");
  if (!conceptId) return;
  const c = concepts.find((x) => x.id === conceptId);
  if (!c) throw new HttpError(404, "not_found", "That concept isn't in this goal.");
  if (c.subgoal) throw new HttpError(409, "has_roadmap", `"${c.title}" has its own roadmap: study it there.`);
  if (c.sameAs) throw new HttpError(409, "elsewhere", `"${c.title}" is the same as "${c.sameAs.title}" in another goal: study it there.`);
  if (c.big) throw new HttpError(409, "big_topic", `"${c.title}" is a big topic: plan its roadmap first, or choose to study it as one concept.`);
  if (goal.mode === "strict" && c.status === "locked") {
    throw new HttpError(409, "locked", c.gatedBy ? `Pass the "${c.gatedBy}" checkpoint first (strict mode).` : "Master what it builds on first (strict mode).");
  }
}

/**
 * GET /api/goals/:id/session — current session (if any), due reviews, and whether it's stale. `next`: the concept
 * the next lesson is on when none is chosen (what "Start lesson" asks the queue for, QS1), or null.
 */
export function currentSession(ctx: GoalContext): void {
  const { store, preparer, goal } = ctx;
  const s = store.currentSession(goal.id);
  const fresh = s ? s.status === "active" || (s.status === "ready" && preparer.isFresh(s)) : false;
  sendJson(ctx.res, 200, {
    session: s ? sessionView(store, s, fresh) : null,
    preparing: preparer.isPreparing(goal.id),
    parked: preparer.parked(goal.id).map((p) => ({ conceptId: (p.blueprint as Blueprint).focus!.conceptId, status: p.status })),
    next: preparer.nextConcept(goal.id),
    dueCards: store.dueCards(goal.id, 30),
    hasRoadmap: store.concepts(goal.id).length > 0,
  });
}

/** POST /api/goals/:id/session/parked/remove — { conceptId } throw away the lesson set aside on it (PK1). */
export async function removeParked(ctx: GoalContext): Promise<void> {
  const { conceptId } = ParkedSchema.parse(await readJsonBody(ctx.req));
  sendJson(ctx.res, 200, { removed: ctx.store.discardParked(ctx.goal.id, conceptId) });
}

/** POST /api/goals/:id/session/cancel — stop an in-flight preparation (its model calls are aborted). */
export async function cancelPreparing(ctx: GoalContext): Promise<void> {
  await readJsonBody(ctx.req);
  sendJson(ctx.res, 200, { cancelled: ctx.preparer.cancel(ctx.goal.id) });
}

/**
 * POST /api/goals/:id/session/prepare — make sure a fresh session exists; progress over SSE.
 * { regenerate: true } throws away the current unfinished session and makes a new one.
 * { takeOnly: true } (the lesson page, QL1): no lesson is written; where one would be, the answer is an error
 * saying the lesson isn't ready, and the page has it built through the queue.
 */
export async function prepareSession(ctx: GoalContext): Promise<void> {
  const { store, preparer, goal, res } = ctx;
  const { regenerate, conceptId, context, takeOnly } = PrepareSchema.parse(await readJsonBody(ctx.req));
  checkStudyable(store, goal, conceptId ?? null);
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send = (event: string, data: unknown) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const s = await preparer.ensure(goal.id, (p: PrepareProgress) => send("progress", p), regenerate ?? false, conceptId ?? null, context?.trim() || null, takeOnly ?? false);
    send("done", { session: sessionView(store, s, true) });
  } catch (err) {
    if (err instanceof CancelledError) send("cancelled", {});
    else send("error", { message: errorMessage(err) });
  }
  res.end();
}

/** GET /api/goals/:id/lessons — the lessons finished on this goal, newest first (LS1). */
export function finishedLessons(ctx: GoalContext): void {
  sendJson(ctx.res, 200, { lessons: ctx.store.finishedLessons(ctx.goal.id) });
}

/** POST /api/goals/:id/reviews — rate a due flashcard (works while a session is still preparing). */
export async function rateCard(ctx: GoalContext): Promise<void> {
  const { store, goal } = ctx;
  const body = ReviewSchema.parse(await readJsonBody(ctx.req));
  if (!store.allCards(goal.id).some((c) => c.id === body.cardId)) throw new HttpError(404, "not_found", "Card not found.");
  const r = store.reviewCard(body.cardId, body.rating);
  const active = store.currentSession(goal.id);
  if (active && (active.status === "active" || active.status === "ready")) {
    store.updateSession(active.id, { progress: { ...active.progress, reviews: ((active.progress.reviews as number) ?? 0) + 1 } });
  }
  sendJson(ctx.res, 200, { due: r.due, dueCards: store.dueCards(goal.id, 30) });
}
