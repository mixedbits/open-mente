import { backgroundOf, contrast, declarations, MAX_DECLARATIONS, over, PageRules, parseColor, type Ancestors, type Rgba, type Style } from "./page-styles.ts";

/**
 * What a web page holds but doesn't show its reader (OV1, D135; PI1, D149). Such text can be written for the tutor and
 * not for the learner, so the common ways of hiding it in a page's own markup and `<style>` are left out of the saved
 * copy, and what was left out is kept apart for the learner to read, never for the tutor. The page isn't drawn: what
 * can be seen is worked out as a browser would, from the styles that can be read. A part's box (not drawn, clipped,
 * off the page) hides all in it; what text inherits (its size, colour, opacity, visibility) is judged for each piece of
 * text, from the nearest element that set it, so a part inside that sets a readable value of its own is seen. It is a
 * filter, not a wall: a linked style sheet can hide text too, and then the reader shows it, as it shows all the tutor
 * is given.
 */

interface PageNode {
  nodeType: number;
  nodeValue?: string | null;
  parentNode?: PageNode | null;
  childNodes: ArrayLike<PageNode>;
  remove?(): void;
}
interface PageElement extends PageNode {
  tagName: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): PageElement | null;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
  closest?(selector: string): PageElement | null;
  remove(): void;
}
/** What is used of a parsed page. */
export interface Page {
  body: PageElement | null;
  querySelector(selector: string): PageElement | null;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
}

/** Elements a browser draws nothing of (or not until a script asks). */
const NEVER_DRAWN = new Set("dialog datalist rp noembed noframes mphantom template".split(" "));
/** Elements whose text isn't the page's. */
const NOT_TEXT = new Set("script style noscript template".split(" "));
/** Elements that start a block of text: screen-reader labels are measured together within one. */
const BLOCKS = new Set("body p div section article main aside header footer ul ol li table tr td th dl dt dd details summary figure figcaption blockquote h1 h2 h3 h4 h5 h6 pre".split(" "));

/** Text this small (in pixels) can't be read. */
const TINY = 4;
/** Moved this far up or to the left, or (as a page can be wide) this far the other way, text is off any page. */
const AWAY = 900;
const FAR_AWAY = 3000;
/** Text and its background this close (WCAG's contrast ratio, from 1 to 21) can't be told apart. */
const FAINT = 1.2;
/** This little opacity, or alpha, isn't seen. */
const UNSEEN_OPACITY = 0.05;
/**
 * Text a screen reader is given and the eye isn't (an icon's name, "opens in a new tab", a check mark's "Yes") stays
 * when it is a label this short, all of it in one block: past it, it is a passage, and is left out.
 */
const LABEL_WORDS = 4;
const LABEL_CHARACTERS = 40;
/** A picture at least this big (in pixels, by its own size) is a real one: a part holding it may be waiting to fade in. */
const REAL_PICTURE = 48;
/** A page showing less text than this outside what it fades in is a page waiting for its scripts to show it. */
const WAITING_PAGE_SHOWS = 500;
/** What is kept of each passage left out, and how many are kept. */
export const MAX_PASSAGE = 1000;
export const MAX_PASSAGES = 500;

/** Class names the usual style sheets give text meant for screen readers only. */
const SCREEN_READER_ONLY = /^(sr-only|visually-hidden|visuallyhidden|screen-reader-text|screen-reader-only|screenreader-only|assistive-text|a11y-hidden|u-visually-hidden|hidden-visually|element-invisible|offscreen)$/;

const UNIT: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, em: 16, rem: 16, ex: 8, ch: 8, vw: 12, vh: 8, vmin: 8, vmax: 12, cm: 37.8, mm: 3.78, q: 0.945, in: 96, "%": 0.16 };

/** A length in about pixels; null when it isn't one, or can't be told here. (A percentage is of the text's size.) */
function pixels(value: string | undefined): number | null {
  const m = /^(-?\d{0,9}\.?\d{0,9})(px|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|q|in|%|)$/.exec((value ?? "").trim());
  return m?.[1] ? Number(m[1]) * UNIT[m[2]!]! : null;
}

const isOff = (at: number | null) => at !== null && (at < -AWAY || at > FAR_AWAY);

/** The arguments of the first call of one of these functions in a value: `translate(-9999px, 0)` → ["-9999px", "0"]. */
function callArguments(value: string | undefined, names: string): string[][] {
  const calls: string[][] = [];
  for (const m of (value ?? "").matchAll(new RegExp(`\\b(?:${names})\\(([^()]{0,80})\\)`, "g"))) calls.push(m[1]!.split(/[\s,]+/).filter(Boolean));
  return calls;
}

