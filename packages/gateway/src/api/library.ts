import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { appealAssessment, assessSource, VETTING_RUBRIC, vettingQuestion } from "../library/vetting.ts";
import { addSource, confirmSource, deleteSource, getSource, listSources, SourceInputSchema, suggestSources, updateSource } from "../library/library.ts";
import { isDrawable } from "../library/original.ts";
import { FRAME_SCRIPT } from "../library/original-script.ts";
import { addFromHtml, addFromLink, getSnapshot, MAX_PAGE_BYTES, pdfBookmarkBlock, pasteSnapshot, ReaderError, refreshSnapshot, snapshotImage, snapshotInfos, snapshotOriginal, type Fetch } from "../library/reader.ts";
import { mainModel, withBuildRecord } from "../models/build-record.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { ModelCallError, type Streamer } from "../models/runtime.ts";
import { keepBatchRecord } from "../state/build-records.ts";
import { StateError, type Store } from "../state/store.ts";
import { estimateSuggestSources, estimateVetting, featureUsage, LIBRARY_FEATURES } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";
import { UnreadableReplyError } from "../session/llm.ts";
import { friendlyModelError } from "./setup.ts";
import { learnerLinkFetch } from "../net/egress.ts";
import { documentFileOfSource, documentFilesOfSource, documentPageOfSource, isScanSource, removeDocumentFiles } from "../course/documents.ts";
import { readFile } from "node:fs/promises";

const AssessSchema = z.strictObject({ response: z.string().trim().min(1).max(6000) });
/** **Suggest resources** with the prompt chosen (PX4): fresh (none), the same as last time, or edited. */
const SuggestSchema = z.strictObject({ prompt: PromptChoiceSchema.optional() });

export interface LibraryApiDeps {
  openrouterPrices?: OpenRouterPrices;
  store?: Store;
  streamer: Streamer;
  home?: string;
  /** The tests' stand-in for the web, under the learner's link (D151). */
  fetchPage?: Fetch;
}

/** A goal's library as the page needs it: each source with the question that vets it, and the rubric (N4). */
function body(store: Store, goalId: string) {
  // With whether each has a saved copy to read (RD1); the copy's text itself is read on its own.
  const saved = snapshotInfos(store, goalId);
  // A scan's copy is its pages (GU3a): read as they are, with no text.
  const info = (x: { id: number; createdAt: string }) => saved.get(x.id) ?? (isScanSource(store, x.id) ? { site: null, retrievedAt: x.createdAt, words: 0, via: "link" as const } : null);
  return { sources: listSources(store, goalId).map((x) => ({ ...x, vettingQuestion: vettingQuestion(x), snapshot: info(x) })), vettingRubric: VETTING_RUBRIC };
}

function toHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "invalid" ? 400 : 409, err.code, err.message);
  if (err instanceof ReaderError) throw new HttpError(422, "unreadable", err.message);
  if (err instanceof ModelCallError) throw new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
  throw err;
}

/** A model call here can also fail because its reply couldn't be used: say so; anything else is a bug and reaches the log. */
/** Suggesting failed: after an edit to the prompt, an answer that couldn't be read says the edit may be why (PX4). */
function suggestFailedWith(prompt: ChosenPrompt | null): (err: unknown) => never {
  return (err) => {
    if (prompt?.how === "edited" && err instanceof UnreadableReplyError) throw new HttpError(502, "unreadable_after_edit", UNREADABLE_AFTER_EDIT.suggestions);
    suggestFailed(err);
  };
}

