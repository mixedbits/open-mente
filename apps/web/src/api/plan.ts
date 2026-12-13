import { ApiError, call, readEvents, send } from "./http.ts";
import type { GoalInput } from "./goals.ts";
import type { Estimate } from "./usage.ts";

export interface ConceptDraft {
  key: string;
  title: string;
  masteryCriteria: string;
  estHours: number;
  pack: string;
  kind: "knowledge" | "skill";
  prereqs: string[];
  anchorRef?: string | null;
  enrichment?: boolean | null;
  /** A whole subject in itself: it gets its own roadmap when reached (H3). */
  big?: boolean | null;
  /** The same concept as one of another goal (D93): studied there, not planned again here. */
  sameAs?: { conceptId: string; title: string; goal: string } | null;
  /** A goal of the learner's covers this topic (D96), kept through a rebuild of the roadmap: that goal's slug. */
  coveredBy?: string | null;
}

export interface TimeFit {
  studyHours: number;
  totalHours: number;
  weeklyHours: number;
  weeks: number;
  projectedFinish: string;
  deadline: string | null;
  weeksAvailable: number | null;
  requiredWeeklyHours: number | null;
  fit: "no_deadline" | "on_track" | "tight" | "infeasible";
  overcommitted: boolean;
  profileWeeklyHours: number;
}

export interface PlanView {
  id: number;
  status: "draft" | "approved" | "discarded";
  createdAt: string;
  plan: {
    model: string;
    attempts: number;
    feedback?: string | null;
    timeFit: TimeFit;
    draft: {
      summary: string;
      capstone: { description: string; rubric: string[] };
      concepts: ConceptDraft[];
      milestones: { title: string; conceptKeys: string[]; checkpoint: string }[];
      assumptions: string[];
    };
  };
}

export type PlanProgress =
  | { stage: "thinking" }
  | { stage: "writing"; chars: number }
  | { stage: "checking" }
  | { stage: "repairing"; attempt: number; problems: string[] };

/** Additions proposed for a higher target (G2), waiting for the learner's review. */
export interface ExtensionView {
  id: number;
  status: "draft" | "approved" | "discarded";
  targetLevel: GoalInput["targetLevel"];
  targetNote: string | null;
  extension: {
    summary: string;
    concepts: ConceptDraft[];
    milestones: { title: string; conceptKeys: string[]; checkpoint: string }[];
    capstone?: { description: string; rubric: string[] } | null;
    assumptions: string[];
  };
  model: string;
  addedHours: number;
  timeFit: TimeFit;
  createdAt: string;
}

export type ExtensionEvent =
  | { type: "progress"; progress: PlanProgress }
  | { type: "done"; extension: ExtensionView }
  | { type: "error"; message: string; problems?: string[] };

/** Raise the target: the planner proposes additions (saved for review; nothing changes yet). */
export async function extendPlan(
  slug: string,
  body: { targetLevel: GoalInput["targetLevel"]; targetNote: string | null; feedback?: string | null },
  onEvent: (e: ExtensionEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/goals/${encodeURIComponent(slug)}/plan/extend`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", progress: data as PlanProgress });
    else if (name === "done") onEvent({ type: "done", extension: (data as { extension: ExtensionView }).extension });
    else if (name === "error") onEvent({ type: "error", ...(data as { message: string; problems?: string[] }) });
  });
}

/** Lowering the target (G2b): what the lower level doesn't need. Nothing changes until applied. */
export interface LowerSuggestion {
  summary: string;
  beyond: { conceptId: string; title: string; reason: string }[];
}
export const suggestLowering = (slug: string, targetLevel: GoalInput["targetLevel"], targetNote: string | null) =>
  send<LowerSuggestion>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/lower`, { targetLevel, targetNote });
export const lowerTarget = (slug: string, targetLevel: GoalInput["targetLevel"], targetNote: string | null, conceptIds: string[]) =>
  send<{ ok: true }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/lower/apply`, { targetLevel, targetNote, conceptIds });

/** Append the additions and raise the goal's target. */
export const approveExtension = (slug: string, id: number) => send<{ extension: ExtensionView }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/extend/${id}/approve`, {});
export const discardExtension = (slug: string, id: number) =>
  fetch(`/api/goals/${encodeURIComponent(slug)}/plan/extend/${id}`, { method: "DELETE" }).then((r) => {
    if (!r.ok) throw new ApiError(`Request failed (${r.status}).`);
  });

export type PlanEvent =
  | { type: "progress"; progress: PlanProgress }
  | { type: "done"; plan: PlanView }
  | { type: "error"; message: string; problems?: string[] }
  | { type: "cancelled" };

/** A goal's roadmap build as the gateway knows it: it goes on there while the page reloads (D59). */
export interface PlanBuildStatus {
  building: boolean;
  progress: PlanProgress | null;
  /** How the last build ended, until the next one starts. Null: none is known (the app was restarted). */
  last: { state: "done" } | { state: "cancelled" } | { state: "failed"; message: string; problems?: string[] } | null;
}

export const approvePlan = (slug: string, planId: number) =>
  send<{ plan: PlanView }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/${planId}/approve`, {});
/** Reject a draft roadmap: it is put aside, and the goal is back to having none. No model is called. */
export const rejectPlan = (slug: string, planId: number) => send<{ ok: true }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/${planId}/reject`, {});
/** What starting the roadmap over would remove, and what building a new one would take. */
export interface RedoImpact {
  impact: { concepts: number; withProgress: number; attempts: number; cards: number; sessions: number; subgoals: string[]; /** Topics a goal of yours covers: no longer covered afterwards (those goals stay). */ covered?: string[] };
  estimate: Estimate | null;
}
export const getRedoImpact = (slug: string) => call<RedoImpact>(`/api/goals/${encodeURIComponent(slug)}/plan/redo`);
/** Start the roadmap over (destructive, any time): the goal is back to having no roadmap. */
export const redoRoadmap = (slug: string) => send<{ ok: true; removedSubgoals: number }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/redo`, { confirm: true });
/** Back to draft review: only while nothing has been studied (summary.canRebuild). */
export const reopenPlan = (slug: string) => send<{ plan: PlanView }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/reopen`, {});

export const getPlanBuild = (slug: string) => call<{ build: PlanBuildStatus }>(`/api/goals/${encodeURIComponent(slug)}/plan`).then((r) => r.build);
/** Stop a goal's roadmap build: nothing is saved. */
export const cancelPlan = (slug: string) => send<{ cancelled: boolean }>("POST", `/api/goals/${encodeURIComponent(slug)}/plan/cancel`, {});

/**
 * Build a roadmap draft, or listen to the build already running for the goal; progress, the
 * finished draft, an error or a cancel arrive through onEvent. Closing the request (`signal`, a
 * reload) only stops listening: the gateway keeps building until `cancelPlan`.
 */
export async function generatePlan(slug: string, feedback: string | null, onEvent: (e: PlanEvent) => void, signal?: AbortSignal, join = false): Promise<void> {
  const res = await fetch(`/api/goals/${encodeURIComponent(slug)}/plan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // `join`: only listen to a build that is running, or hear how it ended; never start one.
    body: JSON.stringify({ ...(feedback ? { feedback } : {}), ...(join ? { join: true } : {}) }),
    ...(signal ? { signal } : {}),
  });
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", progress: data as PlanProgress });
    else if (name === "done") onEvent({ type: "done", plan: (data as { plan: PlanView }).plan });
    else if (name === "error") onEvent({ type: "error", ...(data as { message: string; problems?: string[] }) });
    else if (name === "cancelled") onEvent({ type: "cancelled" });
  });
}
