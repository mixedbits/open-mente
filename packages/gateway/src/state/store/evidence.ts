// Evidence and the mastery computed from it, and misconceptions.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { StateError } from "../errors.ts";
import { computeMastery, conceptLevel, isGraded, type Grader, type Level, type LevelEvidence, type MasteryEstimate } from "../mastery.ts";
import { conceptHistory as historyOf, nextStep as nextStepOf, recurringMixUps as recurringOf, scoreWorking as workingOf, type ConceptHistory, type InsightEvidence, type MixUpGroup, type MixUpRow, type NextStep, type ScoreWorking } from "../insight.ts";
import type { StoreContext } from "./context.ts";

export function recordEvidence(ctx: StoreContext, asked: string, e: { kind: string; score: number; grader: Grader; note?: string; artifactRef?: string; /** Default 1; a multiple-choice answer counts half (`itemWeight`). */ weight?: number }): MasteryEstimate {
  return ctx.db.tx(() => {
    if (!ctx.db.get("SELECT 1 FROM concepts WHERE id = ?", asked)) throw new StateError("not_found", "Concept not found.");
    // Work on a concept studied in another goal (D93) is that goal's concept's: one place for all of it.
    const conceptId = ctx.store.studiedAs(asked);
    ctx.db.run(
      "INSERT INTO evidence (concept_id, kind, score, grader, note, artifact_ref, ts, weight) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      conceptId,
      e.kind,
      e.score,
      e.grader,
      e.note ?? null,
      e.artifactRef ?? null,
      ctx.iso(),
      e.weight ?? 1,
    );
    resolveOutgrownMisconceptions(ctx, conceptId);
    return ctx.store.recomputeMastery(conceptId);
  });
}

/**
 * A misconception is resolved (by code) once the concept's last 3 graded results, all recorded
 * after it was noted, are each 80% or better: the learner has shown it's gone. Reveals and
 * self-rated reviews don't count.
 */
export function resolveOutgrownMisconceptions(ctx: StoreContext, conceptId: string): void {
  const open = ctx.db.all<{ id: number; description: string; created_at: string }>(
    "SELECT id, description, created_at FROM misconceptions WHERE concept_id = ? AND status = 'open'",
    conceptId,
  );
  if (open.length === 0) return;
  const recent = ctx.db.all<{ score: number; ts: string }>(
    "SELECT score, ts FROM evidence WHERE concept_id = ? AND kind != 'revealed' AND grader != 'self' ORDER BY ts DESC, id DESC LIMIT 3",
    conceptId,
  );
  if (recent.length < 3 || recent.some((r) => r.score < 0.8)) return;
  const goalId = ctx.db.get<{ goal_id: string }>("SELECT goal_id FROM concepts WHERE id = ?", conceptId)!.goal_id;
  for (const m of open) {
    // Strictly after: the result that noted it (same moment) doesn't count toward clearing it.
    if (recent.every((r) => r.ts > m.created_at)) {
      ctx.store.resolveMisconception(m.id);
      ctx.store.addJournal(goalId, "misconception", `No longer an issue: ${m.description}`);
    }
  }
}

export function rescoreEvidence(ctx: StoreContext, asked: string, artifactRef: string, score: number): MasteryEstimate {
  return ctx.db.tx(() => {
    const conceptId = ctx.store.studiedAs(asked);
    ctx.db.run("UPDATE evidence SET score = ? WHERE concept_id = ? AND artifact_ref = ?", score, conceptId, artifactRef);
    return ctx.store.recomputeMastery(conceptId);
  });
}

export function resolveMisconceptionNamed(ctx: StoreContext, conceptId: string, description: string): void {
  const m = ctx.db.get<{ id: number }>("SELECT id FROM misconceptions WHERE concept_id = ? AND description = ? AND status = 'open'", ctx.store.studiedAs(conceptId), description);
  if (m) ctx.store.resolveMisconception(m.id);
}

export function recomputeAllMastery(ctx: StoreContext): void {
  ctx.db.tx(() => {
    for (const { concept_id } of ctx.db.all<{ concept_id: string }>("SELECT DISTINCT concept_id FROM evidence")) ctx.store.recomputeMastery(concept_id);
  });
}

/**
 * How many of its own check questions (not extra ones asked for while checking) each lesson in this evidence has, by session id.
 * One a plugin set counts once it is answered: it can't be on the phone, or with the plugin off, and mustn't hold the lesson up.
 */
