import type { PlanProgress } from "./api.ts";

/** How far the planner is with a roadmap, in words. */
export function progressText(p: PlanProgress | null): string {
  if (!p) return "Starting…";
  switch (p.stage) {
    case "thinking":
      return "Thinking about your goal…";
    case "writing":
      return `Writing your roadmap… (${p.chars.toLocaleString()} characters)`;
    case "checking":
      return "Checking the plan…";
    case "repairing":
      return `Fixing ${p.problems.length} problem${p.problems.length === 1 ? "" : "s"} in the draft (try ${p.attempt + 1})…`;
  }
  // A stage this page doesn't know (the gateway is newer): say only that it is under way.
  return "Starting…";
}

/** How far a roadmap in the queue is (QP1): the queue item's `stage` holds the planner's progress as JSON. */
export function planStageText(stage: string | null): string {
  if (!stage) return progressText(null);
  try {
    return progressText(JSON.parse(stage) as PlanProgress);
  } catch {
    return progressText(null);
  }
}
