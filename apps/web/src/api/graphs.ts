import { call, sendAs } from "./http.ts";

/** Where a graph is kept (GC6): with a lesson, in the goal's notebook, or with the goal. */
export type GraphPlace = "lesson" | "notebook" | "goal";

export interface SavedGraph {
  id: number;
  place: GraphPlace;
  sessionId: string | null;
  title: string;
  text: string;
  range: { min: number; max: number };
  sliders: Record<string, { value: number; min: number; max: number; step: number }>;
  createdAt: string;
}

export interface GraphInput {
  place: GraphPlace;
  sessionId?: string;
  title?: string;
  text: string;
  range: { min: number; max: number };
  sliders?: SavedGraph["sliders"];
}

const goalGraphs = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/graphs`;
const sheetGraphs = (worksheetId: string) => `/api/worksheets/${encodeURIComponent(worksheetId)}/graphs`;

export const listGraphs = (slug: string) => call<{ graphs: SavedGraph[] }>(goalGraphs(slug)).then((r) => r.graphs);
export const saveGraph = (slug: string, input: GraphInput) => sendAs<{ graph: SavedGraph }>("POST", goalGraphs(slug), input).then((r) => r.graph);
export const deleteGraph = (id: number) => sendAs<{ ok: true }>("DELETE", `/api/graphs/${id}`, {});
export const worksheetGraphs = (worksheetId: string) => call<{ graphs: SavedGraph[] }>(sheetGraphs(worksheetId)).then((r) => r.graphs);
export const addWorksheetGraph = (worksheetId: string, graphId: number) => sendAs<{ graphs: SavedGraph[] }>("POST", sheetGraphs(worksheetId), { graphId }).then((r) => r.graphs);
export const removeWorksheetGraph = (worksheetId: string, graphId: number) => sendAs<{ graphs: SavedGraph[] }>("DELETE", `${sheetGraphs(worksheetId)}/${graphId}`, {}).then((r) => r.graphs);
