import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { Worker } from "node:worker_threads";
import { StateError, type Store } from "../state/store.ts";
import { MAX_PASSAGE, MAX_PASSAGES, removeHidden, visibleTex, withoutInvisible, type Page } from "./hidden.ts";
import { addSource, confirmSource, getSource, SourceInputSchema, type LibrarySource } from "./library.ts";
import { isTooTangled, makeOriginal, pagePicture, type PageFiles, type SavedFile } from "./original.ts";
import { download, DownloadError, webUrl, type Download, type Fetch } from "./safe-fetch.ts";
import { readMarkdown, type Style } from "./markdown.ts";
import { captionedTables, readTable, wordCount, type TableCell } from "./tables.ts";
import { lineageIds } from "./copy-history.ts";

export type { Fetch } from "./safe-fetch.ts";

/**
 * The reader (RD1, DESIGN §13d, D52): a web article is saved as a snapshot — its readable text, when
 * it was retrieved, and who published it — so reading, highlights and quotes use what was actually
 * read, even if the page changes later. Snapshot text is material, never instruction.
 */

export interface Block {
  /** "figure": an image; its text is how the page describes it (often nothing: the caption is the next block). */
  type: "heading" | "paragraph" | "quote" | "code" | "item" | "figure" | "table";
  /** What it says. A table's is the table in Markdown, under its caption. */
  text: string;
  /** Where its text is bold, italic, struck out, code or a link (MD1): places in `text`, which holds the words alone. */
  styles?: Style[];
  /** A heading's level in its Markdown, from 1; an item's depth in its list (none: 0) and its number (none: a bullet); code's language. */
  level?: number;
  depth?: number;
  number?: number;
  lang?: string;
  /** Has formulas, as TeX between `$…$` (or `$$…$$` on their own line). */
  math?: true;
  /** A figure's image: its number among the copy's saved images (absent when it couldn't be saved). */
  image?: number;
  /** Where a figure's image is on the web. Only while the copy is being made: never stored. */
  src?: string;
  /** A table's caption, its rows, and how many of them at the top are headers (OV4). */
  caption?: string;
  rows?: TableCell[][];
  head?: number;
  /**
   * Where a changed copy's block began in the copy before its first change (RT2): that block's number, and how far
   * into its text. Kept through splits, moves and merges, so blocks are only merged in the order the author wrote
   * them. Absent in a copy never changed: its number, at 0.
   */
  origin?: [number, number];
  /** Its words are the tutor's, written or reworded at the learner's request (RT8), not the author's as saved: marked in the reader. */
  tutor?: true;
}

/** An image saved with a copy. */
export type SavedImage = SavedFile;

export interface Snapshot {
  sourceId: number;
  url: string | null;
  title: string;
  byline: string | null;
  site: string | null;
  /** When the page says it was published, as the page gives it. */
  published: string | null;
  retrievedAt: string;
  /** "link": downloaded from its address. "paste": text the learner pasted. */
  via: "link" | "paste";
  /** Written by the research tutor, not downloaded or pasted by the learner. */
  tutor?: boolean;
  blocks: Block[];
  words: number;
  /** Whether the page itself is saved too, as it looked (OV2). */
  original: boolean;
  /** What was left out of the copy (PI1): kept for the learner to read, as plain text; never given to a tutor. */
  leftOut: LeftOut;
}

/** What a copy left out of its page (PI1). */
export interface LeftOut {
  /** Text the page held but didn't show its reader: a passage for each hidden part. */
  hidden: string[];
  /** The descriptions of pictures the copy couldn't save, so doesn't show. */
  pictures: string[];
}
export type SnapshotInfo = Pick<Snapshot, "site" | "retrievedAt" | "words" | "via">;

export class ReaderError extends Error {}

export const MAX_PAGE_BYTES = 6 * 1024 * 1024;
/**
 * How long finding a page's article may take (D156, PI7). The largest real pages take about a second (a 3 MB Wikipedia article:
 * 1.2 s); a 6 MB page of nothing but links took 19 s, all of it with the gateway unable to answer.
 */
export const READ_TIMEOUT_MS = 10_000;
const TOO_TANGLED = "That page is too complex to read here: it has too many parts, or they are nested too deep. Open it in your browser and paste its text instead.";
const NO_ARTICLE = "There's no readable article at that link (it may need a sign-in, or be built by scripts). Open it in your browser and paste its text instead.";
const MAX_BLOCKS = 4000;
const MAX_TEXT = 600_000;
const clean = (t: string | null | undefined) => withoutInvisible(t ?? "").replace(/\s+/g, " ").trim();
const words = (blocks: Block[]) => blocks.reduce((n, b) => n + wordCount(b.text), 0);
export const snapshotText = (blocks: Block[]) => blocks.filter((b) => b.text).map((b) => b.text).join("\n\n");

export type DomNode = { nodeType: number; nodeValue?: string | null; tagName?: string; textContent: string | null; innerHTML?: string; childNodes: ArrayLike<DomNode>; getAttribute?: (name: string) => string | null; querySelector?: (selector: string) => unknown };

