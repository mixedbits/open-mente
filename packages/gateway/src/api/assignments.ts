import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { addAssignment, AssignmentPatchSchema, deleteAssignment, getAssignment, listAssignments, MAX_MATERIAL, MAX_QUESTIONS, MAX_WORKING, NewAssignmentSchema, saveWorking, updateAssignment } from "../homework/assignments.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/**
 * Homework (HW1a): `/api/goals/:id/assignments` (list, `?concept=` for one lesson's; add), `/api/assignments/:id`
 * (read, change, delete), `/api/assignments/:id/questions/:n/working` (the working on one question).
 */
/** In bytes: a character is up to 3 in UTF-8 (JSON escapes a newline as 2). */
const ADD_BODY = MAX_MATERIAL * 3 + 10_000;
const PATCH_BODY = (MAX_MATERIAL + MAX_QUESTIONS * MAX_WORKING) * 3 + 50_000;

export async function handleAssignments(deps: { store?: Store }, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const path = url.pathname;
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/assignments$/.exec(path);
  const one = /^\/api\/assignments\/(\d+)(?:\/questions\/(\d+)\/working)?$/.exec(path);
  if (!ofGoal && !one) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Homework isn't available.");
  const method = req.method ?? "GET";
  try {
    if (ofGoal) {
      const goalId = store.getGoal(ofGoal[1]!).id;
      if (method === "GET") {
        sendJson(res, 200, { assignments: listAssignments(store, goalId, url.searchParams.get("concept") || null) });
        return true;
      }
      if (method === "POST") {
        const input = NewAssignmentSchema.parse(await readJsonBody(req, ADD_BODY));
        sendJson(res, 201, { assignment: addAssignment(store, goalId, input) });
        return true;
      }
    } else if (one) {
      const id = Number(one[1]);
      if (one[2] !== undefined) {
        if (method === "PUT") {
          const { working } = z.strictObject({ working: z.string().max(MAX_WORKING) }).parse(await readJsonBody(req, MAX_WORKING * 3 + 1000));
          saveWorking(store, id, Number(one[2]), working);
          sendJson(res, 200, { ok: true });
          return true;
        }
      } else if (method === "GET") {
        sendJson(res, 200, { assignment: getAssignment(store, id) });
        return true;
      } else if (method === "PATCH") {
        const patch = AssignmentPatchSchema.parse(await readJsonBody(req, PATCH_BODY));
        sendJson(res, 200, { assignment: updateAssignment(store, id, patch) });
        return true;
      } else if (method === "DELETE") {
        deleteAssignment(store, id);
        sendJson(res, 200, { ok: true });
        return true;
      }
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "invalid" ? 400 : 409, err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
