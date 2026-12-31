// Sub-goals (H2): a topic studied in a roadmap of its own, made for it or a goal the learner already had (D96).
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { StateError } from "../errors.ts";
import { type Goal, MAX_SUBGOAL_DEPTH } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { GOALS, toGoal, type GoalRow } from "./rows.ts";
import { notShared, family } from "./same-as.ts";
import { atLeastProficient } from "../mastery.ts";

export function hasOwnRoadmap(ctx: StoreContext, conceptId: string): boolean {
  return !!ctx.db.get("SELECT 1 FROM goals WHERE parent_concept_id = ? UNION ALL SELECT 1 FROM concepts WHERE id = ? AND covered_by IS NOT NULL", conceptId, conceptId);
}

/** The goals a goal's progress rests on: its topics' sub-goals and the goals that cover its topics, and theirs in turn. */
export function restsOn(ctx: StoreContext, goalId: string, seen = new Set<string>()): Set<string> {
  for (const r of ctx.db.all<{ id: string }>(
    "SELECT id FROM goals WHERE parent_goal_id = ? UNION SELECT covered_by AS id FROM concepts WHERE goal_id = ? AND covered_by IS NOT NULL",
    goalId,
    goalId,
  )) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    restsOn(ctx, r.id, seen);
  }
  return seen;
}

/** Words that say nothing about a topic: left out when topics and goals are compared. */
const LITTLE = new Set(
    "a an the of to and or for in on with at by from as is are it its this that i my me you your want learn learning understand understanding become be get study basics basic introduction intro review how what why when about level can able using use them each one two more most well enough simple short first key main idea ideas concept concepts topic topics part know knows explain explains solve solves compute computes apply applies given problem problems question questions words own".split(" "),
);
// (Accents aside, and a plural's s: "matrices" and "matrix" still differ, which the tutor's own check is for.)
const words = (s: string) => new Set(s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !LITTLE.has(w)).map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)));

export function coverCandidates(ctx: StoreContext, conceptId: string): { slug: string; statement: string; mastered: number; total: number; fit: boolean; matches: string[] }[] {
  const c = ctx.db.get<{ goal_id: string; title: string; mastery_criteria: string }>("SELECT goal_id, title, mastery_criteria FROM concepts WHERE id = ?", conceptId);
  if (!c) throw new StateError("not_found", "Concept not found.");
  const mine = family(ctx, c.goal_id);
  const context = ctx.db.get<{ context: string | null }>("SELECT context FROM goals WHERE parent_concept_id = ?", conceptId)?.context ?? "";
  const called = words(c.title);
  const topic = words(`${c.title} ${c.mastery_criteria} ${context}`);
  const out = [];
  for (const g of ctx.db.all<{ id: string; slug: string; statement: string; space: number | null }>("SELECT id, slug, statement, space FROM goals WHERE id != ? AND learner_id = (SELECT learner_id FROM goals WHERE id = ?) ORDER BY created_at DESC", c.goal_id, c.goal_id)) {
    if (g.space || family(ctx, g.id) === mine) continue;
    if ([...restsOn(ctx, g.id)].some((x) => family(ctx, x) === mine)) continue;
    const concepts = ctx.store.concepts(g.id);
    const required = concepts.filter((x) => !x.optional);
    if (!required.length) continue;
    const name = words(g.statement);
    const inside = new Set(name);
    // The goal's concepts that share words with the topic, the ones sharing most first.
    const shared = [];
    for (const x of concepts) {
      const w = words(x.title);
      for (const v of w) inside.add(v);
      const n = [...w].filter((v) => topic.has(v)).length;
      if (n) shared.push({ title: x.title, n: n + [...w].filter((v) => called.has(v)).length });
    }
    const [small, big] = called.size <= name.size ? [called, name] : [name, called];
    const sameName = small.size > 0 && [...small].every((w) => big.has(w));
    const hit = [...topic].filter((w) => inside.has(w)).length;
    const overlap = topic.size ? hit / topic.size : 0;
    const fit = sameName || (called.size > 0 && [...called].every((w) => inside.has(w))) || (hit >= 2 && overlap >= 0.5);
    out.push({ slug: g.slug, statement: g.statement, mastered: required.filter((x) => atLeastProficient(x.status)).length, total: required.length, fit, matches: shared.sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.title), score: (sameName ? 1 : 0) + overlap });
  }
  return out.sort((a, b) => Number(b.fit) - Number(a.fit) || b.score - a.score).map(({ score: _score, ...g }) => g);
}