/** Tags that start a new block of text. */
const BLOCK = new Set("p div section article main aside header footer ul ol li table thead tbody tfoot tr dl dt dd details summary figure figcaption blockquote address hr center caption".split(" "));
/** Tags whose content isn't the article's text. */
const SKIP = new Set("script style noscript svg form nav iframe button template select textarea canvas video audio".split(" "));

/** A formula as its TeX, when the page gives it (MathML with a TeX annotation, or alttext): what a paper's HTML has. */
function texOf(math: DomNode): string | null {
  const find = (n: DomNode): string | null => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType !== 1) continue;
      if ((c.tagName ?? "").toLowerCase() === "annotation" && /tex/i.test(c.getAttribute?.("encoding") ?? "")) return c.textContent;
      const inner = find(c);
      if (inner) return inner;
    }
    return null;
  };
  const tex = (visibleTex(withoutInvisible(find(math) ?? math.getAttribute?.("alttext") ?? "")) ?? "")
    // A TeX comment runs to the end of its line: once lines are joined it would swallow the rest.
    .replace(/(^|[^\\])%.*$/gm, "$1")
    .replace(/\s+/g, " ")
    // A dollar sign that isn't already escaped would end the formula early.
    .replace(/(\\*)\$/g, (m, slashes: string) => (slashes.length % 2 ? m : `${slashes}\\$`))
    .trim();
  // A formula can't end on a backslash: it would escape the dollar sign that closes it.
  return tex ? (/(^|[^\\])(\\\\)*\\$/.test(tex) ? `${tex} ` : tex) : null;
}

/** A formula's own characters, as they are drawn: not the notes that go with it (its TeX among them). */
function drawnText(math: DomNode): string {
  if (math.nodeType === 3) return math.nodeValue ?? "";
  if (/^annotation/i.test(math.tagName ?? "")) return "";
  return Array.from(math.childNodes).map(drawnText).join("");
}

/**
 * The article's HTML as plain blocks: no markup is kept, so nothing from the page can run or restyle
 * the app. Every piece of text is kept once, in order: text runs are gathered until a block-level
 * tag starts or ends, wherever in the nesting that happens. Formulas become `$…$` (`$$…$$` when set
 * on their own line) and images become figure blocks that name where the image is. A table of data is
 * one block; one that lays out the page is read as lines, its cells apart.
 */
