import { datedEvents } from "../../planner/events.ts";
// Roadmaps: drafts, approving one into a concept graph, reopening it and starting it over.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import { orderedConcepts, type ConceptDraft, type Draft } from "../../planner/draft.ts";
import { StoredPlanSchema, type StoredPlan } from "../../planner/planner.ts";
import { timeFit } from "../../planner/timefit.ts";
import type { Goal, PlanView, MilestoneView } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { releaseSameAs, family } from "./same-as.ts";
import { forgetUnusedTexts } from "../build-records.ts";

export function rejectDraft(ctx: StoreContext, goalId: string, planId: number): void {
  ctx.db.tx(() => {
    const row = ctx.db.get<{ status: string }>("SELECT status FROM plans WHERE id = ? AND goal_id = ?", planId, goalId);
    if (!row) throw new StateError("not_found", "Plan not found.");
    if (row.status !== "draft") throw new StateError("conflict", "Only a draft roadmap can be rejected.");
    ctx.db.run("UPDATE plans SET status = 'discarded' WHERE id = ?", planId);
    ctx.store.addJournal(goalId, "plan", "Draft roadmap rejected.");
  });
}

/**
 * The plan with its topics covered by the goals that covered them before (D96). `kept`: the goal's slug, by the
 * title the topic had.
 * By name; and where the planner renamed the topic, by the new concept whose name is closest to it
 * (half or more of the two names' words in common), each topic to one concept.
 */
function keepCoverage(plan: StoredPlan, kept: Map<string, string>): StoredPlan {
  const words = (t: string) => new Set(t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !["and", "the", "for", "with", "review", "introduction", "basics"].includes(w)));
  const close = (a: string, b: string) => {
    const [x, y] = [words(a), words(b)];
    const both = [...x].filter((w) => y.has(w)).length;
    return both ? both / (x.size + y.size - both) : 0;
  };
  const to = new Map<string, string>();
  for (const [title, slug] of kept) {
    const free = plan.draft.concepts.filter((c) => !c.coveredBy && !c.sameAs && !to.has(c.key));
    const same = free.find((c) => c.title.toLowerCase() === title.toLowerCase());
    const best = same ?? free.map((c) => ({ c, n: close(c.title, title) })).sort((a, b) => b.n - a.n).find((x) => x.n >= 0.5)?.c;
    if (best) to.set(best.key, slug);
  }
  return { ...plan, draft: { ...plan.draft, concepts: plan.draft.concepts.map((c) => ({ ...c, coveredBy: c.coveredBy ?? to.get(c.key) ?? null })) } };
}

export function saveDraftPlan(ctx: StoreContext, goalId: string, plan: StoredPlan): PlanView {
  return ctx.db.tx(() => {
    // A new draft in place of a reopened one keeps which goals cover its topics (D96), for the topics it still has by name.
    const before = ctx.db.get<{ body: string }>("SELECT body FROM plans WHERE goal_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1", goalId);
    const kept = new Map<string, string>();
    if (before) for (const c of (JSON.parse(before.body) as StoredPlan).draft.concepts) if (c.coveredBy) kept.set(c.title, c.coveredBy);
    if (kept.size) plan = keepCoverage(plan, kept);
    // Only the newest draft matters; older unapproved drafts are discarded.
    ctx.db.run("UPDATE plans SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    const id = ctx.db.run(
      "INSERT INTO plans (goal_id, status, body, created_at) VALUES (?, 'draft', ?, ?)",
      goalId,
      JSON.stringify(plan),
      ctx.iso(),
    ).lastInsertRowid;
    return ctx.store.plan(id)!;
  });
}

export function plan(ctx: StoreContext, id: number): PlanView | undefined {
  const row = ctx.db.get<{ id: number; status: PlanView["status"]; body: string; created_at: string; approved_at: string | null }>(
    "SELECT * FROM plans WHERE id = ?",
    id,
  );
  if (!row) return undefined;
  return { id: row.id, status: row.status, plan: StoredPlanSchema.parse(JSON.parse(row.body)), createdAt: row.created_at, approvedAt: row.approved_at };
}

