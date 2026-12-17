import { Parser } from "htmlparser2";
import { parseHTML } from "linkedom";
import { CssTooTangled, fileAddress, NO_FILE, readCss, type CssPiece, type FileUse, type SheetUse } from "./original-css.ts";
import { LINK_ATTRIBUTE } from "./original-messages.ts";
import { download, webUrl, type Fetch } from "./safe-fetch.ts";
import { filePartsByReference, inlinePartsByReference, MAX_PARTS_BY_REFERENCE } from "./svg-parts.ts";

/**
 * A saved page as it looked (OV2, D135). The page can have been written by anyone, so it is never cleaned: a new page
 * is written from the tags and attributes allowed here, with every "<" and quote of its text escaped. No script, form,
 * frame or address a browser would go to or load is in it: its links keep theirs in `LINK_ATTRIBUTE`, and its styles,
 * pictures and fonts are in the page itself.
 */

/** A file saved with a page. */
export interface SavedFile {
  type: string;
  data: Uint8Array;
}
/** The pictures downloaded for a page, by address: its reader copy and its original share them. */
export type PageFiles = Map<string, Promise<SavedFile | null>>;

const MEGABYTE = 1024 * 1024;
/** The whole original, its files included. */
const MAX_ORIGINAL_BYTES = 25 * MEGABYTE;
const MAX_FILE_BYTES = 3 * MEGABYTE;
const MAX_SHEET_BYTES = 2 * MEGABYTE;
/** Style sheets in one page, imported ones included, and how deep one can import another. */
const MAX_SHEETS = 60;
const MAX_IMPORT_DEPTH = 3;
/** All the page's styles as they are written, a sheet counted each time it is used: their text, and the pieces it is in. */
const MAX_CSS_CHARACTERS = 10 * MEGABYTE;
const MAX_CSS_PIECES = 200_000;
const MAX_FILES = 250;
const FILES_AT_ONCE = 8;
/** For everything an original needs from the web, together. */
const EXTRAS_DEADLINE_MS = 30_000;

/** The app's own work on one original, not the waiting: past it, the page goes without one. */
const MAX_WORK_MS = 15_000;
/** The shapes all of a page's SVG pictures draw by reference, a picture counted each time it is shown. */
const MAX_PICTURE_PARTS = 500_000;

/** Attributes read on one element. */
const MAX_ATTRIBUTES = 200;

/** How deep a page's tags may nest, and how many it may have. Browsers stop at a depth of 512; few pages pass 40. */
const MAX_DEPTH = 700;
const MAX_TAGS = 400_000;
/**
 * The most work a page's nesting may make: each tag counts as its depth squared, which is about how the time grows that
 * finding the article takes. This many take some seconds; a large real page has a tenth of it.
 */
const MAX_NESTING_WORK = 200_000_000;

/**
 * Whether a page is put together so that reading it would hold up the app, for minutes or for good. To be asked before
 * anything else reads the page: it stops as soon as it knows.
 */
export function isTooTangled(html: string): boolean {
  let depth = 0;
  let tags = 0;
  let work = 0;
  // Once so, it stays so: a tag that closes at once takes the depth back under the limit.
  let tooMuch = false;
  const parser = new Parser({
    onopentag() {
      depth++;
      tags++;
      work += depth * depth;
      if (depth <= MAX_DEPTH && tags <= MAX_TAGS && work <= MAX_NESTING_WORK) return;
      tooMuch = true;
      parser.pause();
    },
    onclosetag() {
      depth--;
    },
  });
  // In parts: the parser stops between them, not within one.
  const PART = 4096;
  for (let at = 0; at < html.length && !tooMuch; at += PART) parser.write(html.slice(at, at + PART));
  return tooMuch;
}

/** Measures the work on an original, which stands still while it waits for a download. */
class WorkClock {
  private spent = 0;
  private started: number | null = null;

  during<T>(work: () => T): T {
    this.started = performance.now();
    try {
      const result = work();
      this.check();
      return result;
    } finally {
      this.spent += performance.now() - this.started;
      this.started = null;
    }
  }

