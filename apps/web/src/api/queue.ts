import { call, sendAs } from "./http.ts";

// ---------- the lesson queue (QU1) ----------

export interface QueueItem {
  id: string;
  /** A lesson to build (also when left out), or the practice problems of the lesson under way in `sessionId` (PQ1). */
  kind?: "lesson" | "practice";
  sessionId?: string | null;
  goalSlug: string;
  goalStatement: string;
  learnerId: string;
  learnerName: string | null;
  conceptId: string;
  conceptTitle: string;
  context: string | null;
  state: "waiting" | "building" | "ready" | "failed";
  /** While building: what it is doing (planning, lesson, practice). */
  stage: string | null;
  /** Why it failed. */
  message: string | null;
  /** When it was put in the queue. */
  createdAt?: string;
}
export interface LessonQueueView {
  items: QueueItem[];
  /** Paused while models are being changed. */
  held: boolean;
}
export const getLessonQueue = () => call<LessonQueueView>("/api/lesson-queue");
export const queueLesson = (goal: string, conceptId: string, context: string | null = null) => sendAs<LessonQueueView>("POST", "/api/lesson-queue", { goal, conceptId, context });
/** Have the practice problems of a lesson under way made, through the queue (PQ1). */
export const queuePractice = (sessionId: string) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/practice", { sessionId });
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
