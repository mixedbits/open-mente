// The same concept in two goals (D93): studied in one of them, with everything recorded there.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { StateError } from "../errors.ts";
import type { ConceptStatus } from "../mastery.ts";
import type { StoreContext } from "./context.ts";

export function studiedAs(ctx: StoreContext, conceptId: string): string {
  return ctx.db.get<{ same_as: string | null }>("SELECT same_as FROM concepts WHERE id = ?", conceptId)?.same_as ?? conceptId;
}

/** Refuse to give a concept a roadmap of its own (or make it a big topic) while it is shared between goals. */
export function notShared(ctx: StoreContext, conceptId: string, what: string): void {
  if (ctx.db.get("SELECT 1 FROM concepts WHERE id = ? AND same_as IS NOT NULL", conceptId)) throw new StateError("conflict", `This concept is studied in another goal: it can't ${what} here. Choose "Study it here instead" first.`);
  if (ctx.db.get("SELECT 1 FROM concepts WHERE same_as = ?", conceptId)) throw new StateError("conflict", `Another goal studies this concept here, as one concept: it can't ${what}.`);
}

/**
 * A goal's concepts are about to go (the goal deleted, its roadmap started over). Where another
 * goal studies one of them, what is recorded on it is handed to that goal's concept, which is its
 * own again; any further goal that shared it follows that one. Nothing done is lost with the goal.
 */
export function releaseSameAs(ctx: StoreContext, goalId: string): void {
  for (const t of ctx.db.all<{ id: string }>("SELECT DISTINCT o.id FROM concepts o JOIN concepts c ON c.same_as = o.id WHERE o.goal_id = ?", goalId)) {
    const followers = ctx.db.all<{ id: string; goal_id: string }>("SELECT id, goal_id FROM concepts WHERE same_as = ? ORDER BY rowid", t.id).filter((f) => f.goal_id !== goalId);
    const heir = followers[0];
    if (!heir) continue;
    moveWork(ctx, t.id, heir.id);
    ctx.db.run("UPDATE concepts SET same_as = NULL WHERE id = ?", heir.id);
    // The rest follow the heir, except one in the heir's own family, which is its own again.
    for (const f of followers.slice(1)) ctx.db.run("UPDATE concepts SET same_as = ? WHERE id = ?", family(ctx, f.goal_id) === family(ctx, heir.goal_id) ? null : heir.id, f.id);
    ctx.store.recomputeMastery(heir.id);
  }
}

/** A goal's family: the top goal above it (itself, for a top goal). A goal, the goals above it and its topics' roadmaps are one plan. */
export function family(ctx: StoreContext, goalId: string): string {
  return ctx.store.ancestors(goalId)[0]?.id ?? goalId;
}

/**
 * Everything recorded on one concept becomes another's: graded work, flashcards, misunderstandings
 * (one noted on both, once), and what was earned by it: a placement out of it, and having been mastered.
 */
export function moveWork(ctx: StoreContext, from: string, to: string): void {
  ctx.db.run("UPDATE concepts SET placed_at = COALESCE(placed_at, (SELECT placed_at FROM concepts WHERE id = ?)) WHERE id = ?", from, to);
  const held = ctx.db.get<{ mastered_at: string | null }>("SELECT mastered_at FROM mastery WHERE concept_id = ?", from)?.mastered_at;
  if (held) {
    // Kept on the receiving concept's row, so the recomputation that follows still sees it was mastered.
    ctx.db.run(
      `INSERT INTO mastery (concept_id, estimate, confidence, evidence_count, updated_at, mastered_at) VALUES (?, NULL, 0, 0, ?, ?)
       ON CONFLICT (concept_id) DO UPDATE SET mastered_at = COALESCE(mastery.mastered_at, excluded.mastered_at)`,
      to, ctx.iso(), held,
    );
  }
  ctx.db.run("UPDATE evidence SET concept_id = ? WHERE concept_id = ?", to, from);
  ctx.db.run("UPDATE cards SET concept_id = ? WHERE concept_id = ?", to, from);
  ctx.db.run("DELETE FROM misconceptions WHERE concept_id = ? AND status = 'open' AND description IN (SELECT description FROM misconceptions WHERE concept_id = ? AND status = 'open')", from, to);
  ctx.db.run("UPDATE misconceptions SET concept_id = ? WHERE concept_id = ?", to, from);
  ctx.db.run("DELETE FROM mastery WHERE concept_id = ?", from);
}

