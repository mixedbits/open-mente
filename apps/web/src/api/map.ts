import { call } from "./http.ts";

// ---------- the map (N5) ----------

export interface LearningMap {
  sources: { id: number; title: string; kind: string; goalSlug: string; goalStatement: string }[];
  concepts: { id: string; title: string; goalSlug: string; goalStatement: string; mastered: boolean }[];
  entries: { id: number; text: string; subfieldId: string; rungName: string; mastered: boolean }[];
  subfields: { id: string; name: string; field: string; uncovered: number }[];
  sourceConcept: [number, string][];
  conceptEntry: [string, number, "full" | "part"][];
  links: [string, string, number][];
}
export const getMap = () => call<LearningMap>("/api/map");
