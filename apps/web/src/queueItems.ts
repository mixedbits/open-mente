import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";

/** Is this queue item a lesson to build on a concept (not practice problems, PQ1, nor a goal's roadmap, QP1)? */
export function isLesson(item: QueueItem): boolean {
  return item.kind === undefined || item.kind === "lesson";
}

/** Is this queue item a goal's roadmap being built (QP1)? It is about the goal, and no concept. */
export function isPlan(item: QueueItem): boolean {
  return item.kind === "plan";
}

/**
 * Is this queue item a check being made: a milestone's checkpoint (CQ1), or the starting-point check (PQ2)? It is about
 * the goal, and no concept.
 */
export function isCheckpoint(item: QueueItem): boolean {
  return item.kind === "checkpoint";
}

/** Is this queue item a worksheet being made (WQ1)? It is about the goal, and no concept. */
export function isWorksheet(item: QueueItem): boolean {
  return item.kind === "worksheet";
}

/** What a worksheet item asked for (WQ1): how many concepts, how many problems; null when it can't be read. */
export function worksheetRequest(item: QueueItem): { concepts: number; count: number } | null {
  try {
    const asked = JSON.parse(item.context ?? "null") as { conceptIds?: unknown; count?: unknown } | null;
    if (!Array.isArray(asked?.conceptIds) || typeof asked.count !== "number") return null;
    return { concepts: asked.conceptIds.length, count: asked.count };
  } catch {
    return null;
  }
}

/** A worksheet item's title, as it was asked for; null when none was given (the concepts name it once it is made). */
export function worksheetTitle(item: QueueItem): string | null {
  try {
    const asked = JSON.parse(item.context ?? "null") as { title?: unknown } | null;
    return typeof asked?.title === "string" && asked.title.trim() ? asked.title.trim() : null;
  } catch {
    return null;
  }
}

/** What a worksheet's build is doing, from the progress its item holds as JSON (WQ1). */
export function worksheetStageText(stage: string | null): string {
  let p: { stage?: string; concept?: string; done?: number; total?: number; round?: number; checked?: number } | null = null;
  try {
    p = JSON.parse(stage ?? "null");
  } catch {
    // (Not progress: say what it is doing in general.)
  }
  if (!p) return "Starting";
  const about = p.concept ? ` for “${p.concept}”` : "";
  if (p.stage === "concept" && typeof p.done === "number" && typeof p.total === "number") return `Writing problems${about} (${p.done + 1} of ${p.total})`;
  if (p.stage === "generating") return p.round === 1 ? `Writing problems${about}` : `Writing a few more${about}`;
  if (p.stage === "verifying") return `Checking each answer${about} (${p.checked} of ${p.total})`;
  return "Dropped a problem that failed its check";
}

/** Is this queue item the starting-point check (PQ2): a check that names no milestone? */
export function isStartingPoint(item: QueueItem): boolean {
  return isCheckpoint(item) && !item.context;
}

/** Is this queue item the practice problems of a lesson under way (PQ1), not a lesson to build? */
export function isPractice(item: QueueItem): boolean {
  return item.kind === "practice";
}

/** Is this queue item a lesson under way being written the other way (FX6)? */
export function isRewrite(item: QueueItem): boolean {
  return item.kind === "rewrite";
}

/** A number in two digits: 5 is "05". */
function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}

