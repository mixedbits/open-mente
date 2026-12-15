// Raising the target (G2): additions proposed for an approved roadmap.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import { orderedConcepts, type Draft } from "../../planner/draft.ts";
import { ExtensionSchema, mergeExtension, type Extension } from "../../planner/extend.ts";
import { timeFit } from "../../planner/timefit.ts";
import type { TargetLevel, ExtensionView } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { atLeastProficient } from "../mastery.ts";

export function saveExtension(ctx: StoreContext, goalId: string, e: { targetLevel: TargetLevel; targetNote: string | null; extension: Extension; model: string; attempts: number; feedback: string | null }): ExtensionView {
  return ctx.db.tx(() => {
    ctx.db.run("UPDATE plan_extensions SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    const id = ctx.db.run(
      "INSERT INTO plan_extensions (goal_id, status, target_level, target_note, body, created_at) VALUES (?, 'draft', ?, ?, ?, ?)",
      goalId,
      e.targetLevel,
      e.targetNote,
      JSON.stringify({ extension: e.extension, model: e.model, attempts: e.attempts, feedback: e.feedback }),
      ctx.iso(),
    ).lastInsertRowid;
    return extensionById(ctx, goalId, Number(id))!;
  });
}

export function extensionById(ctx: StoreContext, goalId: string, id: number): ExtensionView | undefined {
  const row = ctx.db.get<{ id: number; status: ExtensionView["status"]; target_level: TargetLevel; target_note: string | null; body: string; created_at: string }>(
    "SELECT * FROM plan_extensions WHERE id = ? AND goal_id = ?",
    id,
    goalId,
  );
  if (!row) return undefined;
  const body = JSON.parse(row.body) as { extension: unknown; model: string };
  const extension = ExtensionSchema.parse(body.extension);
  const goal = ctx.store.getGoal(goalId);
  const base = ctx.store.currentPlan(goalId)?.plan.draft;
  const addedHours = extension.concepts.reduce((sum, c) => sum + c.estHours, 0);
  const profileMinutes = ctx.db.get<{ m: number | null }>("SELECT SUM(minutes) AS m FROM slots WHERE learner_id = ?", goal.learnerId)?.m ?? 0;
  return {
    id: row.id,
    status: row.status,
    targetLevel: row.target_level,
    targetNote: row.target_note,
    extension,
    model: body.model,
    addedHours,
    timeFit: timeFit({
      // Once approved, the additions are already part of the plan.
      studyHours: (base?.concepts ?? []).reduce((sum, c) => sum + c.estHours, 0) + (row.status === "approved" ? 0 : addedHours),
      weeklyHours: goal.weeklyHours,
      deadline: goal.deadline,
      profileWeeklyHours: profileMinutes / 60,
      today: ctx.now(),
    }),
    createdAt: row.created_at,
  };
}

export function pendingExtension(ctx: StoreContext, goalId: string): ExtensionView | undefined {
  const row = ctx.db.get<{ id: number }>("SELECT id FROM plan_extensions WHERE goal_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1", goalId);
  return row ? extensionById(ctx, goalId, row.id) : undefined;
}

export function discardExtension(ctx: StoreContext, goalId: string, id: number): void {
  ctx.db.run("UPDATE plan_extensions SET status = 'discarded' WHERE id = ? AND goal_id = ? AND status = 'draft'", id, goalId);
}

/** The ids of the roadmap's existing concepts by their key in the plan, through their titles (unique per goal). */
function idsByKey(ctx: StoreContext, goalId: string, base: Draft): Map<string, string> {
  const idByTitle = new Map(ctx.db.all<{ id: string; title: string }>("SELECT id, title FROM concepts WHERE goal_id = ?", goalId).map((r) => [r.title, r.id]));
  const idOf = new Map<string, string>();
  for (const c of base.concepts) {
    const cid = idByTitle.get(c.title);
    if (cid) idOf.set(c.key, cid);
  }
  return idOf;
}

