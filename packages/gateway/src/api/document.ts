import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { openmenteHome } from "../config.ts";
import { addFigure, documentInfo, figureFile, figures, MAX_FIGURE_BYTES, MAX_PAGES, saveDocument } from "../goal/document.ts";
import { choosePlanFrom, goalPdf, MAX_PDF_BYTES, savePdf } from "../goal/pdf.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export interface DocumentDeps {
  store?: Store;
  home?: string;
}

const DocumentSchema = z.object({ title: z.string().trim().max(300).default(""), pages: z.array(z.string().max(40_000)).min(1).max(MAX_PAGES) });
const PdfSchema = z.object({
  name: z.string().trim().min(1).max(300),
  pages: z.number().int().min(1).max(100_000),
  encrypted: z.boolean().default(false),
  /** The learner changed the text read from it: that text is what is planned from (D133). */
  corrected: z.boolean().default(false),
  send: z.enum(["pdf", "text"]).nullable().default(null),
  /** The provider the learner was told the PDF goes to. */
  sendTo: z.string().max(100).nullable().default(null),
  /** The file, base64. */
  data: z.string().min(1).max(Math.ceil(MAX_PDF_BYTES * 1.4)),
});
const PlanFromSchema = z.strictObject({ send: z.enum(["pdf", "text"]), sendTo: z.string().max(100).nullable().default(null) });
const FigureSchema = z.object({
  page: z.number().int().min(1).max(100_000),
  caption: z.string().max(600).default(""),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  /** The image, base64. */
  data: z.string().min(1).max(Math.ceil(MAX_FIGURE_BYTES * 1.4)),
});

/**
 * A goal's course document (D97). `POST /api/goals/:id/document` { title, pages }: its text, page by
 * page (the PDF is read in the browser). `POST /api/goals/:id/figures`: one figure cut from it.
 * `GET /api/goals/:id/document`: what is kept. `GET /api/figures/:id/image`.
 * `POST /api/goals/:id/pdf`: the PDF itself, kept for the planner (D133); `PATCH /api/goals/:id/pdf` { send, sendTo }: whether
 * the planner is sent it or its text. No model is called.
 */
export async function handleDocument(deps: DocumentDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const doc = /^\/api\/goals\/([A-Za-z0-9-]+)\/(document|figures|pdf)$/.exec(path);
  const image = /^\/api\/figures\/([A-Za-z0-9_-]+)\/image$/.exec(path);
  if (!doc && !image) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Documents aren't available.");
  const home = deps.home ?? openmenteHome();
  const method = req.method ?? "GET";
  try {
    if (image && method === "GET") {
      const f = figureFile(store, home, image[1]!);
      if (!f) throw new HttpError(404, "not_found", "Figure not found.");
      res.writeHead(200, { "content-type": f.contentType, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
      res.end(await readFile(f.path));
      return true;
    }
    if (doc) {
      const goal = store.getGoal(doc[1]!);
      const view = () => ({ document: documentInfo(store, goal.id), figures: figures(store, goal.id).map((f) => ({ ...f, image: `/api/figures/${f.id}/image` })) });
      if (doc[2] === "document" && method === "GET") {
        sendJson(res, 200, view());
        return true;
      }
      if (doc[2] === "document" && method === "POST") {
        const body = DocumentSchema.parse(await readJsonBody(req, 12_000_000));
        await saveDocument(store, home, goal.id, body, new Date());
        store.addJournal(goal.id, "plan", `Course document added: "${documentInfo(store, goal.id)!.title}", ${body.pages.length} pages.`);
        sendJson(res, 200, view());
        return true;
      }
      if (doc[2] === "pdf" && method === "POST") {
        const { data, ...pdf } = PdfSchema.parse(await readJsonBody(req, Math.ceil(MAX_PDF_BYTES * 1.5)));
        sendJson(res, 200, { pdf: await savePdf(store, home, goal.id, pdf, Buffer.from(data, "base64"), new Date()) });
        return true;
      }
      if (doc[2] === "pdf" && method === "PATCH") {
        const { send, sendTo } = PlanFromSchema.parse(await readJsonBody(req));
        choosePlanFrom(store, goal.id, send, sendTo);
        sendJson(res, 200, { pdf: goalPdf(store, goal.id) });
        return true;
      }
      if (doc[2] === "figures" && method === "POST") {
        const body = FigureSchema.parse(await readJsonBody(req, Math.ceil(MAX_FIGURE_BYTES * 1.5)));
        const figure = await addFigure(store, home, goal.id, body, Buffer.from(body.data, "base64"), body.contentType, new Date());
        sendJson(res, 200, { figure: { ...figure, image: `/api/figures/${figure.id}/image` } });
        return true;
      }
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400, err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
