/**
 * Reading a document the learner picks (a syllabus, notes, a chapter) into text, in the browser:
 * the gateway and the planner keep receiving text exactly as when it's pasted. PDFs are read with
 * pdf.js (loaded on demand, worker bundled, so it works offline); text files as they are.
 */

const MAX_BYTES = 30 * 1024 * 1024;

export const ACCEPT = ".pdf,.txt,.md,.markdown,.csv,.tex,application/pdf,text/plain,text/markdown";
/** A course's files (SC2c): its readings may be web pages saved as files, read as their text. */
export const COURSE_ACCEPT = `${ACCEPT},.html,.htm,text/html`;

/** Block elements: their text starts a new paragraph. */
const BLOCKS = "p,div,section,article,header,footer,main,aside,blockquote,pre,li,dt,dd,tr,table,ul,ol,dl,figure,figcaption,h1,h2,h3,h4,h5,h6,hr";

/** A web page saved as a file, as its text: what it says, paragraph by paragraph, without its scripts and styles. */
export function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,noscript,template,svg,iframe,object,nav").forEach((e) => e.remove());
  const root = doc.body ?? doc.documentElement;
  // The source's own line breaks and indents are spaces, as a browser shows them (but in <pre>).
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest("pre")) n.nodeValue = (n.nodeValue ?? "").replace(/\s+/g, " ");
  // A <br> is a line break; a table's cells are apart on their row.
  root.querySelectorAll("br").forEach((e) => e.replaceWith(doc.createTextNode("\n")));
  root.querySelectorAll("td,th").forEach((e) => e.after(doc.createTextNode(" ")));
  root.querySelectorAll(BLOCKS).forEach((e) => {
    e.before(doc.createTextNode("\n\n"));
    e.after(doc.createTextNode("\n\n"));
  });
  const title = doc.title.trim();
  const body = (root.textContent ?? "").replace(/[ \u00a0]{2,}/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return title && !body.startsWith(title) ? `${title}\n\n${body}` : body;
}

export class FileTextError extends Error {}

export interface FileText {
  text: string;
  /** Characters dropped to fit the field. */
  truncated: number;
  pages?: number;
  /** A PDF's text page by page, as long as all its pages; "" for one with no text, or past what was read. */
  pageTexts?: string[];
  /** A PDF locked against changes: it opens, but a model provider refuses it. */
  encrypted?: boolean;
  /** A PDF's text that isn't seen on its pages (PI1), left out of `text`: a passage for each run of it. */
  leftOut?: string[];
}

/** Cut at most `max` characters without splitting a character made of two UTF-16 units. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** A piece of a page's text as pdf.js gives it: where it starts (`transform`'s last two) and how big it is. */
export interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** Letters smaller than this (in points), across or up, can't be read on a page. */
const TINY_POINTS = 1;
/** Letters squeezed narrower than this (in points, each) can't be read either. */
const NARROWEST_LETTER = 0.3;
/** What is kept of each run of unseen text, and how many runs are kept (as the gateway takes them). */
const MAX_LEFT_OUT = 1000;
const MAX_LEFT_OUT_RUNS = 500;

/**
 * Whether a piece of a PDF's text isn't seen on its page (PI1): all of it outside the page's box (`view`: its left,
 * bottom, right and top), or letters too small to read, along the line (their size there, `hypot(a, b)`), up from it
 * (their height, `|ad − bc| / hypot(a, b)`) or squeezed together. pdf.js doesn't say how a piece is painted, so text
 * drawn invisibly or in the page's own color can't be told from here.
 */
export function isUnseenPdfText(item: PdfTextItem, view: number[]): boolean {
  const letters = item.str.trim().length;
  if (!letters) return false;
  const [left, bottom, right, top] = view as [number, number, number, number];
  const [a, b, c, d, x, y] = item.transform as [number, number, number, number, number, number];
  const along = Math.hypot(a, b);
  const height = along ? Math.abs(a * d - b * c) / along : 0;
  if (along < TINY_POINTS || height < TINY_POINTS) return true;
  if (Math.abs(item.width) / letters < NARROWEST_LETTER) return true;
  const outside = x + item.width < left || x > right || y + Math.max(item.height, height) < bottom || y > top;
  return outside;
}

/** Keeps a run of unseen text, as long and as many as are kept. */
export function keepLeftOut(leftOut: string[], run: string): void {
  const text = run.trim();
  if (text && leftOut.length < MAX_LEFT_OUT_RUNS) leftOut.push(text.slice(0, MAX_LEFT_OUT));
}

/** The most pages a PDF read for its text may have (PI7): a long textbook has about 1,500; a file with more is refused before any is read. */
export const MAX_PDF_PAGES = 2000;

