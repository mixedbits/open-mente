import { parseHTML } from "linkedom";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";
import { addSource, confirmSource, getSource, SourceInputSchema } from "../library/library.ts";
import { addFromHtml, getSnapshot, MAX_PAGE_BYTES, pasteSnapshot, ReaderError, sameLink } from "../library/reader.ts";
import { download, DownloadError, type Fetch } from "../library/safe-fetch.ts";
import type { StoredPlan } from "../planner/planner.ts";
import { StateError, type Store } from "../state/store.ts";
import { dropCourseStash, hasCourseStash, pagesLocator, saveCourseDocument, scanPicturesWanted } from "./documents.ts";
import { chosenFile, chosenFileNames, dropChosenFile, fileKey } from "./files.ts";

/**
 * A course's resources from its CSV (SC2a, D168): each lesson row's links and file names wait, once the roadmap is
 * approved, for the learner to press Download. A link is fetched once, through the learner's link (D151): a web page
 * is saved as a research space saves one (its reader copy and the page as it looked); a PDF, or a page whose one
 * PDF link on its own site is the content (as a course site's resource pages are), comes back as bytes for the
 * browser to read, as a chosen file is (D50). Each kept resource is a library source attached to its lesson (N1),
 * so lessons cite it and RL1 opens it. One that can't be downloaded waits for its file.
 */

export type ResourceStatus = "waiting" | "kept" | "failed";

export interface CourseResource {
  id: number;
  conceptId: string;
  lesson: string;
  address: string;
  /** A web address, or the name of a file to add. */
  kind: "link" | "file";
  /** The link's site, without "www.". */
  site: string | null;
  status: ResourceStatus;
  problem: string | null;
  /** The library source it was kept as. */
  sourceId: number | null;
  /** The pages of it its row names ("12–30"), for its lesson to read (SC2b). */
  pages: string | null;
  /** The course document its PDF was kept as (SC2b), for its figures. */
  documentId: number | null;
  /** A file name whose file was chosen with the CSV at Create (SC2c): Download reads it. */
  chosen: boolean;
  /** Its PDF is a scan (GU3a): kept with its file, no text on any page; its pages are kept as pictures (GU3c). */
  scan: boolean;
  /** A scan's pages its lesson reads that have no picture yet (GU3c), for the browser to draw. */
  pictures: number[];
}

type Row = { id: number; concept_id: string; title: string; address: string; status: ResourceStatus; problem: string | null; source_id: number | null; pages: string | null; document_id: number | null; scan: number };

const isLink = (address: string) => /^https?:\/\/\S+$/i.test(address);

