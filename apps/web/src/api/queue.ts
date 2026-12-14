import { call, sendAs } from "./http.ts";

// ---------- the lesson queue (QU1) ----------

export interface QueueItem {
  id: string;
  /**
   * A lesson to build (also when left out), the practice problems of the lesson under way in `sessionId` (PQ1), or
   * the goal's roadmap (QP1: it is about no concept, and `context` is what the learner asked to change).
   */
  kind?: "lesson" | "practice" | "plan";
  sessionId?: string | null;
  goalSlug: string;
  goalStatement: string;
  learnerId: string;
  learnerName: string | null;
  /** Null for a roadmap. */
  conceptId: string | null;
  conceptTitle: string | null;
  context: string | null;
  state: "waiting" | "building" | "ready" | "failed";
  /** While building: what it is doing (planning, lesson, practice); for a roadmap, the planner's progress as JSON. */
  stage: string | null;
  /** Why it failed. */
  message: string | null;
  /** When it was put in the queue. */
  createdAt?: string;
  /** When the build under way, or the last one, started (QD1); none while it waits its turn. */
  startedAt?: string | null;
  /** When that build ended, ready or failed (QD1). */
  endedAt?: string | null;
  /** A lesson built again (QL1), in place of the lesson there is on its concept: that one goes when this is opened. */
  rebuild?: boolean;
}
export interface LessonQueueView {
  items: QueueItem[];
  /** Paused while models are being changed. */
  held: boolean;
}
export const getLessonQueue = () => call<LessonQueueView>("/api/lesson-queue");
export const queueLesson = (goal: string, conceptId: string, context: string | null = null) => sendAs<LessonQueueView>("POST", "/api/lesson-queue", { goal, conceptId, context });
/**
 * Have a lesson built to study now ("Start lesson", "Study": QS1): it goes ahead of everything that is waiting.
 * `item`: the lesson in the queue (the one already there, when it was asked for before).
 */
export const queueLessonFirst = (goal: string, conceptId: string, context: string | null) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue", { goal, conceptId, context, front: true });
/**
 * "Build it again" (QL1): a new lesson on the concept, built first, in place of the one there is (ready, under way
 * or set aside). That one stays until the new one is opened. `context`: what the new one is to focus on (QF1).
 */
export const rebuildLesson = (goal: string, conceptId: string, context: string | null) => sendAs<LessonQueueView>("POST", "/api/lesson-queue", { goal, conceptId, context, front: true, rebuild: true });
/** Have the practice problems of a lesson under way made, through the queue (PQ1). */
export const queuePractice = (sessionId: string) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/practice", { sessionId });
/** Have a goal's roadmap built through the queue (QP1). `feedback`: what to change in the draft there is. */
export const queuePlan = (goal: string, feedback: string | null = null) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/plan", { goal, feedback });
export const unqueueLesson = (id: string) => sendAs<LessonQueueView>("DELETE", `/api/lesson-queue/${encodeURIComponent(id)}`, {});
export const retryQueuedLesson = (id: string) => sendAs<LessonQueueView>("POST", `/api/lesson-queue/${encodeURIComponent(id)}/retry`, {});
export const moveQueuedLesson = (id: string, by: -1 | 1) => sendAs<LessonQueueView>("POST", `/api/lesson-queue/${encodeURIComponent(id)}/move`, { by });
/** Hold the queue while models are changed (said again every 20 s while it lasts), or let it go. */
export const holdLessonQueue = (held: boolean) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/hold", { held });
/** Something being created with the models now: changing them cancels it (D107). */
export interface InProgressItem {
  kind: "roadmap" | "lesson" | "queued";
  what: string;
}
export const getInProgress = () => call<{ items: InProgressItem[] }>("/api/in-progress").then((r) => r.items);
