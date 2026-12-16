import { call } from "./http.ts";
import type { NextStep } from "./goals.ts";

// ---------- a milestone's report card (GI6) ----------

export interface ConceptReport {
  id: string;
  title: string;
  level: "proficient" | "mastered" | null;
  /** The score at the pass, 0 to 1; null with no graded work then. */
  score: number | null;
  /** What was left to the next level then (GI2), with its dates. */
  next: NextStep | null;
  /** Placed out of by the starting-point check, with no work on it since. */
  placed: boolean;
  objectives: { text: string; shown: boolean }[];
  mixUpsFixed: string[];
  mixUpsOpen: string[];
  slips: number;
  lessons: number;
  practice: number;
  /** Time in its lessons, an estimate. */
  minutes: number;
}

export interface ReportCard {
  milestoneTitle: string;
  goalStatement: string;
  learnerName: string | null;
  passedAt: string;
  passedBy: "checkpoint" | "placement";
  checkpoint: { score: number; concepts: { title: string; score: number }[]; missed: { concept: string; question: string }[] } | null;
  concepts: ConceptReport[];
}

export interface StoredReportCard {
  milestoneId: string;
  /** False once a roadmap change undid the pass the card is about. */
  current: boolean;
  card: ReportCard;
}

/** The goal's report cards: one for each pass of a milestone. No model is called. */
export const listReportCards = (slug: string) => call<{ cards: StoredReportCard[] }>(`/api/goals/${encodeURIComponent(slug)}/report-cards`).then((r) => r.cards);
