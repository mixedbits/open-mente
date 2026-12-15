import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { addWorksheetGraph, deleteGraph, GraphInputSchema, listGraphs, removeWorksheetGraph, saveGraph, worksheetGraphs } from "../graphs/graphs.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/** The HTTP status for a state error: not found, not valid, or in conflict with what is there. */
function statusOf(code: string): number {
  if (code === "not_found") return 404;
  if (code === "invalid") return 400;
  return 409;
}

/**
 * Saved graphs (GC6): `/api/goals/:slug/graphs` (a goal's graphs listed, one saved), `/api/graphs/:id` (deleted),
 * `/api/worksheets/:id/graphs` (the graphs on a worksheet listed, one put on it) and `/api/worksheets/:id/graphs/:graphId`
 * (taken off it).
 */
export async function handleGraphs(deps: { store?: Store }, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/graphs$/.exec(path);
  const one = /^\/api\/graphs\/(\d+)$/.exec(path);
  const onSheet = /^\/api\/worksheets\/([A-Za-z0-9-]+)\/graphs(?:\/(\d+))?$/.exec(path);
  if (!ofGoal && !one && !onSheet) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Saved graphs aren't available.");
  const method = req.method ?? "GET";
  try {
    if (ofGoal) {
      const goal = store.getGoal(ofGoal[1]!);
      if (method === "GET") {
        sendJson(res, 200, { graphs: listGraphs(store, goal.id) });
        return true;
      }
      if (method === "POST") {
        const input = GraphInputSchema.parse(await readJsonBody(req, 32 * 1024));
        sendJson(res, 201, { graph: saveGraph(store, goal.id, input) });
        return true;
      }
    }
    if (one && method === "DELETE") {
      deleteGraph(store, Number(one[1]));
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (onSheet) {
      const sheetId = onSheet[1]!;
      // (The worksheet must be there, whatever is asked of it.)
      store.worksheet(sheetId);
      if (!onSheet[2] && method === "GET") {
        sendJson(res, 200, { graphs: worksheetGraphs(store, sheetId) });
        return true;
      }
      if (!onSheet[2] && method === "POST") {
        const { graphId } = z.strictObject({ graphId: z.number().int().positive() }).parse(await readJsonBody(req));
        sendJson(res, 200, { graphs: addWorksheetGraph(store, sheetId, graphId) });
        return true;
      }
      if (onSheet[2] && method === "DELETE") {
        sendJson(res, 200, { graphs: removeWorksheetGraph(store, sheetId, Number(onSheet[2])) });
        return true;
      }
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(statusOf(err.code), err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
