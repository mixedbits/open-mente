// Practice items and the attempts made on them.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import { itemWeight, type Grader, type MasteryEstimate } from "../mastery.ts";
import type { ItemRow } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function addItem(ctx: StoreContext, conceptId: string, pack: string, type: string, body: unknown, difficulty: number, model: string | null): string {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO items (id, concept_id, pack, type, body, difficulty, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    conceptId,
    pack,
    type,
    JSON.stringify(body),
    difficulty,
    model,
    ctx.iso(),
  );
  return id;
}

export function item(ctx: StoreContext, id: string): ItemRow {
  const r = ctx.db.get<{ id: string; concept_id: string; pack: string; type: string; body: string; difficulty: number; model: string | null; created_at: string }>(
    "SELECT * FROM items WHERE id = ? AND retired_at IS NULL",
    id,
  );
  if (!r) throw new StateError("not_found", "Problem not found.");
  return toItem(ctx, r);
}

export function items(ctx: StoreContext, conceptId: string): ItemRow[] {
  return ctx.db
    .all<{ id: string; concept_id: string; pack: string; type: string; body: string; difficulty: number; model: string | null; created_at: string }>(
      "SELECT * FROM items WHERE concept_id = ? AND retired_at IS NULL ORDER BY created_at, rowid",
      conceptId,
    )
    .map((r) => toItem(ctx, r));
}

export function toItem(ctx: StoreContext, r: { id: string; concept_id: string; pack: string; type: string; body: string; difficulty: number; model: string | null; created_at: string; assessment_id?: string | null; record_id?: number | null }): ItemRow {
  const attempts = ctx.db
    .all<{ id: number; kind: "answer" | "reveal"; response: string | null; working: string | null; score: number; correct: number; feedback: string | null; model: string | null; ts: string; ap_reason: string | null; ap_original: number | null; ap_feedback: string | null; ap_model: string | null; ap_ts: string | null }>(
      `SELECT a.id, a.kind, a.response, a.working, a.score, a.correct, a.feedback, a.model, a.ts,
              p.reason AS ap_reason, p.original_score AS ap_original, p.feedback AS ap_feedback, p.model AS ap_model, p.ts AS ap_ts
       FROM attempts a LEFT JOIN appeals p ON p.attempt_id = a.id WHERE a.item_id = ? ORDER BY a.ts, a.id`,
      r.id,
    )
    .map(({ ap_reason, ap_original, ap_feedback, ap_model, ap_ts, ...a }) => ({
      ...a,
      correct: !!a.correct,
      appeal: ap_ts ? { reason: ap_reason, originalScore: ap_original!, feedback: ap_feedback!, model: ap_model, ts: ap_ts } : null,
    }));
  const assessmentId = r.assessment_id ?? null;
  const checkOpen = !!assessmentId && !!ctx.db.get("SELECT 1 FROM assessments WHERE id = ? AND status IN ('preparing','open')", assessmentId);
  const standingExam = !!assessmentId && !!ctx.db.get("SELECT 1 FROM standing_exams WHERE id = ? AND status IN ('preparing','open','grading')", assessmentId);
  // A question of an assignment the app made, not handed in yet (HW3): held as an open check's is.
  const held = !!ctx.db.get("SELECT 1 FROM assignment_questions q JOIN assignments a ON a.id = q.assignment_id WHERE q.item_id = ? AND a.handed_in_at IS NULL", r.id);
  const examOpen = checkOpen || standingExam || held;
  return { id: r.id, conceptId: r.concept_id, pack: r.pack, type: r.type, body: JSON.parse(r.body), difficulty: r.difficulty, model: r.model, createdAt: r.created_at, attempts, assessmentId, recordId: r.record_id ?? null, examOpen, standingExam };
}

