import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { ChangeOpSchema } from "../library/copy-changes.ts";
import { copyChanges, copyHistory, copyVersion, makeChange, undoAllChanges, undoChange } from "../library/copy-history.ts";
import { changeMarks, highlightFinder } from "../library/copy-marks.ts";
import { leaveKeptChanges, replayChanges, replayOffer } from "../library/copy-replay.ts";
import { getSnapshot, type Snapshot } from "../library/reader.ts";
import { getSource } from "../library/library.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { CHANGE_OPS, proposeRequested, REQUEST_BATCHES, REQUEST_WORDS, requestCalls } from "../space/change-request.ts";
import { CLEAN_UP_CALLS, CLEAN_UP_TOO_LONG, cleanUpCalls, cleanUpsOf, copyNow, proposeCleanUp } from "../space/clean-up.ts";
import { FIX_CHARS, FIX_PROBLEM_CHARS, FIX_SYSTEM, proposeFix } from "../space/fix-text.ts";
import { tokensOf } from "../space/copy.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { estimateCalls } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { friendlyModelError } from "./setup.ts";

export interface CopyChangesDeps {
  store?: Store;
  home?: string;
  streamer: Streamer;
  openrouterPrices?: OpenRouterPrices;
}

const ProposeSchema = z.strictObject({
  from: z.number().int().min(0),
  to: z.number().int().min(0),
  problem: z.string().trim().max(FIX_PROBLEM_CHARS).optional(),
});
const RequestSchema = z.strictObject({
  request: z.string().trim().min(2).max(REQUEST_WORDS),
  at: z.number().int().min(0).nullable().optional(),
});
const MakeSchema = z.strictObject({ ops: z.array(ChangeOpSchema).min(1).max(CHANGE_OPS), version: z.string().min(1).max(64) });
const UndoSchema = z.strictObject({ version: z.string().min(1).max(64) });
const CleanUpSchema = z.strictObject({ instructions: z.string().trim().max(REQUEST_WORDS).optional() });

/**
 * Changes to a reader's copy (RT2, D138): `GET /api/library/:id/changes` (the changes made, and what **Fix the text**
 * costs, in a research space), `POST …/changes/propose` { from, to, problem } (the tutor proposes; nothing changes),
 * `POST …/changes` { ops, version } (**Make it**: checked again and made), `POST …/changes/undo` (the last one undone).
 * RT3: `POST …/changes/request` { request, at } (a change asked for in the conversation, proposed part by part; nothing
 * changes), `GET …/changes/estimate?request=…&at=…` (what that request would cost, by what it is asked of),
 * `POST …/changes/undo-all` { version } (the copy as first read again).
 * RT4: `POST …/changes/clean-up` { instructions } (**Clean up this copy**, in the background), `GET …/changes/clean-up`
 * (how far it is, or its proposal), `DELETE …/changes/clean-up` (Cancel, or let go of it), `GET
 * …/changes/clean-up/estimate?instructions=…` (what it would cost); `POST …/changes/replay` { version } (the old copy's
 * changes that fit, made), `DELETE …/changes/replay` (left). A clean-up's proposal is made with `POST …/changes`.
 */