function suggestFailed(err: unknown): never {
  if (err instanceof StateError || err instanceof ModelCallError || err instanceof HttpError) toHttp(err);
  if (err instanceof Error && /reply couldn't be used/.test(err.message)) throw new HttpError(502, "model", `${err.message} Try again.`);
  throw err;
}

const UrlSchema = z.string().trim().min(1).max(2000);

async function addLink(deps: LibraryApiDeps, store: Store, goalId: string, req: IncomingMessage) {
  const { url } = z.strictObject({ url: UrlSchema }).parse(await readJsonBody(req));
  return addFromLink(store, goalId, url, learnerLinkFetch(req, deps.fetchPage));
}

async function addHandedPage(deps: LibraryApiDeps, store: Store, goalId: string, req: IncomingMessage) {
  const { url, html } = z.strictObject({ url: UrlSchema, html: z.string().min(1) }).parse(await readJsonBody(req, MAX_PAGE_BODY));
  return addFromHtml(store, goalId, url, html, learnerLinkFetch(req, deps.fetchPage));
}

/** Pasted text can be long: allow more than the default 64 KB body. */
const MAX_BODY = 400 * 1024;

/** A page's HTML, written as JSON: its quotes and line ends take two characters each. */
export const MAX_PAGE_BODY = 2 * MAX_PAGE_BYTES + 64 * 1024;

/**
 * A saved page as it looked (OV2, D135), for the app's frame. The headers hold wherever it is opened, by its address
 * too: it has no origin, reaches no network, and runs one script, the app's own, by a nonce made for this answer.
 */
function sendOriginal(res: ServerResponse, html: string): void {
  const nonce = randomBytes(18).toString("base64");
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ];
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": policy.join("; "),
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  res.end(`${html}<script nonce="${nonce}">${FRAME_SCRIPT}</script></body></html>`);
}

/**
 * The learner's library (N1): `/api/goals/:id/library` (list, add), `/api/goals/:id/library/suggest`
 * (the tutor proposes sources), `/api/library/:id` (replace), `/api/library/:id/confirm|delete`.
 */
