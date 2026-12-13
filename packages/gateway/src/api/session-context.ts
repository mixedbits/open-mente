import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../config.ts";
import { ModelCallError } from "../models/runtime.ts";
import type { Blueprint } from "../session/blueprint.ts";
import type { SessionAssets, SessionPreparer } from "../session/prepare.ts";
import type { LessonQueue } from "../session/queue.ts";
import type { SessionScheduler } from "../session/scheduler.ts";
import type { TeachGap } from "../session/teachback.ts";
import type { Transcript } from "../standing/transcript.ts";
import { StateError, type Goal, type SessionRow, type Store } from "../state/store.ts";
import { HttpError } from "./http.ts";
import type { PracticeDeps } from "./practice.ts";
import { friendlyModelError } from "./setup.ts";

export interface SessionDeps extends PracticeDeps {
  /** Notes what each finished session showed about the learner (K4). */
  transcript?: Transcript;
  preparer?: SessionPreparer;
  scheduler?: SessionScheduler;
  /** Lessons built one after another, whatever page is open (QU1). */
  lessonQueue?: LessonQueue;
}

/** What every lesson route works with: resolved once by `handleSession`, then passed to the route's function. */
export interface SessionContext {
  deps: SessionDeps;
  store: Store;
  preparer: SessionPreparer;
  home: string;
  req: IncomingMessage;
  res: ServerResponse;
}

/** The `/api/goals/:id/…` routes: the context, and the goal found. */
export interface GoalContext extends SessionContext {
  goal: Goal;
}

/** The routes of a lesson under way (`/api/sessions/:id/…`, after "start" and "step"). */
export interface LessonContext extends SessionContext {
  /** The lesson as it was when the request arrived. A route reads it again after a slow call: another request may have written meanwhile. */
  session: SessionRow;
  goal: Goal;
  config: Config;
  /** What the model calls take: the streamer and the configuration. */
  llm: { streamer: SessionDeps["streamer"]; config: Config };
  /** The lesson's assets and blueprint, as they were when the request arrived. */
  assets: SessionAssets;
  bp: Blueprint;
}

export interface CheckResult {
  index: number;
  answer: string;
  score: number;
  feedback: string;
  misconception: string | null;
  /** Who graded it, so a second opinion can ask someone else. */
  model?: string | null;
  /** Submitted again after seeing the rubric. For a lesson's own question the latest answer is the one that counts (D92); it gets no second opinion. */
  resubmitted?: boolean;
  /** A second opinion (one per check): it already replaced `score` and `feedback`. */
  appeal?: { reason: string | null; originalScore: number; originalFeedback: string; model: string | null } | null;
}

/** One teach-back attempt (F1): the explanation, the student's questions, the answers, and the grade once given. */
export interface TeachAttempt {
  explanation: string;
  questions: string[];
  answers?: string[];
  result?: { score: number; feedback: string; gaps: TeachGap[]; misconception: string | null; /** Terms used without explaining (F3). */ jargon?: string[]; model: string | null; /** The session's first graded attempt: the one that counts as evidence. */ counted: boolean };
  /** A second opinion on the counted attempt (one): it already replaced the score and feedback. */
  appeal?: { originalScore: number; model: string | null } | null;
}

/** The simplify pass (F3): at most three sentences, and an analogy. Practice only. */
export interface TeachSimplify {
  short: string;
  analogy: string;
  score: number;
  feedback: string;
}

export const assetsOf = (s: SessionRow) => (s.assets ?? { lesson: null, itemIds: [], models: {}, rejectedPractice: 0 }) as SessionAssets;
export const checksOf = (s: SessionRow) => ((s.progress.checks as CheckResult[] | undefined) ?? []);
export const teachOf = (s: SessionRow) => ((s.progress.teach as TeachAttempt[] | undefined) ?? []);

/** For a `catch`: a state error becomes a 404 (not found) or a 409 (anything else); any other error is thrown as it is. */
export function toHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
  throw err;
}

/** What went wrong, in words for the learner: a failed model call names the provider it was sent to. */
export function errorMessage(err: unknown): string {
  if (err instanceof ModelCallError) return friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model");
  return (err as Error).message;
}

/** For a `catch` around a grading call: any failure becomes a 502 with words for the learner. */
export function graderError(err: unknown): never {
  throw new HttpError(502, "grader", errorMessage(err));
}
