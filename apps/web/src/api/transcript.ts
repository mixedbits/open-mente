import { call, send } from "./http.ts";

// ---------- the tutors' transcript (K4) ----------

export interface TranscriptFact {
  id: number;
  /** null: a general note about you, known to every field's tutor. */
  field: string | null;
  kind: "mistake" | "works" | "prefers" | "note";
  text: string;
  sessionId: string | null;
  goalSlug: string | null;
  goalStatement: string | null;
  createdAt: string;
}
export const getTranscript = () => call<{ facts: TranscriptFact[] }>("/api/transcript").then((r) => r.facts);
export const deleteTranscriptFact = (id: number) => send<{ facts: TranscriptFact[] }>("POST", `/api/transcript/${id}/delete`, {}).then((r) => r.facts);
