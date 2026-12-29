import type { Store } from "../state/store.ts";

/**
 * The days a course file gives its lessons (CAL6, D213): a lesson's row date is the day its class meets, kept in the
 * approved plan's `course.due` by the lesson's concept key. They are apart from a learner's chosen days.
 */
export function courseDaysForGoal(store: Store, goalId: string): Record<string, string> {
  const view = store.currentPlan(goalId);
  const plan = view?.plan;
  if (!plan || plan.madeFrom !== "csv" || !plan.course) return {};
  const byTitle = new Map(store.concepts(goalId).map((c) => [c.title, c.id]));
  const byKey = new Map(plan.draft.concepts.map((c) => [c.key, c.title]));
  const out: Record<string, string> = {};
  for (const [key, date] of Object.entries(plan.course.due)) {
    const title = byKey.get(key);
    const id = title ? byTitle.get(title) : undefined;
    if (id && /^\d{4}-\d{2}-\d{2}$/.test(date)) out[id] = date;
  }
  return out;
}

/** Every course class day of one learner's active goals, by concept id. */
export function courseDaysForLearner(store: Store, learnerId: string, activeOnly = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of store.goalsOf(learnerId)) {
    if (activeOnly && (g.status !== "active" || g.space)) continue;
    Object.assign(out, courseDaysForGoal(store, g.id));
  }
  return out;
}
