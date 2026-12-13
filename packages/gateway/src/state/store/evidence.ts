// Evidence and the mastery computed from it, and misconceptions.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { StateError } from "../errors.ts";
import { computeMastery, MASTERED, stillHeld, type Grader, type MasteryEstimate } from "../mastery.ts";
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

export function recomputeMastery(ctx: StoreContext, conceptId: string): MasteryEstimate {
  const evidence = ctx.db.all<{ score: number; grader: Grader; ts: string; weight: number }>(
    "SELECT score, grader, ts, weight FROM evidence WHERE concept_id = ? ORDER BY ts, id",
    conceptId,
  );
  const m = computeMastery(evidence, ctx.now());
  // Mastered once, a concept is held as mastered through a slip, until recent work really falls away (D92): remembered here.
  const was = ctx.db.get<{ mastered_at: string | null }>("SELECT mastered_at FROM mastery WHERE concept_id = ?", conceptId)?.mastered_at ?? null;
  const reached = m.estimate !== null && m.estimate >= MASTERED.estimate && m.confidence >= MASTERED.confidence;
  const masteredAt = reached ? (was ?? ctx.iso()) : was && stillHeld(m, evidence) ? was : null;
  ctx.db.run(
    `INSERT INTO mastery (concept_id, estimate, confidence, evidence_count, updated_at, mastered_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (concept_id) DO UPDATE SET estimate = excluded.estimate, confidence = excluded.confidence,
       evidence_count = excluded.evidence_count, updated_at = excluded.updated_at, mastered_at = excluded.mastered_at`,
    conceptId,
    m.estimate,
    m.confidence,
    m.evidenceCount,
    ctx.iso(),
    masteredAt,
  );
  return masteredAt ? { ...m, held: true } : m;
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
