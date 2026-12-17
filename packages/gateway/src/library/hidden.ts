/**
 * What a web page holds but doesn't show its reader (OV1, D135). Such text can be written for the tutor and not for the
 * learner, so it is left out of the saved copy. Only what the page's own markup says is seen here: a page can also hide
 * text with a style sheet, and then the reader shows it, as it shows all the tutor is given.
 */

interface PageElement {
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  removeAttribute(name: string): void;
  closest(selector: string): PageElement | null;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
  replaceWith(...nodes: PageElement[]): void;
}
/** What is used of a parsed page. */
export interface Page {
  body: PageElement | null;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
}

/** An element's own style, as its properties in small letters. */
function styleOf(el: PageElement): Map<string, string> {
  const style = new Map<string, string>();
  for (const rule of (el.getAttribute("style") ?? "").toLowerCase().replace(/\/\*.*?\*\//gs, "").split(";")) {
    const colon = rule.indexOf(":");
    if (colon > 0) style.set(rule.slice(0, colon).trim(), rule.slice(colon + 1).replace("!important", "").trim());
  }
  return style;
}

/** A length in about pixels; null when it isn't one, or can't be told here (a percentage, a calculation). */
function pixels(value: string | undefined): number | null {
  const m = /^(-?[\d.]+)(px|pt|em|rem|)$/.exec(value ?? "");
  if (!m) return null;
  const perUnit = m[2] === "em" || m[2] === "rem" ? 16 : 1;
  return Number(m[1]) * perUnit;
}

/** Text this small can't be read. */
const TINY = 3;
/** Text moved this far is off any page. */
const AWAY = -900;

const isTransparent = (color: string | undefined) => !!color && (color === "transparent" || /^(rgba|hsla)\(.*[,/]\s*0*\.?0*%?\s*\)$/.test(color));

function isInvisible(style: Map<string, string>): boolean {
  if (style.get("display") === "none") return true;
  if (["hidden", "collapse"].includes(style.get("visibility") ?? "")) return true;
  const opacity = style.get("opacity");
  if (opacity !== undefined && Number.parseFloat(opacity) < 0.05) return true;
  return isTransparent(style.get("color"));
}

function isTiny(style: Map<string, string>): boolean {
  const font = pixels(style.get("font-size"));
  if (font !== null && font < TINY) return true;
  if (/scale(3d)?\(\s*0*\.?0*\s*[,)]/.test(style.get("transform") ?? "")) return true;
  if (!/hidden|clip/.test(style.get("overflow") ?? "")) return false;
  return ["width", "height", "max-width", "max-height"].some((side) => {
    const size = pixels(style.get(side));
    return size !== null && size < TINY;
  });
}

function isAway(style: Map<string, string>): boolean {
  const indent = pixels(style.get("text-indent"));
  if (indent !== null && indent < AWAY) return true;
  if (/rect\(\s*[01](px)?[\s,]+[01](px)?[\s,]+[01](px)?[\s,]+[01](px)?\s*\)/.test(style.get("clip") ?? "")) return true;
  if (/inset\(\s*(50|100)%/.test(style.get("clip-path") ?? "")) return true;
  return ["left", "right", "top", "bottom", "margin-left", "margin-top"].some((side) => {
    const at = pixels(style.get(side));
    return at !== null && at < AWAY;
  });
}

function isHidden(el: PageElement): boolean {
  if (el.hasAttribute("hidden")) return true;
  const style = styleOf(el);
  return isInvisible(style) || isTiny(style) || isAway(style);
}

const lengthOf = (el: PageElement | null) => (el?.textContent ?? "").replace(/\s+/g, "").length;

/**
 * Takes what is hidden out of a page, before its article is read. A page whose scripts show it once it has loaded
 * hides most of itself until then: that is the article, and is shown. Formulas stay too: a page that draws them as
 * pictures often hides the formula itself beside the picture, and the copy is made from it.
 */
export function removeHidden(page: Page): void {
  const half = lengthOf(page.body) / 2;
  for (const el of Array.from(page.querySelectorAll("[hidden], [style]"))) {
    if (!isHidden(el) || el.closest("math")) continue;
    if (lengthOf(el) > half) {
      for (const name of ["hidden", "style"]) el.removeAttribute(name);
      continue;
    }
    el.replaceWith(...Array.from(el.querySelectorAll("math")));
  }
}

/**
 * Characters that show nothing: zero-width ones, those that turn the direction of the text around them, and the "tag"
 * and extra variation characters, in which a whole message can be spelled out unseen. (The two joiners that scripts and
 * emoji are written with stay, and the marks that place a number in right-to-left text.)
 */
const INVISIBLE = /[\u00AD\u180E\u200B\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E01EF}]/gu;

/** Parts of a formula that are set as blank space, and its colours, which can be the page's own. */
const BLANK_TEX = /\\[hv]?phantom\s*\{[^{}]*\}|\\(?:text|page)?color(?:box)?\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g;

/** A formula's TeX without what would be typeset to nothing. */
export const visibleTex = (tex: string): string => tex.replace(BLANK_TEX, "");

export const withoutInvisible = (text: string): string => text.replace(INVISIBLE, "");
