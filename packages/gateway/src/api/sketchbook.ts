import type { IncomingMessage, ServerResponse } from "node:http";
import { removeSketch, sketchbookOf } from "../draw/sketchbook.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, sendJson } from "./http.ts";

/**
 * The Sketchbook (SK8, SK10). `GET /api/goals/:id/sketches`: the sketches the tutors drew for a goal or a research
 * space, newest first (the newest 200, and how many older ones there are); with `?session=`, those a lesson's tutor
 * drew in that lesson (SK13). `DELETE /api/goals/:id/sketches/:n`: take
 * one out. No model, and the conversations are left as they are.
 */
export async function handleSketchbook(deps: { store?: Store }, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const all = /^\/api\/goals\/([A-Za-z0-9-]+)\/sketches$/.exec(path);
  const one = /^\/api\/goals\/([A-Za-z0-9-]+)\/sketches\/(\d+)$/.exec(path);
  const method = req.method ?? "GET";
  const listing = all && method === "GET";
  const removing = one && method === "DELETE";
  if (!listing && !removing) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The sketchbook isn't available.");
  try {
    const goal = store.getGoal((all ?? one)![1]!);
    if (listing) {
      // `?session=<id>`: one lesson's own Sketchbook (SK13).
      const session = new URL(req.url ?? "", "http://local").searchParams.get("session");
      sendJson(res, 200, sketchbookOf(store, goal.id, session));
      return true;
    }
    if (!removeSketch(store, goal.id, Number(one![2]))) throw new HttpError(404, "not_found", "That sketch isn't in this sketchbook.");
    sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err instanceof StateError && err.code === "not_found") throw new HttpError(404, "not_found", err.message);
    throw err;
  }
  return true;
}
