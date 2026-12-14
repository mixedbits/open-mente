import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";

/** Is this queue item a lesson to build on a concept (not practice problems, PQ1, nor a goal's roadmap, QP1)? */
export function isLesson(item: QueueItem): boolean {
  return item.kind === undefined || item.kind === "lesson";
}

/** Is this queue item a goal's roadmap being built (QP1)? It is about the goal, and no concept. */
export function isPlan(item: QueueItem): boolean {
  return item.kind === "plan";
}

/** Is this queue item the practice problems of a lesson under way (PQ1), not a lesson to build? */
export function isPractice(item: QueueItem): boolean {
  return item.kind === "practice";
}

/** A number in two digits: 5 is "05". */
function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}

/** How long something took, in words (QD1): "48 s", "1 min 05 s", "1 h 02 min". Never negative. */
export function durationText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${twoDigits(seconds % 60)} s`;
  return `${Math.floor(minutes / 60)} h ${twoDigits(minutes % 60)} min`;
}

/**
 * What the queue says about how long an item's build has run or took (QD1): the running time while it is being
 * built (`now` is the page's clock), "Built in…" or "Made in…" once it is ready, "Failed after…" if it failed.
 * Null when there is no build to time: it waits its turn, or its times aren't known.
 */
export function buildTimeText(item: QueueItem, now: number): string | null {
  if (!item.startedAt) return null;
  const started = Date.parse(item.startedAt);
  if (item.state === "building") return durationText(now - started);
  if (!item.endedAt) return null;
  const took = durationText(Date.parse(item.endedAt) - started);
  if (item.state === "failed") return `Failed after ${took}`;
  if (item.state !== "ready") return null;
  if (isPractice(item)) return `Made in ${took}`;
  return `Built in ${took}`;
}

/** The queue's item for this goal's roadmap, if it has one. */
export function planItem(view: LessonQueueView | null, goalSlug: string): QueueItem | null {
  return view?.items.find((item) => isPlan(item) && item.goalSlug === goalSlug) ?? null;
}

/** Where a goal's roadmap stands while it is built through the queue (QP1), for the goal's page. */
export type PlanBuildStatus =
  /** In the queue, behind something else. */
  | { kind: "waiting" }
  /** `stage`: the planner's progress, as the queue item holds it. */
  | { kind: "building"; stage: string | null }
  /** Built: the page shows the draft, and takes the item out of the queue. */
  | { kind: "ready" }
  | { kind: "failed"; message: string };

/** What the goal's page says about its roadmap's queue item; null when there is none. */
export function planBuildStatus(item: QueueItem | null): PlanBuildStatus | null {
  if (!item) return null;
  if (item.state === "failed") return { kind: "failed", message: item.message ?? "Your roadmap couldn't be built." };
  if (item.state === "ready") return { kind: "ready" };
  if (item.state === "building") return { kind: "building", stage: item.stage };
  return { kind: "waiting" };
}

/**
 * Is the draft the page holds the one this (ready) queue item built? It is when it was made after the item was
 * queued. If not, the page still holds an earlier draft (or none) and reads the goal again.
 */
export function draftIsOf(item: QueueItem, draft: PlanView | null | undefined): boolean {
  if (!draft || draft.status !== "draft") return false;
  if (!item.createdAt) return true;
  return draft.createdAt >= item.createdAt;
}