export function currentPlan(ctx: StoreContext, goalId: string): PlanView | undefined {
  const row = ctx.db.get<{ id: number }>(
    `SELECT id FROM plans WHERE goal_id = ? AND status IN ('approved','draft')
     ORDER BY (status = 'approved') DESC, id DESC LIMIT 1`,
    goalId,
  );
  const view = row ? ctx.store.plan(row.id) : undefined;
  if (!view) return undefined;
  const goal = ctx.store.getGoal(goalId);
  const profileMinutes = ctx.db.get<{ m: number | null }>("SELECT SUM(minutes) AS m FROM slots WHERE learner_id = ?", goal.learnerId)?.m ?? 0;
  const optional = ctx.store.optionalTitles(goalId);
  // A concept broken down into a sub-goal counts with that roadmap's hours once it's approved (H2).
  const expanded = new Map<string, number>();
  if (view.status === "approved") {
    for (const g of ctx.db.all<{ id: string; title: string }>(
      "SELECT g.id, c.title FROM goals g JOIN concepts c ON c.id = g.parent_concept_id WHERE g.parent_goal_id = ?",
      goalId,
    )) {
      const sub = ctx.store.currentPlan(g.id);
      if (sub?.status === "approved") expanded.set(g.title, sub.plan.timeFit.studyHours);
    }
  }
  // So do topics covered by a goal of its own (D96): that goal has its own hours and its own date.
  for (const r of ctx.db.all<{ title: string }>("SELECT title FROM concepts WHERE goal_id = ? AND covered_by IS NOT NULL", goalId)) expanded.set(r.title, 0);
  // Concepts studied in another goal (D93) take their hours there.
  const elsewhere = new Set(ctx.db.all<{ title: string }>("SELECT title FROM concepts WHERE goal_id = ? AND same_as IS NOT NULL", goalId).map((r) => r.title));
  const required = view.plan.draft.concepts.filter((c) => !optional.has(c.title) && !elsewhere.has(c.title) && !(view.status === "draft" && c.sameAs));
  view.plan.timeFit = timeFit({
    // Optional concepts (beyond a lowered target) aren't part of the required roadmap.
    // (In a draft the concepts aren't made yet: those the planner marked as the same as another goal's count there too.)
    studyHours: required.reduce((sum, c) => sum + (expanded.get(c.title) ?? c.estHours), 0),
    weeklyHours: goal.weeklyHours,
    deadline: goal.deadline,
    profileWeeklyHours: profileMinutes / 60,
    today: ctx.now(),
  });
  // A course's dates (SC3): planned back from each, not only the goal's own.
  if (view.status === "approved") {
    const done = new Set(ctx.store.concepts(goalId).filter((c) => c.status === "proficient" || c.status === "mastered").map((c) => c.id));
    const events = datedEvents(ctx, goalId, view.plan.timeFit, required.map((c) => ({ title: c.title, hours: expanded.get(c.title) ?? c.estHours })), done, goal.weeklyHours);
    // (Beside the goal's own fit, which is about its deadline: the page flags a date that doesn't fit.)
    if (events.length) view.plan.timeFit = { ...view.plan.timeFit, events };
  }
  return view;
}

/**
 * A concept just made from an approved draft takes up what the draft says of the learner's other goals: the goal
 * that covered it (D96), and the concept of another goal it is the same as (D93). `linked`: the concepts of other
 * goals that concepts of this roadmap are already studied as.
 */
