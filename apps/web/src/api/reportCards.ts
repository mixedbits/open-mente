import { call, send } from "./http.ts";
import type { NextStep } from "./goals.ts";
import type { ConceptHistory } from "./practice.ts";

// ---------- a milestone's report card (GI6) ----------

export interface ConceptReport {
  id: string;
  title: string;
  level: "proficient" | "mastered" | null;
  /** The score at the pass, 0 to 1; null with no evidence then. */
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
  /** Its score over time and the moments its level changed, up to the pass (GI5). */
  history: ConceptHistory;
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
/** Build the current card again under today's grading, from the work recorded by its pass. No model is called. */
export const recalibrateReportCard = (slug: string, stored: StoredReportCard) =>
  send<{ card: StoredReportCard }>("POST", `/api/goals/${encodeURIComponent(slug)}/report-cards/${encodeURIComponent(stored.milestoneId)}/recalibrate`, { passedAt: stored.card.passedAt }).then((r) => r.card);
export const listReportCards = (slug: string) => call<{ cards: StoredReportCard[] }>(`/api/goals/${encodeURIComponent(slug)}/report-cards`).then((r) => r.cards);

/** A part of a report card as it goes on paper (GI6b): its text as the card words it on screen. */
export type PrintBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string; muted?: boolean }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

/** The card as a PDF, laid out as worksheets are: saved in the goal's folder, and that folder shown. No model is called. */
export const saveReportCardPdf = (slug: string, stored: StoredReportCard, blocks: PrintBlock[]) =>
  send<{ file: string; folder: string; shown: boolean }>("POST", `/api/goals/${encodeURIComponent(slug)}/report-cards/${encodeURIComponent(stored.milestoneId)}/pdf`, { passedAt: stored.card.passedAt, blocks });
