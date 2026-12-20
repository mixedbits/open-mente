/**
 * Mastery is computed by code from evidence (DESIGN §2, §7) — the model never writes it.
 *
 * estimate   = the cumulative weighted mean of every graded answer's score (0..1), or null with no
 *              evidence (D164, replacing D92's recent-first rule): every answer counts for good, at its weight.
 * confidence = 1 - exp(-W / K): how much weight of evidence backs the estimate (0..1).
 *
 * Weights: deterministic checks count most, LLM grading less; a multiple-choice answer counts half
 * (D102), and a revealed answer counts as a miss at an LLM-graded answer's weight. Self-reports
 * (flashcard ratings) are left out once there is an answer (graded, not revealed): they say how a
 * review felt, not what was answered, so they count toward neither the estimate nor confidence;
 * before any, they are what there is. Confidence counts every piece that counts at its weight,
 * faded with age by a half-life, so a concept learned months ago with no review loses confidence;
 * the estimate doesn't fade.
 *
 * A concept's level (D126) is read from its evidence history by `conceptLevel`: Proficient once
 * the learner passed its check, Mastered once it was practised, held up on a later day and the
 * estimate is at the mark (D164). A level is kept through one slip, and while the estimate holds at
 * `HELD` or more (`stillHeld`).
 */
export type Grader = "deterministic" | "llm" | "self";

export interface EvidenceInput {
  score: number;
  grader: Grader;
  ts: string | Date;
  /** How much this answer counts beside its grader's weight (default 1): a multiple-choice answer counts half (D102). */
  weight?: number;
  /** What it was ("problem", "review", "revealed", …): a revealed answer counts for less (`REVEALED_WEIGHT`). */
  kind?: string;
}

/**
 * What an answer to a practice item counts for, by the item's type: a multiple-choice answer can
 * be right by guessing (one time in four), so it counts half.
 */
export const itemWeight = (type: string): number => (type === "choice" ? 0.5 : 1);

export interface MasteryEstimate {
  estimate: number | null;
  confidence: number;
  evidenceCount: number;
  /** The level its evidence history reached and kept (`conceptLevel`; set by the store, which remembers it). */
  level?: Level | null;
}

export const GRADER_WEIGHT: Record<Grader, number> = { deterministic: 1, llm: 0.6, self: 0.25 };
export const HALF_LIFE_DAYS = 45;
/** A revealed answer counts as a miss at a model-graded answer's weight, not a checked one's (D164). */
export const REVEALED_WEIGHT = GRADER_WEIGHT.llm;
/** Weight at which confidence reaches ~63%; ≈ three fresh deterministic results. */
const CONFIDENCE_SCALE = 3;

/** Proficient by the estimate alone: at least 0.8, backed by enough evidence (or by a passed lesson check, `conceptLevel`). */
export const PROFICIENT = { estimate: 0.8, confidence: 0.6 } as const;
/** A concept keeps its level while its estimate is at least this; below it, one slip is forgiven and a second isn't. */
export const HELD = 0.6;

/**
 * Whether a concept keeps its level, by what has been answered since it reached it: yes while the
 * estimate holds at `HELD`, and yes after a single slip whatever that did to the estimate. Two graded answers short of the
 * mark in a row, with the estimate under `HELD`, and it drops a level.
 */
export function stillHeld(m: MasteryEstimate, evidence: readonly EvidenceInput[]): boolean {
  if (m.estimate === null) return false;
  if (m.estimate >= HELD) return true;
  const graded = evidence.filter((e) => e.grader !== "self").map((e) => ({ score: e.score, at: validTime(e.ts) })).sort((a, b) => b.at - a.at);
  let slips = 0;
  while (slips < graded.length && graded[slips]!.score < PROFICIENT.estimate) slips++;
  return slips <= 1;
}

/** When a piece of evidence was recorded; one whose time can't be read counts as the oldest. */
const validTime = (ts: string | Date): number => {
  const at = new Date(ts).getTime();
  return Number.isFinite(at) ? at : 0;
};

