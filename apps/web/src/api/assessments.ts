import { call, send } from "./http.ts";
import type { PracticeItem } from "./practice.ts";
import type { Band } from "./session.ts";
import type { Estimate } from "./usage.ts";

// ---------- assessments (M6) ----------

export interface AssessmentView {
  id: string;
  goalId: string;
  /** The age band of the goal's grade (PW1: the youngest get no formula box). */
  band?: Band | null;
  kind: "diagnostic" | "checkpoint";
  milestoneId: string | null;
  milestoneTitle: string | null;
  checkpoint: string | null;
  status: "preparing" | "open" | "done" | "abandoned";
  score: number | null;
  result: { concepts: { conceptId: string; title: string; score: number; answered: number; total: number }[]; placed: string[]; passed: boolean } | null;
  createdAt: string;
  finishedAt: string | null;
  items: PracticeItem[];
}

export const listAssessments = (slug: string) =>
  call<{
    assessments: Omit<AssessmentView, "items" | "milestoneTitle" | "checkpoint">[];
    checkpointReady: Record<string, boolean>;
    pledgeRequired: boolean;
    /** What writing the starting-point check and each milestone's checkpoint would take. */
    estimates?: { diagnostic: Estimate; checkpoints: Record<string, Estimate> } | null;
  }>(`/api/goals/${encodeURIComponent(slug)}/assessments`);
export const getAssessment = (id: string) => call<{ assessment: AssessmentView }>(`/api/assessments/${id}`).then((r) => r.assessment);
export const finishAssessment = (id: string) => send<{ assessment: AssessmentView }>("POST", `/api/assessments/${id}/finish`, {}).then((r) => r.assessment);
export const abandonAssessment = (id: string) => send<{ assessment: AssessmentView }>("POST", `/api/assessments/${id}/abandon`, {}).then((r) => r.assessment);