function toBlocks(html: string, pageUrl: string): Block[] {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  let out: Block[] = [];
  let buf = "";
  let math = false;
  type Ctx = { quote: boolean; item: boolean; figure?: boolean };
  const top: Ctx = { quote: false, item: false };
  const push = (block: Block) => {
    if (out.length < MAX_BLOCKS) out.push(block);
  };
  /**
   * Cells of a table row are set apart by " | "; empty cells (layout padding) leave nothing behind.
   * Only the separators put in here are touched: a bar that was in the text or in a formula stays.
   */
  const CELL = "\uE001";
  const tidy = (text: string) =>
    clean(text)
      .replace(new RegExp(`(?:\\s*${CELL}\\s*)+`, "g"), CELL)
      .replace(new RegExp(`^${CELL}|${CELL}$`, "g"), "")
      .replaceAll(CELL, " | ")
      .trim();
  // A dollar sign that was in the page's own text is kept apart from the ones that mark formulas, and
  // written back as "\\$" beside formulas (so it isn't read as one) and as "$" everywhere else.
  const LITERAL = "\uE000";
  const dollars = (text: string, hasMath: boolean) => text.replaceAll(LITERAL, hasMath ? "\\$" : "$");
  const flush = (ctx: Ctx) => {
    const text = dollars(tidy(buf), math);
    buf = "";
    if (text) push({ type: ctx.quote ? "quote" : ctx.item ? "item" : "paragraph", text, ...(math ? { math: true } : {}) });
    math = false;
  };
  /** The text of an inline run (a heading), formulas as TeX. */
  const inline = (node: DomNode): { text: string; math: boolean } => {
    let text = "";
    let has = false;
    const go = (n: DomNode) => {
      for (const c of Array.from(n.childNodes)) {
        if (c.nodeType === 3) text += (c.nodeValue ?? "").replaceAll("$", LITERAL);
        else if (c.nodeType === 1) {
          const tag = (c.tagName ?? "").toLowerCase();
          if (SKIP.has(tag)) continue;
          const tex = tag === "math" ? texOf(c) : null;
          if (tag === "math" && !tex) text += drawnText(c);
          else if (tex) {
            text += `$${tex}$`;
            has = true;
          } else go(c);
        }
      }
    };
    go(node);
    return { text: dollars(clean(text), has), math: has };
  };
  /** A piece of the page as blocks of its own, whatever is being gathered around it. */
  const blocksIn = (node: DomNode): Block[] => {
    const around = { out, buf, math };
    [out, buf, math] = [[], "", false];
    walk(node, top);
    flush(top);
    const inner = out;
    ({ out, buf, math } = around);
    return inner;
  };
  const figcaptions = captionedTables(document.body as unknown as DomNode);
  const tableOfCaption = new Map([...figcaptions].map(([table, caption]) => [caption, table]));
  const tables = new Map<DomNode, ReturnType<typeof readTable>>();
  /** A table of data, read once; null when it is read as lines. */
  const tableAt = (node: DomNode) => {
    if (!tables.has(node)) tables.set(node, readTable(node, figcaptions.get(node), blocksIn));
    return tables.get(node)!;
  };
  /** Elements with no text in them, each looked at once however many pictures it holds. */
  const wordless = new Map<DomNode, boolean>();
  const isWordless = (node: DomNode) => {
    if (!wordless.has(node)) wordless.set(node, clean(node.textContent) === "");
    return wordless.get(node)!;
  };
  const walk = (node: DomNode, ctx: Ctx) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        buf += (child.nodeValue ?? "").replaceAll("$", LITERAL);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = (child.tagName ?? "").toLowerCase();
      if (SKIP.has(tag)) continue;
      if (tag === "br") buf += "\n";
      else if (tag === "math") {
        const tex = texOf(child);
        if (!tex) buf += drawnText(child);
        else {
          buf += child.getAttribute?.("display") === "block" ? ` $$${tex}$$ ` : `$${tex}$`;
          math = true;
        }
      } else if (tag === "img") {
        // A figure: where its image is (downloaded when the copy is saved) and what it's described as.
        let src: string | null = null;
        try {
          const u = new URL(child.getAttribute?.("src") ?? "", pageUrl);
          if (u.protocol === "http:" || u.protocol === "https:") src = u.toString();
        } catch {
          src = null;
        }
        const alt = clean(child.getAttribute?.("alt"));
        // A figure is an image in a <figure>, or one that stands alone in its block. An image in the
        // middle of a sentence (an emoji, an icon, a badge) is part of the sentence: its short alt text
        // stays in place, and it isn't fetched.
        const small = [child.getAttribute?.("width"), child.getAttribute?.("height")].some((v) => v && Number(v) > 0 && Number(v) <= 48);
        const alone = ctx.figure || isWordless(node);
        if (!src || small || !alone) {
          if (alt && alt.length <= 4) buf += alt;
          continue;
        }
        flush(ctx);
        push({ type: "figure", text: /^refer to caption$/i.test(alt) ? "" : alt.slice(0, 300), src });
      } else if (tag === "pre") {
        flush(ctx);
        const code = withoutInvisible(child.textContent ?? "").replace(/^\n+|\s+$/g, "");
        if (code) push({ type: "code", text: code });
      } else if (/^h[1-6]$/.test(tag)) {
        flush(ctx);
        const h = inline(child);
        if (h.text) push({ type: "heading", text: h.text, ...(h.math ? { math: true } : {}) });
      } else if (tag === "td" || tag === "th") {
        // A table row reads as one line, its cells apart.
        buf += CELL;
        walk(child, ctx);
      } else if (tag === "table" && tableAt(child)) {
        flush(ctx);
        const { block, figures } = tableAt(child)!;
        [block, ...figures].forEach(push);
      } else if (tableOfCaption.has(child) && tableAt(tableOfCaption.get(child)!)) {
        flush(ctx); // the table has it
      } else if (BLOCK.has(tag)) {
        flush(ctx);
        const inner = { quote: ctx.quote || tag === "blockquote", item: tag === "li" ? true : tag === "blockquote" ? false : ctx.item, figure: ctx.figure || tag === "figure" };
        walk(child, inner);
        flush(inner);
      } else walk(child, ctx);
    }
  };
  walk(document.body as unknown as DomNode, top);
  flush(top);
  return out;
}

export interface Article {
  /** A PDF with no text, whose pages are pictures (PD2): kept with none. */
  scan?: boolean;
  title: string;
  byline: string | null;
  site: string | null;
  published: string | null;
  blocks: Block[];
  /** What the page hid from its reader, left out of the copy (PI1). */
  leftOut?: string[];
  /** The descriptions of its pictures the copy doesn't show (PI1). */
  picturesLeftOut?: string[];
}

/**
 * Readability takes an element whose class says "header" for the page's header and drops it. On a table the word is
 * about its header row ("sticky-header" on Wikipedia, "ltx_guessed_headers" on arXiv), and the table is the article's.
 */
function keepTablesWithHeaders(document: Document): void {
  for (const table of document.querySelectorAll("table[class*=header]")) {
    table.setAttribute("class", (table.getAttribute("class") ?? "").replace(/\S*header\S*/g, ""));
  }
}

/** A picture put in with <object> (arXiv's drawings) is a picture: Readability would drop it. */
function objectsAsPictures(document: Document): void {
  for (const object of document.querySelectorAll('object[type^="image/"][data]')) {
    const img = document.createElement("img");
    img.setAttribute("src", object.getAttribute("data")!);
    img.setAttribute("alt", object.getAttribute("aria-label") ?? "");
    object.replaceWith(img);
  }
}

/**
 * A page whose content is a standalone diagram in SVG: its visible labels become paragraphs in place, when
 * Readability finds no article. Non-rendered SVG parts (defs, symbols, patterns, etc.) and script contents are ignored.
 */