const DAY_MS = 86_400_000;

/** A piece of evidence with what it counts for: `backing` toward confidence (its weight, faded by age), `counts` toward the estimate (its weight, for good, D164). */
export type Weighed<E extends EvidenceInput> = E & { at: number; backing: number; counts: number };

/** What an answer weighs: its grader's weight, times its own (a multiple-choice answer's half), and a reveal's. */
function weightOf(e: EvidenceInput): number {
  const base = e.kind === "revealed" ? REVEALED_WEIGHT : GRADER_WEIGHT[e.grader];
  return base * (e.weight ?? 1);
}

/**
 * Each piece of evidence with what it counts for (D164), newest first. Every graded answer counts toward the estimate
 * at its weight, however old and whatever came after it. Self-reports count, toward the estimate and confidence alike,
 * only while there is no answer (graded, not revealed): ten flashcards rated Again and one right answer aren't ten
 * pieces of evidence behind a perfect score.
 */
export function weighEvidence<E extends EvidenceInput>(evidence: readonly E[], now: Date = new Date()): Weighed<E>[] {
  const answered = evidence.some((e) => e.grader !== "self" && e.kind !== "revealed");
  const newestFirst = evidence.map((e) => ({ ...e, at: validTime(e.ts) })).sort((a, b) => b.at - a.at);
  return newestFirst.map((e) => {
    const weight = e.grader === "self" && answered ? 0 : weightOf(e);
    const backing = weight * Math.pow(0.5, Math.max(0, (now.getTime() - e.at) / DAY_MS) / HALF_LIFE_DAYS);
    return { ...e, backing, counts: weight };
  });
}

export function computeMastery(evidence: readonly EvidenceInput[], now: Date = new Date()): MasteryEstimate {
  // How much evidence there is (for confidence): every piece at its weight, faded only by age.
  let backing = 0;
  // The estimate: every graded answer at its weight, for good (D164).
  let weightSum = 0;
  let scoreSum = 0;
  for (const e of weighEvidence(evidence, now)) {
    backing += e.backing;
    weightSum += e.counts;
    scoreSum += e.counts * Math.min(1, Math.max(0, e.score));
  }
  if (weightSum === 0) return { estimate: null, confidence: 0, evidenceCount: evidence.length };
  return {
    estimate: scoreSum / weightSum,
    confidence: 1 - Math.exp(-backing / CONFIDENCE_SCALE),
    evidenceCount: evidence.length,
  };
}

export type Level = "proficient" | "mastered";
export type ConceptStatus = "mastered" | "proficient" | "in_progress" | "ready" | "locked";

/** Proficient or Mastered: what unlocks a concept's dependents and moves the roadmap on. */
export const atLeastProficient = (s: ConceptStatus): boolean => s === "proficient" || s === "mastered";

/** Confident evidence below the mark: it overrides a placement by the starting-point check (M6). */
const confidentlyBelow = (m: MasteryEstimate | undefined): boolean => !!m && m.estimate !== null && m.confidence >= PROFICIENT.confidence && m.estimate < PROFICIENT.estimate;

/** At the mark by the estimate and its confidence alone. */
const meetsEstimate = (m: MasteryEstimate | undefined): boolean => !!m && m.estimate !== null && m.estimate >= PROFICIENT.estimate && m.confidence >= PROFICIENT.confidence;

/**
 * Where a concept stands: mastered or proficient (its level, `conceptLevel`); in progress (has
 * evidence: Familiar); ready (every prerequisite proficient or mastered — the learner's
 * frontier); or locked behind prerequisites that aren't yet.
 */
export function conceptStatus(m: MasteryEstimate | undefined, prereqsProficient: boolean, placed = false): ConceptStatus {
  if (m?.level && m.estimate !== null) return m.level;
  if (meetsEstimate(m)) return "proficient";
  // Placed out by the starting-point check (M6): proficient, until confident evidence says otherwise.
  if (placed && !confidentlyBelow(m)) return "proficient";
  if (m && m.evidenceCount > 0) return "in_progress";
  return prereqsProficient ? "ready" : "locked";
}

