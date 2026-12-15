/**
 * A grade that explains itself (grading insights track): what a concept's score is made of, read
 * from its evidence by the same rules that compute it (mastery.ts). Nothing here changes a score.
 */
import { computeMastery, weighEvidence, type LevelEvidence } from "./mastery.ts";

export interface InsightEvidence extends LevelEvidence {
  /** What the answer was to (a check question's wording), or how it was given ("teach-back", "marked by hand"). */
  note?: string | null;
}

/** An answer as part of the score: what it was, its grade, and its share of the estimate. */
export interface CountedAnswer {
  ts: string;
  kind: string;
  score: number;
  grader: LevelEvidence["grader"];
  artifactRef: string | null;
  note: string | null;
  /** How much of the estimate it carries, 0..1: recent graded work carries most (D92). */
  share: number;
}

export interface ScoreWorking {
  estimate: number | null;
  /** The newest answers, newest first, each with its share of the estimate. */
  answers: CountedAnswer[];
  /** The older answers not listed: how many, and what they carry together. */
  rest: { count: number; share: number };
  /** The last time work was recorded: the estimate before it and after it. */
  lastMove: { ts: string; before: number | null; after: number } | null;
}

/** How many answers are listed; the ones before are summed up. */
export const ANSWERS_SHOWN = 10;

const timeOf = (ts: string | Date): number => new Date(ts).getTime();

/** The answers a concept's score is made of, with how much each counts, and the answer that moved it last (GI1). */
export function scoreWorking(evidence: readonly InsightEvidence[], now: Date = new Date()): ScoreWorking {
  const estimate = computeMastery(evidence, now).estimate;
  const weighed = weighEvidence(evidence, now);
  const total = weighed.reduce((sum, e) => sum + e.counts, 0);
  const shareOf = (counts: number): number => (total > 0 ? counts / total : 0);
  const answers = weighed.slice(0, ANSWERS_SHOWN).map((e) => ({
    ts: new Date(e.at).toISOString(),
    kind: e.kind,
    score: e.score,
    grader: e.grader,
    artifactRef: e.artifactRef ?? null,
    note: e.note ?? null,
    share: shareOf(e.counts),
  }));
  const older = weighed.slice(ANSWERS_SHOWN);
  const rest = { count: older.length, share: shareOf(older.reduce((sum, e) => sum + e.counts, 0)) };
  return { estimate, answers, rest, lastMove: lastMove(evidence, now, estimate) };
}

/** The estimate before and after the last moment work was recorded (one answer, or the items of one sitting). */
function lastMove(evidence: readonly InsightEvidence[], now: Date, after: number | null): ScoreWorking["lastMove"] {
  if (after === null || evidence.length === 0) return null;
  const latest = Math.max(...evidence.map((e) => timeOf(e.ts)));
  const before = computeMastery(evidence.filter((e) => timeOf(e.ts) < latest), now).estimate;
  return { ts: new Date(latest).toISOString(), before, after };
}
