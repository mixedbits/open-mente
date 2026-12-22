import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { addNote, deleteNote, getNote, getNotebook, goalNotebook, listNotebooks, listNotes, MAX_DOC_CHARS, NoteInputSchema, searchNotes, setTutorReads, updateNote } from "../notes/notes.ts";
import { getSnapshot, quoteInSnapshot } from "../library/reader.ts";
import { StateError, type Store } from "../state/store.ts";
import { loadConfig, openmenteHome, type Config } from "../config.ts";
import { ModelCallError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import { visionChain } from "../models/vision.ts";
import { readNotePhotos } from "../notes/read.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { friendlyModelError } from "./setup.ts";
import { abortOnClose, HttpError, readJsonBody, sendJson } from "./http.ts";

/** Pasted images travel inside the note (the limit on the document itself is in characters). */
const MAX_BODY = MAX_DOC_CHARS * 2;

/**
 * Notebooks (NB1): `/api/notebooks` (list), `/api/notebooks/:id` (its notes; PATCH the tutor switch),
 * `/api/notebooks/:id/notes` (add), `/api/notes/:id` (read, change, delete), `/api/notes?q=` (search),
 * `/api/goals/:id/notebook` (a goal's notebook with its notes, for the panel beside a session),
 * `/api/notes/:id/read-photos` (PT2b: the text of its photos, copied into it).
 */
export async function handleNotes(deps: { store?: Store; home?: string; streamer?: Streamer; openrouterPrices?: OpenRouterPrices; resolve?: (ref: string, config: Config) => Promise<ModelTarget> }, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const path = url.pathname;
  const book = /^\/api\/notebooks(?:\/(\d+)(\/notes)?)?$/.exec(path);
  const note = /^\/api\/notes(?:\/(\d+))?$/.exec(path);
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/notebook$/.exec(path);
  const photos = /^\/api\/notes\/(\d+)\/read-photos$/.exec(path);
  if (!book && !note && !ofGoal && !photos) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Notebooks aren't available.");
  const method = req.method ?? "GET";
  const withNotes = (id: number) => ({ notebook: getNotebook(store, id), notes: listNotes(store, id) });
  try {
    if (photos && method === "POST") {
      await readJsonBody(req);
      const id = Number(photos[1]);
      getNote(store, id);
      const config = await loadConfig(deps.home ?? openmenteHome());
      if (!config.models.primary || !deps.streamer) throw new HttpError(409, "no_model", "Connect a model first.");
      const chain = await visionChain(config, "tutor", { openrouter: deps.openrouterPrices });
      if (!chain.length) throw new HttpError(409, "no_vision", "None of your tutor's models can see pictures, so the photos can't be read. Choose a model that can.");
      const goalId = store.db.get<{ goal_id: string | null }>("SELECT b.goal_id FROM notes n JOIN notebooks b ON b.id = n.notebook_id WHERE n.id = ?", id)?.goal_id;
      const abort = abortOnClose(res);
      try {
        const done = await withUsage(goalId ? { goalId } : {}, () => readNotePhotos({ streamer: deps.streamer!, config, chain, signal: abort.signal, ...(deps.resolve ? { resolve: deps.resolve } : {}) }, store, id));
        if (!abort.signal.aborted) sendJson(res, 200, done);
      } catch (err) {
        if (abort.signal.aborted) return true;
        if (err instanceof ModelCallError) throw new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
        if (err instanceof StateError) throw err;
        throw new HttpError(502, "not_read", (err as Error).message);
      }
      return true;
    }
    if (ofGoal && method === "GET") {
      sendJson(res, 200, withNotes(goalNotebook(store, store.getGoal(ofGoal[1]!).id).id));
      return true;
    }
    if (book && !book[1] && method === "GET") {
      sendJson(res, 200, { notebooks: listNotebooks(store) });
      return true;
    }
    if (book?.[1]) {
      const id = Number(book[1]);
      if (!book[2] && method === "GET") {
        sendJson(res, 200, withNotes(id));
        return true;
      }
      if (!book[2] && method === "PATCH") {
        const { tutorReads } = z.strictObject({ tutorReads: z.boolean() }).parse(await readJsonBody(req));
        sendJson(res, 200, { notebook: setTutorReads(store, id, tutorReads) });
        return true;
      }
      if (book[2] && method === "POST") {
        const input = NoteInputSchema.parse(await readJsonBody(req, MAX_BODY));
        // A passage quoted from a resource counts only if code finds it in the saved copy (§13d).
        if (input.quote && input.origin?.kind === "resource") {
          const snapshot = input.origin.resourceId ? getSnapshot(store, input.origin.resourceId) : null;
          if (!snapshot || !quoteInSnapshot(snapshot, input.quote)) throw new HttpError(400, "quote_not_found", "That passage isn't in the saved copy of this resource.");
        }
        sendJson(res, 201, { note: addNote(store, id, input) });
        return true;
      }
    }
    if (note && !note[1] && method === "GET") {
      sendJson(res, 200, { hits: searchNotes(store, (url.searchParams.get("q") ?? "").slice(0, 200)) });
      return true;
    }
    if (note?.[1]) {
      const id = Number(note[1]);
      if (method === "GET") {
        sendJson(res, 200, { note: getNote(store, id) });
        return true;
      }
      if (method === "PUT") {
        const input = NoteInputSchema.parse(await readJsonBody(req, MAX_BODY));
        // Edited from an older copy (PT2): the note returned holds what was added since, for the editor to read again.
        const stale = input.base !== undefined && input.base !== getNote(store, id).updatedAt;
        sendJson(res, 200, { note: updateNote(store, id, input), stale });
        return true;
      }
      if (method === "DELETE") {
        deleteNote(store, id);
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