function siteOf(address: string): string | null {
  if (!isLink(address)) return null;
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function toResource(store: Store, r: Row, chosen: ReadonlySet<string>): CourseResource {
  const key = isLink(r.address) ? null : fileKey(r.address);
  return { id: r.id, conceptId: r.concept_id, lesson: r.title, address: r.address, kind: isLink(r.address) ? "link" : "file", site: siteOf(r.address), status: r.status, problem: r.problem, sourceId: r.source_id, pages: r.pages, documentId: r.document_id, scan: !!r.scan, pictures: r.scan && r.source_id !== null ? scanPicturesWanted(store, r.source_id, r.concept_id) : [], chosen: r.status !== "kept" && !!key && chosen.has(key) };
}

/** The roadmap made from a CSV was approved: its lessons' resources wait to be downloaded, in the CSV's order. */
export function queueCourseResources(store: Store, goalId: string, plan: StoredPlan): void {
  // Only a draft made by code from the CSV carries them: a planner's draft never does.
  if (plan.madeFrom !== "csv" || !plan.resources) return;
  const byTitle = new Map(store.concepts(goalId).map((c) => [c.title, c.id]));
  store.db.tx(() => {
    // Approved again after a rebuild: the lessons are new, and so is the list.
    store.db.run("DELETE FROM course_resources WHERE goal_id = ?", goalId);
    let position = 0;
    for (const c of plan.draft.concepts) {
      const conceptId = byTitle.get(c.title);
      if (!conceptId) continue;
      for (const address of plan.resources![c.key] ?? []) {
        store.db.run(
          "INSERT INTO course_resources (goal_id, concept_id, position, address, status, problem, pages) VALUES (?, ?, ?, ?, 'waiting', ?, ?)",
          goalId,
          conceptId,
          position++,
          address,
          isLink(address) ? null : "A file, not a link: add it.",
          plan.pages?.[c.key] ?? null,
        );
      }
    }
  });
}

const DOC = "LEFT JOIN course_documents d ON d.source_id = r.source_id";

export function listCourseResources(store: Store, goalId: string): CourseResource[] {
  return store.db
    .all<Row>(`SELECT r.id, r.concept_id, c.title, r.address, r.status, r.problem, r.source_id, r.pages, d.id AS document_id, CASE WHEN d.id IS NOT NULL AND d.file IS NOT NULL AND NOT EXISTS (SELECT 1 FROM course_document_pages p WHERE p.document_id = d.id AND p.text != '') THEN 1 ELSE 0 END AS scan FROM course_resources r JOIN concepts c ON c.id = r.concept_id ${DOC} WHERE r.goal_id = ? ORDER BY r.position`, goalId)
    .map((r) => toResource(store, r, chosenFileNames(store, goalId)));
}

/**
 * Do the lesson's readings from the course's CSV wait for the learner (GU4)? Some are still to be downloaded, a scan's
 * pages are still to be drawn, or none could be kept: made now, its lesson would be written without them.
 */
export function readingsWaiting(store: Store, goalId: string, conceptId: string): boolean {
  const rows = listCourseResources(store, goalId).filter((r) => r.conceptId === conceptId);
  if (!rows.length) return false;
  return !rows.some((r) => r.status === "kept") || rows.some((r) => r.pictures.length > 0 || (r.status === "waiting" && (r.kind === "link" || r.chosen)));
}

export function getCourseResource(store: Store, id: number): CourseResource & { goalId: string } {
  const r = store.db.get<Row & { goal_id: string }>(`SELECT r.id, r.goal_id, r.concept_id, c.title, r.address, r.status, r.problem, r.source_id, r.pages, d.id AS document_id, CASE WHEN d.id IS NOT NULL AND d.file IS NOT NULL AND NOT EXISTS (SELECT 1 FROM course_document_pages p WHERE p.document_id = d.id AND p.text != '') THEN 1 ELSE 0 END AS scan FROM course_resources r JOIN concepts c ON c.id = r.concept_id ${DOC} WHERE r.id = ?`, id);
  if (!r) throw new StateError("not_found", "That resource isn't in the course.");
  return { ...toResource(store, r, chosenFileNames(store, r.goal_id)), goalId: r.goal_id };
}

function mark(store: Store, id: number, status: ResourceStatus, problem: string | null, sourceId: number | null = null): void {
  store.db.run("UPDATE course_resources SET status = ?, problem = ?, source_id = COALESCE(?, source_id) WHERE id = ?", status, problem, sourceId, id);
}

/**
 * The kept source is the lesson's: attached to its concept, as the learner attaches one (N1), with its row's pages as
 * where to look (SC2b). Where to look that the learner set stays.
 */
function attach(store: Store, sourceId: number, conceptId: string, pages: string | null = null): void {
  store.db.run(
    "INSERT INTO source_concepts (source_id, concept_id, locator, assign) VALUES (?, ?, ?, 0) ON CONFLICT (source_id, concept_id) DO UPDATE SET locator = COALESCE(source_concepts.locator, excluded.locator)",
    sourceId,
    conceptId,
    pagesLocator(pages),
  );
}

/** What downloading a resource came to: kept (a page saved), or a PDF for the browser to read. */
export type Fetched = { kind: "kept"; resource: CourseResource } | { kind: "pdf"; bytes: Uint8Array; url: string; name?: string };

const PAGE_OR_PDF = (type: string) => !type || /pdf|html|text\/plain|xml/.test(type);
const isPdf = (type: string, bytes: Uint8Array) => type.includes("pdf") || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);

