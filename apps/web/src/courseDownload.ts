import { useSyncExternalStore } from "react";
import * as api from "./api.ts";
import type { CourseResource } from "./api.ts";
import { base64 } from "./phone/encoding.ts";

/** The largest PDF the gateway keeps as a file (goal/pdf.ts). */
const MAX_PDF_BYTES = 30 * 1024 * 1024;

/** What reading a course's resources tells the page that asked for them. */
export interface ResourceTold {
  /** A line on what is being done now. */
  progress?: (line: string) => void;
  /** A row as the gateway has it now. */
  row?: (r: CourseResource) => void;
}

/** A row Download reads: a link, or a file name whose file was chosen with the CSV at Create (SC2c). */
export const toDownload = (r: CourseResource) => r.status === "waiting" && (r.kind === "link" || r.chosen);

/**
 * A PDF kept for the lesson as a course document (SC2b): read here page by page with its figures, as a goal's
 * course document is; a scan (no text) is said to be one. `added`: the learner chose it, so the file is sent too
 * (a downloaded one is kept by the gateway already). Says how many figures couldn't be kept.
 */
export async function keepPdf(r: CourseResource, pdf: File, url: string | null, told: ResourceTold, added = false): Promise<string | null> {
  const bytes = await pdf.arrayBuffer();
  const { readCourseDocument } = await import("./pdfFigures.ts");
  // (pdf.js takes the bytes it is given: a copy is read, and the file sent whole.)
  const doc = await readCourseDocument(bytes.slice(0), (page, pages) => told.progress?.(`Reading ${pdf.name}: page ${page} of ${pages}…`));
  // Over the gateway's 30 MB its pages are still kept, without the file.
  if (added && bytes.byteLength <= MAX_PDF_BYTES) await api.addCourseFile(r.id, base64(new Uint8Array(bytes)));
  const kept = (await api.keepCourseDocument(r.id, { title: `${r.lesson}: ${pdf.name}`.slice(0, 300), pages: doc.pages, url })).resource;
  told.row?.(kept);
  if (kept.status !== "kept" || !kept.documentId) return null;
  // A scan's pages are drawn once its rows are read again (GU3c): each lesson reading it, its own pages.
  if (kept.scan) return null;
  let lost = 0;
  for (const [i, figure] of doc.figures.entries()) {
    told.progress?.(`Keeping the figures of ${pdf.name}: ${i + 1} of ${doc.figures.length}…`);
    await api.addCourseFigure(r.id, figure).catch(() => lost++);
  }
  return lost ? `${r.lesson}: ${lost} of the ${doc.figures.length} figures of ${pdf.name} couldn't be kept.` : null;
}

const rowsUnderWay = new Map<number, Promise<string | null>>();

/** One waiting row fetched and kept: a page by the gateway, a PDF read here. Returns what couldn't be kept of it, or null. */
export function downloadResource(r: CourseResource, told: ResourceTold): Promise<string | null> {
  // One download of a row at a time: Download all, and its lesson being built (GU4).
  const running = rowsUnderWay.get(r.id);
  if (running) return running;
  const run = fetchRow(r, told).finally(() => rowsUnderWay.delete(r.id));
  rowsUnderWay.set(r.id, run);
  return run;
}

async function fetchRow(r: CourseResource, told: ResourceTold): Promise<string | null> {
  const got = await api.downloadCourseResource(r.id);
  if ("resource" in got) {
    told.row?.(got.resource);
    return null;
  }
  try {
    return await keepPdf(r, got.pdf, got.url, told);
  } catch (err) {
    // Its PDF came but can't be read here (a password, a broken file): said on its row, with Add the file.
    told.row?.((await api.failCourseResource(r.id, `${(err as Error).message} Add the file's text another way.`.slice(0, 300))).resource);
    return null;
  }
}

/**
 * A scan's pages kept as pictures (GU3c), for its lessons to be written from: of each kept scan, the pages each lesson
 * reading it reads that have none yet, as the gateway says; drawn here from its PDF. Says how many couldn't be, or
 * null; undefined when there was nothing to draw.
 */
