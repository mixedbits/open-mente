import { call, readEvents, sendAs } from "./http.ts";
import type { PromptChoice } from "./prompts.ts";

// ---------- the lesson queue (QU1) ----------

export interface QueueItem {
  id: string;
  /**
   * A lesson to build (also when left out), the practice problems of the lesson under way in `sessionId` (PQ1), or
   * the goal's roadmap (QP1: it is about no concept, and `context` is what the learner asked to change), or a
   * check: a milestone's checkpoint (CQ1: about no concept either; `context` is the milestone's id) or the
   * starting-point check (PQ2: `context` is null), or a worksheet (WQ1: `context` is what was asked for, as JSON),
   * or the lesson in `sessionId` written the other way (FX6: `context` is the way).
   */
  kind?: "lesson" | "practice" | "plan" | "checkpoint" | "worksheet" | "rewrite";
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
  /** The page's own: its readings are being downloaded before it is queued (GU4), and what is being done. */
  fetching?: string;
  /** When it was put in the queue. */
  createdAt?: string;
  /** When the build under way, or the last one, started (QD1); none while it waits its turn. */
  startedAt?: string | null;
  /** When that build ended, ready or failed (QD1). */
  endedAt?: string | null;
  /** A lesson built again (QL1), in place of the lesson there is on its concept: that one goes when this is opened. */
  rebuild?: boolean;
  /** A checkpoint's milestone, by its title (CQ1). */
  milestoneTitle?: string | null;
  /** The checkpoint a ready checkpoint item made (CQ1). */
  assessmentId?: string | null;
  /** The worksheet a ready worksheet item made (WQ1). Its `context` is what was asked for, as JSON. */
  worksheetId?: string | null;
  /** Built again with a chosen prompt (PX3): "same" as last time, or "edited"; null when built fresh. */
  promptHow?: "same" | "edited" | null;
  /** The worksheet or the check this one makes again (PX4): **Make it again**, **Make a different one**. */
  againOf?: string | null;
}
export interface LessonQueueView {
  items: QueueItem[];
  /** Paused while models are being changed. */
  held: boolean;
  /** The goals a tutor's turn is under way in (JB1), when the queue was read on its own: the sidebar marks them. */
  turns?: TutorAtWork[];
}
/** A goal whose tutor is at work (JB1): changing its copy or a lesson, or answering. */
export interface TutorAtWork {
  goal: string;
  changing: boolean;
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
 * `prompt` (PX3): the writer's prompt chosen; left out, a fresh one.
 */
export const rebuildLesson = (goal: string, conceptId: string, context: string | null, prompt?: PromptChoice) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue", { goal, conceptId, context, front: true, rebuild: true, ...(prompt ? { prompt } : {}) });
/** Have the practice problems of a lesson under way made, through the queue (PQ1). */
export const queuePractice = (sessionId: string) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/practice", { sessionId });
/** Have a lesson written the other way (guided by its reading, or for the learner), through the queue (FX6). */
export const queueRewrite = (sessionId: string, mode: "guided" | "written") => sendAs<LessonQueueView>("POST", "/api/lesson-queue/rewrite", { sessionId, mode });
/**
 * Have a goal's roadmap built through the queue (QP1). `feedback`: what to change in the draft there is. `prompt`
 * (PX3): the planner's prompt chosen; left out, a fresh one.
 */
export const queuePlan = (goal: string, feedback: string | null = null, prompt?: PromptChoice) =>
  sendAs<LessonQueueView>("POST", "/api/lesson-queue/plan", { goal, feedback, ...(prompt ? { prompt } : {}) });
/**
 * Have a milestone's checkpoint made through the queue (CQ1), or with no milestone the starting-point check (PQ2).
 * `pledge`: "I'll answer on my own", where one is needed.
 */
export const queueCheckpoint = (goal: string, milestoneId: string | null, pledge: boolean) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue/checkpoint", { goal, milestoneId, pledge });
/** Have a worksheet made through the queue (WQ1): its concepts, how many problems, a title and how they are worded. */
export const queueWorksheet = (goal: string, request: { conceptIds: string[]; count: number; title: string | null; wording: string | null }) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue/worksheet", { goal, ...request });
/** **Make it again** (PX4): a worksheet's request made again, as a new worksheet, with the prompt chosen; the old one stays. */
export const worksheetAgain = (worksheet: string, prompt?: PromptChoice) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue/worksheet/again", { worksheet, ...(prompt ? { prompt } : {}) });
/** **Make a different one** (PX4): a check not started yet made again, fresh or the same as last time; it replaces the open one. */
export const checkpointAgain = (assessment: string, prompt?: PromptChoice) =>
  sendAs<LessonQueueView & { item: QueueItem }>("POST", "/api/lesson-queue/checkpoint/again", { assessment, ...(prompt ? { prompt } : {}) });
export const unqueueLesson = (id: string) => sendAs<LessonQueueView>("DELETE", `/api/lesson-queue/${encodeURIComponent(id)}`, {});
export const retryQueuedLesson = (id: string) => sendAs<LessonQueueView>("POST", `/api/lesson-queue/${encodeURIComponent(id)}/retry`, {});
export const moveQueuedLesson = (id: string, by: -1 | 1) => sendAs<LessonQueueView>("POST", `/api/lesson-queue/${encodeURIComponent(id)}/move`, { by });
/** Hold the queue while models are changed (said again every 20 s while it lasts), or let it go. */
export const holdLessonQueue = (held: boolean) => sendAs<LessonQueueView>("POST", "/api/lesson-queue/hold", { held });
/** Something being created with the models now: changing them cancels it (D107). */
export interface InProgressItem {
  kind: "roadmap" | "lesson" | "queued" | "checkpoint" | "worksheet";
  what: string;
}
export const getInProgress = () => call<{ items: InProgressItem[] }>("/api/in-progress").then((r) => r.items);

// ---------- what a queue item's model calls write (QO1), for debugging ----------

/** What a model call was sent (QO3): the system prompt and each message (an image as "[image]"). */
export interface OutputPrompt {
  system: string;
  messages: { role: string; text: string }[];
}
/** One model call of an item's build, as the gateway keeps it. */
export interface OutputCall {
  id: number;
  /** What the call is for ("lesson", "checks", "plan"…), when it was said. */
  purpose: string | null;
  /** provider/model */
  model: string;
  startedAt: string;
  prompt: OutputPrompt;
  /** What the model wrote while thinking, when it is sent as text. */
  thinking: string;
  text: string;
  state: "writing" | "done" | "failed" | "cancelled";
  message: string | null;
}
/** What is kept of an item's build. `trimmed`: earlier text was let go of. `ended`: the build is over. */
export interface OutputRecord {
  calls: OutputCall[];
  trimmed: boolean;
  ended: boolean;
}

/** Follow a queue item's model output: everything kept so far, then each piece as it is written, until its build ends. */
export async function followQueueOutput(id: string, onEvent: (name: string, data: unknown) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(`/api/lesson-queue/${encodeURIComponent(id)}/output`, { signal });
  await readEvents(res, onEvent);
}