function problemOf(err: unknown): string {
  if (err instanceof DownloadError) {
    if (err.problem === "too_large") return "It's larger than a resource can be (30 MB). Add the file another way, or a part of it.";
    if (err.problem === "private") return "That address is on this computer or its network, which a link is never read from.";
    if (err.problem === "timeout") return "The site took too long to answer. Try again later, or add the file.";
    return "The site couldn't be reached. Check the link, or add the file.";
  }
  if (err instanceof ReaderError) return err.message;
  throw err;
}

async function get(url: string, fetchImpl: Fetch, wanted: (type: string) => boolean) {
  return download(url, { accept: "text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.9,text/plain;q=0.5", wanted, maxBytes: MAX_PDF_BYTES, signal: AbortSignal.timeout(30_000) }, fetchImpl);
}

/** Why a download that answered isn't one: the sign-in that needs the file instead, or the answer. */
function refusedProblem(status: number): string {
  if (status === 401 || status === 402 || status === 403) return "It needs a sign-in, or blocks downloads: add the file.";
  return `It couldn't be downloaded (the site answered ${status}). Check the link, or add the file.`;
}

/** The PDF at a link, for a research space (PD2): the browser reads its pages, as a chosen file's. */
export async function downloadPdf(url: string, fetchImpl: Fetch): Promise<{ bytes: Uint8Array; url: string }> {
  const res = await get(url, fetchImpl, (type) => !type || /pdf|octet-stream/.test(type)).catch((err: unknown) => {
    throw new ReaderError(problemOf(err));
  });
  if (!res.ok) throw new ReaderError(refusedProblem(res.status));
  if (!res.bytes || !isPdf(res.type, res.bytes)) throw new ReaderError("That link isn't a page or a PDF.");
  return { bytes: res.bytes, url: res.url };
}

/**
 * A course site's page for one reading is often a page around its PDF: the one link to a PDF on the page's own
 * site, when there is exactly one. Then that PDF is the resource. A page linking several PDFs, or one elsewhere, is a page.
 */
export function onePdfOn(html: string, pageUrl: string): string | null {
  const { document } = parseHTML(html);
  const from = new URL(pageUrl);
  const found = new Map<string, string>();
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") ?? "";
    if (!URL.canParse(href, from)) continue;
    const to = new URL(href, from);
    if (to.host !== from.host || !/\.pdf$/i.test(to.pathname)) continue;
    to.hash = "";
    found.set(sameLink(to.href), to.href);
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}

