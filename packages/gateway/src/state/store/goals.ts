// Goals: making, reading, editing and deleting them, and lowering a goal's target.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import { type TargetLevel, type GoalInput, type GoalPatch, type Goal, slugify } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { GOALS, gradeColumns, toGoal, type GoalRow } from "./rows.ts";
import { firstLearnerId } from "./learners.ts";
import { releaseSameAs } from "./same-as.ts";
import { forgetUnusedTexts } from "../build-records.ts";

const PATCH_COLUMNS: Record<keyof GoalPatch, string> = {
  statement: "statement",
  why: "why",
  deadline: "deadline",
  weeklyHours: "weekly_hours",
  selfEstimate: "self_estimate",
  selfEstimateNote: "self_estimate_note",
  targetLevel: "target_level",
  targetNote: "target_note",
  mode: "mode",
  integrity: "integrity",
  grade: "grade",
};

/** What a roadmap is planned from: once one is approved, changing these needs a new roadmap. */
const SCOPE_FIELDS = new Set<keyof GoalPatch>(["statement", "targetLevel", "targetNote", "selfEstimate", "selfEstimateNote"]);

const PATCH_LABELS: Record<keyof GoalPatch, string> = {
  statement: "goal",
  why: "why",
  deadline: "deadline",
  weeklyHours: "hours per week",
  selfEstimate: "starting point",
  selfEstimateNote: "starting point note",
  targetLevel: "target level",
  targetNote: "target note",
  mode: "mode",
  integrity: "graded-work setting",
  grade: "grade",
};