export function coverWith(ctx: StoreContext, conceptId: string, goalSlug: string): { goalId: string; removed: Goal | null } {
  return ctx.db.tx(() => {
    const c = ctx.db.get<{ id: string; goal_id: string; title: string; same_as: string | null; covered_by: string | null }>("SELECT id, goal_id, title, same_as, covered_by FROM concepts WHERE id = ?", conceptId);
    if (!c) throw new StateError("not_found", "Concept not found.");
    const target = ctx.store.getGoal(goalSlug);
    if (!ctx.store.coverCandidates(conceptId).some((g) => g.slug === target.slug)) {
      throw new StateError("invalid", "That goal can't cover this topic: it needs a roadmap of its own, outside this goal and the goals it rests on.");
    }
    if (c.same_as) throw new StateError("conflict", "This concept is studied in another goal already.");
    // (Work recorded on the topic itself stays with it, as when a topic is given a roadmap of its own.)
    if (atLeastProficient(ctx.store.concepts(c.goal_id).find((x) => x.id === c.id)?.status ?? "locked")) throw new StateError("conflict", "You're already proficient in this topic here.");
    const sub = ctx.db.get<{ id: string }>("SELECT id FROM goals WHERE parent_concept_id = ?", c.id);
    let removed: Goal | null = null;
    if (sub) {
      if (ctx.db.get("SELECT 1 FROM concepts WHERE goal_id = ?", sub.id)) throw new StateError("conflict", "This topic already has a roadmap of its own. Start that roadmap over first.");
      removed = ctx.store.deleteGoal(sub.id);
    }
    ctx.db.run("UPDATE concepts SET covered_by = ? WHERE id = ?", target.id, c.id);
    ctx.store.addJournal(c.goal_id, "plan", `"${c.title}" is covered by your goal "${target.statement}": it is studied there, and counts here when that roadmap is done.`);
    ctx.store.addJournal(target.id, "plan", `This goal now also covers "${c.title}" in "${ctx.store.getGoal(c.goal_id).statement}".`);
    return { goalId: c.goal_id, removed };
  });
}

export function uncover(ctx: StoreContext, conceptId: string): { goalId: string } {
  const c = ctx.db.get<{ goal_id: string; title: string; covered_by: string | null }>("SELECT goal_id, title, covered_by FROM concepts WHERE id = ?", conceptId);
  if (!c) throw new StateError("not_found", "Concept not found.");
  if (!c.covered_by) throw new StateError("conflict", "This topic isn't covered by another goal.");
  ctx.db.run("UPDATE concepts SET covered_by = NULL WHERE id = ?", conceptId);
  ctx.store.addJournal(c.goal_id, "plan", `"${c.title}" is a topic of this roadmap again, not covered by another goal.`);
  return { goalId: c.goal_id };
}

export function covers(ctx: StoreContext, goalId: string): { goalSlug: string; goalStatement: string; conceptTitle: string }[] {
  return ctx.db.all("SELECT g.slug AS goalSlug, g.statement AS goalStatement, c.title AS conceptTitle FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE c.covered_by = ? ORDER BY g.created_at", goalId);
}

export function ancestors(ctx: StoreContext, goalId: string): Goal[] {
  const out: Goal[] = [];
  let g = ctx.store.getGoal(goalId);
  while (g.parentGoalId && out.length < 10) {
    g = ctx.store.getGoal(g.parentGoalId);
    out.unshift(g);
  }
  return out;
}

export function descendants(ctx: StoreContext, goalId: string): Goal[] {
  const out: Goal[] = [];
  const walk = (id: string) => {
    for (const r of ctx.db.all<GoalRow>(`${GOALS} WHERE g.parent_goal_id = ? ORDER BY g.created_at`, id)) {
      out.push(toGoal(r));
      walk(r.id);
    }
  };
  walk(goalId);
  return out;
}

export function createSubgoal(ctx: StoreContext, conceptId: string, context: string | null): Goal {
  return ctx.db.tx(() => {
    const { goal: parent, concept } = ctx.store.conceptWithGoal(conceptId);
    if (ctx.store.hasOwnRoadmap(conceptId)) throw new StateError("conflict", "This concept already has its own roadmap.");
    notShared(ctx, conceptId, "get its own roadmap");
    // Its progress would be replaced by an empty roadmap's, and what builds on it would lock again.
    if (atLeastProficient(concept.status)) throw new StateError("conflict", "You're proficient in this concept: it doesn't need its own roadmap.");
    if (ctx.store.ancestors(parent.id).length + 1 > MAX_SUBGOAL_DEPTH) {
      throw new StateError("conflict", `Roadmaps nest ${MAX_SUBGOAL_DEPTH} levels deep at most. Study this one in lessons.`);
    }
    const goal = ctx.store.createGoal({
      kind: parent.kind === "maintenance" ? "maintenance" : parent.kind === "skill" ? "skill" : "competence",
      learnerId: parent.learnerId,
      grade: parent.grade ?? null,
      statement: concept.title,
      why: `Part of "${parent.statement}".`,
      deadline: null, // time is the top goal's (D57)
      weeklyHours: parent.weeklyHours,
      selfEstimate: null,
      targetLevel: parent.targetLevel,
      targetNote: concept.masteryCriteria.slice(0, 500),
      mode: parent.mode,
      integrity: parent.integrity,
      language: parent.language,
    });
    ctx.db.run("UPDATE goals SET parent_goal_id = ?, parent_concept_id = ?, context = ?, status = ? WHERE id = ?", parent.id, conceptId, context?.trim() || null, parent.status === "paused" ? "paused" : "active", goal.id);
    ctx.store.addJournal(parent.id, "plan", `"${concept.title}" now has its own roadmap.`);
    return ctx.store.getGoal(goal.id);
  });
}
