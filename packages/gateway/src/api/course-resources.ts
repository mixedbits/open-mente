import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { openmenteHome } from "../config.ts";
import { addCourseFigure, addScanPicture, dropCourseStash, MAX_SCAN_PICTURE_BYTES, stashCoursePdf } from "../course/documents.ts";
import { keepChosenFile } from "../course/files.ts";
import { dropChosenOf, failCourseResource, fetchCourseResource, getCourseResource, keepCourseDocument, keepCourseText, listCourseResources } from "../course/resources.ts";
import { MAX_FIGURE_BYTES, MAX_PAGES } from "../goal/document.ts";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";
import type { Fetch } from "../library/safe-fetch.ts";
import { learnerLinkFetch } from "../net/egress.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export interface CourseResourcesDeps {
  store?: Store;
  home?: string;
  /** The tests' stand-in for the web, under the learner's link (D151). */
  fetchPage?: Fetch;
}

const TextSchema = z.strictObject({
  title: z.string().trim().min(2).max(300),
  text: z.string().max(700_000),
  url: z.string().trim().max(8000).nullish(),
});
const FailedSchema = z.strictObject({ problem: z.string().trim().min(1).max(300) });
const DocumentSchema = z.strictObject({
  title: z.string().trim().min(2).max(300),
  pages: z.array(z.string().max(40_000)).max(MAX_PAGES),
  url: z.string().trim().max(8000).nullish(),
});
/** A scan's page drawn as a picture in the browser (GU3c). */
const PictureSchema = z.strictObject({
  page: z.number().int().min(1).max(MAX_PAGES),
  data: z.string().min(1).max(Math.ceil(MAX_SCAN_PICTURE_BYTES * 1.4)),
});
const FigureSchema = z.strictObject({
  page: z.number().int().min(1).max(100_000),
  caption: z.string().max(600).default(""),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  /** The image, base64. */
  data: z.string().min(1).max(Math.ceil(MAX_FIGURE_BYTES * 1.4)),
});

/** A PDF the learner added for a resource: the file, base64, as a goal's PDF is sent (requests are JSON). */
const FileSchema = z.strictObject({ data: z.string().min(1).max(Math.ceil(MAX_PDF_BYTES * 1.4)) });

const ChosenSchema = z.strictObject({
  name: z.string().trim().min(1).max(300),
  data: z.string().min(1).max(Math.ceil(MAX_PDF_BYTES * 1.4)).optional(),
  text: z.string().max(700_000).optional(),
});

function pdfOf(data: string): Buffer {
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_PDF_BYTES) throw new HttpError(413, "too_large", "That PDF is over 30 MB.");
  if (!bytes.subarray(0, 1024).includes("%PDF-")) throw new HttpError(400, "invalid", "That file isn't a PDF.");
  return bytes;
}

/**
 * A course's resources from its CSV (SC2a): `GET /api/goals/:id/course-resources` (the list),
 * `POST /api/course-resources/:id/download` (fetch one link, from the learner's own request: a page kept, or a PDF's
 * bytes for the page to read), `POST /api/course-resources/:id/text` (the text the page read from a PDF, or from a
 * file the learner added, kept for the lesson) and `POST /api/course-resources/:id/failed` (a PDF the page couldn't read).
 * SC2b: `POST …/file` { data } (a PDF the learner added, base64), `POST …/document` { title, pages, url } (a PDF's text page by
 * page: kept as its text is, and as a course document with the PDF) and `POST …/figures` (one figure cut from it).
 */
