import { ApiError, call, readEvents, type OnDelta, send } from "./http.ts";
import type { ArtworkLabel } from "./art.ts";
import type { ConceptView, NextStep } from "./goals.ts";
import type { PromptChoice } from "./prompts.ts";
import type { Band } from "./session.ts";
import type { Estimate } from "./usage.ts";

// ---------- practice (math pack) ----------

export interface PracticeItem {
  id: string;
  pack?: string;
  type: "numeric" | "expression" | "code" | "quantity" | "choice" | "equation" | "short" | "chronology" | "essay" | "revise" | "identify" | "analysis" | "task" | "figure";
  prompt: string;
  hints: string[];
  difficulty: number;
  variables?: string[];
  starter?: string;
  options?: string[];
  reactants?: string[];
  products?: string[];
  /** Chronology: events in the order shown (shuffled). */
  events?: string[];
  /** Skill task: paste the work itself, or report what you did and how it went. */
  submit?: "work" | "report";
  /** Original work for the Researcher rung: a longer submission. */
  original?: boolean;
  /** Visual art: the artwork's image (served by the gateway) and its credit line. */
  image?: string;
  credit?: string;
  medium?: string | null;
  /** Analysis: shown with the question. Identify: revealed after an attempt. */
  artwork?: ArtworkLabel | null;
  /** Writing: the brief's word range, or the passage to revise. */
  minWords?: number;
  maxWords?: number;
  passage?: string;
  /** Revealed after an attempt. */
  correctIndex?: number;
  coefficients?: number[] | null;
  rubric?: string[];
  /** Chronology, revealed after an attempt: the events in order with their years. */
  timeline?: { text: string; year: string }[];
  attempts: {
    kind: "answer" | "reveal";
    response: string | null;
    /** The steps written above the answer (PW1). */
    working?: string | null;
    correct: boolean;
    score: number;
    feedback: string | null;
    model: string | null;
    ts: string;
    /** A second opinion; its score is already the attempt's score. */
    appeal: { reason: string | null; originalScore: number; feedback: string; model: string | null; ts: string } | null;
  }[];
  /** Model-graded: you can ask for a second opinion. */
  appealable?: boolean;
  /** Part of an open assessment: no hints or solutions, no grade until it's finished; one answer in a standing exam, changeable until finished in a check (CQ2). */
  exam?: boolean;
  /** Part of a standing exam not yet scored: a number, formula or quantity goes on the answer line, checked by code. */
  standingExam?: boolean;
  firstScore: number | null;
  /** The record of the batch of practice problems it was made in (PX2); null when none was kept. */
  recordId?: number | null;
  solution?: string;
  answer?: string;
}

/** An answer as part of a concept's score (GI1): what it was, its grade, and its share of the estimate. */
export interface CountedAnswer {
  ts: string;
  kind: string;
  score: number;
  grader: "deterministic" | "llm" | "self";
  artifactRef: string | null;
  /** What the answer was to (a check question's wording), or how it was given ("teach-back", "marked by hand"). */
  note: string | null;
  /** How much of the estimate it carries, 0..1. */
  share: number;
}

/** A concept's score over time and the moments its level changed (GI5). */
export interface ConceptHistory {
  /** The latest moments, oldest first: the score and level just after, and the graded answers given then. */
  points: { ts: string; estimate: number | null; level: "proficient" | "mastered" | null; scores: number[] }[];
  /** Every change of level, oldest first. */
  changes: { ts: string; from: "proficient" | "mastered" | null; to: "proficient" | "mastered" | null }[];
}

/** What a concept's score is made of (GI1). */
export interface ScoreWorking {
  estimate: number | null;
  /** The newest answers, newest first. */
  answers: CountedAnswer[];
  /** The older answers not listed: how many, and what they carry together. */
  rest: { count: number; share: number };
  /** The last time work was recorded: the estimate before and after it. */
  lastMove: { ts: string; before: number | null; after: number } | null;
}

