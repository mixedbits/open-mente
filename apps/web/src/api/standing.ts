import { call, readEvents, send } from "./http.ts";
import type { Goal } from "./goals.ts";
import type { PracticeItem } from "./practice.ts";
import type { PromptChoice } from "./prompts.ts";
import type { Estimate, UsageTotals } from "./usage.ts";

// ---------- standing (K1) ----------

export interface StandingEntry {
  id: number;
  text: string;
  concepts: { id: string; title: string; goalSlug: string; mastered: boolean; coverage: "full" | "part" }[];
  /** Computed by the gateway from coverage and mastery. */
  mastered: boolean;
}
export interface StandingRung {
  rung: number;
  name: string;
  capability: string;
  entries: StandingEntry[];
  masteredCount: number;
  met: boolean;
}
export interface StandingOf {
  provisional: number;
  held: number;
  examined: number | null;
  rusty: boolean;
  next: { rung: number; name: string; entriesLeft: number } | null;
  /** In kindergarten to grade 8: a rung met above the one held, with one in between not met yet. */
  ahead: string | null;
  /** The level your ladder starts at, when its topics aren't written yet. */
  unwritten: string | null;
}
export interface StandingSubfield {
  id: string;
  name: string;
  ladder: { id: string; name: string };
  conceptCount: number;
  rungs: StandingRung[] | null;
  standing: StandingOf | null;
}
export interface FeatureUsage {
  total: UsageTotals;
  byFeature: Record<string, UsageTotals>;
}
export interface StandingDiversity {
  kinds: { kind: string; label: string; count: number }[];
  /** Studied from one kind only. */
  single: boolean;
}
export interface StandingGap {
  rung: number;
  rungName: string;
  entries: { text: string; rungName: string; inGoals: boolean }[];
  needed: number;
}
export type ExamReady = { rung: number; name: string; originalWork: boolean } | { rung: null; reason: string };
export interface StandingExamView {
  id: string;
  subfieldId: string;
  kind: "exam" | "original_work";
  rung: number;
  rungName: string;
  subfieldName: string;
  status: "preparing" | "open" | "grading" | "done" | "abandoned";
  minutes: number;
  openedAt: string | null;
  deadline: string | null;
  result: { concepts: { conceptId: string; title: string; score: number; answered: boolean }[]; passed: boolean; confirmed?: boolean; late: number; secondOpinions: number } | null;
  score: number | null;
  createdAt: string;
  finishedAt: string | null;
  items: PracticeItem[];
}
/** A mix-up that comes back across concepts (GI4): one wording for it, and every concept it is open on. */
export interface MixUpGroup {
  description: string;
  concepts: { id: string; title: string; goal: string; goalSlug: string; description: string }[];
}

/** The setting up of subjects, as it goes. */
export interface SetUpState {
  running: boolean;
  error: string | null;
  /** Null while yours waits. A subject, or (no id) the goal whose concepts are being placed in subjects. */
  now: { subfieldId: string | null; name: string; step: "placing" | "writing" | "matching" } | null;
  waiting: string[];
  done: number;
  total: number;
  /** Subjects whose last try failed, and why. */
  failed: Record<string, string>;
}

export interface StandingState {
  fields: { field: string; subfields: StandingSubfield[] }[];
  /** Open mix-ups that come back across concepts, grouped (GI4). */
  mixUps?: MixUpGroup[];
  /** Tokens and cost of the standing features so far. */
  usage: FeatureUsage;
  /** What the next actions would cost; null without a model. */
  estimates: { exam: Record<string, Estimate>; setUpAll: Estimate | null; setUp: Record<string, Estimate> } | null;
  /** Per subfield: what separates you from the next rung (absent at the top of a ladder). */
  gaps: Record<string, StandingGap>;
  /** Per subfield: the kinds of source you've studied it from (absent until you've studied something). */
  diversity: Record<string, StandingDiversity>;
  exams: {
    ready: Record<string, ExamReady>;
    latest: Record<string, Omit<StandingExamView, "items">>;
    calibration: { examined: number; passed: number };
  };
  pending: { untagged: number; noSyllabus: number; unmapped: number };
  /** The subjects that aren't set up: their topics aren't written down to your level, or some concepts aren't counted on them. */
  toSetUp: string[];
  prepare: SetUpState;
}
export const getStanding = () => call<StandingState>("/api/standing");
/**
 * Set up one subject, or all that aren't. Goes on whatever page is open. `prompt` (PX4): one subject's syllabus
 * prompt chosen; left out, a fresh one.
 */
export function setUpSubjects(subfieldId?: string, prompt?: PromptChoice) {
  if (!subfieldId) return call<StandingState>("/api/standing/prepare", {});
  return call<StandingState>("/api/standing/prepare", prompt ? { subfieldId, prompt } : { subfieldId });
}

export const getStandingExam = (id: string) => call<{ exam: StandingExamView }>(`/api/standing/exams/${id}`).then((r) => r.exam);
export const finishStandingExam = (id: string) => send<{ exam: StandingExamView }>("POST", `/api/standing/exams/${id}/finish`, {}).then((r) => r.exam);
export const abandonStandingExam = (id: string) => send<{ exam: StandingExamView }>("POST", `/api/standing/exams/${id}/abandon`, {}).then((r) => r.exam);

/** Write a standing exam's questions; progress arrives over SSE. Always pledged (closed-book). */
export async function createStandingExam(
  subfieldId: string,
  onEvent: (e: { type: "progress"; concept: string; done: number; total: number } | { type: "done"; exam: StandingExamView } | { type: "error"; message: string } | { type: "cancelled" }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/standing/exams", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subfieldId, pledge: true }), ...(signal ? { signal } : {}) });
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", ...(data as { concept: string; done: number; total: number }) });
    else if (name === "done") onEvent({ type: "done", exam: (data as { exam: StandingExamView }).exam });
    else if (name === "cancelled") onEvent({ type: "cancelled" });
    else if (name === "error") onEvent({ type: "error", message: (data as { message: string }).message });
  });
}

/** A goal for the next rung in a subfield, made from the gap (K5). You review its roadmap as usual. */
export const createNextRungGoal = (subfieldId: string) => send<{ goal: Goal }>("POST", "/api/standing/next-goal", { subfieldId }).then((r) => r.goal);