function checkSizesOf(ctx: StoreContext, evidence: readonly LevelEvidence[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const e of evidence) {
    const session = /^check:(.+):\d+$/.exec(e.artifactRef ?? "")?.[1];
    if (!session || sizes.has(session)) continue;
    const row = ctx.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sessions s, json_each(s.assets, '$.lesson.checkQuestions') q WHERE s.id = ? AND COALESCE(json_extract(q.value, '$.extra'), 0) = 0\n         AND (COALESCE(json_extract(q.value, '$.kind'), '') <> 'figure' OR EXISTS (SELECT 1 FROM evidence e WHERE e.artifact_ref = 'check:' || s.id || ':' || q.key))",
      session,
    );
    sizes.set(session, row?.n ?? 0);
  }
  return sizes;
}

export function recomputeMastery(ctx: StoreContext, conceptId: string): MasteryEstimate {
  const evidence = ctx.db.all<LevelEvidence & { score: number; grader: Grader; ts: string; weight: number }>(
    "SELECT score, grader, ts, weight, kind, artifact_ref AS artifactRef FROM evidence WHERE concept_id = ? ORDER BY ts, id",
    conceptId,
  );
  const m = computeMastery(evidence, ctx.now());
  // Its level (D126), read from the whole history and remembered here: since when it is proficient, and mastered.
  const placedAt = ctx.db.get<{ placed_at: string | null }>("SELECT placed_at FROM concepts WHERE id = ?", conceptId)?.placed_at ?? null;
  const lvl = conceptLevel(evidence, { checkSizes: checkSizesOf(ctx, evidence), placedAt });
  ctx.db.run(
    `INSERT INTO mastery (concept_id, estimate, confidence, evidence_count, updated_at, proficient_at, mastered_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (concept_id) DO UPDATE SET estimate = excluded.estimate, confidence = excluded.confidence,
       evidence_count = excluded.evidence_count, updated_at = excluded.updated_at, proficient_at = excluded.proficient_at, mastered_at = excluded.mastered_at`,
    conceptId,
    m.estimate,
    m.confidence,
    m.evidenceCount,
    ctx.iso(),
    lvl.proficientAt,
    lvl.masteredAt,
  );
  return { ...m, level: lvl.level };
}

export function evidenceTrend(ctx: StoreContext, conceptId: string, limit = 12): { score: number; kind: string; ts: string }[] {
  return ctx.db
    .all<{ score: number; kind: string; ts: string }>(
      // Graded work only: not reveals, and not self-rated flashcard reviews.
      "SELECT score, kind, ts FROM evidence WHERE concept_id = ? AND kind != 'revealed' AND grader != 'self' ORDER BY ts DESC, id DESC LIMIT ?",
      conceptId,
      limit,
    )
    .reverse();
}

/** Everything recorded for a concept (or the concept it is studied as, D93), oldest first, with what each answer was to. */
function conceptEvidence(ctx: StoreContext, conceptId: string): InsightEvidence[] {
  return ctx.db.all<InsightEvidence & { score: number; grader: Grader; ts: string }>(
    "SELECT score, grader, ts, weight, kind, artifact_ref AS artifactRef, note FROM evidence WHERE concept_id = ? ORDER BY ts, id",
    ctx.store.studiedAs(conceptId),
  );
}

export function scoreWorking(ctx: StoreContext, conceptId: string): ScoreWorking {
  return workingOf(conceptEvidence(ctx, conceptId), ctx.now());
}

export function nextStep(ctx: StoreContext, conceptId: string): NextStep | null {
  const evidence = conceptEvidence(ctx, conceptId);
  if (!evidence.length) return null;
  // Its level as the store remembers it (`recomputeMastery`): since when it is proficient, and mastered.
  const row = ctx.db.get<{ proficient_at: string | null; mastered_at: string | null }>("SELECT proficient_at, mastered_at FROM mastery WHERE concept_id = ?", ctx.store.studiedAs(conceptId));
  const proficientAt = row?.proficient_at ?? null;
  const masteredAt = row?.mastered_at ?? null;
  let level: Level | null = null;
  if (proficientAt) level = "proficient";
  if (masteredAt) level = "mastered";
  // A check still to finish matters only on the way to proficient, and only in a lesson still open.
  const openChecks = level ? new Map<string, number>() : openCheckSizes(ctx, evidence);
  return nextStepOf(evidence, { level, proficientAt, masteredAt }, openChecks, ctx.now());
}

/** How many own check questions each lesson in this evidence has, for the lessons still open (active): a finished one can't be answered in. */
function openCheckSizes(ctx: StoreContext, evidence: readonly LevelEvidence[]): Map<string, number> {
  const sizes = checkSizesOf(ctx, evidence);
  for (const session of [...sizes.keys()]) {
    const row = ctx.db.get<{ status: string }>("SELECT status FROM sessions WHERE id = ?", session);
    if (row?.status !== "active") sizes.delete(session);
  }
  return sizes;
}

