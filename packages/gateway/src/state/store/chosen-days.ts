// A class moved to a day of the learner's own (CAL3, D211): each class keeps at most one chosen day.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { StateError } from "../errors.ts";
import type { ChosenClassDay } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

type Row = { concept_id: string; date: string; start: string | null; minutes: number | null };
const toChosen = (r: Row): ChosenClassDay => ({ conceptId: r.concept_id, date: r.date, start: r.start, minutes: r.minutes });

/** Every chosen day of one learner's classes, soonest first. */
export function listChosenDays(ctx: StoreContext, learnerId: string): ChosenClassDay[] {
  return ctx.db
    .all<Row>(
      `SELECT d.concept_id, d.date, d.start, d.minutes FROM chosen_class_days d
         JOIN concepts c ON c.id = d.concept_id JOIN goals g ON g.id = c.goal_id
        WHERE g.learner_id = ? ORDER BY d.date, d.concept_id`,
      learnerId,
    )
    .map(toChosen);
}

export function chosenDayForConcept(ctx: StoreContext, conceptId: string): ChosenClassDay | null {
  const r = ctx.db.get<Row>("SELECT concept_id, date, start, minutes FROM chosen_class_days WHERE concept_id = ?", conceptId);
  return r ? toChosen(r) : null;
}

/** Keep `conceptId`'s chosen day (replacing an earlier one). */
export function setChosenDay(ctx: StoreContext, conceptId: string, day: { date: string; start?: string | null; minutes?: number | null }): ChosenClassDay {
  const found = ctx.db.get<{ goal_id: string }>("SELECT goal_id FROM concepts WHERE id = ?", conceptId);
  if (!found) throw new StateError("not_found", "Concept not found.");
  const start = day.start ?? null;
  const minutes = day.minutes ?? null;
  ctx.db.run(
    `INSERT INTO chosen_class_days (concept_id, date, start, minutes, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(concept_id) DO UPDATE SET date = excluded.date, start = excluded.start, minutes = excluded.minutes, updated_at = excluded.updated_at`,
    conceptId,
    day.date,
    start,
    minutes,
    ctx.iso(),
  );
  return { conceptId, date: day.date, start, minutes };
}

/** Let a chosen day go ("Plan it for me", or a pass that was missed): true if there was one. */
export function clearChosenDay(ctx: StoreContext, conceptId: string): boolean {
  return ctx.db.run("DELETE FROM chosen_class_days WHERE concept_id = ?", conceptId).changes > 0;
}

/** The concept a goal has chosen for a local day, if any (the latest choice first). */
export function chosenConceptOn(ctx: StoreContext, goalId: string, date: string): string | null {
  const row = ctx.db.get<{ concept_id: string }>(
    `SELECT d.concept_id FROM chosen_class_days d JOIN concepts c ON c.id = d.concept_id
      WHERE c.goal_id = ? AND d.date = ? ORDER BY d.updated_at DESC, d.concept_id LIMIT 1`,
    goalId,
    date,
  );
  return row?.concept_id ?? null;
}
