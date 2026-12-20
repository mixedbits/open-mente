/**
 * A grade that explains itself (grading insights track): what a concept's score is made of, read
 * from its evidence by the same rules that compute it (mastery.ts). Nothing here changes a score.
 */
import { CHECK_PASS, computeMastery, conceptLevel, isGraded, isPractice, LATER_RECALL_ANSWERS, LATER_RECALL_DAYS, PROFICIENT, weighEvidence, type ConceptLevel, type Level, type LevelEvidence, type LevelHistory } from "./mastery.ts";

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
  /** How much of the estimate it carries, 0..1: each graded answer at its weight, for good (D164); a self-rated flashcard carries none once there is graded work. */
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
  | { to: "mastered"; since: string; practised: boolean; recallFrom: string; laterAnswers: number; laterAverage: number | null; /** The score now: Mastered also needs it at 80% (D164). */ estimate: number | null }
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
  if (level.level === "proficient" && level.proficientAt) return toMastered(evidence, level.proficientAt, computeMastery(evidence, now).estimate);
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
function toMastered(evidence: readonly InsightEvidence[], proficientAt: string, estimate: number | null): NextStep {
  const since = timeOf(proficientAt);
  const from = recallFrom(proficientAt);
  const practised = evidence.some((e) => isPractice(e) && timeOf(e.ts) > since);
  const later = evidence
    .filter((e) => isGraded(e) && timeOf(e.ts) >= from.getTime())
    .sort((a, b) => timeOf(a.ts) - timeOf(b.ts));
  const latest = later.slice(-LATER_RECALL_ANSWERS).map((e) => e.score);
  const laterAverage = latest.length ? latest.reduce((a, b) => a + b, 0) / latest.length : null;
  return { to: "mastered", since: proficientAt, practised, recallFrom: from.toISOString(), laterAnswers: later.length, laterAverage, estimate };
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

/** An open mix-up (misconception) on a concept, with where the concept is. */
export interface MixUpRow {
  description: string;
  conceptId: string;
  concept: string;
  goal: string;
  goalSlug: string;
}

/** A mix-up that comes back across concepts (GI4): one wording for it, and every concept it is open on. */
export interface MixUpGroup {
  description: string;
  concepts: { id: string; title: string; goal: string; goalSlug: string; description: string }[];
}

/** Words too common to say two mix-ups are alike. */
const COMMON_WORDS = new Set(["the", "and", "for", "with", "when", "that", "this", "its", "into", "from", "not", "are", "was", "but", "than", "then", "they", "them", "their", "instead", "before", "after", "each", "one", "two", "how", "what", "which", "where", "always", "never"]);

/** The words of a mix-up that say what it is about. */
function wordsOf(description: string): Set<string> {
  const words = description.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return new Set(words.filter((w) => w.length > 2 && !COMMON_WORDS.has(w)));
}

/** Two mix-ups are alike when they share at least two words and half of all their words (or are worded the same). */
function alike(a: Set<string>, b: Set<string>): boolean {
  if (a.size > 0 && a.size === b.size && [...a].every((w) => b.has(w))) return true;
  const shared = [...a].filter((w) => b.has(w)).length;
  const all = new Set([...a, ...b]).size;
  return shared >= 2 && shared / all >= 0.5;
}

/**
 * The open mix-ups that come back across concepts (GI4): ones worded alike on two or more concepts, grouped, most
 * concepts first. Read by code from the wording; nothing is asked of a model.
 */
export function recurringMixUps(rows: readonly MixUpRow[]): MixUpGroup[] {
  const words = rows.map((r) => wordsOf(r.description));
  // Each row joins the group of the first alike row before it (and so that row's group).
  const groupOf = rows.map((_, i) => i);
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < i; j++) {
      if (!alike(words[i]!, words[j]!)) continue;
      groupOf[i] = groupOf[j]!;
      break;
    }
  }
  const groups = new Map<number, MixUpRow[]>();
  rows.forEach((r, i) => groups.set(groupOf[i]!, [...(groups.get(groupOf[i]!) ?? []), r]));
  const recurring: MixUpGroup[] = [];
  for (const members of groups.values()) {
    const concepts = new Map(members.map((r) => [r.conceptId, { id: r.conceptId, title: r.concept, goal: r.goal, goalSlug: r.goalSlug, description: r.description }]));
    if (concepts.size < 2) continue;
    recurring.push({ description: members[0]!.description, concepts: [...concepts.values()] });
  }
  return recurring.sort((a, b) => b.concepts.length - a.concepts.length);
}

/** One moment of a concept's history (GI5): its score and level just after, and the graded answers given then. */
export interface HistoryPoint {
  ts: string;
  estimate: number | null;
  level: Level | null;
  /** The graded answers recorded at that moment (not self-rated flashcards, not reveals). */
  scores: number[];
}

/** A moment the level changed: it became Proficient or Mastered, or dropped a level. */
export interface LevelChange {
  ts: string;
  from: Level | null;
  to: Level | null;
}

export interface ConceptHistory {
  /** The latest moments, oldest first. */
  points: HistoryPoint[];
  /** Every change of level, oldest first. */
  changes: LevelChange[];
}

/** How many of the latest moments the history shows. */
export const HISTORY_SHOWN = 60;

/** A concept's score over time, and the moments its level changed, read from the evidence as the levels are (GI5). */
export function conceptHistory(evidence: readonly InsightEvidence[], history: LevelHistory = {}): ConceptHistory {
  const points: HistoryPoint[] = [];
  const changes: LevelChange[] = [];
  let before: Level | null = null;
  conceptLevel(evidence, history, (moment) => {
    const ts = new Date(moment.at).toISOString();
    const scores = evidence.filter((e) => isGraded(e) && timeOf(e.ts) === moment.at).map((e) => e.score);
    points.push({ ts, estimate: moment.estimate, level: moment.level, scores });
    if (moment.level !== before) changes.push({ ts, from: before, to: moment.level });
    before = moment.level;
  });
  return { points: points.slice(-HISTORY_SHOWN), changes };
}