export function recordAttempt(
  ctx: StoreContext,
  itemId: string,
  a: { kind: "answer" | "reveal"; response: string | null; /** The steps written above the answer (PW1). */ working?: string | null; score: number; correct: boolean; feedback: string | null; grader?: Grader; model?: string | null; /** A mark made by hand from paper (WS3): the person marking saw the work, so it counts in full whatever the problem's type, and the evidence says so. */ byHand?: boolean },
): {
  counted: boolean;
  mastery: MasteryEstimate | null;
} {
  return ctx.db.tx(() => {
    const item = ctx.store.item(itemId);
    const given = a.kind === "answer" ? answerToChange(item) : undefined;
    if (given) {
      replaceAnswer(ctx, given.id, a);
      return { counted: false, mastery: null };
    }
    const first = item.attempts.length === 0;
    ctx.db.run(
      "INSERT INTO attempts (item_id, kind, response, working, score, correct, feedback, model, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      itemId,
      a.kind,
      a.response,
      a.working ?? null,
      a.score,
      a.correct ? 1 : 0,
      a.feedback,
      a.model ?? null,
      ctx.iso(),
    );
    // Exam answers count when the assessment is finished, so nothing about the grade shows meanwhile.
    if (!first || item.examOpen) return { counted: false, mastery: null };
    const mastery = countAnswer(ctx, item, a);
    return { counted: true, mastery };
  });
}

/** The evidence an item's counting answer gives. */
export function countAnswer(ctx: StoreContext, item: ItemRow, a: { kind: "answer" | "reveal"; score: number; grader?: Grader; byHand?: boolean }): MasteryEstimate {
  return ctx.store.recordEvidence(item.conceptId, {
    kind: a.kind === "reveal" ? "revealed" : item.type === "code" ? "code" : item.type === "short" ? "explain" : item.type === "essay" || item.type === "revise" ? "writing" : "problem",
    score: a.score,
    grader: a.grader ?? "deterministic",
    artifactRef: `item:${item.id}`,
    weight: a.byHand ? 1 : itemWeight(item.type),
    ...(a.byHand ? { note: "marked by hand" } : {}),
  });
}

/**
 * The answer a new one replaces (CQ2): in an open checkpoint or starting-point check, an answer can be changed until
 * the check is finished, so the question keeps one answer, the latest. A standing exam keeps its first.
 */
function answerToChange(item: ItemRow) {
  if (!item.examOpen || item.standingExam) return undefined;
  return item.attempts.find((t) => t.kind === "answer");
}

/** Put the new answer in the old one's place, and keep the old one as a record of it. */
function replaceAnswer(
  ctx: StoreContext,
  attemptId: number,
  a: { response: string | null; working?: string | null; score: number; correct: boolean; feedback: string | null; model?: string | null },
): void {
  const now = ctx.iso();
  ctx.db.run(
    `INSERT INTO replaced_answers (attempt_id, response, working, score, correct, feedback, model, ts, replaced_at)
     SELECT id, response, working, score, correct, feedback, model, ts, ? FROM attempts WHERE id = ?`,
    now,
    attemptId,
  );
  ctx.db.run(
    "UPDATE attempts SET response = ?, working = ?, score = ?, correct = ?, feedback = ?, model = ?, ts = ? WHERE id = ?",
    a.response,
    a.working ?? null,
    a.score,
    a.correct ? 1 : 0,
    a.feedback,
    a.model ?? null,
    now,
    attemptId,
  );
}

export function appealAttempt(
  ctx: StoreContext,
  itemId: string,
  attemptId: number,
  a: { reason: string | null; score: number; correct: boolean; feedback: string; model: string | null },
): { mastery: MasteryEstimate | null } {
  return ctx.db.tx(() => {
    const item = ctx.store.item(itemId);
    const attempt = item.attempts.find((x) => x.id === attemptId);
    if (!attempt) throw new StateError("not_found", "Answer not found.");
    if (attempt.appeal) throw new StateError("conflict", "This answer already has a second opinion.");
    ctx.db.run(
      "INSERT INTO appeals (attempt_id, reason, original_score, score, correct, feedback, model, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      attemptId,
      a.reason,
      attempt.score,
      a.score,
      a.correct ? 1 : 0,
      a.feedback,
      a.model,
      ctx.iso(),
    );
    ctx.db.run("UPDATE attempts SET score = ?, correct = ? WHERE id = ?", a.score, a.correct ? 1 : 0, attemptId);
    if (item.attempts[0]?.id !== attemptId) return { mastery: null };
    return { mastery: ctx.store.rescoreEvidence(item.conceptId, `item:${itemId}`, a.score) };
  });
}
