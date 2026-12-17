/**
 * What a web page holds but doesn't show its reader (OV1, D135). Such text can be written for the tutor and not for the
 * learner, so the common ways of hiding it in a page's own markup are left out of the saved copy. It is a filter, not a
 * wall: a style sheet can hide text too, and then the reader shows it, as it shows all the tutor is given. So a doubtful
 * case stays: losing what a page does show is the worse mistake.
 */

interface PageNode {
  nodeType: number;
  nodeValue?: string | null;
  childNodes: ArrayLike<PageNode>;
}
interface PageElement extends PageNode {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selector: string): PageElement | null;
  remove(): void;
}
/** What is used of a parsed page. */
export interface Page {
  body: PageElement | null;
}

/** Elements a browser draws nothing of (or not until a script asks). */
const NEVER_DRAWN = new Set("dialog datalist rp noembed noframes mphantom template".split(" "));
/** Elements whose text isn't the page's. */
const NOT_TEXT = new Set("script style noscript template".split(" "));

/** The longest style attribute looked at: a real one is far shorter. */
const MAX_STYLE = 2000;

/** An element's own style, as its properties in small letters. */
function styleOf(el: PageElement): Map<string, string> {
  const style = new Map<string, string>();
  const text = (el.getAttribute("style") ?? "").slice(0, MAX_STYLE).toLowerCase().replace(/\/\*[^*]*\*\//g, "");
  for (const rule of text.split(";")) {
    const colon = rule.indexOf(":");
    if (colon > 0) style.set(rule.slice(0, colon).trim(), rule.slice(colon + 1).replace("!important", "").trim());
  }
  return style;
}

const UNIT: Record<string, number> = { "": 1, px: 1, pt: 1.3, em: 16, rem: 16, vw: 12, vh: 8, "%": 0.16 };

/** A length in about pixels; null when it isn't one, or can't be told here. (A percentage is of the text's size.) */
function pixels(value: string | undefined): number | null {
  const m = /^(-?\d{0,9}\.?\d{0,9})(px|pt|em|rem|vw|vh|%|)$/.exec(value ?? "");
  return m?.[1] ? Number(m[1]) * UNIT[m[2]!]! : null;
}

/** Text this small can't be read. */
const TINY = 3;
/** Moved this far up or to the left, or (as a page can be wide) this far the other way, text is off any page. */
const AWAY = 900;
const FAR_AWAY = 3000;

const isOff = (at: number | null) => at !== null && (at < -AWAY || at > FAR_AWAY);

const TRANSPARENT = /^(transparent|#[0-9a-f]{3}0|#[0-9a-f]{6}00|(rgb|hsl)a?\([^()]{1,60}[,/] ?0?(\.0+)?%?\))$/;

/** See-through letters. Not where the background shows through them (a heading filled with a gradient), nor on a picture's box. */
function isSeeThrough(el: PageElement, style: Map<string, string>): boolean {
  const color = style.get("-webkit-text-fill-color") ?? style.get("color") ?? "";
  if (!TRANSPARENT.test(color)) return false;
  return !/text/.test(style.get("background-clip") ?? style.get("-webkit-background-clip") ?? "") && !el.querySelector("img, picture, video");
}

/** Opacity nought, with nothing that says it is to fade in. */
function isFadedOut(el: PageElement, style: Map<string, string>): boolean {
  const opacity = style.get("opacity");
  if (opacity === undefined || Number.parseFloat(opacity) / (opacity.endsWith("%") ? 100 : 1) > 0.05) return false;
  return !["transform", "transition", "animation", "will-change"].some((p) => style.has(p)) && !el.querySelector("img, picture, video");
}

/** Letters too small to read. A part that sets a size of its own is seen all the same. */
function isTiny(el: PageElement, style: Map<string, string>): boolean {
  const size = pixels(style.get("font-size") ?? /^(\S+)\//.exec(style.get("font") ?? "")?.[1]);
  return size !== null && size < TINY && !el.querySelector('[style*="font"]');
}

/** Off the page, cut away to nothing, or in a box of a pixel or so. */
function isAway(style: Map<string, string>): boolean {
  if (["left", "right", "top", "bottom", "margin-left", "margin-top", "text-indent"].some((side) => isOff(pixels(style.get(side))))) return true;
  if (isOff(pixels(/translate(?:x|y|3d)?\(([^,()]{1,20})/.exec(style.get("transform") ?? "")?.[1]?.trim()))) return true;
  if (/^rect\((0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)[, ]+(0|1px|0px)\)$/.test(style.get("clip") ?? "")) return true;
  if (/^(inset\((50|100)%|circle\(0)/.test(style.get("clip-path") ?? "")) return true;
  const [width, height] = [pixels(style.get("width")), pixels(style.get("height"))];
  return /hidden|clip/.test(style.get("overflow") ?? "") && width !== null && width < TINY && height !== null && height < TINY;
}

function isHidden(el: PageElement): boolean {
  if (NEVER_DRAWN.has(el.tagName.toLowerCase())) return !el.hasAttribute("open");
  if (el.hasAttribute("hidden") || el.hasAttribute("popover")) return true;
  if (!el.hasAttribute("style") || el.tagName.toLowerCase() === "img") return false;
  const style = styleOf(el);
  if (style.get("display") === "none" || style.get("visibility") === "hidden") return true;
  return isSeeThrough(el, style) || isFadedOut(el, style) || isTiny(el, style) || isAway(style);
}

const isElement = (node: PageNode): node is PageElement => node.nodeType === 1;

/**
 * Takes what is hidden out of a page, before its article is read. A page that hides most of its text does so until its
 * scripts have run: then nothing is taken out, and the copy is what could be read of it before.
 */
export function removeHidden(page: Page): void {
  const hidden: PageElement[] = [];
  let shown = 0;
  let unseen = 0;
  // Every node once, without recursion: a page can be nested as deep as it likes.
  const todo: { node: PageNode; inHidden: boolean }[] = page.body ? [{ node: page.body, inHidden: false }] : [];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { node } = next;
    let { inHidden } = next;
    if (node.nodeType === 3) {
      const length = (node.nodeValue ?? "").trim().length;
      if (inHidden) unseen += length;
      else shown += length;
      continue;
    }
    if (!isElement(node)) continue;
    if (!inHidden && isHidden(node)) {
      hidden.push(node);
      inHidden = true;
    }
    if (NOT_TEXT.has(node.tagName.toLowerCase())) continue;
    for (const child of Array.from(node.childNodes)) todo.push({ node: child, inHidden });
  }
  if (unseen > shown) return;
  for (const el of hidden) el.remove();
}

/**
 * Characters that show nothing: zero-width ones, those that turn the direction of the text around them, and the "tag"
 * and extra variation characters, in which a whole message can be spelled out unseen. (The two joiners that scripts and
 * emoji are written with stay, and the marks that place a number in right-to-left text.)
 */
const INVISIBLE = /[\u00AD\u180E\u200B\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E01EF}]/gu;

/** Marks that pick a form of the character before them. Only those for an emoji or a plain sign stay, one at a time: the others can spell too. */
const VARIATIONS = /[\uFE00-\uFE0D]|(?<=[\uFE0E\uFE0F])[\uFE0E\uFE0F]/g;

export const withoutInvisible = (text: string): string => text.replace(INVISIBLE, "").replace(VARIATIONS, "");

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