/** Download one waiting link: a page is kept here; a PDF comes back for the browser to read. Marked failed, with why, if it can't. */
export async function fetchCourseResource(store: Store, id: number, fetchImpl: Fetch, home: string): Promise<Fetched> {
  const resource = getCourseResource(store, id);
  if (resource.status === "kept") return { kind: "kept", resource };
  if (resource.kind === "file") return readChosen(store, home, resource);
  // The same link on an earlier row (a textbook, its chapters by pages) is kept once: this row's lesson reads it too.
  const same = store.db.get<{ source_id: number }>(
    "SELECT r.source_id FROM course_resources r JOIN library_sources s ON s.id = r.source_id WHERE r.goal_id = ? AND r.address = ? AND r.status = 'kept' AND r.id != ?",
    resource.goalId,
    resource.address,
    id,
  );
  if (same) {
    attach(store, same.source_id, resource.conceptId, resource.pages);
    mark(store, id, "kept", null, same.source_id);
    return { kind: "kept", resource: getCourseResource(store, id) };
  }
  try {
    const res = await get(resource.address, fetchImpl, PAGE_OR_PDF);
    if (!res.ok || !res.bytes) {
      mark(store, id, "failed", res.ok ? "That link isn't a page or a PDF." : refusedProblem(res.status));
      return { kind: "kept", resource: getCourseResource(store, id) };
    }
    if (isPdf(res.type, res.bytes)) return { kind: "pdf", bytes: res.bytes, url: res.url };
    if (res.bytes.length > MAX_PAGE_BYTES) {
      mark(store, id, "failed", "That page is larger than a page can be saved (6 MB). Add its file, or the part you need.");
      return { kind: "kept", resource: getCourseResource(store, id) };
    }
    const html = new TextDecoder().decode(res.bytes);
    // One step, on the same site, to the PDF the page is around.
    const pdfUrl = onePdfOn(html, res.url);
    if (pdfUrl) {
      const pdf = await get(pdfUrl, fetchImpl, (t) => !t || t.includes("pdf") || t.includes("octet-stream"));
      if (pdf.ok && pdf.bytes && isPdf(pdf.type, pdf.bytes)) return { kind: "pdf", bytes: pdf.bytes, url: pdf.url };
    }
    const { source } = await addFromHtml(store, resource.goalId, res.url, html, fetchImpl);
    attach(store, source.id, resource.conceptId, resource.pages);
    mark(store, id, "kept", null, source.id);
  } catch (err) {
    mark(store, id, "failed", problemOf(err));
  }
  return { kind: "kept", resource: getCourseResource(store, id) };
}

/**
 * A file name's row, read from the file chosen with the CSV at Create (SC2c): a PDF comes back for the browser to read,
 * as a downloaded one; another file's text is kept here. Not chosen, it waits for Add the file.
 */
async function readChosen(store: Store, home: string, resource: CourseResource & { goalId: string }): Promise<Fetched> {
  const key = fileKey(resource.address);
  const file = key ? await chosenFile(store, home, resource.goalId, key) : null;
  if (!file) throw new StateError("invalid", "This file wasn't chosen with the CSV: add the file.");
  if ("pdf" in file) return { kind: "pdf", bytes: file.pdf, url: "", name: file.title };
  const text = file.text.trim();
  if (text) store.db.tx(() => keepSource(store, resource, `${resource.lesson}: ${file.title}`, text, null));
  else mark(store, resource.id, "failed", "That file has no text to read: add another.");
  await dropChosenFile(store, home, resource.goalId, key!);
  return { kind: "kept", resource: getCourseResource(store, resource.id) };
}

/** Most of a resource's text a lesson is given (the library's own limit for a resource's text). */
const EXCERPT_MAX = 60_000;
/** Most of it kept as its copy to read (a pasted copy's limit). */
const COPY_MAX = 600_000;

/**
 * A resource's text, read in the browser from its PDF (downloaded, or the file the learner added): kept as a library
 * source for its lesson, with the text as its copy to read and the start of it as what lessons teach from.
 */
/** A PDF the page couldn't read (one with a password, or broken): marked on its row, for its file to be added. */
export function failCourseResource(store: Store, id: number, problem: string): CourseResource {
  if (getCourseResource(store, id).status !== "kept") mark(store, id, "failed", problem);
  return getCourseResource(store, id);
}