export async function handleLibrary(deps: LibraryApiDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const goalRoute = /^\/api\/goals\/([A-Za-z0-9-]+)\/library(\/suggest|\/link|\/page)?$/.exec(path);
  const one = /^\/api\/library\/(\d+)(?:\/(confirm|delete|assess|assess\/appeal|snapshot|original|pdf|bookmark))?$/.exec(path);
  const image = /^\/api\/library\/(\d+)\/snapshot\/image\/(\d+)$/.exec(path);
  if (!goalRoute && !one && !image) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  const method = req.method ?? "GET";
  // GET /api/library/:id/snapshot/image/:n — a figure saved with the copy. Served as an image and nothing
  // else: it can't run scripts or load anything, even when opened on its own (an SVG, say).
  if (image) {
    const img = method === "GET" ? snapshotImage(store, Number(image[1]), Number(image[2])) : null;
    // Asked here too: copies saved before have figures that were never looked at (OV2).
    if (!img || !isDrawable(img.type, img.data)) throw new HttpError(404, "not_found", "That image isn't saved.");
    res.writeHead(200, {
      "content-type": img.type,
      "content-length": img.data.length,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    res.end(img.data);
    return true;
  }
  // GET /api/library/:id/pdf — a course PDF kept for it (SC2b), shown as its pages in a lesson (GU1a).
  if (one && one[2] === "pdf" && method === "GET") {
    const file = documentFileOfSource(store, deps.home ?? openmenteHome(), Number(one[1]));
    const bytes = file ? await readFile(file).catch(() => null) : null;
    if (!bytes) throw new HttpError(404, "not_found", "The PDF of this resource isn't kept.");
    res.writeHead(200, { "content-type": "application/pdf", "content-length": bytes.length, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
    res.end(bytes);
    return true;
  }
  // GET /api/library/:id/original — the page as it looked.
  if (one && one[2] === "original" && method === "GET") {
    const html = snapshotOriginal(store, Number(one[1]));
    if (!html) throw new HttpError(404, "not_found", "The original of this page isn't saved.");
    sendOriginal(res, html);
    return true;
  }
  try {
    if (one?.[2] === "bookmark") {
      const id = Number(one[1]);
      if (method === "DELETE") {
        getSource(store, id);
        store.db.run("DELETE FROM source_bookmarks WHERE source_id = ?", id);
        sendJson(res, 200, { bookmark: null });
        return true;
      }
      if (method !== "PUT") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const mark = BookmarkInput.parse(await readJsonBody(req, 32_768));
      const source = getSource(store, id);
      const copy = getSnapshot(store, id);
      if (mark.url !== source.url) throw new HttpError(409, "changed", "This reading has changed. Reopen it before bookmarking.");
      if (mark.page !== null) {
        const file = documentFileOfSource(store, deps.home ?? openmenteHome(), id);
        if (!file || documentPageOfSource(store, id, mark.page) === null) {
          throw new HttpError(400, "invalid", "That PDF page isn't saved.");
        }
        if (mark.words || mark.block !== null || mark.before || mark.after || mark.fraction !== 0) throw new HttpError(400, "invalid", "Keep either a PDF page or a text selection.");
      } else {
        if (!copy || (mark.block !== null && mark.block >= copy.blocks.length)) {
          throw new HttpError(409, "changed", "This reading has changed. Reopen it before bookmarking.");
        }
        if (!mark.words || (mark.block === null && !copy.original)) throw new HttpError(400, "invalid", "Missing reading position.");
      }
      store.db.run(
        `INSERT INTO source_bookmarks (source_id, block, fraction, words, preceding, following, page, saved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET block = excluded.block, fraction = excluded.fraction, words = excluded.words,
           preceding = excluded.preceding, following = excluded.following, page = excluded.page, saved_at = excluded.saved_at`,
        id, mark.block, mark.fraction, mark.words, mark.before, mark.after, mark.page, new Date().toISOString(),
      );
      sendJson(res, 200, { bookmark: bookmarkOf(store, id, copy) });
      return true;
    }
    if (goalRoute) {
      const goal = store.getGoal(goalRoute[1]!);
      if (!goalRoute[2] && method === "GET") {
        // With what the library has cost for this goal, and what its two model actions would (U2).
        const config = await loadConfig(deps.home ?? openmenteHome());
        const ctx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
        const estimates = config.models.primary
          ? await Promise.race([
              Promise.all([estimateSuggestSources(ctx), estimateVetting(ctx)]).then(([suggest, vet]) => ({ suggest, vet })),
              new Promise<null>((r) => setTimeout(() => r(null), 1500).unref()),
            ]).catch(() => null)
          : null;
        sendJson(res, 200, { ...body(store, goal.id), usage: featureUsage(store.db, LIBRARY_FEATURES, goal.id), estimates });
        return true;
      }
      if (!goalRoute[2] && method === "POST") {
        addSource(store, goal.id, SourceInputSchema.parse(await readJsonBody(req, MAX_BODY)));
        sendJson(res, 201, body(store, goal.id));
        return true;
      }
      // POST /library/link { url } — save a web article as a resource with its snapshot (RD1). No model call.
      // POST /library/page { url, html } — the same, from the page as the desktop app's window has it (OV5).
      if ((goalRoute[2] === "/link" || goalRoute[2] === "/page") && method === "POST") {
        const { source, snapshot } = goalRoute[2] === "/page" ? await addHandedPage(deps, store, goal.id, req) : await addLink(deps, store, goal.id, req);
        sendJson(res, 201, { ...body(store, goal.id), saved: { sourceId: source.id, title: source.title, words: snapshot.words, site: snapshot.site, retrievedAt: snapshot.retrievedAt } });
        return true;
      }
      if (goalRoute[2] === "/suggest" && method === "POST") {
        const home = deps.home ?? openmenteHome();
        const { prompt: choice } = SuggestSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
        if (!(await loadConfig(home)).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
        const prompt = await resolvePromptChoice({ ...deps, store, home }, store, { kind: "suggestions", goal }, choice, null);
        // How they were suggested is recorded (PX2), and kept with them once they are saved: nothing when none were.
        const built = await withBuildRecord(() => suggestSources({ store, streamer: deps.streamer, config: () => loadConfig(home) }, goal, prompt)).catch(suggestFailedWith(prompt));
        const suggested = built.value;
        const record = { kind: "suggestions", goalId: goal.id, model: mainModel(built.steps), steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null } as const;
        keepBatchRecord(store.db, record, suggested.map((s) => s.id));
        sendJson(res, 200, { ...body(store, goal.id), suggested: suggested.length });
        return true;
      }
    }
    // GET /api/library/:id/snapshot — the saved copy, for the reader.
    if (one && one[2] === "snapshot" && method === "GET") {
      const source = getSource(store, Number(one[1]));
      const snapshot = getSnapshot(store, source.id);
      // A course PDF kept with its file (SC2b) is shown as its pages too (GU1a); a scan's pages are all there is (GU3a).
      const pdf = documentFileOfSource(store, deps.home ?? openmenteHome(), source.id) !== null;
      const shown = snapshot ? { ...snapshot, pdf } : pdf && isScanSource(store, source.id) ? scanCopy(source) : null;
      if (!shown) throw new HttpError(404, "not_found", "This resource has no saved copy yet.");
      sendJson(res, 200, { source: { id: source.id, title: source.title, url: source.url, goalSlug: store.getGoal(source.goalId).slug }, snapshot: shown, bookmark: bookmarkOf(store, source.id, snapshot) });
      return true;
    }
    if (one && method === "POST") {
      const id = Number(one[1]);
      const goalId = getSource(store, id).goalId;
      // POST /api/library/:id/snapshot — {}: download its link (again); { text }: save pasted text instead.
      if (one[2] === "snapshot") {
        const { text } = z.strictObject({ text: z.string().trim().min(200, "Paste at least a few paragraphs.").max(600_000).optional() }).parse(await readJsonBody(req, 2_500_000));
        if (text) pasteSnapshot(store, id, text);
        else await refreshSnapshot(store, id, learnerLinkFetch(req, deps.fetchPage));
        sendJson(res, 200, body(store, goalId));
        return true;
      }
      if (one[2] === "assess" || one[2] === "assess/appeal") {
        // Vetting (N4): the learner's assessment of the source, graded by rubric; one second opinion.
        const home = deps.home ?? openmenteHome();
        if (!(await loadConfig(home)).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
        const vd = { store, streamer: deps.streamer, config: () => loadConfig(home) };
        if (one[2] === "assess") {
          const { response } = AssessSchema.parse(await readJsonBody(req));
          await assessSource(vd, id, response).catch(suggestFailed);
        } else await appealAssessment(vd, id).catch(suggestFailed);
        sendJson(res, 200, body(store, goalId));
        return true;
      }
      if (one[2] === "confirm") confirmSource(store, id);
      else if (one[2] === "delete") {
        // A course's PDF kept as its document (SC2b): its figures and its file go with it.
        const files = documentFilesOfSource(store, id);
        deleteSource(store, id);
        await removeDocumentFiles(deps.home ?? openmenteHome(), files);
      }
      else updateSource(store, id, SourceInputSchema.parse(await readJsonBody(req, MAX_BODY)));
      sendJson(res, 200, body(store, goalId));
      return true;
    }
  } catch (err) {
    toHttp(err);
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

// Keep these fields out of the snapshot used by tutors. Only the reader gets a bookmark.
const BookmarkInput = z.strictObject({
  url: z.string().nullable(),
  block: z.int().nonnegative().nullable(),
  fraction: z.number().min(0).max(1),
  // The selected passage, as a note's quote is kept.
  words: z.string().max(4000),
  before: z.string().max(48),
  after: z.string().max(48),
  page: z.int().positive().nullable(),
});

function bookmarkOf(store: Store, id: number, copy: ReturnType<typeof getSnapshot>) {
  const mark = store.db.get<{ page: number | null; block: number | null }>(
    "SELECT block, fraction, words, preceding AS [before], following AS [after], page, saved_at AS savedAt FROM source_bookmarks WHERE source_id = ?",
    id,
  );
  if (!mark) return null;
  if (mark.page !== null && copy) {
    const pages = store.db.all<{ text: string }>(
      "SELECT p.text FROM course_document_pages p JOIN course_documents d ON d.id = p.document_id WHERE d.source_id = ? AND p.page <= ? ORDER BY p.page",
      id, mark.page,
    );
    mark.block = pdfBookmarkBlock(copy.blocks, pages.map((p) => p.text));
  }
  return mark;
}

/** A scan's copy (GU3a): no text, only its pages to show. */
function scanCopy(source: { id: number; title: string; url: string | null; createdAt: string }) {
  return { sourceId: source.id, url: source.url, title: source.title, byline: null, site: null, published: null, retrievedAt: source.createdAt, via: "link" as const, blocks: [], words: 0, original: false, leftOut: { hidden: [], pictures: [] }, pdf: true, scan: true };
}
