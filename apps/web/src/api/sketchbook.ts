import { call } from "./http.ts";

/** Where a sketch was drawn (SK8): the space's tutor, the goal's tutor, or the tutor in one of its lessons. */
export type SketchFrom = { kind: "space" } | { kind: "goal" } | { kind: "lesson"; sessionId: string; title: string | null; done: boolean };

/** A sketch the tutor drew (SK8): its block's lines, its title if it has one, when, and where. */
export interface SketchbookEntry {
  block: string;
  title: string | null;
  at: string;
  from: SketchFrom;
}

/** The sketches the tutors drew for a goal or research space, newest first. */
export const getSketchbook = (slug: string) => call<{ sketches: SketchbookEntry[] }>(`/api/goals/${encodeURIComponent(slug)}/sketches`).then((r) => r.sketches);
