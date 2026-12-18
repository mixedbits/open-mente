import { call, sendAs } from "./http.ts";
import type { Estimate } from "./usage.ts";

// The tutor on a goal's page (D94): a conversation about the plan; a reply can propose changes to the roadmap, which the learner applies or puts aside.
export interface RoadmapProposal {
  /** What each change does. */
  lines: string[];
  status: "proposed" | "applied" | "discarded" | "stale";
  /** Why it could no longer be applied. */
  problem?: string;
}
export interface GoalMessage {
  id: number;
  role: "user" | "tutor";
  text: string;
  proposal: RoadmapProposal | null;
  /** A change was asked for, but none that works could be made, and why. */
  couldNot: string | null;
  createdAt: string;
}
export interface GoalTutorView {
  messages: GoalMessage[];
  /** What one question costs, and who answers; null without a model. */
  ask: { estimate: Estimate | null; model: string } | null;
}

const goalTutorPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/tutor`;
export const goalTutor = (slug: string) => call<GoalTutorView>(goalTutorPath(slug));
/** `signal` stops it (Stop pressed): the gateway stops the model, and keeps nothing. */
export const askGoalTutor = (slug: string, question: string, signal?: AbortSignal) => call<{ messages: GoalMessage[] }>(goalTutorPath(slug), { question }, signal).then((r) => r.messages);
/** Apply the changes a reply proposed, or put them aside. No model is called. */
export const settleRoadmapProposal = (slug: string, messageId: number, what: "apply" | "discard") => call<{ message: GoalMessage }>(`${goalTutorPath(slug)}/${messageId}/${what}`, {}).then((r) => r.message);
export const clearGoalTutor = (slug: string) => sendAs<{ messages: GoalMessage[] }>("DELETE", goalTutorPath(slug), {}).then((r) => r.messages);
