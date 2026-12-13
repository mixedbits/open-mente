import { call, send } from "./http.ts";

// ---------- teach-back (F1–F2, the Feynman technique) ----------

export interface TeachGap {
  gap: string;
  /** Where to re-read: a section of today's lesson, or one of your sources. */
  place: { kind: "lesson" | "source"; label: string } | null;
}
export interface TeachAttempt {
  explanation: string;
  questions: string[];
  answers?: string[];
  result?: { score: number; feedback: string; gaps: TeachGap[]; misconception: string | null; /** Terms you used without explaining. */ jargon?: string[]; counted: boolean };
  appeal?: { originalScore: number } | null;
}
export interface TeachState {
  audience: { label: string; knows: string };
  rubric: string[];
  attempts: TeachAttempt[];
  /** The simplify pass: your three-sentence version and analogy, once graded. */
  simplify?: TeachSimplify | null;
  simplifyRubric?: string[];
}
export interface TeachSimplify {
  short: string;
  analogy: string;
  score: number;
  feedback: string;
}
/** Your best explanation of a concept so far. */
export interface KeptExplanation {
  conceptId: string;
  title: string;
  text: string;
  score: number;
  updatedAt: string;
  lastExplainedAt: string;
  /** Not explained for two weeks: worth explaining again from memory. */
  due: boolean;
}
export interface ReExplainResult {
  result: { score: number; feedback: string; gaps: TeachGap[]; jargon: string[]; counted: boolean };
  previous: { text: string; score: number };
  explanations: KeptExplanation[];
}
export const getExplanations = (slug: string) => call<{ explanations: KeptExplanation[]; rubric: string[] }>(`/api/goals/${encodeURIComponent(slug)}/explanations`);
export const reExplain = (conceptId: string, explanation: string) => send<ReExplainResult>("POST", `/api/explanations/${conceptId}/review`, { explanation });
export const teachSimplify = (sessionId: string, short: string, analogy: string) => send<{ simplify: TeachSimplify }>("POST", `/api/sessions/${sessionId}/teach-simplify`, { short, analogy });
type TeachReply = { attempt: TeachAttempt; attempts: TeachAttempt[] };
export const teachExplain = (sessionId: string, explanation: string) => send<TeachReply>("POST", `/api/sessions/${sessionId}/teach`, { explanation });
export const teachAnswer = (sessionId: string, answers: string[]) => send<TeachReply>("POST", `/api/sessions/${sessionId}/teach-answer`, { answers });
export const teachAppeal = (sessionId: string) => send<TeachReply>("POST", `/api/sessions/${sessionId}/teach-appeal`, {});
