import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { failCourseResource, fetchCourseResource, getCourseResource, keepCourseText, listCourseResources } from "../course/resources.ts";
import type { Fetch } from "../library/safe-fetch.ts";
import { learnerLinkFetch } from "../net/egress.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export interface CourseResourcesDeps {
  store?: Store;
  /** The tests' stand-in for the web, under the learner's link (D151). */
  fetchPage?: Fetch;
}

const TextSchema = z.strictObject({
  title: z.string().trim().min(2).max(300),
  text: z.string().max(700_000),
  url: z.string().trim().max(8000).nullish(),
});
const FailedSchema = z.strictObject({ problem: z.string().trim().min(1).max(300) });

/**
 * A course's resources from its CSV (SC2a): `GET /api/goals/:id/course-resources` (the list),
 * `POST /api/course-resources/:id/download` (fetch one link, from the learner's own request: a page kept, or a PDF's
 * bytes for the page to read), `POST /api/course-resources/:id/text` (the text the page read from a PDF, or from a
 * file the learner added, kept for the lesson) and `POST /api/course-resources/:id/failed` (a PDF the page couldn't read).
 */
export async function handleCourseResources(deps: CourseResourcesDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const list = /^\/api\/goals\/([A-Za-z0-9-]+)\/course-resources$/.exec(path);
  const one = /^\/api\/course-resources\/(\d+)\/(download|text|failed)$/.exec(path);
  if (!list && !one) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Resources aren't available.");
  try {
    if (list && req.method === "GET") {
      sendJson(res, 200, { resources: listCourseResources(store, store.getGoal(list[1]!).id) });
      return true;
    }
    if (one && req.method === "POST") {
      const id = Number(one[1]);
      getCourseResource(store, id);
      if (one[2] === "download") {
        const fetched = await fetchCourseResource(store, id, learnerLinkFetch(req, deps.fetchPage));
        if (fetched.kind === "kept") {
          sendJson(res, 200, { resource: fetched.resource });
          return true;
        }
        // A PDF: the page reads it, as a chosen file is read (D50), and sends its text back.
        res.writeHead(200, { "content-type": "application/pdf", "content-length": fetched.bytes.length, "x-resource-url": encodeURI(fetched.url), "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(fetched.bytes);
        return true;
      }
      if (one[2] === "failed") {
        const body = FailedSchema.parse(await readJsonBody(req, 4_000));
        sendJson(res, 200, { resource: failCourseResource(store, id, body.problem) });
        return true;
      }
      const body = TextSchema.parse(await readJsonBody(req, 2_500_000));
      sendJson(res, 200, { resource: keepCourseText(store, id, { title: body.title, text: body.text, url: body.url ?? null }) });
      return true;
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 400, err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
