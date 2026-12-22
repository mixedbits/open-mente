import { ApiError, call, readEvents, type OnDelta, sendAs } from "./http.ts";
import type { Estimate } from "./usage.ts";

/** The advisor (AD1, AD2): a tutor for planning what to learn. Its conversation, kept per learner, and what a reply costs (null without a model). */
export interface AdvisorView {
  messages: { role: "user" | "assistant"; text: string; ts: string }[];
  /** `more`: at its most, with a drawing in the reply (FX7). */
  ask: { estimate: Estimate | null; more?: Estimate | null; model: string } | null;
}
export const advisor = () => call<AdvisorView>("/api/advisor");
/** Ask the advisor: streamed as a tutor's reply is; the turn is kept once it has finished. `signal` stops it. */
export async function askAdvisor(question: string, onDelta: OnDelta, signal?: AbortSignal): Promise<void> {
  const res = await fetch("/api/advisor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question }), ...(signal ? { signal } : {}) });
  if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `The advisor couldn't answer (${res.status}).`);
  let error: string | null = null;
  await readEvents(res, (name, data) => {
    if (name === "delta") onDelta((data as { text: string }).text);
    else if (name === "replace") onDelta((data as { text: string }).text, true);
    else if (name === "error") error = (data as { message: string }).message;
  });
  if (error) throw new ApiError(error);
}
/** Start a course the advisor proposed. No model is called. */
export const startAdvisedGoal = (g: { title: string; why: string }) => call<{ slug: string }>("/api/advisor/goals", { title: g.title, why: g.why });
export const clearAdvisor = () => sendAs<{ messages: [] }>("DELETE", "/api/advisor", {});
