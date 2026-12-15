import { z } from "zod";
import { goalNotebook } from "../notes/notes.ts";
import { StateError, type Store } from "../state/store.ts";

/**
 * Saved graphs (GC6): a graph from the Graph tab, kept with a lesson, the goal's notebook or the goal itself, to
 * open again later, put on a worksheet, or ask the tutor about. What is kept is what was typed, the range of x and
 * the sliders' values: the graph is drawn again from them on this computer, as it was first.
 */

export type GraphPlace = "lesson" | "notebook" | "goal";

export interface SavedGraph {
  id: number;
  place: GraphPlace;
  /** The lesson it was saved with (for "lesson"). */
  sessionId: string | null;
  title: string;
  text: string;
  range: { min: number; max: number };
  /** The sliders' values (and their ends and steps), by letter. */
  sliders: Record<string, { value: number; min: number; max: number; step: number }>;
  createdAt: string;
}

const SliderSchema = z.strictObject({ value: z.number().finite(), min: z.number().finite(), max: z.number().finite(), step: z.number().positive().finite() });

export const GraphInputSchema = z
  .strictObject({
    place: z.enum(["lesson", "notebook", "goal"]),
    sessionId: z.string().max(100).optional(),
    title: z.string().trim().max(120).optional(),
    text: z.string().trim().min(1).max(4000),
    range: z.strictObject({ min: z.number().finite(), max: z.number().finite() }),
    sliders: z.record(z.string().regex(/^[A-Za-z]\w{0,15}$/), SliderSchema).optional(),
  })
  .refine((g) => g.range.min < g.range.max, { message: "The range goes from the smaller end to the larger." })
  .refine((g) => g.place !== "lesson" || !!g.sessionId, { message: "A graph kept with a lesson says which lesson." })
  .refine((g) => Object.keys(g.sliders ?? {}).length <= 20, { message: "At most 20 sliders." });

export type GraphInput = z.infer<typeof GraphInputSchema>;

interface GraphRow {
  id: number;
  place: GraphPlace;
  session_id: string | null;
  title: string;
  text: string;
  range_min: number;
  range_max: number;
  sliders: string;
  created_at: string;
}

const toGraph = (r: GraphRow): SavedGraph => ({
  id: r.id,
  place: r.place,
  sessionId: r.session_id,
  title: r.title,
  text: r.text,
  range: { min: r.range_min, max: r.range_max },
  sliders: JSON.parse(r.sliders) as SavedGraph["sliders"],
  createdAt: r.created_at,
});

const COLUMNS = "g.id, g.place, g.session_id, g.title, g.text, g.range_min, g.range_max, g.sliders, g.created_at";

/** The most graphs kept for one goal. */
const PER_GOAL_MAX = 500;

/** A title for a graph saved without one: its last line, as typed. */
function titleOf(text: string): string {
  const first = text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "Graph";
  return first.slice(0, 120);
}

/** A goal's saved graphs, newest first. */
export function listGraphs(store: Store, goalId: string): SavedGraph[] {
  return store.db.all<GraphRow>(`SELECT ${COLUMNS} FROM saved_graphs g WHERE g.goal_id = ? ORDER BY g.id DESC`, goalId).map(toGraph);
}

export function getGraph(store: Store, id: number): SavedGraph & { goalId: string } {
  const r = store.db.get<GraphRow & { goal_id: string }>(`SELECT ${COLUMNS}, g.goal_id FROM saved_graphs g WHERE g.id = ?`, id);
  if (!r) throw new StateError("not_found", "That graph doesn't exist.");
  return { ...toGraph(r), goalId: r.goal_id };
}

/** Keep a graph with a lesson of the goal, the goal's notebook, or the goal. */
export function saveGraph(store: Store, goalId: string, input: GraphInput): SavedGraph {
  const count = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM saved_graphs WHERE goal_id = ?", goalId)?.n ?? 0;
  if (count >= PER_GOAL_MAX) throw new StateError("invalid", `A goal keeps up to ${PER_GOAL_MAX} graphs: delete some first.`);
  let sessionId: string | null = null;
  if (input.place === "lesson") {
    const session = store.db.get<{ id: string }>("SELECT id FROM sessions WHERE id = ? AND goal_id = ?", input.sessionId ?? "", goalId);
    if (!session) throw new StateError("invalid", "That lesson isn't one of this goal's.");
    sessionId = session.id;
  }
  let notebookId: number | null = null;
  if (input.place === "notebook") notebookId = goalNotebook(store, goalId).id;
  const title = input.title || titleOf(input.text);
  const id = store.db.run(
    "INSERT INTO saved_graphs (goal_id, place, session_id, notebook_id, title, text, range_min, range_max, sliders, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    goalId,
    input.place,
    sessionId,
    notebookId,
    title,
    input.text,
    input.range.min,
    input.range.max,
    JSON.stringify(input.sliders ?? {}),
    new Date().toISOString(),
  ).lastInsertRowid;
  return getGraph(store, Number(id));
}

export function deleteGraph(store: Store, id: number): void {
  getGraph(store, id);
  store.db.run("DELETE FROM saved_graphs WHERE id = ?", id);
}

/** The graphs put on a worksheet, in the order they were put there. */
export function worksheetGraphs(store: Store, worksheetId: string): SavedGraph[] {
  return store.db
    .all<GraphRow>(`SELECT ${COLUMNS} FROM worksheet_graphs w JOIN saved_graphs g ON g.id = w.graph_id WHERE w.worksheet_id = ? ORDER BY w.position`, worksheetId)
    .map(toGraph);
}

/** The most graphs on one worksheet. */
const PER_WORKSHEET_MAX = 6;

/** Put a saved graph of the worksheet's goal on it (again is no change). */
export function addWorksheetGraph(store: Store, worksheetId: string, graphId: number): SavedGraph[] {
  const sheet = store.db.get<{ goal_id: string }>("SELECT goal_id FROM worksheets WHERE id = ?", worksheetId);
  if (!sheet) throw new StateError("not_found", "That worksheet doesn't exist.");
  const graph = getGraph(store, graphId);
  if (graph.goalId !== sheet.goal_id) throw new StateError("invalid", "That graph was saved with another goal.");
  const on = worksheetGraphs(store, worksheetId);
  if (on.some((g) => g.id === graphId)) return on;
  if (on.length >= PER_WORKSHEET_MAX) throw new StateError("invalid", `A worksheet holds up to ${PER_WORKSHEET_MAX} graphs.`);
  // After the last one (positions aren't renumbered when one is taken off).
  store.db.run("INSERT INTO worksheet_graphs (worksheet_id, graph_id, position) SELECT ?, ?, COALESCE(MAX(position), -1) + 1 FROM worksheet_graphs WHERE worksheet_id = ?", worksheetId, graphId, worksheetId);
  return worksheetGraphs(store, worksheetId);
}

export function removeWorksheetGraph(store: Store, worksheetId: string, graphId: number): SavedGraph[] {
  store.db.run("DELETE FROM worksheet_graphs WHERE worksheet_id = ? AND graph_id = ?", worksheetId, graphId);
  return worksheetGraphs(store, worksheetId);
}
