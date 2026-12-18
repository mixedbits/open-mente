import { backgroundOf, contrast, declarations, over, PageRules, parseColor, type Rgba, type Style } from "./page-styles.ts";

/**
 * What a web page holds but doesn't show its reader (OV1, D135; PI1). Such text can be written for the tutor and not for
 * the learner, so the common ways of hiding it in a page's own markup and `<style>` are left out of the saved copy, and
 * what was left out is kept apart for the learner to read, never for the tutor. It is a filter, not a wall: a linked
 * style sheet can hide text too, and then the reader shows it, as it shows all the tutor is given. So a doubtful case
 * stays: losing what a page does show is the worse mistake.
 */

interface PageNode {
  nodeType: number;
  nodeValue?: string | null;
  childNodes: ArrayLike<PageNode>;
}
interface PageElement extends PageNode {
  tagName: string;
  parentNode?: PageNode | null;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): PageElement | null;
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
/** What a picture, a formula or a video is drawn with: such a part isn't taken for hidden text by what it holds. */
const DRAWN_PARTS = "img, picture, video, svg, math";

/** An element's own style attribute. */
const ownStyle = (el: PageElement): Style => declarations(el.getAttribute("style") ?? "");

const UNIT: Record<string, number> = { "": 1, px: 1, pt: 1.3, em: 16, rem: 16, vw: 12, vh: 8, "%": 0.16 };

/** A length in about pixels; null when it isn't one, or can't be told here. (A percentage is of the text's size.) */
function pixels(value: string | undefined): number | null {
  const m = /^(-?\d{0,9}\.?\d{0,9})(px|pt|em|rem|vw|vh|%|)$/.exec(value ?? "");
  return m?.[1] ? Number(m[1]) * UNIT[m[2]!]! : null;
}

/** Text this small can't be read. */
const TINY = 4;
/** Moved this far up or to the left, or (as a page can be wide) this far the other way, text is off any page. */
const AWAY = 900;
const FAR_AWAY = 3000;
/** Text and its background this close (WCAG's contrast ratio, from 1 to 21) can't be told apart. */
const FAINT = 1.2;
/**
 * Text a screen reader is given and the eye isn't (an icon's name, "opens in a new tab", a check mark's "Yes") stays
 * when it is a label this short: past it, it is a passage, and is left out.
 */
const LABEL_WORDS = 4;
const LABEL_CHARACTERS = 40;
/** What is kept of each passage left out, and how many are kept. */
const MAX_PASSAGE = 1000;
const MAX_PASSAGES = 500;

/** Class names the usual style sheets give text meant for screen readers only. */
const SCREEN_READER_ONLY = /^(sr-only|visually-hidden|visuallyhidden|screen-reader-text|screen-reader-only|screenreader-only|assistive-text|a11y-hidden|u-visually-hidden|hidden-visually|element-invisible|offscreen)$/;

const isOff = (at: number | null) => at !== null && (at < -AWAY || at > FAR_AWAY);