function diagramArticle(document: Document, url: string, host: string | null, leftOut: string[]): Article | null {
  if (!document.body) return null;
  const source = parseHTML(`<!doctype html><html><body>${document.body.innerHTML ?? ""}</body></html>`).document;
  const hidden = ["script", "style", "desc", "title", "metadata"];
  const nonRendered = new Set([...hidden, "defs", "symbol", "pattern", "marker", "clippath", "mask", "filter", "lineargradient", "radialgradient"]);
  const visibleText = (node: Node): string => {
    if (node.nodeType === 3) return node.nodeValue ?? "";
    if (node.nodeType !== 1) return "";
    const tag = (node as Element).tagName.toLowerCase();
    if (hidden.includes(tag)) return "";
    return Array.from(node.childNodes).map(visibleText).join("");
  };
  let labels = 0;
  try {
    for (const svg of Array.from(source.querySelectorAll("svg"))) {
      const texts: string[] = [];
      for (const node of Array.from(svg.querySelectorAll("text"))) {
        let skipped = false;
        for (let at: Element | null = node.parentElement; at && at !== svg.parentElement; at = at.parentElement) {
          if (nonRendered.has(at.tagName.toLowerCase())) {
            skipped = true;
            break;
          }
        }
        if (skipped) continue;
        const text = clean(visibleText(node));
        if (text) texts.push(text);
      }
      const alt = clean(svg.getAttribute("aria-label"));
      if (!texts.length && alt) texts.push(alt);
      const paragraph = source.createElement("div");
      for (const text of texts) {
        const p = source.createElement("p");
        p.textContent = text;
        paragraph.appendChild(p);
      }
      labels += texts.length;
      svg.replaceWith(paragraph);
    }
  } catch {
    return null;
  }
  if (!labels) return null;
  const blocks = toBlocks(source.body?.innerHTML ?? "", url);
  if (words(blocks) < 15) return null;
  const meta = (name: string) => clean((document.querySelector(`meta[property="${name}"]`)?.getAttribute("content") ?? "") as string);
  return {
    title: clean(document.querySelector("title")?.textContent) || meta("og:title") || host || "Untitled article",
    byline: meta("author") || null,
    site: meta("og:site_name") || host,
    published: meta("article:published_time") || null,
    blocks,
    leftOut,
  };
}

/** The readable article in a page's HTML (Readability), or an error the learner can act on. */
export function extractArticle(html: string, url: string): Article {
  if (isTooTangled(html)) throw new ReaderError(TOO_TANGLED);
  const { document } = parseHTML(html);
  let host: string | null = null;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    host = null;
  }
  let parsed: ReturnType<Readability["parse"]> = null;
  let leftOut: string[] = [];
  let diagram: Article | null = null;
  try {
    leftOut = removeHidden(document as unknown as Page);
    keepTablesWithHeaders(document as unknown as Document);
    objectsAsPictures(document as unknown as Document);
    // Before Readability, which may clear what it doesn't take for an article (a standalone SVG, say).
    diagram = diagramArticle(document as unknown as Document, url, host, leftOut);
    parsed = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  } catch {
    parsed = null; // not a page it can read (an empty reply, say): the message below says what to do
  }
  const blocks = parsed?.content ? toBlocks(parsed.content, url) : [];
  if (!parsed || words(blocks) < 40) {
    if (diagram) return diagram;
    throw new ReaderError(NO_ARTICLE);
  }
  return {
    title: clean(parsed.title) || host || "Untitled article",
    byline: clean(parsed.byline) || null,
    site: clean(parsed.siteName) || host,
    published: clean(parsed.publishedTime) || null,
    blocks,
    leftOut,
  };
}

/** The worker module, resolved so it works under Node (file URL) and in a Bun-compiled binary (as the formula worker's is). */
function readerWorkerEntry(): string | URL {
  return "Bun" in globalThis && import.meta.url.includes("$bunfs") ? "./library/reader-worker.ts" : new URL("./reader-worker.ts", import.meta.url);
}

/**
 * `extractArticle` in a worker of its own, stopped when its time is up: a page made to hold the reader up is refused with
 * a plain message, and the gateway goes on answering while a page is read.
 */