/** Days after it became Proficient before graded work counts as later recall, in calendar days. */
export const LATER_RECALL_DAYS = 2;
/** Graded answers that later recall needs: the latest this many average at least `PROFICIENT.estimate`. */
export const LATER_RECALL_ANSWERS = 2;
/** A finished lesson check is passed when its graded answers average at least this. */
export const CHECK_PASS = 0.8;

/** Evidence with what it was for: its kind and the work it records. */
export interface LevelEvidence extends EvidenceInput {
  kind: string;
  /** `check:<session>:<index>` for a lesson's check answer, `item:<id>` for a practice item's answer, `teach:<session>` for a teach-back. */
  artifactRef?: string | null;
}

export interface LevelHistory {
  /** How many of its own check questions each lesson has, by session id: its check is finished once each has an answer. */
  checkSizes?: ReadonlyMap<string, number>;
  /** When the starting-point check placed the learner out of the concept (M6). */
  placedAt?: string | null;
}

export interface ConceptLevel {
  level: Level | null;
  /** Since when it has been proficient (or mastered): what later practice and recall count from. */
  proficientAt: string | null;
  masteredAt: string | null;
}

/** A practice item's answer (practice sets, interleaved problems, worksheets), not an exam's or a revealed one. */
const PRACTICE_KINDS = new Set(["problem", "code", "explain", "writing"]);
export const isPractice = (e: LevelEvidence): boolean => !!e.artifactRef?.startsWith("item:") && PRACTICE_KINDS.has(e.kind);

/** Graded work: not a self-rated flashcard, and not an answer that was revealed. */
export const isGraded = (e: LevelEvidence): boolean => e.grader !== "self" && e.kind !== "revealed";

const average = (scores: readonly number[]): number => scores.reduce((a, b) => a + b, 0) / scores.length;