export interface PracticeState {
  goal: { slug: string; statement: string; mode: string };
  /** The age band of the goal's grade (PW1: the youngest get no formula box). */
  band?: Band | null;
  concept: ConceptView & { masteryCriteria: string; pack: string };
  supported: boolean;
  items: PracticeItem[];
  /** Recent graded scores for the concept, oldest first: a skill's rubric trend. */
  trend?: { score: number; kind: string; ts: string }[];
  /** What the concept's score is made of (GI1). */
  working?: ScoreWorking;
  /** Its score over time, with the moments its level changed (GI5). */
  history?: ConceptHistory;
  /** What is left to its next level (GI2). */
  nextStep?: NextStep | null;
  /** Slips in the steps in its latest lessons, apart from its mix-ups (GI4). */
  slips?: string[];
  /** The check of the latest lesson on it whose questions name its objectives, with what was answered (GI3). */
  lastCheck?: { at: string | null; objectives: string[]; questions: { objective?: string; extra?: boolean }[]; checks: { index: number; score: number }[] } | null;
  /** What "5 more problems" would take with the drill model; null when it couldn't be worked out quickly. */
  estimate?: Estimate | null;
}

export type PracticeProgress =
  | { stage: "generating"; round: number }
  | { stage: "verifying"; checked: number; total: number }
  | { stage: "rejected"; reason: string };

export interface AttemptResult {
  correct: boolean;
  score: number;
  grader?: "deterministic" | "llm";
  feedback: string;
  failures?: { test: string; error: string }[];
  model?: string;
  counted: boolean;
  item: PracticeItem;
}

export interface AppealResult {
  correct: boolean;
  score: number;
  feedback: string;
  model?: string;
  originalScore: number;
  /** False when only one model is connected, so the same model graded it again from scratch. */
  differentModel: boolean;
  item: PracticeItem;
}

export const getPractice = (conceptId: string) => call<PracticeState>(`/api/concepts/${encodeURIComponent(conceptId)}/practice`);
/** `working`: the steps above the answer in math and science (PW1), kept with it; only `response` is checked. */
/** `worked`: the response is the steps and the answer in one box, graded by a model as a check-in problem is (PW2). */
export const attempt = (itemId: string, response: string, working?: string, worked = false) =>
  send<AttemptResult>("POST", `/api/items/${encodeURIComponent(itemId)}/attempt`, { response, ...(working?.trim() ? { working } : {}), ...(worked ? { worked: true } : {}) });
export const reveal = (itemId: string) => send<AttemptResult>("POST", `/api/items/${encodeURIComponent(itemId)}/reveal`, {});
/** "This grade looks wrong": another model grades the latest answer again. */
export const appeal = (itemId: string, reason: string | null) => send<AppealResult>("POST", `/api/items/${encodeURIComponent(itemId)}/appeal`, { reason });

export async function generatePractice(
  conceptId: string,
  /** `prompt` (PX4): the writer's prompt chosen for "5 more problems"; left out, a fresh one. */
  opts: { count: number; difficulty: number; prompt?: PromptChoice },
  onEvent: (e: { type: "progress"; progress: PracticeProgress } | { type: "done"; items: PracticeItem[]; rejected: number } | { type: "error"; message: string }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/concepts/${encodeURIComponent(conceptId)}/practice`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(opts),
    ...(signal ? { signal } : {}),
  });
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", progress: data as PracticeProgress });
    else if (name === "done") onEvent({ type: "done", ...(data as { items: PracticeItem[]; rejected: number }) });
    else if (name === "error") onEvent({ type: "error", message: (data as { message: string }).message });
  });
}

/** Ask the tutor beside practice, outside a lesson (PT2): streamed; the conversation is the page's. `signal` stops it (the page was left). */
export async function askPracticeTutor(
  slug: string,
  body: { question: string; quote: string | null; problem: boolean; conceptId: string | null; history: { role: "user" | "assistant"; text: string }[]; /** Asked beside an open check (CT1). */ assessmentId?: string | null },
  onDelta: OnDelta,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/goals/${encodeURIComponent(slug)}/practice/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(signal ? { signal } : {}),
    body: JSON.stringify({ question: body.question, ...(body.quote ? { quote: body.quote, ...(body.problem ? { about: "problem" } : {}) } : {}), ...(body.conceptId ? { conceptId: body.conceptId } : {}), ...(body.assessmentId ? { assessmentId: body.assessmentId } : {}), history: body.history }),
  });
  if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `The tutor couldn't answer (${res.status}).`);
  let error: string | null = null;
  await readEvents(res, (name, data) => {
    if (name === "delta") onDelta((data as { text: string }).text);
    else if (name === "replace") onDelta((data as { text: string }).text, true);
    else if (name === "error") error = (data as { message: string }).message;
  });
  if (error) throw new ApiError(error);
}