export async function drawScans(list: CourseResource[], told: ResourceTold): Promise<string | null | undefined> {
  // By scan, so each PDF is held only while its rows are drawn.
  const rows = list.filter((r) => r.status === "kept" && r.scan && r.sourceId !== null && r.pictures?.length).sort((a, b) => a.sourceId! - b.sourceId!);
  if (!rows.length) return undefined;
  const { drawPages } = await import("./pdfFigures.ts");
  const pdfs = new Map<number, ArrayBuffer>();
  let lost = 0;
  let all = 0;
  for (const [i, r] of rows.entries()) {
    if (i > 0 && rows[i - 1]!.sourceId !== r.sourceId) pdfs.clear();
    const pages = r.pictures!;
    all += pages.length;
    try {
      if (!pdfs.has(r.sourceId!)) {
        const res = await fetch(api.pdfUrl(r.sourceId!));
        if (!res.ok) throw new Error("Its PDF couldn't be read.");
        pdfs.set(r.sourceId!, await res.arrayBuffer());
      }
      const drawn = await drawPages(pdfs.get(r.sourceId!)!.slice(0), pages, (n, of) => told.progress?.(`Drawing the pages of ${r.lesson}'s scan: ${n} of ${of}…`));
      lost += pages.length - drawn.length;
      for (const p of drawn) await api.addScanPicture(r.id, p).catch(() => lost++);
    } catch {
      lost += pages.length;
    }
  }
  return lost ? `${lost} of the ${all} pages of your scans couldn't be kept as pictures for their lessons.` : null;
}

// --- A lesson's readings, downloaded as it is built (GU4) ---

/** The lessons whose readings are being downloaded now, by concept, with what is being done. */
let fetching: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();
function setFetching(conceptId: string, line: string | null) {
  const next = new Map(fetching);
  if (line === null) next.delete(conceptId);
  else next.set(conceptId, line);
  fetching = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** The lessons whose readings are being downloaded, by concept: what is being done for each. */
export const useFetchingReadings = () => useSyncExternalStore(subscribe, () => fetching, () => fetching);

const underWay = new Map<string, Promise<void>>();
/** Rows whose download broke here (the gateway out of reach): still waiting, and passed over when the lesson is asked for again. */
const broke = new Set<number>();

/**
 * The lesson's readings downloaded before it is built (GU4), so it is made from them and shows them: those its CSV row
 * names that weren't yet. Nothing to download: returns at once. When none of its readings could be kept, it throws,
 * saying so, before anything is spent; asked again, the lesson is built without them.
 */
export function keepReadings(slug: string, conceptId: string): Promise<void> {
  // Asked twice (a second click, the lesson's page): the same download.
  const running = underWay.get(conceptId);
  if (running) return running;
  const run = download(slug, conceptId).finally(() => {
    underWay.delete(conceptId);
    setFetching(conceptId, null);
  });
  underWay.set(conceptId, run);
  return run;
}

const ofLesson = async (slug: string, conceptId: string) => (await api.listCourseResources(slug)).resources.filter((r) => r.conceptId === conceptId);

async function download(slug: string, conceptId: string): Promise<void> {
  // (A list that can't be read doesn't hold the lesson: building it says what is wrong with the gateway, if anything.)
  const rows = await ofLesson(slug, conceptId).catch(() => []);
  const waiting = rows.filter((r) => toDownload(r) && !broke.has(r.id));
  // (A scan kept with another lesson still needs this one's pages drawn.)
  if (!waiting.length && !rows.some((r) => r.pictures?.length)) return;
  let problem: string | null = null;
  const told: ResourceTold = { progress: (line) => setFetching(conceptId, line) };
  for (const [i, r] of waiting.entries()) {
    setFetching(conceptId, waiting.length > 1 ? `Downloading its readings: ${i + 1} of ${waiting.length}…` : "Downloading its reading…");
    try {
      await downloadResource(r, told);
    } catch (err) {
      broke.add(r.id);
      problem = (err as Error).message;
    }
  }
  const now = await ofLesson(slug, conceptId).catch(() => []);
  await drawScans(now, told);
  problem ??= now.find((r) => r.status === "failed")?.problem ?? null;
  if (waiting.length && !now.some((r) => r.status === "kept")) {
    throw new Error(`This lesson's reading wasn't kept. ${problem ?? "It couldn't be downloaded: add the file."} (Files are added under "Your course's resources" on the goal's page.) Ask for the lesson again to have it written without the reading.`);
  }
}