export function createGoal(ctx: StoreContext, input: GoalInput): Goal {
  return ctx.db.tx(() => {
    const base = slugify(input.statement);
    let slug = base;
    for (let n = 2; ctx.db.get("SELECT 1 FROM goals WHERE slug = ?", slug); n++) slug = `${base}-${n}`;
    const id = randomUUID();
    const now = ctx.iso();
    ctx.db.run(
      `INSERT INTO goals (id, learner_id, slug, kind, statement, why, deadline, weekly_hours, self_estimate, self_estimate_note,
         target_level, target_note, mode, integrity, language, created_at, updated_at, grade, level)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      // The learner it is for: named (a goal made from another goal is that goal's learner's), else the one being shown.
      input.learnerId ?? firstLearnerId(ctx, input.language),
      slug,
      input.kind,
      input.statement,
      input.why ?? null,
      input.deadline ?? null,
      input.weeklyHours,
      input.selfEstimate ?? null,
      input.selfEstimateNote ?? null,
      input.targetLevel,
      input.targetNote ?? null,
      input.mode,
      input.integrity ?? "feedback",
      input.language,
      now,
      now,
      ...gradeColumns(input.grade),
    );
    ctx.store.addJournal(id, "goal", `Goal set: ${input.statement}`);
    return ctx.store.getGoal(id);
  });
}

export function getGoal(ctx: StoreContext, id: string): Goal {
  const row = ctx.db.get<GoalRow>(`${GOALS} WHERE g.id = ? OR g.slug = ?`, id, id);
  if (!row) throw new StateError("not_found", "Goal not found.");
  return toGoal(row);
}

export function updateGoal(ctx: StoreContext, id: string, patch: GoalPatch, opts: { rebuild?: boolean } = {}): Goal {
  return ctx.db.tx(() => {
    const before = ctx.store.getGoal(id);
    const changed = (Object.keys(patch) as (keyof GoalPatch)[]).filter(
      (k) => patch[k] !== undefined && (patch[k] ?? null) !== ((before as unknown as Record<string, unknown>)[k] ?? null),
    );
    if (changed.length === 0) return before;
    const rescoped = changed.some((k) => SCOPE_FIELDS.has(k)) && !!ctx.db.get("SELECT 1 FROM concepts WHERE goal_id = ?", before.id);
    if (rescoped && ctx.store.hasProgress(before.id)) {
      throw new StateError(
        "conflict",
        "You've started this roadmap, so the goal, target and starting point it was planned for can't change. To learn something else, create a new goal.",
      );
    }
    if (rescoped && !opts.rebuild) {
      throw new StateError("conflict", "This roadmap was planned for the goal as it is: changing the goal, target or starting point means rebuilding it.");
    }
    // A grade is two columns: a school grade, or a level past school (D127).
    const sets = changed.map((k) => (k === "grade" ? "grade = ?, level = ?" : `${PATCH_COLUMNS[k]} = ?`)).join(", ");
    const values = changed.flatMap((k) => (k === "grade" ? gradeColumns(patch.grade) : [(patch[k] ?? null) as string | number | null]));
    ctx.db.run(`UPDATE goals SET ${sets}, updated_at = ? WHERE id = ?`, ...values, ctx.iso(), before.id);
    // The roadmaps made from this goal are taught at its grade (D100): they follow a change, unless one was given a grade of its own since.
    if (changed.includes("grade")) {
      for (const g of ctx.store.descendants(before.id)) {
        if ((g.grade ?? null) === (before.grade ?? null)) ctx.db.run("UPDATE goals SET grade = ?, level = ?, updated_at = ? WHERE id = ?", ...gradeColumns(patch.grade), ctx.iso(), g.id);
      }
    }
    const after = ctx.store.getGoal(before.id);
    const describe = (k: keyof GoalPatch) => {
      if (k === "weeklyHours") return `hours per week ${before.weeklyHours} → ${after.weeklyHours}`;
      if (k === "deadline") return `deadline ${before.deadline ?? "none"} → ${after.deadline ?? "none"}`;
      if (k === "mode") return `mode ${before.mode} → ${after.mode}`;
      return PATCH_LABELS[k];
    };
    ctx.store.addJournal(before.id, "goal", `Goal updated: ${changed.map(describe).join("; ")}.`);
    if (rescoped) ctx.store.reopenPlan(before.id);
    return after;
  });
}

export function deleteGoal(ctx: StoreContext, id: string): Goal {
  return ctx.db.tx(() => {
    const goal = ctx.store.getGoal(id);
    // Other goals may study some of their concepts here (D93): what is recorded on those goes back to them first.
    for (const g of [goal, ...ctx.store.descendants(goal.id)]) releaseSameAs(ctx, g.id);
    ctx.db.run("DELETE FROM goals WHERE id = ?", goal.id);
    // Its records of how things were made went with it (PX1): so does text no other record uses.
    forgetUnusedTexts(ctx.db);
    return goal;
  });
}

export function listGoals(ctx: StoreContext): Goal[] {
  return ctx.db.all<GoalRow>(`${GOALS} WHERE g.learner_id = (SELECT id FROM learners WHERE current = 1) ORDER BY g.created_at`).map(toGoal);
}

export function goalsOf(ctx: StoreContext, learnerId: string): Goal[] {
  return ctx.db.all<GoalRow>(`${GOALS} WHERE g.learner_id = ? ORDER BY g.created_at`, learnerId).map(toGoal);
}

export function allGoals(ctx: StoreContext): Goal[] {
  return ctx.db.all<GoalRow>(`${GOALS} ORDER BY g.created_at`).map(toGoal);
}

export function lowerTarget(ctx: StoreContext, goalId: string, targetLevel: TargetLevel, targetNote: string | null, conceptIds: string[]): Goal {
  return ctx.db.tx(() => {
    const before = ctx.store.getGoal(goalId);
    const mine = new Set(ctx.db.all<{ id: string }>("SELECT id FROM concepts WHERE goal_id = ?", goalId).map((r) => r.id));
    for (const id of conceptIds) {
      if (!mine.has(id)) throw new StateError("invalid", "Only this goal's concepts can be made optional.");
      ctx.db.run("UPDATE concepts SET optional = 1 WHERE id = ?", id);
    }
    // Additions proposed for a higher target no longer fit; approving them would undo this.
    ctx.db.run("UPDATE plan_extensions SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    ctx.db.run("UPDATE goals SET target_level = ?, target_note = ?, updated_at = ? WHERE id = ?", targetLevel, targetNote, ctx.iso(), goalId);
    ctx.store.addJournal(
      goalId,
      "plan",
      `Target lowered from ${before.targetLevel} to ${targetLevel}: ${conceptIds.length} concept${conceptIds.length === 1 ? "" : "s"} now optional (kept, with their progress).`,
    );
    return ctx.store.getGoal(goalId);
  });
}