export function readArticle(html: string, url: string, timeoutMs = READ_TIMEOUT_MS): Promise<Article> {
  return new Promise((resolve, reject) => {
    // (A memory limit too, where the runtime keeps one.)
    const worker = new Worker(readerWorkerEntry(), { workerData: { html, url }, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    let done = false;
    const finish = (outcome: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      outcome();
    };
    const refuse = () => finish(() => reject(new ReaderError(TOO_TANGLED)));
    const timer = setTimeout(refuse, timeoutMs);
    worker.on("message", (m: { article: Article } | { problem: string | null }) => {
      if ("article" in m) return finish(() => resolve(m.article));
      finish(() => reject(new ReaderError(m.problem ?? TOO_TANGLED)));
    });
    worker.on("error", refuse);
    worker.on("exit", refuse);
  });
}

/** Whether a copy was pasted before Markdown was read (MD1): its marks are still in its words. */
export const isUnreadPaste = (store: Store, sourceId: number): boolean => !!store.db.get("SELECT 1 FROM snapshots WHERE source_id = ? AND via = 'paste' AND markdown = 0", sourceId);

/** Text the learner pasted, as blocks: read as Markdown (MD1). */
export const pastedBlocks = (text: string): Block[] => readMarkdown(text).slice(0, MAX_BLOCKS);

/** A PDF's text as blocks (PD1): it has no Markdown, so "1. Introduction" keeps its number, as on its page. */
export const pdfBlocks = (text: string): Block[] =>
  text
    .split(/\n[ \t]*\n/)
    .map(clean)
    .filter(Boolean)
    .slice(0, MAX_BLOCKS)
    .map((p) => ({ type: "paragraph", text: p }));

const MAX_IMAGES = 24;
/** Fetches tried, however many fail, and how long all of them may take together. */
const MAX_IMAGE_TRIES = 40;
const IMAGES_DEADLINE_MS = 45_000;

const MAX_IMAGES_BYTES = 20 * 1024 * 1024;

/**
 * Download an article's figures so the copy is whole: a bounded number and size, images only. Each
 * figure block gets the number of its saved image; one that can't be fetched keeps its place without
 * a picture. The remote address is dropped either way: the reader never loads anything from the web.
 */
export async function fetchImages(blocks: Block[], pageUrl: string, fetchImpl: Fetch, files: PageFiles = new Map()): Promise<{ blocks: Block[]; images: SavedImage[]; leftOut: string[] }> {
  const images: SavedImage[] = [];
  /** The descriptions of pictures the copy doesn't show: a reader of the page doesn't see them either. */
  const leftOut: string[] = [];
  let total = 0;
  let tries = 0;
  const deadline = Date.now() + IMAGES_DEADLINE_MS;
  /** The same image twice (a thumbnail and its figure) is fetched and saved once. */
  const seen = new Map<string, number | null>();
  let pageHost = "";
  try {
    pageHost = new URL(pageUrl).host;
  } catch {
    pageHost = "";
  }
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.type !== "figure") {
      out.push(b);
      continue;
    }
    const { src, ...rest } = b;
    if (src && seen.has(src)) {
      const again = seen.get(src);
      if (again !== null && again !== undefined) out.push({ ...rest, image: again });
      else if (rest.text) leftOut.push(rest.text);
      continue;
    }
    let saved: SavedImage | null = null;
    if (src && images.length < MAX_IMAGES && total < MAX_IMAGES_BYTES && tries < MAX_IMAGE_TRIES && Date.now() < deadline) {
      tries++;
      const signal = AbortSignal.timeout(Math.max(1000, Math.min(15_000, deadline - Date.now())));
      // Images come from the web; one on this computer or its network is fetched only when the page itself is there.
      const image = await pagePicture(files, src, signal, fetchImpl, pageHost);
      // Tiny images are icons and spacers, not figures.
      if (image && image.data.length >= 400) saved = image;
    }
    if (src) seen.set(src, saved ? images.length : null);
    if (saved) {
      total += saved.data.length;
      images.push(saved);
      out.push({ ...rest, image: images.length - 1 });
    } else if (rest.text) leftOut.push(rest.text); // a picture that couldn't be saved isn't in the copy, nor is its description
  }
  return { blocks: out, images, leftOut };
}

/** Why a page couldn't be downloaded, and what to do about it. */
function downloadProblem(err: DownloadError): string {
  switch (err.problem) {
    case "link":
      return "That doesn't look like a link.";
    case "protocol":
      return "Links must start with http:// or https://";
    case "private":
      return "That link leads to this computer or its own network, which pages aren't saved from. Open it in your browser and paste its text instead.";
    case "too_large":
      return "That page is too large to save.";
    case "stopped":
      return "The page stopped answering before it was all downloaded. Try again, or paste the article's text instead.";
    default:
      return `The page couldn't be downloaded (${err.problem === "timeout" ? "it took too long" : "no answer"}). Check the link, or paste the article's text instead.`;
  }
}

const isPageType = (type: string) => !type || (!type.includes("pdf") && /html|text\/plain|xml/.test(type));

/** Download a page: http(s) only, HTML only, bounded in size and time. `url`: where it was in the end, after redirects. */
async function downloadPage(url: string, fetchImpl: Fetch): Promise<{ html: string; url: string }> {
  const accept = "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5";
  let res: Download;
  try {
    res = await download(url, { accept, wanted: isPageType, maxBytes: MAX_PAGE_BYTES, signal: AbortSignal.timeout(20_000) }, fetchImpl);
  } catch (err) {
    if (err instanceof DownloadError) throw new ReaderError(downloadProblem(err));
    throw err;
  }
  if (!res.ok) {
    throw new ReaderError(
      res.status === 401 || res.status === 403 || res.status === 402
        ? "That page needs a sign-in or blocks downloads. Open it in your browser and paste its text instead."
        : `The page couldn't be downloaded (it answered ${res.status}). Check the link, or paste the article's text instead.`,
    );
  }
  if (res.type.includes("pdf") || (res.bytes && String.fromCharCode(...res.bytes.subarray(0, 5)) === "%PDF-")) throw new ReaderError("That link is a PDF. Download it and upload it as a resource instead.");
  if (!res.bytes) throw new ReaderError("That link isn't a web page with text.");
  return { html: pageText(res.type, res.bytes), url: res.url };
}

export const fetchPage = async (url: string, fetchImpl: Fetch): Promise<string> => (await downloadPage(url, fetchImpl)).html;

