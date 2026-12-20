import { atLeastProficient, type ConceptView, type LessonQueueView, type QueueItem, type SessionView } from "./api.ts";
import { doingText } from "./QueueProgress.tsx";
import { itemProgress } from "./queueItems.ts";

/**
 * Where a concept's lesson stands, as its row on a goal's page shows it (T4): each state has one main action on the
 * row, and the rest is in the row's menu.
 * - `new`: no lesson built for it. Main: Build lesson (in the background, by the lesson queue).
 * - `queued` / `building` / `failed`: in the lesson queue. No button while it waits or is built: the row shows the
 *   queue's line about its item, as the toast and the Queue page do. Try again once it failed.
 * - `built`: a lesson is ready for it (on the queue's shelf, set aside, or the goal's lesson prepared ahead). Main: Start lesson.
 * - `open`: a lesson on it is under way (or was, and was set aside when another was opened). Main: Continue lesson.
 *
 * A lesson being built again (QL1, "Build it again" in the menu of `built` and `open`) puts the row in `queued`, then
 * `building`, as a first build does; once it is ready the row is `built`, with the new lesson to start. If the
 * rebuild fails, the row goes back to the lesson it was to replace.
 * Proficient or mastered, a `built` or `open` row says Start lesson or Continue lesson too (CP1, RV4); the cards due are
 * reviewed from its menu. In `open`, "Build it again" warns that starting the new lesson throws away the one in progress.
 * - `due`: proficient or mastered, with flashcards due. Main: Read lesson, with Review in the menu; Review with no lesson to read.
 * - `mastered`: proficient or mastered. Main: Read lesson, when there is one to read; else Review.
 * - `locked`: waiting for a checkpoint (strict mode). No button.
 */
export type RowState =
  | { kind: "new" }
  | { kind: "queued"; item: QueueItem }
  | { kind: "building"; item: QueueItem }
  | { kind: "failed"; item: QueueItem }
  | { kind: "built"; item: QueueItem | null }
  | { kind: "open" }
  | { kind: "due"; cards: number }
  | { kind: "mastered" }
  | { kind: "locked" };

export interface RowFacts {
  /** The goal's own lesson (getSession): the one under way, or the one prepared ahead. */
  session: Pick<SessionView, "status" | "fresh"> & { focusId: string | null } | null;
  /** The lessons in the queue, in queue order, whatever goal they are for. */
  queue: QueueItem[];
  /** Lessons set aside when another was opened (PK1). */
  parked: { conceptId: string; status: "ready" | "active" }[];
  /** Flashcards due on this concept. */
  dueCards: number;
  relaxed: boolean;
}

export function rowState(c: Pick<ConceptView, "id" | "status">, f: RowFacts): RowState {
  if (c.status === "locked" && !f.relaxed) return { kind: "locked" };
  const own = f.session?.focusId === c.id ? f.session : null;
  const parked = f.parked.filter((p) => p.conceptId === c.id);
  const onConcept = f.queue.filter((i) => i.conceptId === c.id);
  // Built again and ready: the new lesson is the one to start, in place of the one under way or built before.
  const rebuilt = onConcept.find((i) => i.rebuild && i.state === "ready");
  if (rebuilt) return { kind: "built", item: rebuilt };
  // Being built again: the row shows the build, as a first build does, not the lesson it is to replace.
  const rebuilding = onConcept.find((i) => i.rebuild && (i.state === "waiting" || i.state === "building"));
  if (rebuilding?.state === "waiting") return { kind: "queued", item: rebuilding };
  if (rebuilding) return { kind: "building", item: rebuilding };
  if (own?.status === "active" || parked.some((p) => p.status === "active")) return { kind: "open" };
  // A lesson there is, built and not started, keeps its row while a new one is built in its place.
  const stands = (own?.status === "ready" && own.fresh) || parked.length > 0;
  const items = onConcept.filter((i) => !(i.rebuild && stands));
  const find = (state: QueueItem["state"]) => items.find((i) => i.state === state);
  const waiting = find("waiting");
  if (waiting) return { kind: "queued", item: waiting };
  const building = find("building");
  if (building) return { kind: "building", item: building };
  const ready = find("ready");
  if (ready) return { kind: "built", item: ready };
  // A lesson set aside before it was started (PK1) is started from its row, like the goal's own ready lesson: on a
  // proficient or mastered concept it is a refresher the learner asked for.
  if (stands) return { kind: "built", item: null };
  // A failed build matters only while nothing better stands: a lesson ready to start, or the concept proficient or mastered.
  if (atLeastProficient(c.status)) return f.dueCards > 0 ? { kind: "due", cards: f.dueCards } : { kind: "mastered" };
  const failed = find("failed");
  if (failed) return { kind: "failed", item: failed };
  return { kind: "new" };
}

/**
 * Does the row's menu offer "Build it again" (QL1)? Where the concept has a lesson to build again: one that is built
 * and not started, or one under way (the goal's own, or set aside).
 */
export function canRebuild(state: RowState): boolean {
  return state.kind === "built" || state.kind === "open";
}

/**
 * A refresher lesson in the queue, for the hint of a proficient or mastered concept's Review button: what the queue's line says
 * its item is doing. Null when none waits or is being built.
 */
export function refresherStatus(state: RowState, view: LessonQueueView): string | null {
  if (state.kind !== "queued" && state.kind !== "building") return null;
  return `Refresher lesson · ${doingText(itemProgress(view, state.item))}`;
}

/**
 * What a goal's next lesson is about ("Up next"), of its required concepts: this goal's own next concept first; a topic
 * with its own roadmap only when nothing here is open. (Big topics rank like sub-goals: the gateway's sessions teach
 * this goal's ordinary concepts first.) Studied in this goal's own lessons, or apart: in a roadmap of its own, or in
 * another goal (D93).
 */
export function upNext<C extends Pick<ConceptView, "status" | "subgoal" | "big" | "sameAs">>(required: C[]): C | undefined {
  const own = required.filter((c) => !c.subgoal && !c.big && !c.sameAs);
  const apart = required.filter((c) => c.subgoal || c.big || c.sameAs);
  return own.find((c) => c.status === "in_progress") ?? own.find((c) => c.status === "ready") ?? apart.find((c) => c.status === "in_progress") ?? apart.find((c) => c.status === "ready");
}
