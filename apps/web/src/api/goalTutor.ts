import type { FigureStage } from "../FigureBlock.tsx";
import { ApiError, call, readEvents, sendAs } from "./http.ts";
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
/** A conversation put away (AR1), named by when. */
export interface ArchivedConversation {
  at: string;
  /** What was asked first. */
  title: string;
  startedAt: string;
  questions: number;
}
export interface GoalTutorView {
  messages: GoalMessage[];
  /** The last put away first. */
  archived: ArchivedConversation[];
  /** What one question costs, and who answers; null without a model. */
  /** `more`: at its most, with a drawing in the reply (FX7). */
  ask: { estimate: Estimate | null; more?: Estimate | null; model: string } | null;
}

const goalTutorPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/tutor`;
export const goalTutor = (slug: string) => call<GoalTutorView>(goalTutorPath(slug));
/**
 * `signal` stops it (Stop pressed): the gateway stops the model, and keeps nothing. With `onFigure`, the turn is
 * streamed, so the page hears when the reply's figure is drawn and then checked (D166); else it comes whole.
 */
export async function askGoalTutor(slug: string, question: string, signal?: AbortSignal, onFigure?: (stage: FigureStage) => void, /** The figure open beside the tutor. */ figure?: string): Promise<GoalMessage[]> {
  if (!onFigure) return call<{ messages: GoalMessage[] }>(goalTutorPath(slug), { question, figure }, signal).then((r) => r.messages);
  const res = await fetch(goalTutorPath(slug), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, stream: true, figure }), ...(signal ? { signal } : {}) });
  let messages: GoalMessage[] | null = null;
  let failed: string | null = null;
  await readEvents(res, (name, data) => {
    if (name === "figure") onFigure((data as { stage: FigureStage }).stage);
    else if (name === "done") messages = (data as { messages: GoalMessage[] }).messages;
    else if (name === "error") failed = (data as { message: string }).message;
  });
  if (failed || !messages) throw new ApiError(failed ?? "The tutor's reply was cut off. Ask again.");
  return messages;
}
/** Apply the changes a reply proposed, or put them aside. No model is called. */
export const settleRoadmapProposal = (slug: string, messageId: number, what: "apply" | "discard") => call<{ message: GoalMessage }>(`${goalTutorPath(slug)}/${messageId}/${what}`, {}).then((r) => r.message);
/** `shown`: the last message there is on the page, so that another conversation, begun in another window, isn't what is deleted. */
export const clearGoalTutor = (slug: string, shown: number | undefined) => sendAs<{ messages: GoalMessage[] }>("DELETE", goalTutorPath(slug), { shown }).then((r) => r.messages);

type Conversations = Pick<GoalTutorView, "messages" | "archived">;
const archivePath = (slug: string, at: string) => `${goalTutorPath(slug)}/archive/${encodeURIComponent(at)}`;
/** Put the conversation away and begin a new one. */
export const archiveGoalTutor = (slug: string) => sendAs<Conversations>("POST", `${goalTutorPath(slug)}/archive`, {});
export const archivedGoalTutor = (slug: string, at: string) => call<{ messages: GoalMessage[] }>(archivePath(slug, at)).then((r) => r.messages);
/** Go on with one put away; the one going on is put away instead. */
export const unarchiveGoalTutor = (slug: string, at: string) => sendAs<Conversations>("POST", archivePath(slug, at), {});
export const deleteArchivedGoalTutor = (slug: string, at: string) => sendAs<Conversations>("DELETE", archivePath(slug, at), {});
