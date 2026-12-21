import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { readAssignmentPage } from "../homework/read.ts";
import { ModelCallError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import type { Config } from "../config.ts";
import { visionChain } from "../models/vision.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { putPage, getPage, PAGE_BYTES, pageJpeg, addAssignment, AssignmentPatchSchema, deleteAssignment, getAssignment, listAssignments, MAX_MATERIAL, MAX_QUESTIONS, MAX_WORKING, NewAssignmentSchema, saveWorking, updateAssignment } from "../homework/assignments.ts";
import { StateError, type Store } from "../state/store.ts";
import { friendlyModelError } from "./setup.ts";
import { abortOnClose, HttpError, readJsonBody, sendJson } from "./http.ts";

/** A page sent as base64, with room for the rest. */
const PAGE_BODY = Math.ceil(PAGE_BYTES / 3) * 4 + 4096;

/** In bytes: a character is up to 3 in UTF-8 (JSON escapes a newline as 2). */
const ADD_BODY = MAX_MATERIAL * 3 + 10_000;
const PATCH_BODY = (MAX_MATERIAL + MAX_QUESTIONS * MAX_WORKING) * 3 + 50_000;

/**
 * Homework (HW1a): `/api/goals/:id/assignments` (list, `?concept=` for one lesson's; add), `/api/assignments/:id`
 * (read, change, delete), `/api/assignments/:id/questions/:n/working` (the working on one question). HW1b:
 * `/api/goals/:id/assignments/read` (a page's picture read into text; whether one can be), `/api/assignments/:id/pages` (one more page
 * kept) and `/api/assignments/:id/pages/:n` (one, as its JPEG).
 */
export async function handleAssignments(deps: { store?: Store; home?: string; streamer?: Streamer; openrouterPrices?: OpenRouterPrices; resolve?: (ref: string, config: Config) => Promise<ModelTarget> }, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const path = url.pathname;
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/assignments(\/read)?$/.exec(path);
  const one = /^\/api\/assignments\/(\d+)(?:\/questions\/(\d+)\/working)?$/.exec(path);
  const page = /^\/api\/assignments\/(\d+)\/pages(?:\/(\d+))?$/.exec(path);
  if (!ofGoal && !one && !page) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Homework isn't available.");
  const method = req.method ?? "GET";
  try {
    const home = deps.home ?? openmenteHome();
    // Whether a page's picture can be read here (HW1b): not known in time, it is offered, and refused if it can't be.
    if (ofGoal?.[2] && method === "GET") {
      const readable = await quickEstimate(async () => {
        const config = await loadConfig(home);
        return !!config.models.primary && (await visionChain(config, "tutor", { openrouter: deps.openrouterPrices })).length > 0;
      });
      sendJson(res, 200, { readable: readable ?? true });
      return true;
    }
    if (ofGoal?.[2]) {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const goalId = store.getGoal(ofGoal[1]!).id;
      const { page: data } = z.strictObject({ page: z.string().max(PAGE_BODY) }).parse(await readJsonBody(req, PAGE_BODY));
      const jpeg = pageJpeg(data);
      const config = await loadConfig(home);
      if (!config.models.primary || !deps.streamer) throw new HttpError(409, "no_model", "Connect a model first.");
      const chain = await visionChain(config, "tutor", { openrouter: deps.openrouterPrices });
      if (!chain.length) throw new HttpError(409, "no_vision", "None of your tutor's models can see pictures. Type or paste the assignment, or choose a model that can.");
      // The page closed, or Stop: the model is stopped too.
      const abort = abortOnClose(res);
      try {
        const read = await withUsage({ goalId }, () => readAssignmentPage({ streamer: deps.streamer!, config, chain, signal: abort.signal, ...(deps.resolve ? { resolve: deps.resolve } : {}) }, jpeg));
        if (!abort.signal.aborted) sendJson(res, 200, read);
      } catch (err) {
        if (abort.signal.aborted) return true;
        if (err instanceof ModelCallError) throw new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
        throw new HttpError(502, "not_read", (err as Error).message);
      }
      return true;
    }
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
    } else if (page) {
      const id = Number(page[1]);
      if (page[2] === undefined && method === "POST") {
        const { position, data } = z.strictObject({ position: z.number().int().min(0), data: z.string().max(PAGE_BODY) }).parse(await readJsonBody(req, PAGE_BODY));
        sendJson(res, 201, { pages: putPage(store, id, position, pageJpeg(data)) });
        return true;
      }
      if (page[2] !== undefined && method === "GET") {
        const jpeg = getPage(store, id, Number(page[2]));
        res.writeHead(200, { "content-type": "image/jpeg", "content-length": jpeg.length, /* A deleted assignment's number is given again: never kept. */ "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
        res.end(jpeg);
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