/** A page's bytes as text. */
function pageText(type: string, bytes: Uint8Array): string {
  // The encoding the server names, else the one the page names in its first lines, else UTF-8.
  const named = (t: string) => /charset\s*=\s*["']?\s*([\w-]+)/i.exec(t)?.[1];
  const charset = named(type) ?? named(new TextDecoder("latin1").decode(bytes.subarray(0, 2048))) ?? "utf-8";
  let html: string;
  try {
    html = new TextDecoder(charset).decode(bytes);
  } catch {
    html = new TextDecoder("utf-8").decode(bytes);
  }
  // A plain-text page reads as paragraphs.
  if (type.includes("text/plain")) return `<html><body><article>${html.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p>`).join("")}</article></body></html>`;
  return html;
}

/** What is saved of a page: its readable article with the article's figures, and the page itself as it looked (null when that couldn't be made). */
export interface ReadPage {
  article: Article;
  images: SavedImage[];
  original: string | null;
}

/** Reads a page that was downloaded from `url`, or handed over by whoever opened it there. */
export async function readPage(html: string, url: string, fetchImpl: Fetch): Promise<ReadPage> {
  if (Buffer.byteLength(html) > MAX_PAGE_BYTES) throw new ReaderError("That page is too large to save.");
  const article = await readArticle(html, url);
  // Both show the article's figures: each is downloaded once.
  const files: PageFiles = new Map();
  const [{ blocks, images, leftOut }, original] = await Promise.all([fetchImages(article.blocks, url, fetchImpl, files), makeOriginal(html, url, fetchImpl, files)]);
  return { article: { ...article, blocks, picturesLeftOut: capped(leftOut) }, images, original };
}

/** The page at a link, as it is saved. */
export async function readLink(url: string, fetchImpl: Fetch): Promise<ReadPage> {
  const page = await downloadPage(url, fetchImpl);
  return readPage(page.html, page.url, fetchImpl);
}

type Row = { source_id: number; url: string | null; title: string; byline: string | null; site: string | null; published: string | null; retrieved_at: string; via: "link" | "paste"; tutor: number; blocks: string; words: number; original: number; left_out: string | null };

/** Passages left out, as many and as long as are kept. */
const capped = (passages: string[]) => passages.slice(0, MAX_PASSAGES).map((p) => p.slice(0, MAX_PASSAGE));

const NOTHING_LEFT_OUT: LeftOut = { hidden: [], pictures: [] };

/** Strings, of a value read back. */
const stringsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((p): p is string => typeof p === "string") : []);

/** What a copy left out, as saved (nothing for a copy saved before PI1). */
function leftOutOf(saved: string | null): LeftOut {
  if (!saved) return NOTHING_LEFT_OUT;
  try {
    const read = JSON.parse(saved) as { hidden?: unknown; pictures?: unknown };
    return { hidden: stringsIn(read.hidden), pictures: stringsIn(read.pictures) };
  } catch {
    return NOTHING_LEFT_OUT;
  }
}

/** What an article left out, to be saved with its copy; null when nothing was. */
function savedLeftOut(article: Article): string | null {
  const leftOut: LeftOut = { hidden: capped(article.leftOut ?? []), pictures: capped(article.picturesLeftOut ?? []) };
  if (!leftOut.hidden.length && !leftOut.pictures.length) return null;
  return JSON.stringify(leftOut);
}

const toSnapshot = (r: Row): Snapshot => ({
  sourceId: r.source_id,
  url: r.url,
  title: r.title,
  byline: r.byline,
  site: r.site,
  published: r.published,
  retrievedAt: r.retrieved_at,
  via: r.via,
  ...(r.tutor ? { tutor: true } : {}),
  blocks: JSON.parse(r.blocks) as Block[],
  words: r.words,
  original: r.original === 1,
  leftOut: leftOutOf(r.left_out),
});

export function getSnapshot(store: Store, sourceId: number): Snapshot | null {
  const r = store.db.get<Row>("SELECT *, EXISTS (SELECT 1 FROM snapshot_originals o WHERE o.source_id = snapshots.source_id) AS original FROM snapshots WHERE source_id = ?", sourceId);
  return r ? toSnapshot(r) : null;
}

/** Which of a goal's sources have a saved copy, for the list. */
export function snapshotInfos(store: Store, goalId: string): Map<number, SnapshotInfo> {
  return new Map(
    store.db
      .all<{ source_id: number; site: string | null; retrieved_at: string; words: number; via: "link" | "paste" }>(
        "SELECT sn.source_id, sn.site, sn.retrieved_at, sn.words, sn.via FROM snapshots sn JOIN library_sources s ON s.id = sn.source_id WHERE s.goal_id = ?",
        goalId,
      )
      .map((r) => [r.source_id, { site: r.site, retrievedAt: r.retrieved_at, words: r.words, via: r.via }]),
  );
}

/** Save (or replace) a source's snapshot. Its text also becomes what facts are checked against (N1b), unless the learner pasted their own passage. */
export function saveSnapshot(store: Store, sourceId: number, article: Article, via: "link" | "paste", url: string | null, now = new Date(), images: SavedImage[] = [], original: string | null = null, tutor = false): Snapshot {
  const source = getSource(store, sourceId);
  let size = 0;
  // Stored blocks never name a remote image: only the number of one saved here.
  const blocks: Block[] = article.blocks
    .filter((b) => (size += b.text.length) <= MAX_TEXT)
    .map(({ src: _src, image, ...b }): Block => (b.type === "figure" && image !== undefined && image < images.length ? { ...b, image } : b))
    .filter((b) => b.type !== "figure" || b.image !== undefined || b.text);
  if (!article.scan && !blocks.some((b) => b.text)) throw new StateError("invalid", "There's no text to save.");
  store.db.tx(() => {
    const before = getSnapshot(store, sourceId);
    store.db.run(
      `INSERT INTO snapshots (source_id, url, title, byline, site, published, retrieved_at, via, tutor, blocks, words, left_out, markdown) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (source_id) DO UPDATE SET url = excluded.url, title = excluded.title, byline = excluded.byline, site = excluded.site, published = excluded.published,
         retrieved_at = excluded.retrieved_at, via = excluded.via, tutor = excluded.tutor, blocks = excluded.blocks, words = excluded.words, left_out = excluded.left_out, markdown = 1`,
      sourceId,
      url,
      article.title,
      article.byline,
      article.site,
      article.published,
      now.toISOString(),
      via,
      tutor ? 1 : 0,
      JSON.stringify(blocks),
      words(blocks),
      savedLeftOut(article),
    );
    store.db.run("DELETE FROM snapshot_images WHERE source_id = ?", sourceId);
    // Only the images a kept figure shows (a long article's last figures can be cut with its text).
    const shown = new Set(blocks.map((b) => b.image).filter((n) => n !== undefined));
    images.forEach((img, seq) => shown.has(seq) && store.db.run("INSERT INTO snapshot_images (source_id, seq, type, data) VALUES (?, ?, ?, ?)", sourceId, seq, img.type, img.data));
    // The page as it looked goes with this copy, not with the one before; so do the changes made to it (RT2). Those
    // changes are kept as a record, so the new copy can be offered the ones that still fit (RT4).
    store.db.run("DELETE FROM snapshot_originals WHERE source_id = ?", sourceId);
    keepChangesAsRecord(store, sourceId);
    store.db.run("DELETE FROM snapshot_changes WHERE source_id = ?", sourceId);
    if (original !== null) store.db.run("INSERT INTO snapshot_originals (source_id, html) VALUES (?, ?)", sourceId, original);
    // The passage facts are checked against follows the snapshot, unless it's text the learner pasted themselves.
    // (Compared trimmed: saving the resource's form trims what it re-sends.)
    const passage = (b: Block[]) => snapshotText(b).slice(0, 60_000).trim();
    const fromSnapshot = !source.excerpt || (before && source.excerpt.trim() === passage(before.blocks));
    if (fromSnapshot) store.db.run("UPDATE library_sources SET excerpt = ? WHERE id = ?", passage(blocks), sourceId);
  });
  return getSnapshot(store, sourceId)!;
}

/** The copy's changes, kept as the record of the copy before (RT4): only when it had some, so a copy saved again with none keeps the record there was. */
function keepChangesAsRecord(store: Store, sourceId: number): void {
  if (!store.db.get("SELECT 1 FROM snapshot_changes WHERE source_id = ?", sourceId)) return;
  store.db.run("DELETE FROM snapshot_past_changes WHERE source_id = ?", sourceId);
  // The changes that made the copy as it was (RT6): not those a restore put aside.
  for (const id of lineageIds(store, sourceId)) {
    store.db.run("INSERT INTO snapshot_past_changes (source_id, ops, before, lines, made_at, asked, mode) SELECT source_id, ops, before, lines, made_at, asked, mode FROM snapshot_changes WHERE id = ?", id);
  }
}

/** Add a web article to a goal's resources from its link, with its snapshot. The same link again refreshes the copy. */
export async function addFromLink(store: Store, goalId: string, url: string, fetchImpl: Fetch, now = new Date()): Promise<{ source: LibrarySource; snapshot: Snapshot }> {
  return addPage(store, goalId, url, await readLink(url, fetchImpl), now);
}

/** Add a web article from its HTML, as a browser had it at `url` (OV5): saved as a downloaded page is, and trusted as little. */
export async function addFromHtml(store: Store, goalId: string, url: string, html: string, fetchImpl: Fetch, now = new Date()): Promise<{ source: LibrarySource; snapshot: Snapshot }> {
  return addPage(store, goalId, url, await readHandedPage(html, url, fetchImpl), now);
}

/** Reads a page whose HTML was handed over with its address. */
export async function readHandedPage(html: string, url: string, fetchImpl: Fetch): Promise<ReadPage> {
  try {
    webUrl(url);
  } catch (err) {
    if (err instanceof DownloadError) throw new ReaderError(downloadProblem(err));
    throw err;
  }
  return readPage(html, url, fetchImpl);
}

function addPage(store: Store, goalId: string, url: string, { article, images, original }: ReadPage, now: Date): { source: LibrarySource; snapshot: Snapshot } {
  const link = sameLink(url);
  // Nothing is added unless its copy is saved with it.
  return store.db.tx(() => {
    const existing = store.db.all<{ id: number; url: string; status: string }>("SELECT id, url, status FROM library_sources WHERE goal_id = ? AND url IS NOT NULL", goalId).find((r) => sameLink(r.url) === link);
    // A tutor's suggestion the learner has now saved a copy of is theirs.
    if (existing?.status === "suggested") confirmSource(store, existing.id);
    const title = article.title.length >= 2 ? article.title : `Article: ${article.title}`;
    const id = existing?.id ?? addSource(store, goalId, SourceInputSchema.parse({ kind: "site", title: title.slice(0, 300), url: new URL(url).toString(), concepts: [] }), "active", now).id;
    const snapshot = saveSnapshot(store, id, article, "link", url, now, images, original);
    return { source: getSource(store, id), snapshot };
  });
}

/** A link as compared with another: the part after # and tracking parameters don't make it a different page, nor does a final slash. */
export function sameLink(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_\w+|fbclid|gclid|ref)$/i.test(k)) u.searchParams.delete(k);
    return u.toString().replace(/\/$/, "").replace(/^https?:\/\/(www\.)?/i, "");
  } catch {
    return url.trim();
  }
}

/** Download a source's own link again (or for the first time). */
export async function refreshSnapshot(store: Store, sourceId: number, fetchImpl: Fetch, now = new Date()): Promise<Snapshot> {
  const source = getSource(store, sourceId);
  if (!source.url) throw new StateError("invalid", "This resource has no link to read from. Paste its text instead.");
  const { article, images, original } = await readLink(source.url, fetchImpl);
  return saveSnapshot(store, sourceId, article, "link", source.url, now, images, original);
}

/** The page itself as it looked, when it was saved with the copy. */
export function snapshotOriginal(store: Store, sourceId: number): string | null {
  return store.db.get<{ html: string }>("SELECT html FROM snapshot_originals WHERE source_id = ?", sourceId)?.html ?? null;
}

/** One of a copy's saved images. */
export function snapshotImage(store: Store, sourceId: number, seq: number): SavedImage | null {
  const r = store.db.get<{ type: string; data: Uint8Array }>("SELECT type, data FROM snapshot_images WHERE source_id = ? AND seq = ?", sourceId, seq);
  return r ? { type: r.type, data: r.data } : null;
}

/** Save pasted text as a source's snapshot (the fallback for pages that can't be downloaded). */
export function pasteSnapshot(store: Store, sourceId: number, text: string, now = new Date()): Snapshot {
  const source = getSource(store, sourceId);
  let site: string | null = null;
  try {
    site = source.url ? new URL(source.url).hostname.replace(/^www\./, "") : null;
  } catch {
    site = null;
  }
  return saveSnapshot(store, sourceId, { title: source.title, byline: null, site, published: null, blocks: pastedBlocks(text) }, "paste", source.url, now);
}

/** Letters and digits only, lower-cased: quotes are compared this way, so spacing, hyphenation and quote marks don't matter. */
const bare = (t: string) => t.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Find the bookmarked PDF page in its saved text. Earlier pages disambiguate repeated starts. */
export const pdfBookmarkBlock = (blocks: readonly Block[], pages: readonly string[]): number | null => pdfPageBlocks(blocks, pages).at(-1) ?? null;

/** The block of the copy each of a PDF's pages starts in; null for one not found there. */
export function pdfPageBlocks(blocks: readonly Block[], pages: readonly string[]): (number | null)[] {
  const ends: number[] = [];
  let length = 0;
  const copy = blocks.map((block) => {
    const text = bare(block.text);
    length += text.length;
    ends.push(length);
    return text;
  }).join("");
  let next = 0;
  return pages.map((page) => {
    const words = bare(withoutInvisible(page));
    const probe = words.slice(0, 72);
    const found = probe ? copy.indexOf(probe, next) : -1;
    if (found >= 0) next = found + words.length;
    return found < 0 ? null : ends.findIndex((end) => end > found);
  });
}


/** Is this quote in the text? Checked by code: a quote counts only if it's really there (§13d). */
export function quoteInText(text: string, quote: string): boolean {
  const q = bare(quote);
  return q.length >= 3 && bare(text).includes(q);
}

/**
 * The words of `text` that a quote matches, exactly as the text has them (a quote may differ from
 * them in case, spacing and punctuation and still count), or null when they can't be located.
 */
export function quoteFrom(text: string, quote: string): string | null {
  const q = bare(quote);
  if (q.length < 3) return null;
  // The text reduced as quotes are compared, remembering where each kept character came from.
  let flat = "";
  const from: number[] = [];
  let i = 0;
  for (const ch of text) {
    for (const _ of bare(ch)) from.push(i);
    flat += bare(ch);
    i += ch.length;
  }
  const at = flat.indexOf(q);
  if (at < 0) return null;
  const last = from[at + q.length - 1]!;
  return text.slice(from[at]!, last + String.fromCodePoint(text.codePointAt(last)!).length);
}

/** Is this passage in the snapshot? */
export const quoteInSnapshot = (snapshot: Snapshot, quote: string): boolean => quoteInText(snapshotText(snapshot.blocks), quote);
