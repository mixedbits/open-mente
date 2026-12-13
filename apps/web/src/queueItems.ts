import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";

/** Is this queue item a lesson to build on a concept (not practice problems, PQ1, nor a goal's roadmap, QP1)? */
export function isLesson(item: QueueItem): boolean {
  return item.kind === undefined || item.kind === "lesson";
}

/** Is this queue item a goal's roadmap being built (QP1)? It is about the goal, and no concept. */
export function isPlan(item: QueueItem): boolean {
  return item.kind === "plan";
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
