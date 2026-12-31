// Learners (D99): any number of them, one shown at a time (`current`).
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import type { Slot, Profile, Learner } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { gradeColumns, gradeOf, type LearnerRow } from "./rows.ts";

export function toLearner(ctx: StoreContext, row: LearnerRow): Learner {
  const slots = ctx.db.all<Slot>("SELECT weekday, start, minutes FROM slots WHERE learner_id = ? ORDER BY weekday, start", row.id);
  return { id: row.id, name: row.name, language: row.language, timezone: row.timezone, grade: gradeOf(row), about: row.about, current: row.current === 1, slots };
}

export function listLearners(ctx: StoreContext): Learner[] {
  return ctx.db.all<LearnerRow>("SELECT * FROM learners ORDER BY created_at, rowid").map((r) => toLearner(ctx, r));
}

export function getLearner(ctx: StoreContext, id: string): Learner {
  const row = ctx.db.get<LearnerRow>("SELECT * FROM learners WHERE id = ?", id);
  if (!row) throw new StateError("not_found", "Learner not found.");
  return toLearner(ctx, row);
}

export function currentLearner(ctx: StoreContext): Learner | null {
  const row = ctx.db.get<LearnerRow>("SELECT * FROM learners WHERE current = 1");
  return row ? toLearner(ctx, row) : null;
}

export function currentLearnerId(ctx: StoreContext): string {
  const row = ctx.db.get<{ id: string }>("SELECT id FROM learners WHERE current = 1");
  if (!row) throw new StateError("conflict", "Set up a learner first.");
  return row.id;
}

/**
 * The learner being shown, for a goal made without naming one. The app asks for a profile before
 * a goal (`POST /api/goals`), so with nobody set up this is a script or a test working on the
 * store directly: the goal goes to a first learner made with defaults, as the workspace files
 * already assume when there is no profile.
 */
export function firstLearnerId(ctx: StoreContext, language: string): string {
  const current = ctx.db.get<{ id: string }>("SELECT id FROM learners WHERE current = 1");
  return current?.id ?? ctx.store.addLearner({ name: null, language, timezone: "UTC", slots: [] }).id;
}

export function learnerOfConcept(ctx: StoreContext, conceptId: string): string {
  const row = ctx.db.get<{ learner_id: string }>("SELECT g.learner_id FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE c.id = ?", conceptId);
  if (!row) throw new StateError("not_found", "Concept not found.");
  return row.learner_id;
}

export function learnerOf(ctx: StoreContext, goalId: string): Learner {
  const row = ctx.db.get<{ learner_id: string }>("SELECT learner_id FROM goals WHERE id = ? OR slug = ?", goalId, goalId);
  if (!row) throw new StateError("not_found", "Goal not found.");
  return ctx.store.getLearner(row.learner_id);
}

export function addLearner(ctx: StoreContext, p: Profile): Learner {
  return ctx.db.tx(() => {
    const id = randomUUID();
    const now = ctx.iso();
    ctx.db.run("UPDATE learners SET current = 0 WHERE current = 1");
    ctx.db.run("INSERT INTO learners (id, name, language, timezone, grade, level, about, current, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)", id, p.name, p.language, p.timezone, ...gradeColumns(p.grade), p.about ?? null, now, now);
    for (const s of p.slots) ctx.db.run("INSERT INTO slots (learner_id, weekday, start, minutes) VALUES (?, ?, ?, ?)", id, s.weekday, s.start, s.minutes);
    return ctx.store.getLearner(id);
  });
}

export function updateLearner(ctx: StoreContext, id: string, p: Profile): Learner {
  return ctx.db.tx(() => {
    ctx.store.getLearner(id);
    ctx.db.run("UPDATE learners SET name = ?, language = ?, timezone = ?, updated_at = ? WHERE id = ?", p.name, p.language, p.timezone, ctx.iso(), id);
    // The grade and the note about them are kept when the caller doesn't speak of them (the study-times form before LR2, tests).
    if (p.grade !== undefined) ctx.db.run("UPDATE learners SET grade = ?, level = ? WHERE id = ?", ...gradeColumns(p.grade), id);
    if (p.about !== undefined) ctx.db.run("UPDATE learners SET about = ? WHERE id = ?", p.about, id);
    ctx.db.run("DELETE FROM slots WHERE learner_id = ?", id);
    for (const s of p.slots) ctx.db.run("INSERT INTO slots (learner_id, weekday, start, minutes) VALUES (?, ?, ?, ?)", id, s.weekday, s.start, s.minutes);
    return ctx.store.getLearner(id);
  });
}

export function saveStudyPlan(ctx: StoreContext, learnerId: string, slots: readonly Slot[], courses: readonly { goalId: string; hours: number }[]): Learner {
  return ctx.db.tx(() => {
    ctx.db.run("DELETE FROM slots WHERE learner_id = ?", learnerId);
    for (const s of slots) ctx.db.run("INSERT INTO slots (learner_id, weekday, start, minutes) VALUES (?, ?, ?, ?)", learnerId, s.weekday, s.start, s.minutes);
    for (const { goalId, hours } of courses) {
      const goal = ctx.store.getGoal(goalId);
      if (goal.learnerId !== learnerId) throw new StateError("not_found", "Goal not found.");
      if (hours > 0) ctx.store.updateGoal(goal.id, { weeklyHours: hours });
      const status = hours > 0 ? "active" : "paused";
      if (goal.status === status) continue;
      // Its sub-goals are studied in its hours, so they pause and go on with it.
      for (const g of [goal, ...ctx.store.descendants(goal.id)]) {
        ctx.db.run("UPDATE goals SET status = ?, updated_at = ? WHERE id = ? AND status IN ('active', 'paused')", status, ctx.iso(), g.id);
      }
      ctx.store.addJournal(goal.id, "goal", status === "paused" ? "Paused: no study time for now." : "Study time again: no longer paused.");
    }
    return ctx.store.getLearner(learnerId);
  });
}

export function switchLearner(ctx: StoreContext, id: string): Learner {
  return ctx.db.tx(() => {
    ctx.store.getLearner(id);
    ctx.db.run("UPDATE learners SET current = 0 WHERE current = 1");
    ctx.db.run("UPDATE learners SET current = 1 WHERE id = ?", id);
    return ctx.store.getLearner(id);
  });
}

export function budgetTimezone(ctx: StoreContext): string {
  return ctx.db.get<{ timezone: string }>("SELECT timezone FROM learners ORDER BY created_at, rowid LIMIT 1")?.timezone ?? "UTC";
}

export function saveProfile(ctx: StoreContext, p: Profile): Profile {
  const current = ctx.store.currentLearner();
  return current ? ctx.store.updateLearner(current.id, p) : ctx.store.addLearner(p);
}