const TRANSPARENT = /^(transparent|#[0-9a-f]{3}0|#[0-9a-f]{6}00|(rgb|hsl)a?\([^()]{1,60}[,/] ?0?(\.0+)?%?\))$/;

/** See-through letters. Not where the background shows through them (a heading filled with a gradient), nor on a picture's box. */
function isSeeThrough(el: PageElement, style: Style): boolean {
  const color = style.get("-webkit-text-fill-color") ?? style.get("color") ?? "";
  if (!TRANSPARENT.test(color)) return false;
  return !/text/.test(style.get("background-clip") ?? style.get("-webkit-background-clip") ?? "") && !el.querySelector("img, picture, video");
}

/** Opacity nought, with nothing that says it is to fade in. */
function isFadedOut(el: PageElement, style: Style): boolean {
  const opacity = style.get("opacity");
  if (opacity === undefined || Number.parseFloat(opacity) / (opacity.endsWith("%") ? 100 : 1) > 0.05) return false;
  return !["transform", "transition", "animation", "will-change"].some((p) => style.has(p)) && !el.querySelector("img, picture, video");
}

/** Letters too small to read. A part that sets a size of its own is seen all the same. */
function isTiny(el: PageElement, style: Style): boolean {
  const size = pixels(style.get("font-size") ?? /^(\S+)\//.exec(style.get("font") ?? "")?.[1]);
  return size !== null && size < TINY && !el.querySelector('[style*="font"]');
}

/** Off the page, cut away to nothing, or in a box of a pixel or so. */
function isAway(style: Style): boolean {
  if (["left", "right", "top", "bottom", "margin-left", "margin-top", "text-indent"].some((side) => isOff(pixels(style.get(side))))) return true;
  if (isOff(pixels(/translate(?:x|y|3d)?\(([^,()]{1,20})/.exec(style.get("transform") ?? "")?.[1]?.trim()))) return true;
  if (/^rect\((0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)\)$/.test(style.get("clip") ?? "")) return true;
  if (/^(inset\((50|100)%|circle\(0)/.test(style.get("clip-path") ?? "")) return true;
  const [width, height] = [pixels(style.get("width")), pixels(style.get("height"))];
  return /hidden|clip/.test(style.get("overflow") ?? "") && width !== null && width < TINY && height !== null && height < TINY;
}

const hasScreenReaderClass = (el: PageElement) => (el.getAttribute("class") ?? "").split(/\s+/).some((name) => SCREEN_READER_ONLY.test(name));

/** Hidden from screen readers, and holding words rather than a picture or a formula (whose drawing is often hidden so, beside its text). */
const isAriaHidden = (el: PageElement) => el.getAttribute("aria-hidden") === "true" && !el.querySelector(DRAWN_PARTS) && !/fallback-image/.test(el.getAttribute("class") ?? "");

/** Plain text: spaces made one, the characters that show nothing taken out. */
const plain = (text: string) => withoutInvisible(text).replace(/\s+/g, " ").trim();

/** Whether a text is short enough to be a label. */
function isLabel(text: string): boolean {
  const words = plain(text);
  return words.length <= LABEL_CHARACTERS && words.split(" ").length <= LABEL_WORDS;
}

/**
 * How an element is hidden, if it is:
 * - "gone": not drawn at all, see-through or too small to read;
 * - "fade": faded out or made invisible, as a page does before its scripts show it;
 * - "aria": hidden from screen readers (and, a page with a dialog open does this to all behind it);
 * - "label": set apart for screen readers only (off the page, clipped away, a screen-reader class);
 * - "faint": the same colour as its background.
 */
type Hiding = "gone" | "fade" | "aria" | "label" | "faint";

/**
 * Something the reader can open: a tab's panel, a part a button or link names (an accordion's), or one a browser's
 * search finds. Closed, it is real content all the same.
 */
function isOpenable(el: PageElement, targets: ReadonlySet<string>): boolean {
  const id = el.getAttribute("id");
  return el.getAttribute("role") === "tabpanel" || (id !== null && targets.has(id)) || el.getAttribute("hidden") === "until-found";
}

/** How a style hides an element, if it does, apart from colour. */
function hidingOf(el: PageElement, style: Style, openable: boolean): Hiding | null {
  const tag = el.tagName.toLowerCase();
  if (NEVER_DRAWN.has(tag)) return el.hasAttribute("open") ? null : "gone";
  if (el.hasAttribute("popover")) return "gone";
  if (el.hasAttribute("hidden") && !openable) return "gone";
  if (tag === "img") return null;
  if (isAriaHidden(el)) return "aria";
  if (style.get("display") === "none" && !openable) return "gone";
  if (style.get("visibility") === "hidden" && !openable) return "fade";
  if (isFadedOut(el, style)) return "fade";
  if (isSeeThrough(el, style) || isTiny(el, style)) return "gone";
  if (isAway(style) || hasScreenReaderClass(el)) return "label";
  return null;
}

/** What text is drawn in, and on, where an element is: null when it can't be told here. */
interface Colours {
  ink: Rgba | null;
  paper: Rgba | "picture" | null;
}

/** The background an element's text is on: its own laid over what is behind it. */
function paperOf(style: Style, behind: Colours["paper"]): Colours["paper"] {
  const own = backgroundOf(style);
  if (own === null) return behind;
  if (own === "picture" || own.a >= 1) return own;
  if (own.a === 0) return behind;
  if (behind === null || behind === "picture") return null;
  return over(own, behind);
}

/** The colours where an element is, from its style and those around it. */
function coloursOf(style: Style, around: Colours): Colours {
  const ink = parseColor(style.get("-webkit-text-fill-color") ?? style.get("color")) ?? around.ink;
  return { ink, paper: paperOf(style, around.paper) };
}

const SETS_COLOUR = /^(color|-webkit-text-fill-color|background(-color|-image)?)$/;

/**
 * Text the same colour as its background, where this element sets one of them. Not when a part of it sets a colour of
 * its own, nor where a picture is behind it: what is seen then can't be told here.
 */
function isFaint(el: PageElement, style: Style, colours: Colours): boolean {
  const { ink, paper } = colours;
  if (!ink || !paper || paper === "picture" || ink.a === 0) return false;
  if (![...style.keys()].some((property) => SETS_COLOUR.test(property))) return false;
  if (contrast(over(ink, paper), paper) >= FAINT) return false;
  return !el.querySelector(`[style*="color"], [style*="background"], ${DRAWN_PARTS}`);
}

/** The ids of parts a link, a button or a tab opens. */
function openedIds(page: Page): Set<string> {
  const ids = new Set<string>();
  for (const el of Array.from(page.querySelectorAll("[aria-controls], a[href^='#'], [data-target], [data-bs-target]"))) {
    for (const id of (el.getAttribute("aria-controls") ?? "").split(/\s+/)) if (id) ids.add(id);
    for (const name of ["href", "data-target", "data-bs-target"]) {
      const target = el.getAttribute(name);
      if (target?.startsWith("#") && target.length > 1) ids.add(target.slice(1));
    }
  }
  return ids;
}

/**
 * The colours a page starts with: black on white, when the page's own markup holds all its styles, and its `<style>`
 * sets no colour in a rule not read here; unknown when a style sheet it links to (or imports) can set them.
 */
function startingColours(page: Page, rules: PageRules): Colours {
  const linked = page.querySelector('link[rel~="stylesheet"]') !== null;
  if (linked || !rules.coloursKnown) return { ink: null, paper: null };
  return { ink: { r: 0, g: 0, b: 0, a: 1 }, paper: { r: 255, g: 255, b: 255, a: 1 } };
}

/** A part found hidden, and what is known of it. */
interface HiddenPart {
  el: PageElement;
  hiding: Hiding;
  /** Hidden only by a rule of the page's `<style>`, not by its own markup. */
  bySheet: boolean;
  text: string[];
}

/**
 * Whether a hidden part is how a page hides itself until its scripts run, or keeps itself behind a dialog: when most
 * of a page is hidden, these stay.
 */
const isPageWaiting = (part: HiddenPart) => part.hiding === "fade" || part.hiding === "aria" || part.bySheet;

/** Whether a formula, drawn beside its MathML, is all a part hidden from screen readers is: not counted as a passage left out. */
const isDrawnFormula = (part: HiddenPart) => part.hiding === "aria" && !!(part.el.parentNode as PageElement | null)?.querySelector?.("math");

/** A part closed until the reader opens it, opened for the copy, so the article reader keeps it. */
function openUp(el: PageElement): void {
  el.removeAttribute("hidden");
  const style = ownStyle(el);
  if (style.get("display") !== "none" && style.get("visibility") !== "hidden") return;
  style.delete("display");
  style.delete("visibility");
  el.setAttribute("style", [...style].map(([property, value]) => `${property}: ${value}`).join("; "));
}

const isElement = (node: PageNode): node is PageElement => node.nodeType === 1;

/** An element's style: the page's rules for it, then its own. */
const styleWith = (rules: PageRules, el: PageElement, own: Style): Style => (rules.size ? new Map([...rules.styleOf(el), ...own]) : own);

/** How an element is hidden, from its own style (`own`) and with the page's rules (`style`); null when it isn't (or might be seen). */
function hiddenHow(el: PageElement, style: Style, own: Style, colours: Colours, openable: boolean): { hiding: Hiding; bySheet: boolean } | null {
  let hiding = hidingOf(el, style, openable);
  if (hiding === null && isFaint(el, style, colours)) hiding = "faint";
  if (hiding === null) return null;
  // Set apart for screen readers, a label stays; so does a formula's text (its TeX is checked on its own).
  if (hiding === "label" && (isLabel(el.textContent ?? "") || el.querySelector("math"))) return null;
  const bySheet = style !== own && hidingOf(el, own, openable) === null;
  return { hiding, bySheet };
}

/**
 * Takes what is hidden out of a page, before its article is read, and gives back what was taken out, as plain text, a
 * passage for each part (a short decoration hidden from screen readers, and a formula's drawing, aren't counted). A
 * page that hides most of its text does so until its scripts have run (or behind a dialog): then what it hides so is
 * kept, and the copy is what could be read of it after.
 */
export function removeHidden(page: Page): string[] {
  const sheets = Array.from(page.querySelectorAll("style")).map((el) => el.textContent ?? "");
  const rules = new PageRules(sheets);
  const targets = openedIds(page);
  const parts: HiddenPart[] = [];
  let shown = 0;
  let unseen = 0;
  type Visit = { node: PageNode; part: HiddenPart | null; colours: Colours };
  // Every node once, in order, without recursion: a page can be nested as deep as it likes.
  const todo: Visit[] = page.body ? [{ node: page.body, part: null, colours: startingColours(page, rules) }] : [];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { node } = next;
    let { part, colours } = next;
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? "";
      if (part) {
        unseen += text.trim().length;
        part.text.push(text);
      } else shown += text.trim().length;
      continue;
    }
    if (!isElement(node)) continue;
    if (!part) {
      const own = ownStyle(node);
      const style = styleWith(rules, node, own);
      colours = coloursOf(style, colours);
      // The page's body is never hidden as a whole: a page that hides itself does so until its scripts have run.
      const openable = isOpenable(node, targets);
      const how = node === page.body ? null : hiddenHow(node, style, own, colours, openable);
      if (how) {
        part = { el: node, ...how, text: [] };
        parts.push(part);
      } else if (openable) openUp(node);
    }
    if (NOT_TEXT.has(node.tagName.toLowerCase())) continue;
    const children = Array.from(node.childNodes);
    for (let i = children.length - 1; i >= 0; i--) todo.push({ node: children[i]!, part, colours });
  }
  const removed = unseen > shown ? parts.filter((p) => !isPageWaiting(p)) : parts;
  for (const p of parts) if (!removed.includes(p) && p.hiding === "aria") p.el.removeAttribute("aria-hidden");
  const passages: string[] = [];
  for (const p of removed) {
    p.el.remove();
    const text = plain(p.text.join(""));
    const counted = text && !isDrawnFormula(p) && !(p.hiding === "aria" && isLabel(text));
    if (counted && passages.length < MAX_PASSAGES) passages.push(text.slice(0, MAX_PASSAGE));
  }
  return passages;
}

/**
 * Characters that show nothing: zero-width ones, those that turn the direction of the text around them, and the "tag"
 * and extra variation characters, in which a whole message can be spelled out unseen.
 */
const INVISIBLE = /[\u00AD\u180E\u200B\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E01EF}]/gu;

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
