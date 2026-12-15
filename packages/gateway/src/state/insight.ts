/**
 * A grade that explains itself (grading insights track): what a concept's score is made of, read
 * from its evidence by the same rules that compute it (mastery.ts). Nothing here changes a score.
 */
import { CHECK_PASS, computeMastery, isGraded, isPractice, LATER_RECALL_ANSWERS, LATER_RECALL_DAYS, PROFICIENT, weighEvidence, type ConceptLevel, type LevelEvidence } from "./mastery.ts";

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

/**
 * What is left to the next level (GI2, by the rules of D126):
 * - to Proficient: the score, whether there is enough graded work behind it, and a lesson's check begun and not finished
 *   (in a lesson still open), with whether 80% on it can still be reached;
 * - to Mastered: whether it was practised since it became proficient, the day from which later recall counts, and the
 *   graded answers since that day (how many, and the latest two's average);
 * - mastered: nothing left (`to` is null).
 * Null when there is no work on the concept yet.
 */
export type NextStep =
  | { to: "proficient"; estimate: number; enoughEvidence: boolean; openCheck: OpenCheck | null }
  | { to: "mastered"; since: string; practised: boolean; recallFrom: string; laterAnswers: number; laterAverage: number | null }
  | { to: null; since: string };

/** A lesson's check begun and not finished: its own questions answered, of how many, and whether a finished check can still average `CHECK_PASS`. */
export interface OpenCheck {
  answered: number;
  total: number;
  passable: boolean;
}

/** `openChecks`: how many own check questions each lesson still open has, by session id (lessons done can't be answered in any more). */
export function nextStep(evidence: readonly InsightEvidence[], level: ConceptLevel, openChecks: ReadonlyMap<string, number>, now: Date = new Date()): NextStep | null {
  if (level.level === "mastered" && level.masteredAt) return { to: null, since: level.masteredAt };
  if (level.level === "proficient" && level.proficientAt) return toMastered(evidence, level.proficientAt);
  const m = computeMastery(evidence, now);
  if (m.estimate === null) return null;
  return { to: "proficient", estimate: m.estimate, enoughEvidence: m.confidence >= PROFICIENT.confidence, openCheck: openCheck(evidence, openChecks) };
}

/** The local midnight starting the day later recall counts from: `LATER_RECALL_DAYS` calendar days after it became proficient. */
export function recallFrom(proficientAt: string): Date {
  const d = new Date(proficientAt);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + LATER_RECALL_DAYS);
}

/** What a proficient concept still needs to be mastered: practice since then, and graded work from the day later recall counts. */
function toMastered(evidence: readonly InsightEvidence[], proficientAt: string): NextStep {
  const since = timeOf(proficientAt);
  const from = recallFrom(proficientAt);
  const practised = evidence.some((e) => isPractice(e) && timeOf(e.ts) > since);
  const later = evidence
    .filter((e) => isGraded(e) && timeOf(e.ts) >= from.getTime())
    .sort((a, b) => timeOf(a.ts) - timeOf(b.ts));
  const latest = later.slice(-LATER_RECALL_ANSWERS).map((e) => e.score);
  const laterAverage = latest.length ? latest.reduce((a, b) => a + b, 0) / latest.length : null;
  return { to: "mastered", since: proficientAt, practised, recallFrom: from.toISOString(), laterAnswers: later.length, laterAverage };
}

/** The latest lesson check begun and not finished, in a lesson still open: how far it is, and whether it can still pass. */
function openCheck(evidence: readonly InsightEvidence[], openChecks: ReadonlyMap<string, number>): OpenCheck | null {
  const scores = new Map<string, Map<string, number>>();
  const latestOf = new Map<string, number>();
  for (const e of evidence) {
    const session = /^check:(.+):\d+$/.exec(e.artifactRef ?? "")?.[1];
    if (!session || !openChecks.has(session)) continue;
    scores.set(session, (scores.get(session) ?? new Map()).set(e.artifactRef!, e.score));
    latestOf.set(session, Math.max(latestOf.get(session) ?? 0, timeOf(e.ts)));
  }
  const open = [...scores.entries()]
    .filter(([session, answered]) => answered.size < openChecks.get(session)!)
    .sort(([a], [b]) => latestOf.get(b)! - latestOf.get(a)!);
  if (!open.length) return null;
  const [session, answered] = open[0]!;
  const total = openChecks.get(session)!;
  // At best, every question still to answer is answered in full.
  const best = ([...answered.values()].reduce((a, b) => a + b, 0) + (total - answered.size)) / total;
  return { answered: answered.size, total, passable: best >= CHECK_PASS };
}