/** A concept's history (GI5); with `at`, as it stood then, from the work recorded by then (a report card's, GI6). */
export function conceptHistory(ctx: StoreContext, conceptId: string, at?: string): ConceptHistory {
  const until = at === undefined ? Infinity : new Date(at).getTime();
  const evidence = conceptEvidence(ctx, conceptId).filter((e) => new Date(e.ts).getTime() <= until);
  const placedOn = ctx.db.get<{ placed_at: string | null }>("SELECT placed_at FROM concepts WHERE id = ?", ctx.store.studiedAs(conceptId))?.placed_at ?? null;
  const placedAt = placedOn && new Date(placedOn).getTime() <= until ? placedOn : null;
  return historyOf(evidence, { checkSizes: checkSizesOf(ctx, evidence), placedAt });
}

/** Where a concept stood at a moment (GI6): its level, score and what was left to the next level, from the work recorded by then. */
export interface StandingAt {
  level: Level | null;
  /** The score (the estimate); null with no evidence by then. */
  estimate: number | null;
  next: NextStep | null;
  /** Placed out of by the starting-point check by then, with no graded work on it after that. */
  placed: boolean;
}

export function standingAt(ctx: StoreContext, conceptId: string, at: string): StandingAt {
  const when = new Date(at).getTime();
  const evidence = conceptEvidence(ctx, conceptId).filter((e) => new Date(e.ts).getTime() <= when);
  const placedOn = ctx.db.get<{ placed_at: string | null }>("SELECT placed_at FROM concepts WHERE id = ?", ctx.store.studiedAs(conceptId))?.placed_at ?? null;
  const placedAt = placedOn && new Date(placedOn).getTime() <= when ? placedOn : null;
  const level = conceptLevel(evidence, { checkSizes: checkSizesOf(ctx, evidence), placedAt });
  // (The starting-point check's own answers are recorded with the placement: only work after it counts against it.)
  const workSince = placedAt !== null && evidence.some((e) => isGraded(e) && new Date(e.ts).getTime() > new Date(placedAt).getTime());
  const placed = placedAt !== null && level.level === "proficient" && !workSince;
  if (!evidence.length) return { level: level.level, estimate: null, next: null, placed };
  return { level: level.level, estimate: computeMastery(evidence, new Date(at)).estimate, next: nextStepOf(evidence, level, new Map(), new Date(at)), placed };
}

/** The open mix-ups that come back across this learner's concepts (GI4). */
export function recurringMixUps(ctx: StoreContext, learnerId: string): MixUpGroup[] {
  const rows = ctx.db.all<MixUpRow>(
    `SELECT mi.description, c.id AS conceptId, c.title AS concept, g.statement AS goal, g.slug AS goalSlug
     FROM misconceptions mi JOIN concepts c ON c.id = mi.concept_id JOIN goals g ON g.id = c.goal_id
     WHERE mi.status = 'open' AND g.learner_id = ? ORDER BY mi.created_at, mi.id`,
    learnerId,
  );
  return recurringOf(rows);
}

/** How many of a concept's latest finished lessons its slips are counted over. */
export const SLIP_LESSONS = 3;

/** The slips in the steps (GI4) found in the latest finished lessons on each concept of a goal, by concept. */
export function recentSlips(ctx: StoreContext, goalId: string): Map<string, string[]> {
  const rows = ctx.db.all<{ concept: string; slips: string | null }>(
    `SELECT json_extract(blueprint, '$.focus.conceptId') AS concept, json_extract(summary, '$.slips') AS slips FROM sessions
     WHERE goal_id = ? AND status = 'done' AND json_extract(blueprint, '$.focus.conceptId') IS NOT NULL ORDER BY ended_at DESC`,
    goalId,
  );
  const lessons = new Map<string, number>();
  const slips = new Map<string, string[]>();
  for (const r of rows) {
    const seen = lessons.get(r.concept) ?? 0;
    if (seen >= SLIP_LESSONS) continue;
    lessons.set(r.concept, seen + 1);
    const found = r.slips ? (JSON.parse(r.slips) as string[]) : [];
    if (found.length) slips.set(r.concept, [...(slips.get(r.concept) ?? []), ...found]);
  }
  return slips;
}

export function addMisconception(ctx: StoreContext, conceptId: string, description: string): number {
  return ctx.db.run(
    "INSERT INTO misconceptions (concept_id, description, created_at) VALUES (?, ?, ?)",
    ctx.store.studiedAs(conceptId),
    description,
    ctx.iso(),
  ).lastInsertRowid;
}

export function resolveMisconception(ctx: StoreContext, id: number): void {
  ctx.db.run("UPDATE misconceptions SET status = 'resolved', resolved_at = ? WHERE id = ?", ctx.iso(), id);
}