export function sameAsCandidates(ctx: StoreContext, goalId: string): { goal: { slug: string; statement: string }; concepts: { id: string; title: string; status: ConceptStatus; estimate: number | null }[] }[] {
  const out = [];
  const mine = family(ctx, goalId);
  for (const g of ctx.db.all<{ id: string; slug: string; statement: string }>("SELECT id, slug, statement FROM goals WHERE id != ? AND learner_id = (SELECT learner_id FROM goals WHERE id = ?) ORDER BY created_at DESC", goalId, goalId)) {
    // Not the goals above this one or its topics' roadmaps: they are one plan, whose parts already depend on each other.
    if (family(ctx, g.id) === mine) continue;
    const concepts = ctx.store.concepts(g.id).filter((c) => !c.sameAs && !c.subgoal && !c.big).map((c) => ({ id: c.id, title: c.title, status: c.status, estimate: c.mastery.estimate }));
    if (concepts.length) out.push({ goal: { slug: g.slug, statement: g.statement }, concepts });
  }
  return out;
}

export function linkSameAs(ctx: StoreContext, conceptId: string, otherId: string): { goalId: string; otherGoalId: string } {
  return ctx.db.tx(() => {
    const here = ctx.db.get<{ id: string; goal_id: string; title: string; big: number }>("SELECT id, goal_id, title, big FROM concepts WHERE id = ?", conceptId);
    const find = (id: string) => ctx.db.get<{ id: string; goal_id: string; title: string; same_as: string | null; big: number }>("SELECT id, goal_id, title, same_as, big FROM concepts WHERE id = ?", id);
    let other = find(otherId);
    // One that is itself studied elsewhere stands for the concept it points to.
    if (other?.same_as) other = find(other.same_as);
    if (!here || !other) throw new StateError("not_found", "Concept not found.");
    if (here.goal_id === other.goal_id) throw new StateError("invalid", "Those are two concepts of the same goal.");
    // One learner's work never stands for another's (D99).
    if (ctx.store.learnerOfConcept(here.id) !== ctx.store.learnerOfConcept(other.id)) throw new StateError("not_found", "Concept not found.");
    if (here.big === 1 || other.big === 1) throw new StateError("conflict", "A big topic has its own roadmap: it can't stand for a concept of another goal.");
    if (ctx.store.hasOwnRoadmap(here.id) || ctx.store.hasOwnRoadmap(other.id)) throw new StateError("conflict", "A concept with its own roadmap can't be shared this way.");
    // One goal's family (a goal, the goals above it and its topics' roadmaps) is one plan: its concepts depend on each other already.
    if (family(ctx, here.goal_id) === family(ctx, other.goal_id)) throw new StateError("invalid", "Those two concepts are in the same goal's roadmaps: it is for a concept that two separate goals both teach.");
    // A lesson under way on it would go on recording here.
    if (ctx.db.get("SELECT 1 FROM sessions WHERE goal_id = ? AND status = 'active' AND json_extract(blueprint, '$.focus.conceptId') = ?", here.goal_id, here.id)) {
      throw new StateError("conflict", "You have a lesson on this concept under way: finish it first.");
    }
    ctx.db.run("UPDATE concepts SET same_as = ? WHERE id = ?", other.id, here.id);
    // Concepts that were studied as this one are studied as that one now; one in that goal's own family is its own again.
    for (const f of ctx.db.all<{ id: string; goal_id: string }>("SELECT id, goal_id FROM concepts WHERE same_as = ?", here.id)) {
      ctx.db.run("UPDATE concepts SET same_as = ? WHERE id = ?", family(ctx, f.goal_id) === family(ctx, other.goal_id) ? null : other.id, f.id);
    }
    moveWork(ctx, here.id, other.id);
    ctx.store.recomputeMastery(other.id);
    const there = ctx.db.get<{ statement: string }>("SELECT statement FROM goals WHERE id = ?", other.goal_id)!.statement;
    ctx.store.addJournal(here.goal_id, "plan", `"${here.title}" is the same concept as "${other.title}" in "${there}": it is studied there from now on, and what you had done on it here went with it.`);
    return { goalId: here.goal_id, otherGoalId: other.goal_id };
  });
}

export function unlinkSameAs(ctx: StoreContext, conceptId: string): { goalId: string } {
  return ctx.db.tx(() => {
    const here = ctx.db.get<{ goal_id: string; title: string; same_as: string | null }>("SELECT goal_id, title, same_as FROM concepts WHERE id = ?", conceptId);
    if (!here) throw new StateError("not_found", "Concept not found.");
    if (!here.same_as) throw new StateError("conflict", "This concept is already studied here.");
    ctx.db.run("UPDATE concepts SET same_as = NULL WHERE id = ?", conceptId);
    ctx.store.addJournal(here.goal_id, "plan", `"${here.title}" is studied in this goal again.`);
    return { goalId: here.goal_id };
  });
}