export async function handleCourseResources(deps: CourseResourcesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const list = /^\/api\/goals\/([A-Za-z0-9-]+)\/course-resources$/.exec(path);
  const chosen = /^\/api\/goals\/([A-Za-z0-9-]+)\/course-files$/.exec(path);
  const one = /^\/api\/course-resources\/(\d+)\/(download|text|failed|file|document|figures|pictures)$/.exec(path);
  if (!list && !one && !chosen) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  const home = deps.home ?? openmenteHome();
  try {
    if (chosen && req.method === "POST") {
      // A file chosen with the CSV at Create (SC2c): a PDF's bytes, or another file's text, kept for the rows naming it.
      const goal = store.getGoal(chosen[1]!);
      const body = ChosenSchema.parse(await readJsonBody(req, Math.ceil(MAX_PDF_BYTES * 1.5)));
      if ((body.data === undefined) === (body.text === undefined)) throw new HttpError(400, "invalid", "Send the PDF or the text.");
      await keepChosenFile(store, home, goal.id, { name: body.name, ...(body.data !== undefined ? { pdf: pdfOf(body.data) } : { text: body.text! }) }, new Date());
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (list && req.method === "GET") {
      sendJson(res, 200, { resources: listCourseResources(store, store.getGoal(list[1]!).id) });
      return true;
    }
    if (one && req.method === "POST") {
      const id = Number(one[1]);
      const resource = getCourseResource(store, id);
      if (one[2] === "download") {
        const fetched = await fetchCourseResource(store, id, learnerLinkFetch(req, deps.fetchPage), home);
        if (fetched.kind === "kept") {
          sendJson(res, 200, { resource: fetched.resource });
          return true;
        }
        // A PDF: kept until its pages are, for its document's file (SC2b); the page reads it, as a chosen file is
        // read (D50), and sends its pages back.
        await stashCoursePdf(home, resource.goalId, id, fetched.bytes);
        res.writeHead(200, { "content-type": "application/pdf", "content-length": fetched.bytes.length, "x-resource-url": encodeURI(fetched.url), ...(fetched.name ? { "x-resource-name": encodeURIComponent(fetched.name) } : {}), "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(fetched.bytes);
        return true;
      }
      if (one[2] === "failed") {
        const body = FailedSchema.parse(await readJsonBody(req, 4_000));
        const failed = failCourseResource(store, id, body.problem);
        // The PDF kept for its pages is of no use now: its file is added again, if at all.
        if (failed.status !== "kept") {
          await dropCourseStash(home, resource.goalId, id);
          await dropChosenOf(store, home, resource);
        }
        sendJson(res, 200, { resource: failed });
        return true;
      }
      if (one[2] === "file") {
        // A PDF the learner added for it (Add the file): kept until its pages are, as a downloaded one.
        if (resource.status === "kept") throw new HttpError(409, "conflict", "That resource is kept already.");
        await stashCoursePdf(home, resource.goalId, id, pdfOf(FileSchema.parse(await readJsonBody(req, Math.ceil(MAX_PDF_BYTES * 1.5))).data));
        sendJson(res, 200, { resource });
        return true;
      }
      if (one[2] === "document") {
        const body = DocumentSchema.parse(await readJsonBody(req, 12_000_000));
        sendJson(res, 200, { resource: await keepCourseDocument(store, home, id, { title: body.title, pages: body.pages, url: body.url ?? null }, new Date()) });
        return true;
      }
      if (one[2] === "pictures") {
        if (resource.documentId === null) throw new HttpError(409, "conflict", "That resource has no document for the page to be from.");
        const body = PictureSchema.parse(await readJsonBody(req, Math.ceil(MAX_SCAN_PICTURE_BYTES * 1.5)));
        await addScanPicture(store, home, resource.documentId, body.page, Buffer.from(body.data, "base64"));
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (one[2] === "figures") {
        if (resource.documentId === null) throw new HttpError(409, "conflict", "That resource has no document for the figure to be from.");
        const body = FigureSchema.parse(await readJsonBody(req, Math.ceil(MAX_FIGURE_BYTES * 1.5)));
        const figure = await addCourseFigure(store, home, resource.documentId, body, Buffer.from(body.data, "base64"), body.contentType, new Date());
        sendJson(res, 200, { figure: { ...figure, image: `/api/figures/${figure.id}/image` } });
        return true;
      }
      const body = TextSchema.parse(await readJsonBody(req, 2_500_000));
      const kept = keepCourseText(store, id, { title: body.title, text: body.text, url: body.url ?? null });
      // A file chosen at Create for it is let go: its rows have their text now.
      await dropChosenOf(store, home, resource);
      sendJson(res, 200, { resource: kept });
      return true;
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 400, err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