/** The calendar day (local time) a moment falls on, as a day number. */
function calendarDay(at: number): number {
  const d = new Date(at);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

/** Whether some lesson's check is finished (each of its own questions answered) with its answers averaging `CHECK_PASS`. */
function passedCheck(evidence: readonly LevelEvidence[], checkSizes: ReadonlyMap<string, number>): boolean {
  const scoresOf = new Map<string, Map<string, number>>();
  for (const e of evidence) {
    const ref = /^check:(.+):\d+$/.exec(e.artifactRef ?? "");
    if (!ref) continue;
    const scores = scoresOf.get(ref[1]!) ?? new Map<string, number>();
    scores.set(e.artifactRef!, e.score);
    scoresOf.set(ref[1]!, scores);
  }
  for (const [session, scores] of scoresOf) {
    const size = checkSizes.get(session) ?? 0;
    if (size > 0 && scores.size >= size && average([...scores.values()]) >= CHECK_PASS) return true;
  }
  return false;
}

/** Proficient: the estimate at the mark, backed by enough evidence or by a passed lesson check. */
function reachesProficient(m: MasteryEstimate, evidence: readonly LevelEvidence[], checkSizes: ReadonlyMap<string, number>): boolean {
  if (m.estimate === null || m.estimate < PROFICIENT.estimate) return false;
  return m.confidence >= PROFICIENT.confidence || passedCheck(evidence, checkSizes);
}

/**
 * Mastered: since it became proficient, a practice answer, and graded work at least
 * `LATER_RECALL_DAYS` calendar days later whose latest `LATER_RECALL_ANSWERS` answers average at the mark;
 * and the estimate itself at the mark then (D164): two good answers don't master a concept whose score says otherwise.
 */
function reachesMastered(m: MasteryEstimate, evidence: readonly (LevelEvidence & { at: number })[], proficientAt: number): boolean {
  if (m.estimate === null || m.estimate < PROFICIENT.estimate) return false;
  const practised = evidence.some((e) => isPractice(e) && e.at > proficientAt);
  if (!practised) return false;
  const later = evidence.filter((e) => isGraded(e) && calendarDay(e.at) - calendarDay(proficientAt) >= LATER_RECALL_DAYS);
  if (later.length < LATER_RECALL_ANSWERS) return false;
  return average(later.slice(-LATER_RECALL_ANSWERS).map((e) => e.score)) >= PROFICIENT.estimate;
}

const isoOf = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

/** Whether a level is kept at a moment: a placement not overruled by confident evidence, and held since it last changed (`stillHeld`). */
function keepsLevel(m: MasteryEstimate, sofar: readonly (LevelEvidence & { at: number })[], changedAt: number, byPlacement: boolean): boolean {
  if (byPlacement && confidentlyBelow(m)) return false;
  return stillHeld(m, sofar.filter((e) => e.at > changedAt));
}

/** Where a concept stood at one moment of its history (GI5): its estimate and its level just after that moment's evidence. */
export interface LevelMoment {
  at: number;
  estimate: number | null;
  level: Level | null;
}

/**
 * A concept's level, from its evidence history (D126): the evidence replayed in time order.
 * - Proficient: the estimate reaches 0.8 with confidence 0.6, or with a finished lesson check
 *   averaging 80% (`CHECK_PASS`). Placed out by the starting-point check counts too, until
 *   confident evidence says otherwise.
 * - Mastered: proficient, then a practice answer, then later recall (`reachesMastered`).
 * - Drops a level when, since it reached it, two graded answers in a row fall short with the
 *   estimate under `HELD` (`stillHeld`): mastered drops to proficient (and has to be practised and
 *   recalled again), proficient to none.
 */
export function conceptLevel(evidence: readonly LevelEvidence[], history: LevelHistory = {}, visit?: (moment: LevelMoment) => void): ConceptLevel {
  const checkSizes = history.checkSizes ?? new Map<string, number>();
  const dated = evidence.map((e) => ({ ...e, at: validTime(e.ts) })).sort((a, b) => a.at - b.at);
  const placedAt = history.placedAt ? validTime(history.placedAt) : null;
  const moments = [...new Set([...dated.map((e) => e.at), ...(placedAt === null ? [] : [placedAt])])].sort((a, b) => a - b);
  let level: Level | null = null;
  let proficientAt: number | null = null;
  let masteredAt: number | null = null;
  // Slips count from the moment the level last changed; a placement holds until confident evidence says otherwise.
  let changedAt = -Infinity;
  let byPlacement = false;
  for (const at of moments) {
    const sofar = dated.filter((e) => e.at <= at);
    const m = computeMastery(sofar, new Date(at));
    const before: Level | null = level;
    if (at === placedAt && level === null && !confidentlyBelow(m)) {
      level = "proficient";
      proficientAt = at;
      byPlacement = true;
    }
    const earned = reachesProficient(m, sofar, checkSizes);
    if (earned) byPlacement = false;
    if (level === null && earned) {
      level = "proficient";
      proficientAt = at;
    }
    if (level === "proficient" && reachesMastered(m, sofar, proficientAt!)) {
      level = "mastered";
      masteredAt = at;
      byPlacement = false;
    }
    if (level !== before) {
      changedAt = at;
    } else if (level !== null && !keepsLevel(m, sofar, changedAt, byPlacement)) {
      // Drops a level.
      byPlacement = false;
      changedAt = at;
      if (level === "mastered") {
        level = "proficient";
        proficientAt = at;
        masteredAt = null;
      } else {
        level = null;
        proficientAt = null;
      }
    }
    // Where it stood after this moment (GI5).
    visit?.({ at, estimate: m.estimate, level });
  }
  return { level, proficientAt: isoOf(proficientAt), masteredAt: isoOf(masteredAt) };
}
