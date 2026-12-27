import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { copyHistory, copyVersion, copyVersions, restoreVersion, undoChange, versionBlocks, writeCopy } from "../library/copy-history.ts";
import { changeMarks, highlightFinder } from "../library/copy-marks.ts";
import { leaveKeptChanges, replayChanges, replayOffer } from "../library/copy-replay.ts";
import { toMarkdown } from "../library/markdown.ts";
import { withPages } from "../course/documents.ts";
import { getSnapshot, isUnreadPaste, type Snapshot } from "../library/reader.ts";
import { getSource } from "../library/library.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { callSize, MOST_CALLS_A_PART, REQUEST_CALLS, REQUEST_WORDS, requestCalls, type CallTokens } from "../space/change-request.ts";
import { cachedUntil, writesCache } from "../space/copy.ts";
import { sharedCopyFor } from "../space/tutor.ts";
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

/** (Longer than a paste may be: marks that are words are escaped in it.) */
const TextSchema = z.strictObject({ text: z.string().max(1_200_000), version: z.string().min(1).max(64) });
const UndoSchema = z.strictObject({ version: z.string().min(1).max(64) });

/**
 * Changes to a reader's copy (RT2, D138, RT6): `GET /api/library/:id/changes` (the copy's versions, its changed blocks,
 * the highlights found again, the old copy's changes offered), `POST …/changes/undo` { version } (the last change
 * undone), `GET …/changes/estimate?request=…&at=…` (what a change asked of the tutor would cost, by what it is asked of).
 * The research tutor makes a change asked for in its conversation (RT6); nothing else here asks a model.
 * Versions (RT6): `GET …/changes/versions/:v` (a version's blocks), `POST …/changes/versions/:v/restore` { version }
 * (put back, as a version of its own).
 * MD1: `GET …/changes/text` (a pasted copy as Markdown), `PUT …/changes/text` { text, version } (the learner's edit of it).
 * RT4: `POST …/changes/replay` { version } (the old copy's changes that fit, made), `DELETE …/changes/replay` (left).
 */
export async function handleCopyChanges(deps: CopyChangesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const route = /^\/api\/library\/(\d+)\/changes(\/estimate|\/text|\/undo|\/replay|\/versions\/(\d+)(\/restore)?)?$/.exec(path);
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
      sendJson(res, 200, { snapshot: withPages(store, snapshot), ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/text" && method === "GET") {
      const snapshot = getSnapshot(store, source.id);
      if (snapshot?.via !== "paste") throw new HttpError(404, "not_found", "Only text you pasted or added as a file can be edited here.");
      sendJson(res, 200, { text: toMarkdown(snapshot.blocks, isUnreadPaste(store, source.id)), version: copyVersion(snapshot.blocks) });
      return true;
    }
    if (sub === "/text" && method === "PUT") {
      const { text, version } = TextSchema.parse(await readJsonBody(req, 2_500_000));
      const snapshot = writeCopy(store, source.id, text, version);
      sendJson(res, 200, { snapshot: withPages(store, snapshot), ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/undo" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = undoChange(store, source.id, version);
      sendJson(res, 200, { snapshot: withPages(store, snapshot), ...copyState(store, source.id) });
      return true;
    }
    if (sub === "/estimate" && method === "GET") {
      const query = new URL(req.url ?? "/", "http://gateway").searchParams;
      const request = { request: (query.get("request") ?? "").slice(0, REQUEST_WORDS), at: query.has("at") ? Number(query.get("at")) || 0 : null };
      // Priced with a question (the row above the box): the question puts the copy in the cache first (RT8).
      const withQuestion = query.get("with") === "question";
      sendJson(res, 200, { offer: await requestOffer(deps, home, store, goal, source.id, request, withQuestion) });
      return true;
    }
    if (sub === "/replay" && method === "POST") {
      const { version } = UndoSchema.parse(await readJsonBody(req));
      const snapshot = replayChanges(store, source.id, version);
      sendJson(res, 200, { snapshot: withPages(store, snapshot), ...copyState(store, source.id) });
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

/** How the tutor's start of the prompt a change is asked after is paid for: read from the cache, written to it, or sent as it is. */
type PrefixPaid = "read" | "write" | "sent";

/**
 * The calls a request makes, for its estimate: each part once, or as many times as `MOST_CALLS_A_PART` (a reply that
 * can't be used asked again, a reply cut off asked for the rest), with its own prompt in and the tutor's start of the
 * prompt as it will be paid for (RT8). Its reply out: as long as replies to changes are (the learner's recent ones,
 * else a few rules and edits), and at the high end as long as a reply may be, every block written again.
 */
function partsAsked(parts: CallTokens[], prefix: PrefixPaid) {
  return parts.map((p) => ({
    purpose: "copy_changes" as const,
    calls: [1, MOST_CALLS_A_PART] as [number, number],
    wholeInput: p.input + (prefix === "sent" ? p.prefix : 0),
    cache: { read: prefix === "read" ? p.prefix : 0, write: prefix === "write" ? p.prefix : 0 },
    mayAddOutput: p.output,
  }));
}

/**
 * The fewest tokens a provider caches a start of the prompt from: the largest such minimum (some models cache from
 * 1,024), so a short copy is never priced as read from a cache it can't be in.
 */
const CACHE_MIN_TOKENS = 4096;

/**
 * How the start of the prompt will be paid for: read when a question just put it in the cache or it is there now,
 * else written where the model caches it; sent in full when it is too short to be cached.
 */
function prefixPaid(ref: string, config: Parameters<typeof writesCache>[1], prefix: string, tokens: number, withQuestion: boolean): PrefixPaid {
  if (tokens < CACHE_MIN_TOKENS) return "sent";
  const caches = writesCache(ref, config);
  if (withQuestion && caches) return "read";
  if (cachedUntil(ref, prefix) !== null) return "read";
  return caches ? "write" : "sent";
}

/**
 * What a change asked of the tutor would cost (RT6), by what it is asked of: one call (RT5), or one for each
 * part of a copy too long for one, once more if its reply can't be used or is cut off, each with its text in and its
 * possible reply out. `tooLong` when it needs more calls than a request may make. Null when there is no model.
 */
async function requestOffer(deps: CopyChangesDeps, home: string, store: Store, goal: Goal, sourceId: number, request: { request: string; at: number | null }, withQuestion: boolean) {
  const config = await loadConfig(home);
  const model = chainFor(config, "tutor")[0];
  const snapshot = getSnapshot(store, sourceId);
  if (!model || !snapshot) return null;
  const shared = await sharedCopyFor({ streamer: deps.streamer, config, openrouter: deps.openrouterPrices }, store, goal.id, sourceId);
  const { scope, parts } = requestCalls(goal, snapshot.blocks, snapshot.title, request, callSize(config), shared);
  const copies = shared?.copies ?? 0;
  if (parts.length > REQUEST_CALLS) return { estimate: null, model, calls: parts.length, scope, copies, tooLong: true };
  const ctx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
  const asked = partsAsked(parts, shared ? prefixPaid(model, config, shared.prefix, parts[0]?.prefix ?? 0, withQuestion) : "sent");
  const estimate = await quickEstimate(() => estimateCalls(ctx, asked));
  return { estimate, model, calls: parts.length, scope, copies, tooLong: false };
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
