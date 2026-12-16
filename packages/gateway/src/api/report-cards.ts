import type { IncomingMessage, ServerResponse } from "node:http";
import { reportCards } from "../goal/report-card.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, sendJson } from "./http.ts";

/**
 * `GET /api/goals/:slug/report-cards`: the goal's milestone report cards (GI6). A milestone passed with no card for
 * its pass gets one on this read. No model is called.
 */
export async function handleReportCards(deps: { store?: Store }, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/report-cards$/.exec(path);
  if (!ofGoal || req.method !== "GET") return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Report cards aren't available.");
  try {
    sendJson(res, 200, { cards: reportCards(store, store.getGoal(ofGoal[1]!)) });
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(404, err.code, err.message);
    throw err;
  }
  return true;
}
