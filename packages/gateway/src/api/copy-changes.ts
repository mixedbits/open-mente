import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { copyHistory, copyVersion, copyVersions, restoreVersion, undoChange, versionBlocks } from "../library/copy-history.ts";
import { changeMarks, highlightFinder } from "../library/copy-marks.ts";
import { leaveKeptChanges, replayChanges, replayOffer } from "../library/copy-replay.ts";
import { getSnapshot, type Snapshot } from "../library/reader.ts";
import { getSource } from "../library/library.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { callSize, MOST_CALLS_A_PART, REQUEST_CALLS, REQUEST_WORDS, requestCalls } from "../space/change-request.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { estimateCalls } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { friendlyModelError } from "./setup.ts";

export interface CopyChangesDeps {
  store?: Store;
  home?: string;
  streamer: Streamer;
  openrouterPrices?: OpenRouterPrices;
}

const UndoSchema = z.strictObject({ version: z.string().min(1).max(64) });

/**
 * Changes to a reader's copy (RT2, D138, RT6): `GET /api/library/:id/changes` (the copy's versions, its changed blocks,
 * the highlights found again, the old copy's changes offered), `POST …/changes/undo` { version } (the last change
 * undone), `GET …/changes/estimate?request=…&at=…` (what a change asked of the tutor would cost, by what it is asked of).
 * The research tutor makes a change asked for in its conversation (RT6); nothing else here asks a model.
 * Versions (RT6): `GET …/changes/versions/:v` (a version's blocks), `POST …/changes/versions/:v/restore` { version }
 * (put back, as a version of its own).
 * RT4: `POST …/changes/replay` { version } (the old copy's changes that fit, made), `DELETE …/changes/replay` (left).
 */
export async function handleCopyChanges(deps: CopyChangesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const route = /^\/api\/library\/(\d+)\/changes(\/estimate|\/undo|\/replay|\/versions\/(\d+)(\/restore)?)?$/.exec(path);
  if (!route) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  const method = req.method ?? "GET";
  const home = deps.home ?? openmenteHome();
  try {
    const source = getSource(store, Number(route[1]));
    const goal = store.getGoal(source.goalId);
    const sub = route[2];
    const versionId = route[3] === undefined ? null : Number(route[3]);
    if (!sub && method === "GET") {
      sendJson(res, 200, { ...copyState(store, source.id), replay: goal.space ? replayState(store, source.id) : null });
      return true;
    }
    if (versionId !== null && !route[4] && method === "GET") {
      sendJson(res, 200, { blocks: versionBlocks(store, source.id, versionId) });
      return true;
    }
    // The research tutor's: in a space only.
    if (!goal.space) throw new HttpError(404, "not_found", "Changes are asked of the tutor in a research space.");
    if (versionId !== null && route[4] && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = restoreVersion(store, source.id, versionId, version);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoChange(store, source.id, version);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/estimate" && method === "GET") {
      const query = new URL(req.url ?? "/", "http://gateway").searchParams;
      const request = { request: (query.get("request") ?? "").slice(0, REQUEST_WORDS), at: query.has("at") ? Number(query.get("at")) || 0 : null };
      sendJson(res, 200, { offer: await requestOffer(deps, home, store, goal, source.id, request) });
      return true;
    }
    if (sub === "/replay" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = replayChanges(store, source.id, version);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/replay" && method === "DELETE") {
      leaveKeptChanges(store, source.id);
      sendJson(res, 200, { replay: null });
      return true;
    }
  } catch (err) {
    throw asHttpError(err);
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/**
 * The copy's versions (RT6: when, what was asked, what each did), and which copy is current: Undo and a restore name it. With
 * them (RT3), the changed blocks with what they read before, and the highlights on this copy that had to be found
 * again: each with its words now, or none when its passage was taken out.
 */
function copyState(store: Store, sourceId: number) {
  const snapshot = getSnapshot(store, sourceId);
  const history = copyHistory(store, sourceId);
  return {
    versions: copyVersions(store, sourceId),
    version: snapshot ? copyVersion(snapshot.blocks) : null,
    marks: snapshot ? changeMarks(history, snapshot.blocks) : [],
    found: snapshot && history.length ? highlightsFound(store, snapshot, history) : [],
  };
}

/** The highlights on a changed copy whose words aren't in it as they were: where each is now, or null when its passage was taken out. */
function highlightsFound(store: Store, snapshot: Snapshot, history: ReturnType<typeof copyHistory>) {
  const notes = store.db.all<{ id: number; quote: string; anchor: string | null; created_at: string }>(
    "SELECT id, quote, json_extract(origin, '$.anchor') AS anchor, created_at FROM notes WHERE quote IS NOT NULL AND json_extract(origin, '$.kind') = 'resource' AND json_extract(origin, '$.resourceId') = ?",
    snapshot.sourceId,
  );
  const findAgain = highlightFinder(history, snapshot.blocks);
  const found: { noteId: number; quote: string | null }[] = [];
  for (const note of notes) {
    const anchor = note.anchor ? (JSON.parse(note.anchor) as { before: string; after: string }) : null;
    const again = findAgain({ quote: note.quote, anchor, madeAt: note.created_at });
    if (again) found.push({ noteId: note.id, quote: again.quote });
  }
  return found;
}

/** The old copy's changes offered to this one (RT4): which fit and which don't, and why. Null when there are none. */
function replayState(store: Store, sourceId: number) {
  const snapshot = getSnapshot(store, sourceId);
  if (!snapshot) return null;
  const plan = replayOffer(store, snapshot);
  if (!plan) return null;
  return { version: plan.version, fit: plan.fit, outcomes: plan.outcomes, changes: plan.changes, fitChanges: plan.fitChanges };
}

/**
 * The calls a request makes, for its estimate: each part once, or as many times as `MOST_CALLS_A_PART`, with
 * its whole prompt in (so the tutor's own conversations, sent with the copy, don't count) and its possible reply out.
 */
function partsAsked(parts: { input: number; output: number }[]) {
  return parts.map((p) => ({ purpose: "copy_changes" as const, calls: [1, MOST_CALLS_A_PART] as [number, number], wholeInput: p.input, extraOutput: p.output }));
}

/**
 * What **Propose this change** would cost for a request (RT3), by what it is asked of: one call (RT5), or one for each
 * part of a copy too long for one, once more if its reply can't be used or is cut off, each with its text in and its
 * possible reply out. `tooLong` when it needs more calls than a request may make. Null when there is no model.
 */
async function requestOffer(deps: CopyChangesDeps, home: string, store: Store, goal: Goal, sourceId: number, request: { request: string; at: number | null }) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  const snapshot = getSnapshot(store, sourceId);
  if (!model || !snapshot) return null;
  const { scope, parts } = requestCalls(goal, snapshot.blocks, snapshot.title, request, callSize(config));
  if (parts.length > REQUEST_CALLS) return { estimate: null, model, calls: parts.length, scope, tooLong: true };
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  const asked = partsAsked(parts);
  const estimate = await quickEstimate(() => estimateCalls(ctx, asked));
  return { estimate, model, calls: parts.length, scope, tooLong: false };
}

function statusOf(code: StateError["code"]): number {
  if (code === "not_found") return 404;
  if (code === "invalid") return 400;
  return 409;
}

function asHttpError(err: unknown): unknown {
  if (err instanceof StateError) return new HttpError(statusOf(err.code), err.code, err.message);
  if (err instanceof ModelCallError) return new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
  if (err instanceof Error && /reply couldn't be used/.test(err.message)) return new HttpError(502, "model", `${err.message} Try again.`);
  return err;
}
