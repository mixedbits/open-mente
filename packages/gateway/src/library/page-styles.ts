/**
 * What a page's own style says about how an element is drawn, as far as it can be told without drawing it (PI1): its
 * `style` attribute, and the rules of its `<style>` elements whose selector is one simple selector (a tag, classes, an
 * id). Rules in `@media` and other at-rules, and selectors with combinators or pseudo-classes, aren't read: what they
 * apply to depends on more than the markup. A page's linked style sheets aren't read either.
 */

/** The properties that say whether text can be seen: rules with none of them are dropped. */
const TELLING = /^(display|visibility|opacity|color|-webkit-text-fill-color|background(-color|-image|-clip)?|-webkit-background-clip|font(-size)?|clip(-path)?|position|left|right|top|bottom|margin-left|margin-top|text-indent|transform|width|height|overflow|transition|animation|will-change)$/;

/** The longest style attribute or rule body looked at: a real one is far shorter. */
const MAX_DECLARATIONS = 2000;
/** The most of a page's `<style>` read, and the most rules kept from it. */
const MAX_SHEET_CHARACTERS = 500_000;
const MAX_RULES = 5000;

export type Style = Map<string, string>;

/** Declarations (`a: b; c: d`) as their properties in small letters, without `!important`. */
export function declarations(text: string): Style {
  const style: Style = new Map();
  const plain = text.slice(0, MAX_DECLARATIONS).toLowerCase().replace(/\/\*[^*]*\*\//g, "");
  for (const rule of plain.split(";")) {
    const colon = rule.indexOf(":");
    if (colon > 0) style.set(rule.slice(0, colon).trim(), rule.slice(colon + 1).replace("!important", "").trim());
  }
  return style;
}

interface Selector {
  tag: string | null;
  id: string | null;
  classes: string[];
}

interface Rule {
  selector: Selector;
  style: Style;
  /** How specific its selector is: an id over classes over a tag. Rules are applied in this order, then as written. */
  weight: number;
  order: number;
}

/** Elements as these rules need them. */
export interface StyledElement {
  tagName: string;
  getAttribute(name: string): string | null;
}

/** One simple selector: `p`, `.note`, `#side`, `div.note.small`. Anything else is null. */
function simpleSelector(text: string): Selector | null {
  const m = /^([a-z][a-z0-9-]*)?((?:[.#][a-z_-][\w-]*)*)$/i.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const parts = m[2]!.match(/[.#][^.#]+/g) ?? [];
  const ids = parts.filter((p) => p.startsWith("#")).map((p) => p.slice(1));
  if (ids.length > 1) return null;
  return { tag: m[1]?.toLowerCase() ?? null, id: ids[0] ?? null, classes: parts.filter((p) => p.startsWith(".")).map((p) => p.slice(1)) };
}

/** Where the block opened just before `from` closes (past the end when it doesn't). */
function blockEnd(css: string, from: number): number {
  let depth = 1;
  for (let i = from; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return i;
  }
  return css.length;
}

/** A sheet's rules at its top level, as selector and body. An at-rule's selector starts with "@": what it holds isn't read. */
function topLevelRules(css: string): { selectors: string; body: string }[] {
  const rules: { selectors: string; body: string }[] = [];
  let at = 0;
  while (at < css.length && rules.length < MAX_RULES) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    const end = blockEnd(css, open + 1);
    const prelude = css.slice(at, open);
    // `@import …;` and the like end at a semicolon, before a block.
    const selectors = prelude.slice(prelude.lastIndexOf(";") + 1).trim();
    rules.push({ selectors, body: css.slice(open + 1, end) });
    at = end + 1;
  }
  return rules;
}

/** Rules of a page's `<style>` elements, by what their selector names, keeping those that say whether text is seen. */
export class PageRules {
  private readonly byKey = new Map<string, Rule[]>();
  /**
   * Whether every colour the sheets give is read here: not when a rule that isn't read (an at-rule's, one with a
   * combinator) sets a colour or a background, as text's contrast can't then be told.
   */
  readonly coloursKnown: boolean = true;

  constructor(sheets: string[]) {
    const css = sheets.join("\n").slice(0, MAX_SHEET_CHARACTERS).replace(/\/\*[\s\S]*?\*\//g, "");
    // A sheet it imports can set any colour.
    if (/@import/i.test(css)) this.coloursKnown = false;
    let order = 0;
    for (const { selectors, body } of topLevelRules(css)) {
      const atRule = selectors.startsWith("@");
      if (atRule || !selectors.split(",").every((text) => simpleSelector(text))) {
        if (/(^|[;{\s])(color|background(-color|-image)?)\s*:/i.test(body)) this.coloursKnown = false;
        if (atRule) continue;
      }
      const style = new Map([...declarations(body)].filter(([property]) => TELLING.test(property)));
      if (!style.size) continue;
      for (const text of selectors.split(",")) {
        const selector = simpleSelector(text);
        if (selector) this.add({ selector, style, weight: (selector.id ? 100 : 0) + selector.classes.length * 10 + (selector.tag ? 1 : 0), order: order++ });
      }
    }
  }

  get size(): number {
    return this.byKey.size;
  }

  private add(rule: Rule): void {
    const { id, classes, tag } = rule.selector;
    const key = id ? `#${id}` : classes.length ? `.${classes[0]}` : tag!;
    const list = this.byKey.get(key) ?? [];
    list.push(rule);
    this.byKey.set(key, list);
  }

  /** The style the rules give an element, in the order they apply. */
  styleOf(el: StyledElement): Style {
    const style: Style = new Map();
    if (!this.byKey.size) return style;
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute("id");
    const classes = new Set((el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
    const keys = [tag, ...(id ? [`#${id}`] : []), ...[...classes].map((c) => `.${c}`)];
    const matching: Rule[] = [];
    for (const key of keys) {
      for (const rule of this.byKey.get(key) ?? []) {
        const { selector } = rule;
        const fits = (!selector.tag || selector.tag === tag) && (!selector.id || selector.id === id) && selector.classes.every((c) => classes.has(c));
        if (fits && !matching.includes(rule)) matching.push(rule);
      }
    }
    matching.sort((a, b) => a.weight - b.weight || a.order - b.order);
    for (const rule of matching) for (const [property, value] of rule.style) style.set(property, value);
    return style;
  }
}

/** A colour as red, green, blue (0–255) and alpha (0–1). */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, [number, number, number]> = {
  white: [255, 255, 255], black: [0, 0, 0], silver: [192, 192, 192], gray: [128, 128, 128], grey: [128, 128, 128],
  whitesmoke: [245, 245, 245], snow: [255, 250, 250], ivory: [255, 255, 240], ghostwhite: [248, 248, 255], red: [255, 0, 0],
  green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], navy: [0, 0, 128],
};

function fromHex(hex: string): Rgba | null {
  const long = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
  if (long.length !== 6 && long.length !== 8) return null;
  const byte = (at: number) => Number.parseInt(long.slice(at, at + 2), 16);
  return { r: byte(0), g: byte(2), b: byte(4), a: long.length === 8 ? byte(6) / 255 : 1 };
}

/** A number, or a percentage of `whole`. */
function amount(text: string, whole: number): number {
  if (text.endsWith("%")) return (Number.parseFloat(text) * whole) / 100;
  return Number.parseFloat(text);
}

function fromRgb(args: string): Rgba | null {
  const parts = args.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const alpha = parts[3] === undefined ? 1 : amount(parts[3], 1);
  const [r, g, b] = parts.slice(0, 3).map((p) => amount(p, 255));
  if ([r, g, b, alpha].some((n) => !Number.isFinite(n))) return null;
  return { r: r!, g: g!, b: b!, a: alpha };
}

/** A colour the page names, or null when it isn't one this can read (a variable, `currentColor`, hsl()…). */
export function parseColor(value: string | undefined): Rgba | null {
  const text = (value ?? "").trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(text);
  if (hex) return fromHex(hex[1]!);
  const rgb = /^rgba?\(([^()]{1,80})\)$/.exec(text);
  if (rgb) return fromRgb(rgb[1]!);
  const named = NAMED[text];
  return named ? { r: named[0], g: named[1], b: named[2], a: 1 } : null;
}

/** `top` laid over `under`. */
export function over(top: Rgba, under: Rgba): Rgba {
  const mix = (a: number, b: number) => a * top.a + b * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** How far apart two colours are to the eye, as WCAG measures it: 1 (the same) to 21 (black on white). */
export function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** What a style puts behind text: a colour, a picture (any image or gradient: the text's contrast can't be told), or nothing said. */
export function backgroundOf(style: Style): Rgba | "picture" | null {
  const image = style.get("background-image") ?? "";
  const shorthand = style.get("background") ?? "";
  if (/url\(|gradient\(|image-set\(/.test(image + shorthand)) return "picture";
  const named = style.get("background-color") ?? shorthand.split(/\s+(?![^()]*\))/).find((part) => parseColor(part) !== null);
  return parseColor(named);
}
