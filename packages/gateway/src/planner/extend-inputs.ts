import { checkPath, planningRules, planningSources } from "../space/space.ts";
import { atLeastProficient } from "../state/mastery.ts";
import type { Goal, PlanView, Store } from "../state/store.ts";
import type { TargetLevel } from "../state/store-types.ts";
import type { ExtendInputs } from "./extend.ts";

/** A research space goes deeper into its material: the additions name the sections that teach them (RS3). */
function spaceMaterial(store: Store, goal: Goal, targetLevel: TargetLevel) {
  if (!goal.space) return {};
  const material = { rules: planningRules(store, goal, targetLevel)!, sources: planningSources(store, goal) };
  const check = checkPath(store, goal);
  if (!check) return { material };
  return { material, check };
}

/**
 * What raising the target to `target` is proposed from, as the goal and its approved roadmap `base` are now (G2):
 * the planner's request, with the changes asked for after the proposal waiting (PX4: what a fresh prompt is made from).
 */
export function extensionInputs(store: Store, goal: Goal, base: PlanView, target: TargetLevel, targetNote: string | null, feedback: string | null): ExtendInputs {
  const mastered = new Set(store.concepts(goal.id).filter((c) => atLeastProficient(c.status)).map((c) => c.title));
  return {
    goal,
    base: base.plan.draft,
    target,
    targetNote,
    mastered,
    optional: store.optionalTitles(goal.id),
    feedback,
    previous: feedback ? (store.pendingExtension(goal.id)?.extension ?? null) : null,
    ...spaceMaterial(store, goal, target),
  };
}