/** Refuses a PDF with more pages than are read, with a message the learner can act on. */
export function checkPdfPages(pages: number): void {
  if (pages > MAX_PDF_PAGES) throw new FileTextError(`That PDF has over ${MAX_PDF_PAGES.toLocaleString("en-US")} pages. Try a shorter one, or paste the part you need.`);
}

/**
 * Text in reading order: pdf.js's own items joined as they are (it emits the spaces itself, and
 * splits words where the font changes, so adding spaces would give "H 2 O"), lines by newlines,
 * pages by a blank line. Stops once `maxChars` is reached. Uses pdf.js's compatibility ("legacy")
 * build: the modern one needs JavaScript features older macOS webviews (11–15) don't have.
 */
async function pdfText(data: ArrayBuffer, maxChars: number): Promise<{ text: string; pages: number; pageTexts: string[]; encrypted: boolean; leftOut: string[] }> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data });
  try {
    const doc = await task.promise;
    checkPdfPages(doc.numPages);
    const pages: string[] = [];
    const leftOut: string[] = [];
    let total = 0;
    for (let n = 1; n <= doc.numPages && total <= maxChars; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let line = "";
      const lines: string[] = [];
      let unseen = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        if (isUnseenPdfText(item, page.view)) {
          // (Bounded: a page can hold any amount of it.)
          if (unseen.length <= MAX_LEFT_OUT) unseen += item.str + (item.hasEOL ? " " : "");
          continue;
        }
        keepLeftOut(leftOut, unseen);
        unseen = "";
        line += item.str;
        if (item.hasEOL) {
          lines.push(line.trimEnd());
          line = "";
        }
      }
      if (line.trim()) lines.push(line.trimEnd());
      keepLeftOut(leftOut, unseen);
      const pageText = lines.join("\n").replace(/[ \t]+\n/g, "\n").trim();
      pages.push(pageText);
      total += pageText.length + 2;
    }
    const info = (await doc.getMetadata()).info as { EncryptFilterName?: string | null };
    return { text: pages.filter(Boolean).join("\n\n"), pages: doc.numPages, pageTexts: Array.from({ length: doc.numPages }, (_, i) => pages[i] ?? ""), encrypted: !!info.EncryptFilterName, leftOut };
  } finally {
    await task.destroy();
  }
}

/** Less text than this in all, or a page, isn't a document's: a scanner's stamp, page numbers. */
const SCAN_TEXT = 400;
const SCAN_PAGE_TEXT = 20;

/** Whether a PDF is a scan to a research space (PD2): next to no text but the lines every page has (a scanner app's stamp). */
export function isScannedPdf(pageTexts: readonly string[]): boolean {
  const pages = pageTexts.map((t) => t.split("\n").map((l) => l.trim()));
  const seen = new Map<string, number>();
  for (const lines of pages) for (const line of new Set(lines)) seen.set(line, (seen.get(line) ?? 0) + 1);
  const own = pages.flat().filter((l) => pages.length === 1 || seen.get(l)! < pages.length).join("").length;
  return own < Math.max(SCAN_TEXT, SCAN_PAGE_TEXT * pages.length);
}

/** The least text a roadmap is planned from (the gateway asks for as much). */
export const MIN_TEXT = 20;

/**
 * `scans`: a PDF with no text in it is taken too, to be kept whole for a model that reads PDFs (PF3). Its text is then "",
 * also where a scanner's stamp is all there was.
 */
export async function readFileText(file: File, maxChars: number, scans = false): Promise<FileText> {
  if (file.size > MAX_BYTES) throw new FileTextError("That file is over 30 MB. Try a shorter one, or paste the part you need.");
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  let text: string;
  let pages: number | undefined;
  let pageTexts: string[] = [];
  let encrypted = false;
  let leftOut: string[] = [];
  if (pdf) {
    try {
      ({ text, pages, pageTexts, encrypted, leftOut } = await pdfText(await file.arrayBuffer(), maxChars));
    } catch (err) {
      if (err instanceof FileTextError) throw err;
      if ((err as Error).name === "PasswordException") throw new FileTextError("That PDF is password-protected.");
      throw new FileTextError("That PDF couldn't be read.");
    }
    if (scans && text.trim().length < MIN_TEXT) text = "";
    else if (!text.trim()) throw new FileTextError("That PDF has no text in it: it's probably a scan. Paste the text instead.");
  } else {
    text = await file.text();
    if (/\u0000/.test(text.slice(0, 2000))) throw new FileTextError("That doesn't look like a text file. Use a PDF or a .txt file.");
    if (file.type === "text/html" || /\.html?$/i.test(file.name)) {
      text = htmlText(text);
      if (!text) throw new FileTextError("That page has no text in it.");
    }
  }
  text = text.replace(/\r\n?/g, "\n").trim();
  const truncated = Math.max(0, text.length - maxChars);
  return { text: cut(text, maxChars), truncated, ...(pages ? { pages, pageTexts, encrypted, leftOut } : {}) };
}
