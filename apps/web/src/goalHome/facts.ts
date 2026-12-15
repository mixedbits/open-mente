import type { ConceptView, GoalEstimate, MilestoneView, TimeFit } from "../api.ts";
import { atLeastProficient, formatTokens, formatUsd } from "../api.ts";
import { roadmapCostShort } from "../CostEstimate.tsx";
import { upNext } from "../conceptRow.ts";

/** The roadmap's concepts as the page lists them: under their milestones, or in one untitled group when it has none. */
export function roadmapGroups(milestones: MilestoneView[], concepts: ConceptView[], byId: Map<string, ConceptView>) {
  if (!milestones.length) return [{ id: null as string | null, title: "", checkpoint: "", items: concepts }];
  return milestones.map((m) => ({ id: m.id as string | null, title: m.title, checkpoint: m.checkpoint, items: m.conceptIds.map((id) => byId.get(id)!).filter(Boolean) }));
}

export type RoadmapGroup = ReturnType<typeof roadmapGroups>[number];

/** Where the goal stands, counted from its concepts: what is proficient or mastered, what is under way, and what comes next. */
export function goalProgress(concepts: ConceptView[]) {
  // Optional concepts (beyond a lowered target) aren't tested, counted or suggested next.
  const required = concepts.filter((c) => !c.optional);
  const optionalCount = concepts.length - required.length;
  const testable = required.some((c) => c.practice && !c.subgoal && !c.big && !c.sameAs && !atLeastProficient(c.status));
  const proficient = required.filter((c) => c.status === "proficient").length;
  const mastered = required.filter((c) => c.status === "mastered").length;
  // The percentage counts proficient and mastered concepts alike (as Khan Academy's does).
  const pct = required.length ? Math.round(((proficient + mastered) / required.length) * 100) : 0;
  // Work that doesn't show as proficient yet: lessons finished, and concepts worked on but not there.
  // (A concept studied in another goal shows that goal's work on it: counted there, not here.)
  const lessonsDone = concepts.reduce((n, c) => n + (c.sameAs ? 0 : (c.lessons ?? 0)), 0);
  const underway = required.filter((c) => !atLeastProficient(c.status) && !c.subgoal && !c.sameAs && ((c.lessons ?? 0) > 0 || c.mastery.evidenceCount > 0)).length;
  const next = upNext(required);
  // A concept another goal teaches (D93) that comes next here: a prerequisite, when something still to be learned in this goal needs it.
  const neededHere = !!next?.sameAs && required.some((c) => !atLeastProficient(c.status) && c.prereqs.includes(next.id));
  return { required, optionalCount, testable, proficient, mastered, pct, lessonsDone, underway, next, neededHere };
}

export type GoalProgress = ReturnType<typeof goalProgress>;

/** What to flag about how the plan fits the learner's time, if anything. */
export function fitFlag(tf: TimeFit | null): string | null {
  if (!tf) return null;
  if (tf.fit === "infeasible") return "Needs a decision";
  if (tf.fit === "tight") return "Little slack";
  if (tf.overcommitted) return "Study times fall short";
  return null;
}

/** What the goal's model calls have come to so far, in money, or in tokens when they have no price. */
function spentSoFar(usage: GoalEstimate["spent"] | null): string | null {
  if (usage && usage.calls > 0) {
    if (usage.costUsd > 0) return `${formatUsd(usage.costUsd)} so far`;
    return `${formatTokens(usage.tokens)} tokens so far`;
  }
  return null;
}

/** The plan's cost in a line: what was spent so far, and what finishing the roadmap would take. */
export function costLine(estimate: GoalEstimate | null): string | null {
  const usage = estimate?.spent ?? null;
  return [spentSoFar(usage), roadmapCostShort(estimate)].filter(Boolean).join(" · ") || null;
}