const SIDES = ["left", "right", "top", "bottom", "inset-inline-start", "inset-inline-end", "inset-block-start", "inset-block-end", "margin-left", "margin-top", "margin-inline-start", "margin-block-start", "text-indent"];

/** Moved off the page. */
function isMovedAway(style: Style): boolean {
  if (SIDES.some((side) => isOff(pixels(style.get(side))))) return true;
  const shifts = [...(style.get("inset") ?? "").split(/\s+/), ...(style.get("translate") ?? "").split(/\s+/), ...callArguments(style.get("transform"), "translate|translatex|translatey|translate3d").flat()];
  return shifts.some((shift) => isOff(pixels(shift)));
}

/** Shrunk to nothing: `scale(0)`, `scale: 0`. */
function isScaledAway(style: Style): boolean {
  const factors = [...(style.get("scale") ?? "").split(/\s+/).filter(Boolean), ...callArguments(style.get("transform"), "scale|scalex|scaley|scale3d").flat()];
  return factors.some((factor) => {
    const n = Number.parseFloat(factor) / (factor.endsWith("%") ? 100 : 1);
    return Number.isFinite(n) && Math.abs(n) < 0.01;
  });
}

const clipsOverflow = (style: Style) => ["overflow", "overflow-x", "overflow-y"].some((p) => /hidden|clip/.test(style.get(p) ?? ""));

