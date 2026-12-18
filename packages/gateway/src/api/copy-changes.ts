import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { ChangeOpSchema } from "../library/copy-changes.ts";
import { copyChanges, copyHistory, copyVersion, makeChange, undoAllChanges, undoChange } from "../library/copy-history.ts";
import { changeMarks, highlightFinder } from "../library/copy-marks.ts";
import { getSnapshot, type Snapshot } from "../library/reader.ts";
import { getSource } from "../library/library.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { proposeRequested, REQUEST_WORDS, wholeCopyCalls } from "../space/change-request.ts";
import { tokensOf } from "../space/copy.ts";
import { FIX_CHARS, FIX_PROBLEM_CHARS, proposeFix } from "../space/fix-text.ts";
import { StateError, type Store } from "../state/store.ts";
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
/** As many operations as a request of the whole copy may pass (RT3: one or two a block). */
const CHANGE_OPS = 2000;
const MakeSchema = z.strictObject({ ops: z.array(ChangeOpSchema).min(1).max(CHANGE_OPS), version: z.string().min(1).max(64) });
const UndoSchema = z.strictObject({ version: z.string().min(1).max(64) });

/**
 * Changes to a reader's copy (RT2, D138): `GET /api/library/:id/changes` (the changes made, and what **Fix the text**
 * costs, in a research space), `POST …/changes/propose` { from, to, problem } (the tutor proposes; nothing changes),
 * `POST …/changes` { ops, version } (**Make it**: checked again and made), `POST …/changes/undo` (the last one undone).
 * RT3: `POST …/changes/request` { request, at } (a change asked for in the conversation, proposed part by part; nothing
 * changes), `POST …/changes/undo-all` { version } (the copy as first read again).
 */
export async function handleCopyChanges(deps: CopyChangesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const route = /^\/api\/library\/(\d+)\/changes(\/propose|\/request|\/undo|\/undo-all)?$/.exec(path);
  if (!route) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  const method = req.method ?? "GET";
  const home = deps.home ?? openmenteHome();
  try {
    const source = getSource(store, Number(route[1]));
    const goal = store.getGoal(source.goalId);
    const sub = route[2];
    if (!sub && method === "GET") {
      const offers = goal.space ? await changeOffers(deps, home, store, source.id) : { fix: null, request: null };
      sendJson(res, 200, { ...copyState(store, source.id), ...offers });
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
    if (sub === "/request" && method === "POST") {
      const body = RequestSchema.parse(await readJsonBody(req));
      const config = await loadConfig(home);
      if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
      const request = { request: body.request, at: body.at ?? null };
      const proposal = await withUsage({ goalId: goal.id }, () => proposeRequested({ streamer: deps.streamer, config }, store, goal, source.id, request));
      sendJson(res, 200, { proposal });
      return true;
    }
    if (!sub && method === "POST") {
      const { ops, version } = MakeSchema.parse(await readJsonBody(req, 4 * 1024 * 1024));
      const snapshot = makeChange(store, source.id, ops, version);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoChange(store, source.id, version);
      sendJson(res, 200, { snapshot, ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo-all" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoAllChanges(store, source.id, version);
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
  const notes = store.db.all<{ id: number; quote: string }>(
    "SELECT id, quote FROM notes WHERE quote IS NOT NULL AND json_extract(origin, '$.kind') = 'resource' AND json_extract(origin, '$.resourceId') = ?",
    snapshot.sourceId,
  );
  const findAgain = highlightFinder(history, snapshot.blocks);
  const found: { noteId: number; quote: string | null }[] = [];
  for (const note of notes) {
    const again = findAgain(note.quote);
    if (again) found.push({ noteId: note.id, quote: again.quote });
  }
  return found;
}

/**
 * What **Fix the text** would cost with the tutor's model: one call, once more if its reply can't be used; and what
 * **Propose this change** would cost asked of the whole copy (RT3): a call a part, each part's text given and much of
 * it given back. Null when there is no model.
 */
async function changeOffers(deps: CopyChangesDeps, home: string, store: Store, sourceId: number) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  if (!model) return { fix: null, request: null };
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  // As for the longest selection there may be, and a reply that gives much of it back (a table's cells).
  const extra = Math.ceil(FIX_CHARS / 4);
  const fix = await quickEstimate(() => estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 2], extraInput: extra, extraOutput: extra }]));
  const snapshot = getSnapshot(store, sourceId);
  if (!snapshot) return { fix: { estimate: fix, model }, request: null };
  const calls = Math.max(1, wholeCopyCalls(snapshot.blocks, snapshot.title));
  // Each part's share of the copy's text, as its script counts it.
  const perCall = Math.ceil(tokensOf(snapshot.blocks.map((b) => b.text).join("\n")) / calls);
  const request = await quickEstimate(() => estimateCalls(ctx, [{ purpose: "tutor", calls: [calls, calls * 2], extraInput: perCall, extraOutput: perCall }]));
  return { fix: { estimate: fix, model }, request: { estimate: request, model, calls } };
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