  /** Throws once the work took too long. */
  readonly check = (): void => {
    const now = this.started === null ? 0 : performance.now() - this.started;
    if (this.spent + now > MAX_WORK_MS) throw new Error("it takes too long to make");
  };
}

// --- What is allowed ---

const words = (text: string) => new Set(text.split(/\s+/));

/** Tags written as they are. SVG and MathML: only what draws. */
const KEPT = words(
  `a abbr acronym address article aside b bdi bdo big blockquote br caption center cite code col colgroup data dd del details dfn dialog
   div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark menu nav ol p picture pre q rp
   rt ruby s samp search section small span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr
   svg g path rect circle ellipse line polyline polygon text tspan defs symbol use marker clippath mask pattern lineargradient radialgradient stop
   math mrow mi mn mo ms mtext mspace mfrac msqrt mroot mstyle merror mpadded mphantom menclose msub msup msubsup munder mover munderover
   mmultiscripts mprescripts none mtable mtr mlabeledtr mtd semantics`,
);
/** An element a page's script would define: without that script it only holds others, but the page's styles name it. */
const CUSTOM_ELEMENT = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;
/** Tags that only hold others, written as ones that do nothing. */
const REPLACED: Record<string, string> = { form: "div", fieldset: "div", legend: "div", label: "span" };
/** Tags left out with all they hold. Any other tag is left out and what it holds stays. */
const DROPPED = words(
  `script style link meta base title noscript template iframe frame frameset noframes object embed applet param portal fencedframe
   input button select option optgroup datalist textarea output progress meter canvas audio video source track map area
   image foreignobject animate animatetransform animatemotion set filter feimage desc metadata annotation annotation-xml noembed`,
);
const VOID = words("br col hr img wbr");