/** Add the concepts the roadmap doesn't have yet, then the prerequisites of the added ones; `idOf` takes their ids. */
function appendConcepts(ctx: StoreContext, goalId: string, merged: Draft, ext: Extension, idOf: Map<string, string>): void {
  for (const c of orderedConcepts(merged)) {
    if (idOf.has(c.key)) continue;
    const cid = ctx.store.addConcept(goalId, { title: c.title, pack: c.pack, kind: c.kind, masteryCriteria: c.masteryCriteria, estHours: c.estHours });
    ctx.db.run("UPDATE concepts SET anchor_ref = ?, enrichment = ?, big = ? WHERE id = ?", c.anchorRef ?? null, c.enrichment ? 1 : 0, c.big ? 1 : 0, cid);
    idOf.set(c.key, cid);
  }
  for (const c of ext.concepts) {
    for (const p of c.prereqs) {
      const from = idOf.get(p);
      if (from) ctx.store.addPrereq(from, idOf.get(c.key)!);
    }
  }
}

/** Add the new milestones after the existing ones. */
function appendMilestones(ctx: StoreContext, goalId: string, ext: Extension, idOf: Map<string, string>): void {
  const start = ctx.db.get<{ n: number | null }>("SELECT MAX(position) AS n FROM milestones WHERE goal_id = ?", goalId)?.n ?? -1;
  ext.milestones.forEach((m, i) => {
    const mid = randomUUID();
    ctx.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES (?, ?, ?, ?, ?)", mid, goalId, m.title, m.checkpoint, start + 1 + i);
    for (const k of m.conceptKeys) ctx.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES (?, ?)", mid, idOf.get(k)!);
  });
}

/**
 * A higher target needs everything below it: concepts made optional by an earlier lowering are required again.
 * A milestone passed while some of its concepts were optional is open again if one of them isn't proficient yet.
 * How many concepts are required again.
 */
function requireOptionalAgain(ctx: StoreContext, goalId: string): number {
  const wasOptional = ctx.db.all<{ id: string }>("SELECT id FROM concepts WHERE goal_id = ? AND optional = 1", goalId).map((r) => r.id);
  const restored = ctx.db.run("UPDATE concepts SET optional = 0 WHERE goal_id = ? AND optional = 1", goalId).changes;
  if (wasOptional.length) {
    const status = new Map(ctx.store.concepts(goalId).map((c) => [c.id, c.status]));
    for (const m of ctx.store.milestones(goalId)) {
      if (m.passedAt && m.conceptIds.some((c) => wasOptional.includes(c) && !atLeastProficient(status.get(c) ?? "locked"))) {
        ctx.db.run("UPDATE milestones SET passed_at = NULL WHERE id = ?", m.id);
      }
    }
  }
  return restored;
}

export function approveExtension(ctx: StoreContext, goalId: string, id: number): ExtensionView {
  return ctx.db.tx(() => {
    const view = extensionById(ctx, goalId, id);
    if (!view) throw new StateError("not_found", "Those additions weren't found.");
    if (view.status !== "draft") throw new StateError("conflict", "Only proposed additions can be approved.");
    const approved = ctx.db.get<{ id: number }>("SELECT id FROM plans WHERE goal_id = ? AND status = 'approved'", goalId);
    if (!approved) throw new StateError("conflict", "This goal has no approved roadmap to extend.");
    const plan = ctx.store.plan(approved.id)!;
    const base = plan.plan.draft;
    const ext = view.extension;
    const idOf = idsByKey(ctx, goalId, base);
    const merged = mergeExtension(base, ext);
    appendConcepts(ctx, goalId, merged, ext, idOf);
    appendMilestones(ctx, goalId, ext, idOf);
    ctx.db.run("UPDATE plans SET body = ? WHERE id = ?", JSON.stringify({ ...plan.plan, draft: merged }), approved.id);
    const restored = requireOptionalAgain(ctx, goalId);
    const before = ctx.store.getGoal(goalId);
    ctx.db.run("UPDATE goals SET target_level = ?, target_note = ?, updated_at = ? WHERE id = ?", view.targetLevel, view.targetNote, ctx.iso(), goalId);
    ctx.db.run("UPDATE plan_extensions SET status = 'approved', approved_at = ? WHERE id = ?", ctx.iso(), id);
    ctx.store.addJournal(
      goalId,
      "plan",
      `Target raised from ${before.targetLevel} to ${view.targetLevel}: ${ext.concepts.length} concepts in ${ext.milestones.length} milestones added (about ${view.addedHours} hours)${restored ? `; ${restored} optional concept${restored === 1 ? " is" : "s are"} required again` : ""}.`,
    );
    return extensionById(ctx, goalId, id)!;
  });
}
