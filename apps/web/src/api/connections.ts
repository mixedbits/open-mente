import { call, send } from "./http.ts";
import type { Estimate, UsageTotals } from "./usage.ts";

// ---------- connection questions (N2) ----------

export interface ConnectionConcept {
  id: string;
  title: string;
  field: string;
  subfield: string;
  goalSlug: string;
}
export interface LinkQuestion {
  id: number;
  a: ConnectionConcept;
  b: ConnectionConcept;
  status: "open" | "answered";
  question: string;
  rubric: string[];
  /** A model answer; shown once you've answered. */
  reference: string | null;
  response: string | null;
  score: number | null;
  feedback: string | null;
  /** 80% or more: the link is proven. */
  proven: boolean;
  originalScore: number | null;
  appealable: boolean;
  answeredAt: string | null;
}
export interface ConnectionsState {
  open: LinkQuestion | null;
  answered: LinkQuestion[];
  /** How many pairs of your mastered concepts could be asked about now. */
  available: number;
  /** What the next question would cost (only on the list). */
  estimate?: Estimate | null;
  /** What connection questions have cost so far (only on the list). */
  usage?: UsageTotals;
}
export const getConnections = () => call<ConnectionsState>("/api/connections");
export const nextConnection = () => send<ConnectionsState>("POST", "/api/connections", {});
export const answerConnection = (id: number, response: string) => send<ConnectionsState>("POST", `/api/connections/${id}/answer`, { response });
export const appealConnection = (id: number) => send<ConnectionsState>("POST", `/api/connections/${id}/appeal`, {});
export const skipConnection = (id: number) => send<ConnectionsState>("POST", `/api/connections/${id}/skip`, {});
