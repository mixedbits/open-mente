// Flashcards and their spaced repetition (FSRS).
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { createEmptyCard, Rating, type Card, type FSRS, type Grade } from "ts-fsrs";
import { StateError } from "../errors.ts";
import type { MasteryEstimate } from "../mastery.ts";
import type { CardView } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

/** Self-rated recall → evidence score (spaced-repetition reviews are self-graded). */
const RATING_SCORE: Record<Grade, number> = { [Rating.Again]: 0, [Rating.Hard]: 0.6, [Rating.Good]: 0.85, [Rating.Easy]: 1 };

export function addCard(ctx: StoreContext, conceptId: string, front: string, back: string): string {
  const same = ctx.db.get<{ id: string }>("SELECT id FROM cards WHERE concept_id = ? AND lower(trim(front)) = lower(trim(?))", ctx.store.studiedAs(conceptId), front);
  if (same) return same.id;
  const id = randomUUID();
  const card = createEmptyCard(ctx.now());
  ctx.db.run(
    "INSERT INTO cards (id, concept_id, front, back, fsrs, due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    id,
    ctx.store.studiedAs(conceptId),
    front,
    back,
    JSON.stringify(card),
    card.due.toISOString(),
    ctx.iso(),
  );
  return id;
}

export function dueCards(ctx: StoreContext, goalId: string, limit = 50): CardView[] {
  return cardsWhere(ctx, "c.goal_id = ? AND k.due <= ?", [goalId, ctx.iso()], limit);
}

export function allCards(ctx: StoreContext, goalId: string): CardView[] {
  return cardsWhere(ctx, "c.goal_id = ?", [goalId], 10_000);
}

export function cardsWhere(ctx: StoreContext, where: string, params: string[], limit: number): CardView[] {
  return ctx.db
    .all<{ id: string; concept_id: string; front: string; back: string; due: string; fsrs: string }>(
      `SELECT k.id, k.concept_id, k.front, k.back, k.due, k.fsrs FROM cards k JOIN concepts c ON c.id = k.concept_id
       WHERE ${where} ORDER BY k.due LIMIT ?`,
      ...params,
      limit,
    )
    .map((r) => {
      const card = JSON.parse(r.fsrs) as Card;
      return { id: r.id, conceptId: r.concept_id, front: r.front, back: r.back, due: r.due, reps: card.reps, lapses: card.lapses };
    });
}

export function reviewCard(ctx: StoreContext, scheduler: FSRS, cardId: string, rating: Grade): { due: string; mastery: MasteryEstimate } {
  return ctx.db.tx(() => {
    const row = ctx.db.get<{ concept_id: string; fsrs: string }>("SELECT concept_id, fsrs FROM cards WHERE id = ?", cardId);
    if (!row) throw new StateError("not_found", "Card not found.");
    const now = ctx.now();
    const { card, log } = scheduler.next(JSON.parse(row.fsrs) as Card, now, rating);
    ctx.db.run("UPDATE cards SET fsrs = ?, due = ? WHERE id = ?", JSON.stringify(card), card.due.toISOString(), cardId);
    ctx.db.run("INSERT INTO review_log (card_id, rating, ts, fsrs_log) VALUES (?, ?, ?, ?)", cardId, rating, now.toISOString(), JSON.stringify(log));
    const mastery = ctx.store.recordEvidence(row.concept_id, { kind: "review", score: RATING_SCORE[rating], grader: "self" });
    return { due: card.due.toISOString(), mastery };
  });
}