function linkToOtherGoals(ctx: StoreContext, goalId: string, c: ConceptDraft, id: string, linked: Set<string>): void {
  // Covered by a goal of the learner's before the roadmap was reopened (D96): again, if that goal can still cover it.
  if (c.coveredBy && ctx.store.coverCandidates(id).some((g) => g.slug === c.coveredBy)) {
    ctx.db.run("UPDATE concepts SET covered_by = (SELECT id FROM goals WHERE slug = ?) WHERE id = ?", c.coveredBy, id);
  }
  // Planned as the same as a concept of another goal (D93): studied there, if that concept is still there to be.
  if (c.sameAs && typeof c.sameAs === "object" && !c.big) {
    const other = ctx.db.get<{ id: string; same_as: string | null; goal_id: string; big: number }>("SELECT id, same_as, goal_id, big FROM concepts WHERE id = ?", c.sameAs.conceptId);
    const target = other?.same_as ?? other?.id;
    const own = target ? ctx.db.get<{ goal_id: string; big: number }>("SELECT goal_id, big FROM concepts WHERE id = ?", target) : undefined;
    // (As when linking by hand: never within one goal's family, and one concept of this roadmap per concept there.)
    if (target && own && ctx.store.learnerOf(own.goal_id).id === ctx.store.learnerOf(goalId).id && family(ctx, own.goal_id) !== family(ctx, goalId) && !linked.has(target) && own.big !== 1 && !ctx.store.hasOwnRoadmap(target)) {
      ctx.db.run("UPDATE concepts SET same_as = ? WHERE id = ?", target, id);
      linked.add(target);
    }
  }
}

export function approvePlan(ctx: StoreContext, goalId: string, planId: number): PlanView {
  return ctx.db.tx(() => {
    const view = ctx.store.plan(planId);
    if (!view || ctx.db.get<{ goal_id: string }>("SELECT goal_id FROM plans WHERE id = ?", planId)?.goal_id !== goalId) {
      throw new StateError("not_found", "Plan not found.");
    }
    if (view.status !== "draft") throw new StateError("conflict", "Only a draft plan can be approved.");
    if (ctx.db.get("SELECT 1 FROM concepts WHERE goal_id = ?", goalId)) {
      throw new StateError("conflict", "This goal already has a roadmap.");
    }
    const draft: Draft = view.plan.draft;
    const idOf = new Map<string, string>();
    const linked = new Set<string>();
    for (const c of orderedConcepts(draft)) {
      const id = ctx.store.addConcept(goalId, {
        title: c.title,
        pack: c.pack,
        kind: c.kind,
        masteryCriteria: c.masteryCriteria,
        estHours: c.estHours,
      });
      ctx.db.run("UPDATE concepts SET anchor_ref = ?, enrichment = ?, big = ? WHERE id = ?", c.anchorRef ?? null, c.enrichment ? 1 : 0, c.big ? 1 : 0, id);
      idOf.set(c.key, id);
      linkToOtherGoals(ctx, goalId, c, id, linked);
    }
    for (const c of draft.concepts) for (const p of c.prereqs) ctx.store.addPrereq(idOf.get(p)!, idOf.get(c.key)!);
    draft.milestones.forEach((m, i) => {
      const mid = randomUUID();
      ctx.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES (?, ?, ?, ?, ?)", mid, goalId, m.title, m.checkpoint, i);
      for (const k of m.conceptKeys) ctx.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES (?, ?)", mid, idOf.get(k)!);
    });
    ctx.db.run("UPDATE plans SET status = 'approved', approved_at = ? WHERE id = ?", ctx.iso(), planId);
    ctx.db.run("UPDATE goals SET updated_at = ? WHERE id = ?", ctx.iso(), goalId);
    const tf = view.plan.timeFit;
    ctx.store.addJournal(
      goalId,
      "plan",
      `Roadmap approved: ${draft.concepts.length} concepts in ${draft.milestones.length} milestones, about ${tf.totalHours} hours (finish around ${tf.projectedFinish}).`,
    );
    return ctx.store.plan(planId)!;
  });
}