/** The library source a resource's text is kept as: one with the same link (a tutor's suggestion, or saved before), or a new one. */
function keepSource(store: Store, resource: CourseResource & { goalId: string }, title: string, text: string, url: string | null): number {
  const same = url ? store.db.all<{ id: number; url: string; status: string }>("SELECT id, url, status FROM library_sources WHERE goal_id = ? AND url IS NOT NULL", resource.goalId).find((r) => sameLink(r.url) === sameLink(url)) : undefined;
  // A source with the same link is this one: kept, not suggested.
  if (same?.status === "suggested") confirmSource(store, same.id);
  const sourceId = same?.id ?? addSource(store, resource.goalId, SourceInputSchema.parse({ kind: "text", title: title.slice(0, 300), url, excerpt: text ? text.slice(0, EXCERPT_MAX) : null, concepts: [] })).id;
  // Its copy to read, however short: a course's reading, not a passage pasted by hand. (A scan has none: its pages are its copy, GU3a.)
  if (text && !getSnapshot(store, sourceId)) pasteSnapshot(store, sourceId, text.slice(0, COPY_MAX));
  attach(store, getSource(store, sourceId).id, resource.conceptId, resource.pages);
  mark(store, resource.id, "kept", null, sourceId);
  // A file named on other rows too (a textbook read by chapters, SC2c) is kept once: each of those rows' lessons reads it, at its own pages.
  const key = resource.kind === "file" ? fileKey(resource.address) : null;
  if (key) {
    const others = store.db.all<{ id: number; address: string; concept_id: string; pages: string | null }>("SELECT id, address, concept_id, pages FROM course_resources WHERE goal_id = ? AND status != 'kept' AND id != ?", resource.goalId, resource.id);
    for (const o of others.filter((o) => !isLink(o.address) && fileKey(o.address) === key)) {
      attach(store, sourceId, o.concept_id, o.pages);
      mark(store, o.id, "kept", null, sourceId);
    }
  }
  return sourceId;
}

const SCAN = "It's a scan, with no text in it to read yet: add the file's text another way, or go on without it.";

export function keepCourseText(store: Store, id: number, input: { title: string; text: string; url: string | null }): CourseResource {
  const resource = getCourseResource(store, id);
  const text = input.text.trim();
  if (!text) {
    mark(store, id, "failed", SCAN);
    return getCourseResource(store, id);
  }
  // Kept already (by another row naming the same file, or a Download in another tab): kept once.
  if (resource.status === "kept") return resource;
  const url = input.url && /^https?:\/\//i.test(input.url) ? input.url : null;
  store.db.tx(() => keepSource(store, resource, input.title, text, url));
  return getCourseResource(store, id);
}

/**
 * A resource's PDF, read in the browser page by page (SC2b): kept as a library source for its lesson, as its text is,
 * and as that source's document (its pages, then its figures, and the PDF stashed when it was downloaded or added).
 */
export async function keepCourseDocument(store: Store, home: string, id: number, input: { title: string; pages: readonly string[]; url: string | null }, now: Date): Promise<CourseResource> {
  const resource = getCourseResource(store, id);
  // A file chosen at Create is read now: its rows have it, or it was a scan.
  await dropChosenOf(store, home, resource);
  // Kept already (a Download in another tab kept it, or another row naming the same file did): kept once.
  if (resource.status === "kept") {
    await dropCourseStash(home, resource.goalId, id);
    return resource;
  }
  const text = input.pages.map((p) => p.trim()).filter(Boolean).join("\n\n");
  // A scan is kept with its file, to be read as its pages (GU3a); with no file (too big to send), it can't be.
  if (!text && !(await hasCourseStash(home, resource.goalId, id))) {
    mark(store, id, "failed", SCAN);
    await dropCourseStash(home, resource.goalId, id);
    return getCourseResource(store, id);
  }
  const url = input.url && /^https?:\/\//i.test(input.url) ? input.url : null;
  const sourceId = store.db.tx(() => keepSource(store, resource, input.title, text, url));
  await saveCourseDocument(store, home, resource.goalId, sourceId, id, { title: input.title, pages: input.pages }, now);
  return getCourseResource(store, id);
}

/** The file chosen at Create for a file name's row, let go once it has been read (or couldn't be). */
export async function dropChosenOf(store: Store, home: string, resource: CourseResource & { goalId: string }): Promise<void> {
  const key = resource.kind === "file" ? fileKey(resource.address) : null;
  if (key) await dropChosenFile(store, home, resource.goalId, key);
}