/** Attributes whose value is kept as it is. */
const PLAIN_ATTRIBUTES = words(
  `class title lang dir role hidden width height align valign bgcolor color border cellpadding cellspacing colspan rowspan headers scope span
   start reversed type value datetime alt open face size nowrap abbr
   viewbox preserveaspectratio d x y x1 y1 x2 y2 dx dy cx cy r rx ry fx fy fr points transform offset pathlength gradientunits gradienttransform
   spreadmethod patternunits patterncontentunits patterntransform clippathunits maskunits maskcontentunits markerwidth markerheight markerunits refx
   refy orient rotate textlength lengthadjust
   display alttext mathvariant mathsize mathcolor mathbackground scriptlevel displaystyle stretchy symmetric fence separator accent accentunder
   largeop movablelimits form lspace rspace minsize maxsize linethickness columnalign rowalign columnspacing rowspacing columnlines rowlines frame
   framespacing columnspan depth voffset notation`,
);
/** SVG's attributes that are styles, and read as such: one can hold a `url()`. */
const STYLE_ATTRIBUTES = words(
  `style fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset
   stroke-miterlimit opacity clip-path clip-rule mask marker-start marker-mid marker-end stop-color stop-opacity font-family font-size font-weight
   font-style text-anchor dominant-baseline alignment-baseline baseline-shift letter-spacing word-spacing vector-effect shape-rendering visibility`,
);

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "\0": "" };
const escapeHtml = (text: string) => text.replace(/[&<>"'\0]/g, (char) => ESCAPES[char]!);

interface PageNode {
  nodeType: number;
  nodeValue: string | null;
  tagName?: string;
  textContent: string | null;
  childNodes: ArrayLike<PageNode>;
  attributes?: ArrayLike<{ name: string; value: string }>;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): ArrayLike<PageNode>;
}

type Attributes = Map<string, string>;

function attributesOf(node: PageNode): Attributes {
  const all: Attributes = new Map();
  for (const { name, value } of Array.from(node.attributes ?? []).slice(0, MAX_ATTRIBUTES)) {
    // The first of two with the same name counts.
    if (!all.has(name.toLowerCase())) all.set(name.toLowerCase(), value ?? "");
  }
  return all;
}

const MAX_TEX = 4000;

/** A formula's TeX, from the note the reader's copy takes it from (`texOf` in reader.ts); undefined without one. */
function texNote(math: PageNode): string | undefined {
  const note = Array.from(math.querySelectorAll("annotation")).find((a) => /tex/i.test(a.getAttribute("encoding") ?? ""));
  return note?.textContent?.slice(0, MAX_TEX) || undefined;
}

// --- Pictures ---

/** The address in a `srcset` whose picture is wide enough for a page, and no wider than it needs to be. */
function fromSrcset(srcset: string | undefined): string | undefined {
  const ENOUGH = 800;
  const found: { address: string; width: number }[] = [];
  // "a.png 1x,b.png 2x": the comma after a size ends it, with or without a space. An address can have commas too.
  const parts = (srcset ?? "").slice(0, 50_000).replace(/\s([\d.]+[wx]),/g, " $1 ").split(/\s+/);
  for (const part of parts.filter(Boolean)) {
    const size = /^([\d.]+)([wx])$/.exec(part);
    const last = found.at(-1);
    // "2x" is for a screen twice as fine: the plain one is wide enough.
    if (size && last) last.width = Number(size[1]) * (size[2] === "x" ? ENOUGH : 1);
    else if (part !== ",") found.push({ address: part.replace(/,$/, ""), width: ENOUGH });
  }
  found.sort((a, b) => a.width - b.width);
  return (found.find((f) => f.width >= ENOUGH) ?? found.at(-1))?.address;
}

/** Where a picture is. Many pages put that in an attribute their scripts read, and a blank picture in `src`. */
function pictureAddress(img: Attributes, fromPicture: string | undefined): string | undefined {
  const src = img.get("src");
  const isBlank = !src || /^\s*data:/i.test(src);
  return (
    img.get("data-src") ||
    img.get("data-lazy-src") ||
    img.get("data-original") ||
    fromSrcset(img.get("data-srcset")) ||
    (isBlank ? undefined : src) ||
    fromSrcset(img.get("srcset")) ||
    fromPicture ||
    src
  );
}

/** The first address a <picture> offers, for an image that names none itself. */
function pictureSource(picture: PageNode): string | undefined {
  for (const child of Array.from(picture.childNodes)) {
    if (child.tagName?.toLowerCase() !== "source") continue;
    const source = attributesOf(child);
    const address = fromSrcset(source.get("srcset") ?? source.get("data-srcset"));
    if (address) return address;
  }
  return undefined;
}

/** An <object> that only shows a picture, as arXiv's papers have their drawings: its address, or undefined. */
function objectPicture(object: Attributes): string | undefined {
  const address = object.get("data");
  const type = object.get("type");
  const isPicture = type ? IMAGE_TYPE.test(plainType(type)) : /\.(svg|png|jpe?g|gif|webp)([?#]|$)/i.test(address ?? "");
  return isPicture ? address : undefined;
}

// --- The page, written anew ---

/** One of the page's style sheets: its own text, or where it is. */
type Sheet = { media: string } & ({ css: string } | { address: string });

interface Rebuilt {
  htmlAttributes: CssPiece[];
  bodyAttributes: CssPiece[];
  title: string;
  body: CssPiece[];
  sheets: Sheet[];
}

/** The sheet a <link> names, or null when it is something else. Some are set to load late by a script, which won't run. */
function linkedSheet(link: Attributes, base: string): Sheet | null {
  const rel = (link.get("rel") ?? "").toLowerCase().split(/\s+/);
  const onload = link.get("onload") ?? "";
  const loadsLate = rel.includes("preload") && link.get("as") === "style" && /stylesheet/.test(onload);
  if ((!rel.includes("stylesheet") && !loadsLate) || rel.includes("alternate")) return null;
  const found = fileAddress(link.get("href") ?? "", base);
  if (!found || found.file.startsWith("data:")) return null;
  return { address: found.file, media: /media/.test(onload) ? "" : (link.get("media") ?? "") };
}

class PageWriter {
  private readonly base: string;
  private readonly page: URL;
  private readonly clock: WorkClock;
  /** Whether an SVG's parts can be drawn again by reference. */
  private readonly references: boolean;
  readonly rebuilt: Rebuilt = { htmlAttributes: [], bodyAttributes: [], title: "", body: [], sheets: [] };

  constructor(base: string, pageUrl: string, clock: WorkClock, references: boolean) {
    this.base = base;
    this.page = new URL(pageUrl);
    this.clock = clock;
    this.references = references;
  }

  /** Writes a node and all in it. Not by calling itself: a page can nest deeper than calls can. */
  write(root: PageNode): void {
    const { body } = this.rebuilt;
    /** What is still to be written, the next one last. */
    const todo: (PageNode | string)[] = [root];
    const add = (nodes: (PageNode | string)[]) => {
      for (let i = nodes.length - 1; i >= 0; i--) todo.push(nodes[i]!);
    };
    let fromPicture: string | undefined;
    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      if (todo.length % 1024 === 0) this.clock.check();
      if (typeof next === "string") {
        body.push(next);
        continue;
      }
      if (next.nodeType === 3) body.push(escapeHtml(next.nodeValue ?? ""));
      const children = Array.from(next.childNodes ?? []);
      if (next.nodeType === 9) add(children);
      if (next.nodeType !== 1) continue;

      const attributes = attributesOf(next);
      const shown = next.tagName!.toLowerCase() === "object" ? objectPicture(attributes) : undefined;
      if (shown) {
        attributes.set("src", shown);
        attributes.delete("type");
      }
      const tag = shown ? "img" : next.tagName!.toLowerCase();
      if (tag === "html") this.rebuilt.htmlAttributes.push(...this.attributes(tag, attributes));
      if (tag === "body") this.rebuilt.bodyAttributes.push(...this.attributes(tag, attributes));
      this.collect(tag, attributes, next);
      if (DROPPED.has(tag) || isNeverShown(tag, attributes)) continue;
      // Its note isn't written: the frame finds the formula by its `alttext`, which has to say what the copy says.
      const tex = tag === "math" ? texNote(next) : undefined;
      if (tex) attributes.set("alttext", tex);
      if (tag === "picture") fromPicture = pictureSource(next);
      const written = writtenTag(tag);
      if (!written) {
        add(children);
        continue;
      }
      body.push(`<${written}`, ...this.attributes(tag, attributes));
      if (tag === "img") {
        this.picture(attributes, fromPicture);
        fromPicture = undefined;
      }
      body.push(">");
      if (!VOID.has(written)) add([...children, `</${written}>`]);
    }
  }

  /** What is used of a tag that isn't written itself. */
  private collect(tag: string, attributes: Attributes, node: PageNode): void {
    const { sheets } = this.rebuilt;
    if (tag === "title") this.rebuilt.title ||= node.textContent ?? "";
    const type = attributes.get("type") ?? "";
    if (tag === "style" && /^(text\/css)?$/i.test(type)) sheets.push({ css: node.textContent ?? "", media: attributes.get("media") ?? "" });
    const linked = tag === "link" ? linkedSheet(attributes, this.base) : null;
    if (linked) sheets.push(linked);
    // What the page itself says to show when scripts don't run.
    if (tag !== "noscript") return;
    for (const child of Array.from(node.childNodes)) {
      const inside = child.tagName?.toLowerCase();
      if (inside === "style" || inside === "link") this.collect(inside, attributesOf(child), child);
    }
  }

  private picture(attributes: Attributes, fromPicture: string | undefined): void {
    const found = fileAddress(pictureAddress(attributes, fromPicture) ?? "", this.base);
    if (found) this.rebuilt.body.push({ ...found, kind: "image", as: "src" });
  }

  /** An element's allowed attributes, each with a space before it. */
  private attributes(tag: string, attributes: Attributes): CssPiece[] {
    const pieces: CssPiece[] = [];
    for (const [name, value] of attributes) {
      if (STYLE_ATTRIBUTES.has(name)) {
        pieces.push(` ${name}="`, ...this.ownStyle(value), '"');
      } else if (PLAIN_ATTRIBUTES.has(name) || isHarmlessId(name, value) || isPageData(name, value)) {
        pieces.push(` ${name}="${escapeHtml(value)}"`);
      }
    }
    const address = attributes.get("href") ?? attributes.get("xlink:href");
    if (address !== undefined) pieces.push(this.linkAttribute(tag, address));
    return pieces;
  }

  private ownStyle(value: string): CssPiece[] {
    // An element's own style imports no sheet.
    const pieces = readCss(value, this.base, { withoutParts: !this.references, check: this.clock.check }).filter((piece) => typeof piece === "string" || isFileUse(piece));
    return pieces.map((piece) => (typeof piece === "string" ? escapeHtml(piece) : piece));
  }

  private linkAttribute(tag: string, address: string): string {
    // An SVG's `<use>` draws a part of this page; one in another file would be fetched.
    if (tag === "use") return this.references && /^#[\w:.-]+$/.test(address) ? ` href="${address}"` : "";
    if (tag !== "a" || !URL.canParse(address, this.base)) return "";
    const url = new URL(address, this.base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    // A place in this same page: going there loads nothing.
    const samePage = url.origin === this.page.origin && url.pathname === this.page.pathname && url.search === this.page.search;
    if (samePage && url.hash) return ` href="${escapeHtml(url.hash)}"`;
    return ` ${LINK_ATTRIBUTE}="${escapeHtml(url.href)}"`;
  }
}

/** The tag an element is written as; null when only what it holds is. */
function writtenTag(tag: string): string | null {
  if (KEPT.has(tag)) return tag;
  if (Object.hasOwn(REPLACED, tag)) return REPLACED[tag]!;
  return CUSTOM_ELEMENT.test(tag) ? tag : null;
}

/** Elements that stay closed until a script opens them. */
const isNeverShown = (tag: string, attributes: Attributes) => attributes.has("popover") || (tag === "dialog" && !attributes.has("open"));

/** An id is kept for the page's styles and its own "#" links. One that starts as the app's own names do is not. */
const isHarmlessId = (name: string, value: string) => name === "id" && /^[^\s"'<>&]{1,200}$/.test(value) && !/^om-/i.test(value);

/** What the page's styles may ask for: `data-theme`, `aria-expanded`. Not addresses, nor what the app itself marks. */
const isPageData = (name: string, value: string) => /^(data|aria)-[a-z0-9_-]+$/.test(name) && !name.startsWith("data-om-") && value.length <= 200 && !value.includes("//");

/** What the page's addresses are relative to: its own, or the one its <base> names. */
function baseOf(document: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }, pageUrl: string): string {
  const named = document.querySelector("base[href]")?.getAttribute("href");
  try {
    return named ? webUrl(named, pageUrl).href : pageUrl;
  } catch {
    return pageUrl;
  }
}

// --- What the page needs from the web ---

const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;

/** What kind of font file this is, by how it starts: servers often don't say. */
function fontType(data: Uint8Array): string | null {
  const start = Buffer.from(data.subarray(0, 4)).toString("latin1");
  const types: Record<string, string> = { wOF2: "font/woff2", wOFF: "font/woff", OTTO: "font/otf", true: "font/ttf", "\0\x01\0\0": "font/ttf" };
  return types[start] ?? null;
}

const plainType = (type: string) => type.split(";")[0]!.trim().toLowerCase();

const SVG_TYPE = "image/svg+xml";

/** Whether a picture can be shown: an SVG can be small and still take a browser minutes to draw. */
export const isDrawable = (type: string, data: Uint8Array): boolean => type !== SVG_TYPE || filePartsByReference(data) <= MAX_PARTS_BY_REFERENCE;

/** The file itself, with a type it can be shown as; null when it is something else. */
function asFile(kind: FileUse["kind"], type: string, data: Uint8Array): SavedFile | null {
  if (kind === "image") {
    const isShown = IMAGE_TYPE.test(plainType(type)) && isDrawable(plainType(type), data);
    return isShown ? { type: plainType(type), data } : null;
  }
  const font = fontType(data);
  return font ? { type: font, data } : null;
}

/** The type and bytes written in a `data:` URL. */
function dataUrlFile(url: string, kind: FileUse["kind"]): SavedFile | null {
  const comma = url.indexOf(",");
  if (comma < 0) return null;
  const head = url.slice("data:".length, comma);
  const body = url.slice(comma + 1).replace(/#.*$/s, "");
  try {
    const bytes = /;\s*base64\s*$/i.test(head) ? Buffer.from(decodeURIComponent(body), "base64") : Buffer.from(decodeURIComponent(body));
    return asFile(kind, head, bytes);
  } catch {
    return null; // not written as a URL has to be
  }
}

/** Downloads a page's picture or font; null when it can't be had. */
function downloadFile(address: string, kind: FileUse["kind"], signal: AbortSignal, fetchImpl: Fetch | undefined, trustedHost?: string): Promise<SavedFile | null> {
  const wanted = (type: string) => kind === "font" || IMAGE_TYPE.test(plainType(type));
  const accept = kind === "font" ? "font/woff2,font/woff,*/*;q=0.5" : "image/*";
  return download(address, { accept, wanted, maxBytes: MAX_FILE_BYTES, signal, trustedHost }, fetchImpl).then(
    ({ type, bytes }) => bytes && asFile(kind, type, bytes),
    () => null,
  );
}

/** A picture of the page, downloaded once however often it is asked for. */
export function pagePicture(files: PageFiles, address: string, signal: AbortSignal, fetchImpl?: Fetch, trustedHost?: string): Promise<SavedFile | null> {
  const known = files.get(address);
  if (known) return known;
  const file = downloadFile(address, "image", signal, fetchImpl, trustedHost);
  files.set(address, file);
  return file;
}

interface ReadSheet {
  pieces: CssPiece[];
  characters: number;
}

/** Downloads style sheets and the ones they import, and reads each once, up to a number and a size for the whole page. */
class SheetLoader {
  private readonly known = new Map<string, Promise<ReadSheet | null>>();
  private readonly signal: AbortSignal;
  private readonly clock: WorkClock;
  private readonly fetchImpl: Fetch | undefined;
  private used = 0;
  private charactersLeft = MAX_CSS_CHARACTERS;
  private piecesLeft = MAX_CSS_PIECES;

  constructor(signal: AbortSignal, clock: WorkClock, fetchImpl: Fetch | undefined) {
    this.signal = signal;
    this.clock = clock;
    this.fetchImpl = fetchImpl;
  }

  /** The sheet at an address, with those it imports in their place; nothing when there is no room for it. */
  async load(address: string, depth = 0): Promise<CssPiece[]> {
    this.used++;
    if (this.used > MAX_SHEETS || depth > MAX_IMPORT_DEPTH) return [];
    if (!this.known.has(address)) this.known.set(address, this.download(address));
    const sheet = await this.known.get(address)!;
    return sheet ? this.write(sheet, depth) : [];
  }

  /** The styles in the page itself. */
  async own(css: string, base: string): Promise<CssPiece[]> {
    const sheet = this.read(css, base);
    return sheet ? this.write(sheet, 0) : [];
  }

  /** Null when it is too much for what is left. What is read and not used counts too. */
  private read(css: string, base: string): ReadSheet | null {
    if (css.length > this.charactersLeft || this.piecesLeft <= 0) return null;
    try {
      const pieces = this.clock.during(() => readCss(css, base, { withoutParts: true, check: this.clock.check }));
      if (pieces.length <= this.piecesLeft) return { pieces, characters: css.length };
    } catch (err) {
      if (!(err instanceof CssTooTangled)) throw err;
    }
    this.charactersLeft -= css.length;
    return null;
  }

  private async write(sheet: ReadSheet, depth: number): Promise<CssPiece[]> {
    if (sheet.characters > this.charactersLeft || sheet.pieces.length > this.piecesLeft) return [];
    this.charactersLeft -= sheet.characters;
    this.piecesLeft -= sheet.pieces.length;
    const written: CssPiece[] = [];
    for (const piece of sheet.pieces) {
      if (typeof piece === "string" || "file" in piece) written.push(piece);
      else for (const imported of await this.imported(piece, depth)) written.push(imported);
    }
    return written;
  }

  private async imported(use: SheetUse, depth: number): Promise<CssPiece[]> {
    const pieces = await this.load(use.sheet, depth + 1);
    return [use.within.map((rule) => `${rule}{`).join(""), ...pieces, "}".repeat(use.within.length)];
  }

  private async download(address: string): Promise<ReadSheet | null> {
    const wanted = (type: string) => !type || /css|text\/plain/.test(type);
    const options = { accept: "text/css", wanted, maxBytes: MAX_SHEET_BYTES, signal: this.signal };
    // The page does without a sheet that can't be had.
    const sheet = await download(address, options, this.fetchImpl).catch(() => null);
    return sheet?.bytes ? this.read(new TextDecoder(charsetOf(sheet.type)).decode(sheet.bytes), sheet.url) : null;
  }
}

function charsetOf(type: string): string {
  const named = /charset\s*=\s*["']?([\w-]+)/.exec(type)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(named).encoding;
  } catch {
    return "utf-8";
  }
}

const isFileUse = (piece: CssPiece): piece is FileUse => typeof piece === "object" && "file" in piece;
const keyOf = (use: FileUse) => `${use.kind} ${use.file}`;

/** The files a page uses, the most needed first: its pictures, its fonts, the pictures in its styles. */
function byNeed(uses: FileUse[]): FileUse[] {
  const named = uses.filter((u) => u.file);
  const pictures = named.filter((u) => u.as === "src");
  const fonts = named.filter((u) => u.kind === "font");
  return [...pictures, ...fonts, ...named.filter((u) => u.as === "css" && u.kind === "image")];
}

/** Gets the files, a few at a time, until there are enough of them or time is up. */
async function getFiles(uses: FileUse[], files: PageFiles, signal: AbortSignal, fetchImpl: Fetch | undefined): Promise<Map<string, SavedFile>> {
  const saved = new Map<string, SavedFile>();
  const wanted = new Map(uses.map((use) => [keyOf(use), use]));
  const remote = [...wanted.values()].filter((use) => !use.file.startsWith("data:")).slice(0, MAX_FILES);
  for (const [key, use] of wanted) {
    const file = /^data:/i.test(use.file) ? dataUrlFile(use.file, use.kind) : null;
    if (file) saved.set(key, file);
  }
  let total = 0;
  const work = async () => {
    for (let use = remote.shift(); use && total < MAX_ORIGINAL_BYTES && !signal.aborted; use = remote.shift()) {
      const file = await (use.kind === "font" ? downloadFile(use.file, "font", signal, fetchImpl) : pagePicture(files, use.file, signal, fetchImpl));
      if (!file) continue;
      saved.set(keyOf(use), file);
      total += file.data.length;
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, work));
  return saved;
}

// --- Put together ---

/** Before the page's own styles, which win: its links look like links, though they have no address. */
const FIRST_STYLE = `:where([${LINK_ATTRIBUTE}]){color:LinkText;text-decoration:underline;cursor:pointer}`;
/** After them: some pages stay blank until a script shows them. */
const LAST_STYLE = "html,body{opacity:1!important;visibility:visible!important}";

const textBytes = (pieces: CssPiece[]) => pieces.reduce((n, p) => n + (typeof p === "string" ? Buffer.byteLength(p) : NO_FILE.length), 0);

/** The page with its files in their places, as many as there is room for; null when it is too large without any. */
function assemble(pieces: CssPiece[], uses: FileUse[], saved: Map<string, SavedFile>): string | null {
  let room = MAX_ORIGINAL_BYTES - textBytes(pieces);
  if (room < 0) return null;
  let partsLeft = MAX_PICTURE_PARTS;
  const urls = new Map<SavedFile, { url: string; parts: number }>();
  const written = new Map<FileUse, string>();
  for (const use of uses) {
    const file = saved.get(keyOf(use));
    if (!file) continue;
    const isSvg = file.type === SVG_TYPE;
    // Written out once: a small picture can be used a hundred thousand times.
    const known = urls.get(file) ?? { url: `data:${file.type};base64,${Buffer.from(file.data).toString("base64")}`, parts: isSvg ? filePartsByReference(file.data) : 0 };
    urls.set(file, known);
    const url = `${known.url}${isSvg ? use.part : ""}`;
    const text = use.as === "src" ? ` src="${url}"` : `url(${url})`;
    if (text.length > room || known.parts > partsLeft) continue;
    room -= text.length;
    partsLeft -= known.parts;
    written.set(use, text);
  }
  return pieces.map((piece) => (isFileUse(piece) ? (written.get(piece) ?? (piece.as === "src" ? "" : NO_FILE)) : String(piece))).join("");
}

/** The page's own markup, written anew. Without the SVG parts it draws again by reference, when those are too many. */
function rebuild(html: string, pageUrl: string, clock: WorkClock): { base: string; rebuilt: Rebuilt } {
  const { document } = parseHTML(html);
  const base = baseOf(document, pageUrl);
  const write = (references: boolean) => {
    const writer = new PageWriter(base, pageUrl, clock, references);
    writer.write(document as unknown as PageNode);
    return writer.rebuilt;
  };
  const rebuilt = write(true);
  const body = rebuilt.body.map((piece) => (typeof piece === "string" ? piece : "")).join("");
  return { base, rebuilt: inlinePartsByReference(body) <= MAX_PARTS_BY_REFERENCE ? rebuilt : write(false) };
}

/**
 * The page as it looked, as one document that asks for nothing: without `</body>`, so that the gateway can put its
 * script last. Null when it can't be made: the reader's copy is saved all the same.
 */
export async function makeOriginal(html: string, pageUrl: string, fetchImpl?: Fetch, files: PageFiles = new Map()): Promise<string | null> {
  const signal = AbortSignal.timeout(EXTRAS_DEADLINE_MS);
  const clock = new WorkClock();
  try {
    const { base, rebuilt } = clock.during(() => rebuild(html, pageUrl, clock));
    const { htmlAttributes, bodyAttributes, title, body, sheets } = rebuilt;

    const loader = new SheetLoader(signal, clock, fetchImpl);
    const styles = await Promise.all(sheets.map((sheet) => ("css" in sheet ? loader.own(sheet.css, base) : loader.load(sheet.address))));
    const pieces: CssPiece[] = ["<!doctype html><html", ...htmlAttributes, `><head><title>${escapeHtml(title.trim())}</title><style>${FIRST_STYLE}</style>`];
    const add = (more: CssPiece[]) => more.forEach((piece) => pieces.push(piece));
    styles.forEach((style, i) => {
      const media = sheets[i]!.media;
      add([media ? `<style media="${escapeHtml(media)}">` : "<style>"]);
      add(style);
      add(["</style>"]);
    });
    add([`<style>${LAST_STYLE}</style></head><body`, ...bodyAttributes, ">"]);
    add(body);

    const uses = byNeed(pieces.filter(isFileUse));
    const saved = await getFiles(uses, files, signal, fetchImpl);
    return clock.during(() => assemble(pieces, uses, saved));
  } catch (err) {
    console.error("[gateway] a page's original couldn't be saved:", err);
    return null;
  }
}