export function hasProgress(ctx: StoreContext, goalId: string): boolean {
  const concepts = "SELECT id FROM concepts WHERE goal_id = ?";
  return !!ctx.db.get(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM evidence WHERE concept_id IN (${concepts}))
       OR EXISTS (SELECT 1 FROM attempts a JOIN items i ON i.id = a.item_id WHERE i.concept_id IN (${concepts}))
       OR EXISTS (SELECT 1 FROM review_log r JOIN cards c ON c.id = r.card_id WHERE c.concept_id IN (${concepts}))
       OR EXISTS (SELECT 1 FROM sessions WHERE goal_id = ? AND started_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM goals WHERE parent_goal_id = ?)`,
    goalId,
    goalId,
    goalId,
    goalId,
    goalId,
  );
}

export function reopenPlan(ctx: StoreContext, goalId: string): PlanView {
  return ctx.db.tx(() => {
    if (ctx.store.hasProgress(goalId)) {
      throw new StateError("conflict", "You've already made progress on this roadmap, so it can't be rebuilt yet.");
    }
    const approved = ctx.db.get<{ id: number }>("SELECT id FROM plans WHERE goal_id = ? AND status = 'approved'", goalId);
    if (!approved) throw new StateError("not_found", "This goal has no approved roadmap.");
    // Any newer draft is superseded by the reopened one; additions proposed for the old roadmap go too.
    ctx.db.run("UPDATE plans SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    ctx.db.run("UPDATE plan_extensions SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    // Topics covered by a goal of the learner's (D96) are remembered in the plan, so approving it again covers them again.
    const coveredBy = new Map(ctx.db.all<{ title: string; slug: string }>("SELECT c.title, g.slug FROM concepts c JOIN goals g ON g.id = c.covered_by WHERE c.goal_id = ?", goalId).map((r) => [r.title, r.slug]));
    if (coveredBy.size) {
      const plan = ctx.store.plan(approved.id)!.plan;
      ctx.db.run("UPDATE plans SET body = ? WHERE id = ?", JSON.stringify({ ...plan, draft: { ...plan.draft, concepts: plan.draft.concepts.map((c) => ({ ...c, coveredBy: coveredBy.get(c.title) ?? null })) } }), approved.id);
    }
    ctx.db.run("UPDATE plans SET status = 'draft', approved_at = NULL WHERE id = ?", approved.id);
    ctx.db.run("DELETE FROM sessions WHERE goal_id = ?", goalId);
    // Assessments of the old roadmap lose their concepts and questions.
    ctx.db.run("UPDATE assessments SET status = 'abandoned' WHERE goal_id = ? AND status IN ('preparing','open')", goalId);
    ctx.db.run("DELETE FROM milestones WHERE goal_id = ?", goalId);
    ctx.db.run("DELETE FROM concepts WHERE goal_id = ?", goalId);
    ctx.db.run("UPDATE goals SET updated_at = ? WHERE id = ?", ctx.iso(), goalId);
    // The lessons' records went with them (PX1): so does text no other record uses.
    forgetUnusedTexts(ctx.db);
    ctx.store.addJournal(goalId, "plan", "Roadmap reopened for changes before any study.");
    return ctx.store.plan(approved.id)!;
  });
}

export function redoImpact(ctx: StoreContext, goalId: string): { concepts: number; withProgress: number; attempts: number; cards: number; sessions: number; subgoals: string[]; covered: string[] } {
  // This goal and every roadmap below it: their progress goes too.
  const below = ctx.store.descendants(goalId);
  const goals = [goalId, ...below.map((g) => g.id)];
  const marks = goals.map(() => "?").join(",");
  const ids = `SELECT id FROM concepts WHERE goal_id IN (${marks})`;
  const n = (sql: string) => ctx.db.get<{ n: number }>(sql, ...goals)!.n;
  return {
    concepts: n(`SELECT COUNT(*) AS n FROM concepts WHERE goal_id IN (${marks})`),
    withProgress: n(`SELECT COUNT(DISTINCT concept_id) AS n FROM evidence WHERE concept_id IN (${ids})`),
    attempts: n(`SELECT COUNT(*) AS n FROM attempts a JOIN items i ON i.id = a.item_id WHERE i.concept_id IN (${ids})`),
    cards: n(`SELECT COUNT(*) AS n FROM cards WHERE concept_id IN (${ids})`),
    sessions: n(`SELECT COUNT(*) AS n FROM sessions WHERE goal_id IN (${marks}) AND started_at IS NOT NULL`),
    subgoals: ctx.store.descendants(goalId).map((g) => g.statement),
    // Topics a goal of the learner's covers (D96): the link goes with the roadmap; those goals stay.
    covered: ctx.db.all<{ title: string }>(`SELECT title FROM concepts WHERE goal_id IN (${marks}) AND covered_by IS NOT NULL`, ...goals).map((r) => r.title),
  };
}

export function redoRoadmap(ctx: StoreContext, goalId: string): Goal[] {
  return ctx.db.tx(() => {
    const impact = ctx.store.redoImpact(goalId);
    if (impact.concepts === 0 && !ctx.db.get("SELECT 1 FROM plans WHERE goal_id = ? AND status IN ('approved','draft')", goalId)) {
      throw new StateError("not_found", "This goal has no roadmap to start over.");
    }
    const below = ctx.store.descendants(goalId);
    // Other goals may study some of their concepts here (D93): what is recorded on those goes back to them first.
    for (const g of [{ id: goalId }, ...below]) releaseSameAs(ctx, g.id);
    ctx.db.run("UPDATE plans SET status = 'discarded' WHERE goal_id = ? AND status IN ('approved','draft')", goalId);
    ctx.db.run("UPDATE plan_extensions SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
    ctx.db.run("DELETE FROM sessions WHERE goal_id = ?", goalId);
    // Every check of the old roadmap goes, finished ones too: the new roadmap gets its own starting-point check.
    ctx.db.run("UPDATE assessments SET status = 'abandoned' WHERE goal_id = ?", goalId);
    ctx.db.run("DELETE FROM milestones WHERE goal_id = ?", goalId);
    // Sub-goals go first (explicitly: their rows hang on these concepts), then the concepts and all recorded on them.
    for (const g of [...below].reverse()) ctx.db.run("DELETE FROM goals WHERE id = ?", g.id);
    ctx.db.run("DELETE FROM concepts WHERE goal_id = ?", goalId);
    ctx.db.run("UPDATE goals SET updated_at = ? WHERE id = ?", ctx.iso(), goalId);
    forgetUnusedTexts(ctx.db);
    ctx.store.addJournal(
      goalId,
      "plan",
      `Roadmap started over: ${impact.concepts} concepts removed (${impact.withProgress} with graded work, ${impact.attempts} practice answers, ${impact.cards} flashcards)${
        impact.subgoals.length ? `, and ${impact.subgoals.length} topic roadmap${impact.subgoals.length === 1 ? "" : "s"}` : ""
      }.`,
    );
    return below;
  });
}

export function milestones(ctx: StoreContext, goalId: string): MilestoneView[] {
  const rows = ctx.db.all<{ id: string; title: string; checkpoint: string; passedAt: string | null; covers: string | null }>(
    "SELECT id, title, checkpoint, passed_at AS passedAt, covers FROM milestones WHERE goal_id = ? ORDER BY position",
    goalId,
  );
  return rows.map(({ covers, ...m }) => ({
    ...m,
    // An exam row's checkpoint covers more than its own milestone (SC3).
    ...(covers ? { covers: JSON.parse(covers) as string[] } : {}),
    conceptIds: ctx.db
      .all<{ concept_id: string }>(
        `SELECT mc.concept_id FROM milestone_concepts mc JOIN concepts c ON c.id = mc.concept_id
         WHERE mc.milestone_id = ? ORDER BY c.position`,
        m.id,
      )
      .map((r) => r.concept_id),
  }));
}
