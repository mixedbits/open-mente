import { call, sendAs } from "./http.ts";

/** Where a sketch was drawn (SK8): the space's or the goal's conversation (its reply), or the tutor in one of its lessons. */
export type SketchFrom = { kind: "space"; messageId: number } | { kind: "goal"; messageId: number } | { kind: "lesson"; sessionId: string | null; title: string | null; /** The reply in the lesson's conversation (SK13). */ messageId: number };

/** A sketch in the Sketchbook (SK8, SK10): its block's lines, its title or words, when, where, and whether where it was drawn is still there. */
export interface SketchbookEntry {
  id: number;
  block: string;
  /** How it is written: a `sketch` block's lines, or a `figure` block's FigureScript or legacy JSON (FE4). */
  format: "sketch" | "figure";
  name: string;
  at: string;
  from: SketchFrom;
  linked: boolean;
}

/** A goal's or research space's Sketchbook: the newest sketches, and how many older ones aren't listed. */
export interface Sketchbook {
  sketches: SketchbookEntry[];
  older: number;
}

const sketchbookPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/sketches`;

/** The sketches the tutors drew for a goal or research space, newest first; with `sessionId`, those its tutor drew in that lesson (SK13). */
export function getSketchbook(slug: string, sessionId?: string): Promise<Sketchbook> {
  const lesson = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
  return call<Sketchbook>(`${sketchbookPath(slug)}${lesson}`);
}

/** Takes a sketch out of the Sketchbook; the conversation it was drawn in keeps it. */
export const removeFromSketchbook = (slug: string, id: number) => sendAs<{ ok: true }>("DELETE", `${sketchbookPath(slug)}/${id}`, {});