export async function handleCopyChanges(deps: CopyChangesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const route = /^\/api\/library\/(\d+)\/changes(\/propose|\/request|\/estimate|\/undo|\/undo-all|\/clean-up|\/clean-up\/estimate|\/replay)?$/.exec(path);
  if (!route) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  const method = req.method ?? "GET";
  const home = deps.home ?? openmenteHome();
  // Cancel, or let go: answered even when the source is gone, so a clean-up can always be stopped.
  if (route[2] === "/clean-up" && method === "DELETE") {
    cleanUpsOf(store).stop(Number(route[1]));
    sendJson(res, 200, { cleanUp: null });
    return true;
  }
  try {
    const source = getSource(store, Number(route[1]));
    const goal = store.getGoal(source.goalId);
    const sub = route[2];
    if (!sub && method === "GET") {
      const state = copyState(store, source.id);
      if (!goal.space) {
        sendJson(res, 200, { ...state, fix: null, cleanUp: null, replay: null });
        return true;
      }
      const cleanUp = { offer: await cleanUpOffer(deps, home, store, goal, source.id, null), status: cleanUpsOf(store).status(source.id) };
      sendJson(res, 200, { ...state, fix: await fixOffer(deps, home, store), cleanUp, replay: replayState(store, source.id) });
      return true;
    }
    // The research tutor's: in a space only.
    if (!goal.space) throw new HttpError(404, "not_found", "Fix the text is offered in a research space.");
    if (sub === "/propose" && method === "POST") {
      const body = ProposeSchema.parse(await readJsonBody(req));
      const config = await loadConfig(home);
      if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      const request = { from: body.from, to: body.to, problem: body.problem || null };
      const proposal = await withUsage({ goalId: goal.id }, () => proposeFix({ streamer: deps.streamer, config }, store, goal, source.id, request));
      sendJson(res, 200, { proposal });
      return true;
    }
    if (sub === "/estimate" && method === "GET") {
      const query = new URL(req.url ?? "/", "http://gateway").searchParams;
      const request = { request: (query.get("request") ?? "").slice(0, REQUEST_WORDS), at: query.has("at") ? Number(query.get("at")) || 0 : null };
      sendJson(res, 200, { offer: await requestOffer(deps, home, store, goal, source.id, request) });
      return true;
    }
    if (sub === "/request" && method === "POST") {
      const body = RequestSchema.parse(await readJsonBody(req));
      const config = await loadConfig(home);
      if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      const request = { request: body.request, at: body.at ?? null };
      const proposal = await withUsage({ goalId: goal.id }, () => proposeRequested({ streamer: deps.streamer, config }, store, goal, source.id, request));
      sendJson(res, 200, { proposal });
      return true;
    }
    if (sub === "/clean-up/estimate" && method === "GET") {
      const query = new URL(req.url ?? "/", "http://gateway").searchParams;
      const instructions = (query.get("instructions") ?? "").trim().slice(0, REQUEST_WORDS) || null;
      sendJson(res, 200, { offer: await cleanUpOffer(deps, home, store, goal, source.id, instructions) });
      return true;
    }
    if (sub === "/clean-up" && method === "GET") {
      sendJson(res, 200, { cleanUp: cleanUpsOf(store).status(source.id) });
      return true;
    }
    if (sub === "/clean-up" && method === "POST") {
      const instructions = CleanUpSchema.parse(await readJsonBody(req)).instructions || null;
      const config = await loadConfig(home);
      if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      const snapshot = getSnapshot(store, source.id);
      if (!snapshot) throw new StateError("not_found", "This resource has no saved copy.");
      if (cleanUpCalls(goal, snapshot.blocks, snapshot.title, instructions).parts.length > CLEAN_UP_CALLS) throw new StateError("invalid", CLEAN_UP_TOO_LONG);
      const run = (signal: AbortSignal, onPart: (done: number, total: number) => void) =>
        withUsage({ goalId: goal.id }, () => proposeCleanUp({ streamer: deps.streamer, config, signal }, goal, snapshot, instructions, onPart));
      const cleanUp = cleanUpsOf(store).start(source.id, () => copyNow(store, source.id), instructions, run, failureText);
      sendJson(res, 202, { cleanUp });
      return true;
    }
    if (sub === "/replay" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = replayChanges(store, source.id, version);
      cleanUpsOf(store).copyChanged(source.id);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/replay" && method === "DELETE") {
      leaveKeptChanges(store, source.id);
      sendJson(res, 200, { replay: null });
      return true;
    }
    if (!sub && method === "POST") {
      const { ops, version } = MakeSchema.parse(await readJsonBody(req, 4 * 1024 * 1024));
      const snapshot = makeChange(store, source.id, ops, version);
      cleanUpsOf(store).made(source.id, version, ops);
      cleanUpsOf(store).copyChanged(source.id);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoChange(store, source.id, version);
      cleanUpsOf(store).copyChanged(source.id);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo-all" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoAllChanges(store, source.id, version);
      cleanUpsOf(store).copyChanged(source.id);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
  } catch (err) {
    throw asHttpError(err);
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/**
 * The changes as the reader lists them (what each did, and when), and which copy they lead to: Undo names it. With
 * them (RT3), the changed blocks with what they read before, and the highlights on this copy that had to be found
 * again: each with its words now, or none when its passage was taken out.
 */
function copyState(store: Store, sourceId: number) {
  const snapshot = getSnapshot(store, sourceId);
  const history = copyHistory(store, sourceId);
  return {
    changes: copyChanges(store, sourceId).map(({ id, lines, madeAt }) => ({ id, lines, madeAt })),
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
 * What **Clean up this copy** would cost (RT4), by what it is asked of: as a request in the conversation, a call for
 * each part, once more if its reply can't be used. `tooLong` past what a clean-up may make. Null when there is no model.
 */
async function cleanUpOffer(deps: CopyChangesDeps, home: string, store: Store, goal: Goal, sourceId: number, instructions: string | null) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  const snapshot = getSnapshot(store, sourceId);
  if (!model || !snapshot) return null;
  const { scope, parts } = cleanUpCalls(goal, snapshot.blocks, snapshot.title, instructions);
  if (parts.length > CLEAN_UP_CALLS) return { estimate: null, model, calls: parts.length, scope, tooLong: true };
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  const asked = partsAsked(parts);
  const estimate = await quickEstimate(() => estimateCalls(ctx, asked));
  return { estimate, model, calls: parts.length, scope, tooLong: false };
}

/**
 * The calls a request or a clean-up makes, for its estimate: each part once, or twice if its reply can't be used, with
 * its whole prompt in (so the tutor's own conversations, sent with the copy, don't count) and its possible reply out.
 */
function partsAsked(parts: { input: number; output: number }[]) {
  return parts.map((p) => ({ purpose: "copy_changes" as const, calls: [1, 2] as [number, number], wholeInput: p.input, extraOutput: p.output }));
}

/** Why a clean-up failed, as the learner is told it. */
function failureText(err: unknown): string {
  const said = asHttpError(err);
  if (said instanceof Error) return said.message;
  return "The clean-up failed.";
}

/**
 * What **Fix the text** would cost with the tutor's model (null when there is none): one call, once more if its reply
 * can't be used, as a change to the copy (not a tutor question). Priced from its own prompt, for the longest selection
 * and what is wrong said at its longest, and a reply that gives much of the selection back (a table's cells).
 */
async function fixOffer(deps: CopyChangesDeps, home: string, store: Store) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  if (!model) return null;
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  const selection = Math.ceil(FIX_CHARS / 4);
  const prompt = tokensOf(FIX_SYSTEM) + selection + Math.ceil(FIX_PROBLEM_CHARS / 4);
  const estimate = await quickEstimate(() => estimateCalls(ctx, [{ purpose: "copy_changes", calls: [1, 2], wholeInput: prompt, extraOutput: selection }]));
  return { estimate, model };
}

/**
 * What **Propose this change** would cost for a request (RT3), by what it is asked of: a call for each part, once more
 * if its reply can't be used, each with its part's text in and its possible reply out. `tooLong` when it needs more
 * calls than a request may make. Null when there is no model.
 */
async function requestOffer(deps: CopyChangesDeps, home: string, store: Store, goal: Goal, sourceId: number, request: { request: string; at: number | null }) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  const snapshot = getSnapshot(store, sourceId);
  if (!model || !snapshot) return null;
  const { scope, parts } = requestCalls(goal, snapshot.blocks, snapshot.title, request);
  if (parts.length > REQUEST_BATCHES) return { estimate: null, model, calls: parts.length, scope, tooLong: true };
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