/** Cut away to nothing, or in a box of a pixel or so: how text for screen readers only is usually set apart. */
function isClippedAway(style: Style): boolean {
  if (/^rect\((0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)\)$/.test(style.get("clip") ?? "")) return true;
  if (/^(inset\((50|100)%|circle\(0)/.test(style.get("clip-path") ?? "")) return true;
  const [width, height] = [pixels(style.get("width")), pixels(style.get("height"))];
  return clipsOverflow(style) && width !== null && width < TINY && height !== null && height < TINY;
}

/** Folded to no height, its overflow cut: an accordion's closed panel, unless something opens it. */
function isFoldedShut(style: Style): boolean {
  const heights = [pixels(style.get("height")), pixels(style.get("max-height"))];
  return clipsOverflow(style) && heights.some((h) => h !== null && h <= 1);
}

const hasScreenReaderClass = (el: PageElement) => (el.getAttribute("class") ?? "").split(/\s+/).some((name) => SCREEN_READER_ONLY.test(name));

/** Hidden from screen readers, or inert. (Wikipedia's picture of a formula, beside its MathML, is kept.) */
const isAriaHidden = (el: PageElement) => (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert")) && !/fallback-image/.test(el.getAttribute("class") ?? "");

/** Plain text: spaces made one, the characters that show nothing taken out. */
const plain = (text: string) => withoutInvisible(text).replace(/\s+/g, " ").trim();

/** Whether a text is short enough to be a label. */
function isLabel(text: string): boolean {
  const words = plain(text);
  return words.length <= LABEL_CHARACTERS && words.split(" ").length <= LABEL_WORDS;
}

/**
 * How text is hidden:
 * - "gone": not drawn at all, see-through or too small to read;
 * - "fade": faded out or made invisible, as a page does before its scripts show it;
 * - "aria": hidden from screen readers, or inert;
 * - "label": set apart for screen readers only (off the page, clipped away, a screen-reader class);
 * - "faint": the same colour as its background.
 */
type Hiding = "gone" | "fade" | "aria" | "label" | "faint";

/** How an element's box hides all in it, if it does. Its text's inherited looks are judged apart (`TextLooks`). */
function boxHiding(el: PageElement, style: Style, openable: boolean): Hiding | null {
  const tag = el.tagName.toLowerCase();
  if (NEVER_DRAWN.has(tag)) return el.hasAttribute("open") ? null : "gone";
  if (el.hasAttribute("popover")) return "gone";
  if (el.hasAttribute("hidden") && !openable) return "gone";
  // A style too long to read can't be told: it is taken to hide.
  if ((el.getAttribute("style") ?? "").length > MAX_DECLARATIONS) return "gone";
  if (tag === "img") return null;
  if (isAriaHidden(el)) return "aria";
  if (style.get("display") === "none" && !openable) return "gone";
  if (style.get("content-visibility") === "hidden" || isScaledAway(style)) return "gone";
  if (isFoldedShut(style) && !openable) return "gone";
  if (isMovedAway(style) || isClippedAway(style) || hasScreenReaderClass(el)) return "label";
  return null;
}

/** What text inherits where an element is: null where it can't be told here. */
interface TextLooks {
  ink: Rgba | null;
  paper: Rgba | "picture" | null;
  /** A part around it fills its letters with its background (a heading painted with a gradient): see-through letters show. */
  fillShows: boolean;
  /** The size of its letters, in pixels. */
  size: number | null;
  opacity: number;
  visible: boolean;
}

/** How the text where an element is is hidden, and the element that hid it so (whose style says it). */
interface TextHiding {
  hiding: Hiding;
  from: PageElement;
  bySheet: boolean;
}

const SIZE_WORDS: Record<string, number> = { "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32, "xxx-large": 48 };
const RELATIVE_UNIT: Record<string, number> = { em: 1, "%": 0.01, ex: 0.5, ch: 0.5 };

/** A font size, in pixels, from what it is relative to; undefined when the value isn't a size; null when it can't be told. */
function sizeFrom(value: string, parent: number | null): number | null | undefined {
  if (value === "inherit") return parent;
  if (SIZE_WORDS[value] !== undefined) return SIZE_WORDS[value];
  if (value === "smaller" || value === "larger") return parent === null ? null : parent * (value === "smaller" ? 0.83 : 1.2);
  const m = /^(\d{0,9}\.?\d{0,9})(px|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|q|in|%)?$/.exec(value);
  if (!m?.[1]) return undefined;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  // A number without a unit is a size only when it is nought (a weight, 700, isn't one).
  if (!unit) return n === 0 ? 0 : undefined;
  if (RELATIVE_UNIT[unit] !== undefined) return parent === null ? null : n * RELATIVE_UNIT[unit]! * parent;
  return n * UNIT[unit]!;
}

/** The font size a style gives, from `font-size` or the `font` shorthand; undefined when it gives none. */
function fontSizeOf(style: Style, parent: number | null): number | null | undefined {
  const size = style.get("font-size");
  if (size !== undefined) return sizeFrom(size, parent) ?? null;
  for (const word of (style.get("font") ?? "").split(/\s+/)) {
    const found = sizeFrom(word.split("/")[0]!, parent);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Whether a style says its part is about to fade in or move in: what is faded out then is waiting to be shown. */
function isFadingIn(style: Style): boolean {
  const moving = ["transition", "animation"].some((p) => !/^(none|0s?|all 0s?)?$/.test(style.get(p) ?? ""));
  const transformed = !/^(none)?$/.test(style.get("transform") ?? "");
  return moving || transformed || /opacity|transform/.test(style.get("will-change") ?? "");
}

/** Whether a part holds a picture of a real size, given by its own attributes or style. */
function holdsRealPicture(el: PageElement): boolean {
  for (const img of Array.from(el.querySelectorAll("img, video"))) {
    const style = declarations(img.getAttribute("style") ?? "");
    const width = pixels(style.get("width")) ?? Number(img.getAttribute("width") ?? 0);
    const height = pixels(style.get("height")) ?? Number(img.getAttribute("height") ?? 0);
    if (width >= REAL_PICTURE && height >= REAL_PICTURE) return true;
  }
  return false;
}

/** How opaque a style makes its part: `opacity` and `filter: opacity()`, together. */
function opacityOf(style: Style): number {
  const own = style.get("opacity");
  const filter = /opacity\(\s*([\d.]+%?)\s*\)/.exec(style.get("filter") ?? "")?.[1];
  let opacity = 1;
  for (const value of [own, filter]) {
    if (value === undefined) continue;
    const n = Number.parseFloat(value) / (value.endsWith("%") ? 100 : 1);
    if (Number.isFinite(n)) opacity *= Math.max(0, Math.min(1, n));
  }
  return opacity;
}

/** The ink a style gives: its own colour, the one around it when it says so, null when it names one this can't read. */
function inkOf(style: Style, around: Rgba | null): Rgba | null {
  const value = style.get("-webkit-text-fill-color") ?? style.get("color");
  if (value === undefined || /^(inherit|currentcolor|unset|revert)$/.test(value)) return around;
  return parseColor(value);
}

/** The background an element's text is on: its own laid over what is behind it. */
function paperOf(style: Style, behind: TextLooks["paper"]): TextLooks["paper"] {
  const own = backgroundOf(style);
  if (own === null) return behind;
  if (own === "unknown") return null;
  if (own === "picture" || own.a >= 1) return own;
  if (own.a === 0) return behind;
  if (behind === null || behind === "picture") return null;
  return over(own, behind);
}

/** What text inherits inside an element. */
function looksIn(el: PageElement, style: Style, around: TextLooks, openable: boolean): TextLooks {
  const clipsToText = /text/.test(style.get("background-clip") ?? style.get("-webkit-background-clip") ?? "");
  const size = fontSizeOf(style, around.size);
  const opacity = opacityOf(style);
  // (Only a part that fades is looked through for pictures.)
  const fadesIn = opacity < 1 && (isFadingIn(style) || holdsRealPicture(el));
  const visibility = style.get("visibility");
  let visible = around.visible;
  if (visibility === "visible" || openable) visible = true;
  else if (visibility === "hidden" || visibility === "collapse") visible = false;
  return {
    ink: inkOf(style, around.ink),
    paper: paperOf(style, around.paper),
    fillShows: around.fillShows || clipsToText,
    size: size === undefined ? around.size : size,
    opacity: fadesIn ? around.opacity : around.opacity * opacity,
    visible,
  };
}

/** How text with these looks is hidden, if it is. */
function textHidingOf(looks: TextLooks): Hiding | null {
  if (!looks.visible || looks.opacity <= UNSEEN_OPACITY) return "fade";
  if (looks.size !== null && looks.size < TINY) return "gone";
  const { ink, paper } = looks;
  if (!ink || looks.fillShows) return null;
  if (ink.a <= UNSEEN_OPACITY) return "gone";
  if (!paper || paper === "picture") return null;
  return contrast(over(ink, paper), paper) < FAINT ? "faint" : null;
}

/** The properties of an element's style that hide its text so. */
const SAYS: Record<Hiding, RegExp> = {
  fade: /^(opacity|filter|visibility)$/,
  gone: /^(font|font-size|color|-webkit-text-fill-color)$/,
  faint: /^(color|-webkit-text-fill-color|background(-color|-image)?)$/,
  aria: /^$/,
  label: /^$/,
};

/** Whether only the page's `<style>`, not the element's own style, says what hides its text. */
const saidBySheet = (own: Style, hiding: Hiding) => ![...own.keys()].some((property) => SAYS[hiding].test(property));

/** A part found hidden, and what is known of it. */
interface HiddenPart {
  el: PageElement;
  hiding: Hiding;
  /** Hidden only by a rule of the page's `<style>`, not by its own markup. */
  bySheet: boolean;
  /** Its box hides all in it, so it is taken out whole; else its pieces of text are. */
  whole: boolean;
  /** Its pieces of text, in order. */
  nodes: PageNode[];
  text: string[];
  /** The block it is in (screen-reader labels are measured together within one). */
  block: PageElement | null;
}

const textOf = (part: HiddenPart) => plain(part.text.join(""));

/** Whether a hidden part is how a page hides itself until its scripts run. */
const isWaiting = (part: HiddenPart) => part.hiding === "fade" || part.bySheet;

/** Whether a formula, drawn beside its MathML, is all a part hidden from screen readers is: not counted as a passage left out. */
const isDrawnFormula = (part: HiddenPart) => part.hiding === "aria" && !!(part.el.parentNode as PageElement | null)?.querySelector?.("math");

/** A part closed until the reader opens it, opened for the copy, so the article reader keeps it. */
function openUp(el: PageElement): void {
  el.removeAttribute("hidden");
  const style = declarations(el.getAttribute("style") ?? "");
  if (style.get("display") !== "none" && style.get("visibility") !== "hidden") return;
  style.delete("display");
  style.delete("visibility");
  el.setAttribute("style", [...style].map(([property, value]) => `${property}: ${value}`).join("; "));
}

const isElement = (node: PageNode): node is PageElement => node.nodeType === 1;

/** Whether an element, or one around it, is one of these. */
function isWithin(el: PageNode | null | undefined, set: ReadonlySet<PageNode>): boolean {
  for (let at = el; at; at = at.parentNode) if (set.has(at)) return true;
  return false;
}

/** Whether an element is inside the one with this id. */
function isInsideId(el: PageElement, id: string): boolean {
  for (let at = el.parentNode as PageElement | null | undefined; at && isElement(at); at = at.parentNode as PageElement | null | undefined) {
    if (at.getAttribute("id") === id) return true;
  }
  return false;
}

/** What opens a part: a tab, a button, a link or a summary. */
function isOpener(el: PageElement): boolean {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role");
  return tag === "button" || tag === "a" || tag === "summary" || role === "tab" || role === "button";
}

/** A link to a place on the page opens it only when it says so (a contents' or a footnote's link doesn't). */
const saysItOpens = (el: PageElement) => el.hasAttribute("aria-expanded") || el.hasAttribute("data-toggle") || el.hasAttribute("data-bs-toggle") || ["tab", "button"].includes(el.getAttribute("role") ?? "");

/** The ids a shown tab, button or link opens, and the shown tab lists. */
function openersOf(page: Page, hidden: ReadonlySet<PageNode>): { ids: Set<string>; tablists: Set<PageElement> } {
  const ids = new Set<string>();
  for (const el of Array.from(page.querySelectorAll("[aria-controls], [data-target], [data-bs-target], a[href^='#']"))) {
    if (!isOpener(el) || isWithin(el, hidden)) continue;
    const named = (el.getAttribute("aria-controls") ?? "").split(/\s+/);
    for (const name of ["data-target", "data-bs-target", "href"]) {
      const target = el.getAttribute(name);
      if (name === "href" && !saysItOpens(el)) continue;
      if (target?.startsWith("#")) named.push(target.slice(1));
    }
    for (const id of named) if (id && !isInsideId(el, id)) ids.add(id);
  }
  const tablists = new Set(Array.from(page.querySelectorAll("[role=tablist]")).filter((el) => !isWithin(el, hidden)));
  return { ids, tablists };
}

/** Whether a tab's panel has its tabs beside it (in its parent, or its parent's parent). */
function hasTabs(el: PageElement, tablists: ReadonlySet<PageElement>): boolean {
  const parent = el.parentNode;
  const grandparent = parent?.parentNode;
  for (const around of [parent, grandparent]) {
    if (around && Array.from(around.childNodes).some((child) => tablists.has(child as PageElement))) return true;
  }
  return false;
}

interface Openers {
  ids: ReadonlySet<string>;
  tablists: ReadonlySet<PageElement>;
}

/** Something the reader can open (a tab's panel beside its tabs, a part a shown control opens), or a browser's search finds. */
function isOpenable(el: PageElement, openers: Openers | null): boolean {
  if (el.getAttribute("hidden") === "until-found") return true;
  if (!openers) return false;
  const id = el.getAttribute("id");
  if (id !== null && openers.ids.has(id)) return true;
  return el.getAttribute("role") === "tabpanel" && hasTabs(el, openers.tablists);
}

/** The page's `<style>` elements read here: not those in `<noscript>` or a template, nor those for print and the like. */
function pageSheets(page: Page): { sheets: string[]; unread: boolean } {
  const sheets: string[] = [];
  let unread = false;
  for (const el of Array.from(page.querySelectorAll("style"))) {
    if (el.closest?.("noscript, template")) continue;
    const media = (el.getAttribute("media") ?? "").trim().toLowerCase();
    if (media === "" || media === "all" || media === "screen") sheets.push(el.textContent ?? "");
    else unread = true;
  }
  return { sheets, unread };
}

/**
 * The looks text starts with: black on white, 16 pixels, when the page's own markup holds all its styles and its
 * `<style>` sets no colour in a rule not read here; its colours unknown when a style sheet it links to can set them.
 * Then as its `html` element's style says.
 */
function startingLooks(page: Page, rules: PageRules): TextLooks {
  const linked = page.querySelector('link[rel~="stylesheet"]') !== null;
  const known = !linked && rules.coloursKnown;
  const start: TextLooks = { ink: known ? { r: 0, g: 0, b: 0, a: 1 } : null, paper: known ? { r: 255, g: 255, b: 255, a: 1 } : null, fillShows: false, size: 16, opacity: 1, visible: true };
  const html = page.querySelector("html");
  if (!html) return start;
  const looks = looksIn(html, styleWith(rules, html, null), start, false);
  // The page's own fading and hiding are judged on its body's parts, not on all of it.
  return { ...looks, opacity: 1, visible: true };
}

/** An element's style: the page's rules for it, then its own. */
function styleWith(rules: PageRules, el: PageElement, ancestors: Ancestors | null): Style {
  const own = declarations(el.getAttribute("style") ?? "");
  return rules.size ? new Map([...rules.styleOf(el, ancestors), ...own]) : own;
}

/** What a look through the page found. */
interface Scan {
  parts: HiddenPart[];
  /** How much text is seen. */
  shown: number;
  /** The parts that can be opened, to be opened for the copy. */
  openable: PageElement[];
}

interface Visit {
  node: PageNode;
  /** The part whose box hides it, or the screen-reader label it is in. */
  part: HiddenPart | null;
  looks: TextLooks;
  /** How its text is hidden by what it inherits. */
  textHiding: TextHiding | null;
  ancestors: Ancestors | null;
  block: PageElement | null;
  inMath: boolean;
}

/** Looks through a page, without changing it, for what it hides. `openers`: what can be opened (none, the first time). */
function scan(page: Page, rules: PageRules, openers: Openers | null): Scan {
  const parts: HiddenPart[] = [];
  const textParts = new Map<PageElement, HiddenPart>();
  const openable: PageElement[] = [];
  let shown = 0;
  const body = page.body;
  // Every node once, in order, without recursion: a page can be nested as deep as it likes.
  const todo: Visit[] = body ? [{ node: body, part: null, looks: startingLooks(page, rules), textHiding: null, ancestors: null, block: body, inMath: false }] : [];
  for (let visit = todo.pop(); visit; visit = todo.pop()) {
    const { node } = visit;
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? "";
      let part = visit.part;
      // In a screen-reader label, a formula's text is checked on its own.
      if (part?.hiding === "label" && visit.inMath) part = null;
      if (!part && visit.textHiding) part = textPartFor(visit.textHiding, visit.block, textParts, parts);
      if (part) {
        part.nodes.push(node);
        part.text.push(text);
      } else shown += text.trim().length;
      continue;
    }
    if (!isElement(node)) continue;
    const next = visitInside(node, visit, rules, openers, body, parts, openable);
    if (NOT_TEXT.has(node.tagName.toLowerCase())) continue;
    const children = Array.from(node.childNodes);
    for (let i = children.length - 1; i >= 0; i--) todo.push({ ...next, node: children[i]! });
  }
  return { parts, shown, openable };
}

/** The part for text hidden by what it inherits, one for each element that hid it. */
function textPartFor(hiding: TextHiding, block: PageElement | null, textParts: Map<PageElement, HiddenPart>, parts: HiddenPart[]): HiddenPart {
  const found = textParts.get(hiding.from);
  if (found) return found;
  const part: HiddenPart = { el: hiding.from, hiding: hiding.hiding, bySheet: hiding.bySheet, whole: false, nodes: [], text: [], block };
  textParts.set(hiding.from, part);
  parts.push(part);
  return part;
}

/** What is known inside an element: whether its box hides it, and what its text inherits. */
function visitInside(el: PageElement, visit: Visit, rules: PageRules, openers: Openers | null, body: PageElement | null, parts: HiddenPart[], openable: PageElement[]): Omit<Visit, "node"> {
  const tag = el.tagName.toLowerCase();
  const inside = { ...visit, ancestors: { el, up: visit.ancestors }, block: BLOCKS.has(tag) ? el : visit.block, inMath: visit.inMath || tag === "math" };
  if (visit.part?.whole) return inside;
  const own = declarations(el.getAttribute("style") ?? "");
  const style = rules.size ? new Map([...rules.styleOf(el, visit.ancestors), ...own]) : own;
  const opens = isOpenable(el, openers);
  if (opens) openable.push(el);
  // The page's body is never hidden as a whole: a page that hides itself does so until its scripts have run.
  const isBody = el === body;
  const box = isBody || visit.part ? null : boxHiding(el, style, opens);
  if (box) {
    const bySheet = boxHiding(el, own, opens) === null;
    const part: HiddenPart = { el, hiding: box, bySheet, whole: box !== "label", nodes: [], text: [], block: inside.block };
    parts.push(part);
    return { ...inside, part };
  }
  const looks = looksIn(el, style, visit.looks, opens);
  if (isBody) Object.assign(looks, { opacity: 1, visible: true });
  const hiding = textHidingOf(looks);
  let textHiding: TextHiding | null = null;
  if (hiding && visit.textHiding?.hiding === hiding) textHiding = visit.textHiding;
  else if (hiding) textHiding = { hiding, from: el, bySheet: saidBySheet(own, hiding) };
  return { ...inside, looks, textHiding };
}

/** Screen-reader labels that stay: all of those in a block, taken together, are a label. */
function keptLabels(parts: HiddenPart[]): Set<HiddenPart> {
  const byBlock = new Map<PageElement | null, HiddenPart[]>();
  for (const part of parts) {
    if (part.hiding !== "label") continue;
    byBlock.set(part.block, [...(byBlock.get(part.block) ?? []), part]);
  }
  const kept = new Set<HiddenPart>();
  for (const labels of byBlock.values()) {
    if (isLabel(labels.map(textOf).join(" "))) for (const label of labels) kept.add(label);
  }
  return kept;
}

/**
 * The one part a page fades in when it is waiting for its scripts to show it: when it shows almost nothing else, the
 * biggest part it fades out (or hides by its `<style>`) holding more than it shows. Null for any other page.
 */
function waitingPart(parts: HiddenPart[], shown: number): HiddenPart | null {
  if (shown >= WAITING_PAGE_SHOWS) return null;
  let biggest: HiddenPart | null = null;
  for (const part of parts) if (isWaiting(part) && textOf(part).length > (biggest ? textOf(biggest).length : 0)) biggest = part;
  return biggest && textOf(biggest).length > shown ? biggest : null;
}

/** Takes a hidden part out of the page: whole, or its pieces of text. */
function takeOut(part: HiddenPart): void {
  if (part.whole) part.el.remove();
  else for (const node of part.nodes) node.remove?.();
}

/**
 * Takes what is hidden out of a page, before its article is read, and gives back what was taken out, as plain text, a
 * passage for each part (a short decoration hidden from screen readers, and a formula's drawing, aren't counted). A
 * page that shows almost nothing until its scripts have run keeps the one part it is waiting to show.
 */
export function removeHidden(page: Page): string[] {
  const { sheets, unread } = pageSheets(page);
  const rules = new PageRules(sheets, unread);
  // First without anything opened, to know which tabs, buttons and links are themselves seen.
  const first = scan(page, rules, null);
  const hidden = new Set<PageNode>(first.parts.filter((p) => p.whole || p.hiding === "label").map((p) => p.el));
  const { parts, shown, openable } = scan(page, rules, openersOf(page, hidden));
  const labels = keptLabels(parts);
  const waiting = waitingPart(parts, shown);
  const passages: string[] = [];
  for (const part of parts) {
    if (part === waiting || labels.has(part)) continue;
    takeOut(part);
    const text = textOf(part);
    const counted = text && !isDrawnFormula(part) && !(part.hiding === "aria" && isLabel(text));
    if (counted && passages.length < MAX_PASSAGES) passages.push(text.slice(0, MAX_PASSAGE));
  }
  for (const el of openable) openUp(el);
  return passages;
}

/**
 * Characters that show nothing: zero-width ones, those that turn the direction of the text around them, blank fillers
 * (Hangul's, Braille's, Khmer's silent vowels), Mongolian's selectors, interlinear annotation marks, and the "tag" and
 * extra variation characters, in which a whole message can be spelled out unseen.
 */
const INVISIBLE = /[\u00AD\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B\u202A-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E01EF}]/gu;

/** Marks that pick a form of the character before them. Only those for an emoji or a plain sign stay, one at a time: the others can spell too. */
const VARIATIONS = /[\uFE00-\uFE0D]|(?<=[\uFE0E\uFE0F])[\uFE0E\uFE0F]/g;

/** The two joiners and the two direction marks: each is kept, alone, only where its writing needs it. */
const JOINERS_AND_MARKS = /[\u200C-\u200F]/g;
const IS_JOINER_OR_MARK = /^[\u200C-\u200F]$/;
/** Scripts that join, or don't, their letters as the joiners say: Arabic and Persian, Syriac, the Indic scripts and their like. */
const JOINED = new RegExp(
  `^[${["Arabic", "Syriac", "Nko", "Mongolian", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Khmer", "Myanmar", "Tibetan"].map((s) => `\\p{Script=${s}}`).join("")}\\p{M}]$`,
  "u",
);
/** The end of an emoji a joiner joins to the next (its colour or skin tone too). */
const EMOJI_END = /^[\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}]$/u;
const EMOJI = /^\p{Extended_Pictographic}$/u;
const DIGIT = /^\p{Nd}$/u;

/** The character before `at` (a whole one, though it be two halves), or "". */
function characterBefore(text: string, at: number): string {
  if (at === 0) return "";
  const low = text.charCodeAt(at - 1);
  const start = low >= 0xdc00 && low <= 0xdfff && at >= 2 ? at - 2 : at - 1;
  return String.fromCodePoint(text.codePointAt(start)!);
}

/** The character after `at`, or "". */
function characterAfter(text: string, at: number): string {
  const code = text.codePointAt(at + 1);
  return code === undefined ? "" : String.fromCodePoint(code);
}

/**
 * Whether a joiner or a direction mark has a job where it is: a joiner inside a word of a script that joins its letters
 * (Persian's "mi-khaham", written with a non-joiner), the joiner within an emoji, a direction mark beside a number. Never two together: a run of them
 * can spell a message.
 */
function hasAJob(mark: string, text: string, at: number): boolean {
  const before = characterBefore(text, at);
  const after = characterAfter(text, at);
  if (IS_JOINER_OR_MARK.test(before) || IS_JOINER_OR_MARK.test(after)) return false;
  if (mark === "\u200E" || mark === "\u200F") return DIGIT.test(before) || DIGIT.test(after);
  if (JOINED.test(before) && JOINED.test(after)) return true;
  return mark === "\u200D" && EMOJI_END.test(before) && EMOJI.test(after);
}

export const withoutInvisible = (text: string): string =>
  text
    .replace(INVISIBLE, "")
    .replace(VARIATIONS, "")
    .replace(JOINERS_AND_MARKS, (mark, at: number, whole: string) => (hasAJob(mark, whole, at) ? mark : ""));

/** A formula longer than this isn't read: the longest in a paper are far shorter. */
const MAX_TEX = 6000;
/** Commands that make others, or hold words that aren't drawn: what such a formula shows can't be told from its TeX. */
const UNTOLD_TEX = /\\(def|gdef|edef|xdef|let|futurelet|(re|provide)?newcommand|renewcommand|providecommand|href|url|html[a-z]*|mathchoice|includegraphics|char)(?![a-z])/i;
const COLOR_TEX = /\\(text|page|f)?color(box)?(\[[^\]]{0,40}\])?\{[^{}]{0,60}\}/g;
const PHANTOM_TEX = /\\[hv]?phantom\s{0,9}\{/;

/** Where the brace opened just before `from` is closed; the end when it isn't. */
function closingBrace(tex: string, from: number): number {
  let depth = 1;
  for (let i = from; i < tex.length; i++) {
    if (tex[i] === "\\") i++;
    else if (tex[i] === "{") depth++;
    else if (tex[i] === "}" && --depth === 0) return i;
  }
  return tex.length;
}

/** A length given to a command (in its brackets, or after \\kern and the like), and how many em its unit is, about. */
const LENGTH_TEX = /(?<=[{[]|kern|skip)\s{0,3}(-?)\s{0,3}(\d{0,9}\.?\d{1,9})\s{0,3}(em|ex|mu|pt|px|bp|pc|dd|cc|cm|mm|in|sp)(?![a-z])/g;
const EM: Record<string, number> = { em: 1, ex: 0.43, mu: 1 / 18, pt: 0.1, px: 0.1, bp: 0.1, pc: 1.2, dd: 0.11, cc: 1.3, cm: 2.85, mm: 0.285, in: 7.2, sp: 0 };
/** The most a formula moves or stretches anything, in em; and the most it moves things back, all told. */
const MAX_LENGTH = 12;
const MAX_BACK = 6;

/** Whether a formula moves what it says out of its place, where it isn't seen or covers something else. */
function movesAway(tex: string): boolean {
  // (A thin space back is 3/18 em.)
  let back = (tex.match(/\\!/g)?.length ?? 0) / 6;
  for (const [, minus, size, unit] of tex.matchAll(LENGTH_TEX)) {
    const length = Number(size) * EM[unit!]!;
    if (length > MAX_LENGTH) return true;
    if (minus) back += length;
  }
  return back > MAX_BACK;
}

/** A formula's TeX without what is typeset to nothing; null when what it shows can't be told. */
export function visibleTex(tex: string): string | null {
  if (tex.length > MAX_TEX) return null;
  let left = tex;
  // (Taking one out can put another together.)
  for (let m = PHANTOM_TEX.exec(left); m; m = PHANTOM_TEX.exec(left)) left = left.slice(0, m.index) + left.slice(closingBrace(left, m.index + m[0].length) + 1);
  left = left.replace(COLOR_TEX, "");
  return UNTOLD_TEX.test(left) || PHANTOM_TEX.test(left) || movesAway(left) ? null : left;
}
