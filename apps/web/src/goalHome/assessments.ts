import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { ConceptView, GoalSummary } from "../api.ts";

/** The goal's checks (the starting-point check and the milestones' checkpoints): which are open, ready or done. */
export function useAssessments(goal: GoalSummary["goal"], summary: GoalSummary, concepts: ConceptView[]) {
  const [assess, setAssess] = useState<Awaited<ReturnType<typeof api.listAssessments>> | null>(null);
  useEffect(() => {
    if (concepts.length) api.listAssessments(goal.slug).then(setAssess).catch(() => setAssess(null));
  }, [goal.slug, summary, concepts.length]);
  const openOf = (kind: "diagnostic" | "checkpoint", milestoneId: string | null = null) =>
    assess?.assessments.find((a) => a.kind === kind && a.status === "open" && (a.milestoneId ?? null) === milestoneId);
  // A check finished without answering anything can be taken again.
  const diagnosticDone = assess?.assessments.some((a) => a.kind === "diagnostic" && a.status === "done" && (a.result?.concepts.some((c) => c.answered > 0) ?? false));
  return { assess, openOf, diagnosticDone };
}