/** How long something took, as a clock (QD1): "0:05", "1:42", "1:02:05" past an hour. Never negative. */
export function durationText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${twoDigits(seconds % 60)}`;
  return `${Math.floor(minutes / 60)}:${twoDigits(minutes % 60)}:${twoDigits(seconds % 60)}`;
}

/**
 * What the queue says about how long an item's build has run or took (QD1): the running time while it is being
 * built (`now` is the page's clock), "Built in…" or "Made in…" once it is ready, "Failed after…" if it failed.
 * Null when there is no build to time: it waits its turn, or its times aren't known.
 */
export function buildTimeText(item: QueueItem, now: number): string | null {
  if (!item.startedAt) return null;
  const started = Date.parse(item.startedAt);
  if (Number.isNaN(started)) return null;
  if (item.state === "building") return durationText(now - started);
  if (!item.endedAt) return null;
  const ended = Date.parse(item.endedAt);
  if (Number.isNaN(ended)) return null;
  const took = durationText(ended - started);
  if (item.state === "failed") return `Failed after ${took}`;
  if (item.state !== "ready") return null;
  if (isPractice(item) || isCheckpoint(item) || isWorksheet(item)) return `Made in ${took}`;
  return `Built in ${took}`;
}

/** How many items are built before this one: the one being built, and those waiting ahead of it. None once it is being built. */
export function aheadOf(view: LessonQueueView, item: QueueItem): number {
  if (item.state !== "waiting") return 0;
  const at = view.items.findIndex((i) => i.id === item.id);
  const building = view.items.filter((i) => i.state === "building").length;
  const waitingBefore = view.items.slice(0, at).filter((i) => i.state === "waiting").length;
  return building + waitingBefore;
}

/** A queue item with what the line about it needs (QD1): how many are built before it, and whether the queue is paused. */
export interface ItemProgress {
  item: QueueItem;
  ahead: number;
  held: boolean;
}

export function itemProgress(view: LessonQueueView, item: QueueItem): ItemProgress {
  return { item, ahead: aheadOf(view, item), held: view.held };
}

/** What the button that opens a ready item says, whatever it is (a lesson is then started on its own page). */
export const OPEN_LABEL = "Open";

/** What can be done with a queue item, by where it stands. The same for a lesson, practice problems and a roadmap. */
export interface ItemActions {
  /** Ready: it can be opened. */
  open: boolean;
  /** Failed: it can be tried again (the button shows what that takes). */
  retry: boolean;
  /** Waiting: it can be moved sooner or later. */
  move: boolean;
  /** The word for taking it out of the queue: cancelled while it waits or is built, removed once that is over. */
  takeOut: "Cancel" | "Remove";
}

export function itemActions(item: QueueItem): ItemActions {
  const underWay = item.state === "waiting" || item.state === "building";
  let takeOut: ItemActions["takeOut"] = "Remove";
  if (underWay) takeOut = "Cancel";
  return { open: item.state === "ready", retry: item.state === "failed", move: item.state === "waiting", takeOut };
}

/**
 * Can a waiting item be moved that way (-1: sooner, 1: later)? Only when another item waits on that side: it
 * changes places with the nearest one. What is being built, is ready or has failed has no turn to give up.
 */
export function canMove(view: LessonQueueView, item: QueueItem, by: -1 | 1): boolean {
  if (item.state !== "waiting") return false;
  const at = view.items.findIndex((i) => i.id === item.id);
  let side = view.items.slice(at + 1);
  if (by === -1) side = view.items.slice(0, at);
  return side.some((i) => i.state === "waiting");
}

/** Whom an item is for, after "for": the learner's name, or "you" when the queue has no name for them. */
export function forWhom(item: QueueItem): string {
  return item.learnerName ?? "you";
}

/** Beside a ready item of a learner who isn't the one shown: it is opened once that learner is shown. */
export function showToOpen(item: QueueItem): string {
  return `Show ${item.learnerName ?? "that learner"} to ${OPEN_LABEL.toLowerCase()} it.`;
}

/** What the page that waits for an item is waiting for: a lesson, a lesson's practice problems, a roadmap, a checkpoint or the starting-point check. */
export type WaitedFor = NonNullable<QueueItem["kind"]> | "diagnostic";

/** Under the panel of the page that waits for an item: it goes on in the background, and opens by itself here. */
export function waitHint(kind: WaitedFor): string {
  const goesOn = "This runs in the background. You can go on to anything else: the note at the bottom of the window follows you and says when";
  if (kind === "practice") return `${goesOn} they’re ready. Stay here, and the problems open by themselves.`;
  if (kind === "plan") return `${goesOn} it’s ready. Stay here, and the draft opens by itself.`;
  if (kind === "checkpoint") return `${goesOn} it’s ready. Stay here, and the checkpoint opens by itself.`;
  if (kind === "diagnostic") return `${goesOn} it’s ready. Stay here, and the check opens by itself.`;
  return `${goesOn} it’s ready. Stay here, and the lesson opens by itself.`;
}

/** What the page says while it takes a ready item: it opens without a click. */
export function openingText(kind: WaitedFor): string {
  if (kind === "practice") return "Opening your practice problems";
  if (kind === "plan") return "Opening your draft";
  if (kind === "checkpoint") return "Opening your checkpoint";
  if (kind === "diagnostic") return "Opening your starting-point check";
  return "Opening your lesson";
}

/** What the button says that puts back an item taken out of the queue before it was ready, whatever it is. */
export const PUT_BACK_LABEL = "Put back in the queue";

/**
 * What the page that waited for an item says once it was taken out of the queue before it was ready. (A roadmap
 * has no such page: its goal's page is back to "Build my roadmap".)
 */
export function takenOutText(kind: "lesson" | "practice" | "checkpoint" | "diagnostic"): { title: string; why: string } {
  if (kind === "diagnostic") return { title: "Your starting-point check isn’t being made", why: "It was taken out of the queue before it was ready." };
  if (kind === "checkpoint") return { title: "Your checkpoint isn’t being made", why: "It was taken out of the queue before it was ready." };
  if (kind === "practice") return { title: "Your practice problems aren’t being made", why: "They were taken out of the queue before they were ready." };
  return { title: "Your lesson isn’t being built", why: "It was taken out of the queue before it was ready." };
}

/** What a checkpoint's build is doing, from the progress its item holds as JSON: which concept the questions are being written on. */
export function checkpointStageText(stage: string | null): string {
  try {
    const p = JSON.parse(stage ?? "null") as { concept?: string; done?: number; total?: number } | null;
    if (p?.concept && typeof p.done === "number" && typeof p.total === "number") return `Writing questions on ${p.concept} (${p.done + 1} of ${p.total})`;
  } catch {
    // (Not progress: say what it is doing in general.)
  }
  return "Choosing what to ask";
}

/** The queue's item for a milestone's checkpoint (CQ1), or with no milestone for the starting-point check (PQ2), if it has one. */
export function checkpointItem(items: readonly QueueItem[], goalSlug: string, milestoneId: string | null): QueueItem | null {
  return items.find((item) => isCheckpoint(item) && item.goalSlug === goalSlug && (item.context ?? null) === milestoneId) ?? null;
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

/**
 * What a queue item is called, by what it is and where it stands: the same words in the toast, on the Queue page
 * and on the page that waits for it.
 */
export function queueTitle(item: QueueItem): string {
  if (isPlan(item)) {
    if (item.state === "building") return "Building your roadmap";
    if (item.state === "ready") return "Your roadmap is ready";
    if (item.state === "failed") return "Your roadmap couldn't be built";
    return "Roadmap queued";
  }
  if (isWorksheet(item)) {
    if (item.state === "building") return "Making your worksheet";
    if (item.state === "ready") return "Your worksheet is ready";
    if (item.state === "failed") return "Your worksheet couldn’t be made";
    return "Worksheet queued";
  }
  if (isCheckpoint(item)) {
    const check = isStartingPoint(item) ? "starting-point check" : "checkpoint";
    if (item.state === "building") return `Making your ${check}`;
    if (item.state === "ready") return `Your ${check} is ready`;
    if (item.state === "failed") return `Your ${check} couldn’t be made`;
    return isStartingPoint(item) ? "Starting-point check queued" : "Checkpoint queued";
  }
  if (isPractice(item)) {
    if (item.state === "building") return "Making your practice problems";
    if (item.state === "ready") return "Your practice problems are ready";
    if (item.state === "failed") return "Your practice problems couldn't be made";
    return "Practice problems queued";
  }
  if (isRewrite(item)) {
    const guided = item.context === "guided";
    if (item.state === "building") return guided ? "Setting up your lesson around its reading" : "Writing your lesson";
    if (item.state === "ready") return guided ? "Your lesson around its reading is ready" : "Your written lesson is ready";
    if (item.state === "failed") return "Your lesson couldn't be written";
    return "Lesson to write queued";
  }
  if (item.state === "building") return "Building your lesson";
  if (item.state === "ready") return "Your lesson is ready";
  if (item.state === "failed") return "Your lesson couldn't be built";
  return "Lesson queued";
}
