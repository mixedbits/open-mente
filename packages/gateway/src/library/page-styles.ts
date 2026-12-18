/**
 * What a page's own style says about how an element is drawn, as far as it can be told without drawing it (PI1): its
 * `style` attribute, and the rules of its `<style>` elements whose selectors are tags, classes and ids, joined by
 * descendant (` `) or child (`>`) combinators. Rules in `@media all`, `@media screen` and `@supports` are read as plain
 * rules; other at-rules, and selectors with pseudo-classes, attributes or sibling combinators, aren't: what they apply
 * to depends on more than the markup. A page's linked style sheets aren't read either. Where an unread rule sets a
 * colour, the page's colours are taken as unknown.
 */

/** The properties that say whether text can be seen: rules with none of them are dropped. */
const TELLING =
  /^(display|visibility|content-visibility|opacity|filter|color|-webkit-text-fill-color|background(-color|-image|-clip)?|-webkit-background-clip|font(-size)?|clip(-path)?|position|left|right|top|bottom|inset(-inline|-block)?(-start|-end)?|margin-(left|top|inline-start|block-start)|text-indent|transform|translate|scale|(max-)?(width|height)|overflow(-x|-y)?|transition|animation|will-change)$/;

/** The longest style attribute or rule body read: past it, what it says can't be told. */
export const MAX_DECLARATIONS = 20_000;
/** The most of a page's `<style>` read, and the most rules kept from it: past either, its colours can't be told. */
const MAX_SHEET_CHARACTERS = 2_000_000;
const MAX_RULES = 20_000;
/** At-rules nested deeper than this aren't read. */
const MAX_AT_DEPTH = 4;
/** The most compound selectors in one selector read, and the most ancestors looked at to match one element's rules. */
const MAX_COMPOUNDS = 6;
const MAX_ANCESTOR_STEPS = 20_000;

export type Style = Map<string, string>;

/** Declarations (`a: b; c: d`) as their properties in small letters, without `!important`. */
export function declarations(text: string): Style {
  const style: Style = new Map();
  const plain = text.slice(0, MAX_DECLARATIONS).toLowerCase().replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of plain.split(";")) {
    const colon = rule.indexOf(":");
    if (colon > 0) style.set(rule.slice(0, colon).trim(), rule.slice(colon + 1).replace("!important", "").trim());
  }
  return style;
}

/** One compound selector: `p`, `.note`, `#side`, `div.note.small`, `*`. */
interface Compound {
  tag: string | null;
  id: string | null;
  classes: string[];
}

/** A selector as its compounds, left to right, and the combinator before each after the first (" " or ">"). */
interface Selector {
  compounds: Compound[];
  combinators: (" " | ">")[];
}

interface Rule {
  selector: Selector;
  style: Style;
  /** How specific its selector is: ids over classes over tags. Rules are applied in this order, then as written. */
  weight: number;
  order: number;
}

/** Elements as these rules need them. */
export interface StyledElement {
  tagName: string;
  getAttribute(name: string): string | null;
}

/** An element's ancestors, nearest first. */
export interface Ancestors {
  el: StyledElement;
  up: Ancestors | null;
}

function compound(text: string): Compound | null {
  const m = /^(\*|[a-z][a-z0-9-]*)?((?:[.#][a-z_-][\w-]*)*)$/i.exec(text);
  if (!m || (!m[1] && !m[2])) return null;
  const parts = m[2]!.match(/[.#][^.#]+/g) ?? [];
  const ids = parts.filter((p) => p.startsWith("#")).map((p) => p.slice(1));
  if (ids.length > 1) return null;
  const tag = m[1] && m[1] !== "*" ? m[1].toLowerCase() : null;
  return { tag, id: ids[0] ?? null, classes: parts.filter((p) => p.startsWith(".")).map((p) => p.slice(1)) };
}

/** A selector read here (compounds joined by ` ` or `>`), or null. */
function selectorOf(text: string): Selector | null {
  const pieces = text.trim().replace(/\s*>\s*/g, " > ").split(/\s+/).filter(Boolean);
  const compounds: Compound[] = [];
  const combinators: (" " | ">")[] = [];
  let pending: ">" | null = null;
  for (const piece of pieces) {
    if (piece === ">") {
      if (!compounds.length || pending) return null;
      pending = ">";
      continue;
    }
    const c = compound(piece);
    if (!c) return null;
    if (compounds.length) combinators.push(pending ?? " ");
    compounds.push(c);
    pending = null;
  }
  if (!compounds.length || pending || compounds.length > MAX_COMPOUNDS) return null;
  return { compounds, combinators };
}

const weightOf = (selector: Selector) => selector.compounds.reduce((n, c) => n + (c.id ? 100 : 0) + c.classes.length * 10 + (c.tag ? 1 : 0), 0);

const classesOf = (el: StyledElement) => new Set((el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));

function fits(c: Compound, el: StyledElement): boolean {
  if (c.tag && c.tag !== el.tagName.toLowerCase()) return false;
  if (c.id && c.id !== el.getAttribute("id")) return false;
  if (!c.classes.length) return true;
  const classes = classesOf(el);
  return c.classes.every((name) => classes.has(name));
}

/** How many more ancestors may be looked at for one element's rules: a page can't make matching slow. */
interface Budget {
  steps: number;
}

/** Whether a selector matches an element with these ancestors (the nearest ancestor that fits, for each descendant step). */
function matches(selector: Selector, el: StyledElement, ancestors: Ancestors | null, budget: Budget): boolean {
  const { compounds, combinators } = selector;
  if (!fits(compounds[compounds.length - 1]!, el)) return false;
  let at = ancestors;
  for (let i = compounds.length - 2; i >= 0; i--) {
    const c = compounds[i]!;
    if (combinators[i] === ">") {
      if (!at || !fits(c, at.el)) return false;
      at = at.up;
      continue;
    }
    while (at && !fits(c, at.el)) {
      at = at.up;
      if (--budget.steps <= 0) return false;
    }
    if (!at) return false;
    at = at.up;
  }
  return true;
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

/** A sheet's rules at one level, as selector and body. An at-rule's selector starts with "@". */
function rulesIn(css: string): { selectors: string; body: string }[] {
  const rules: { selectors: string; body: string }[] = [];
  let at = 0;
  while (at < css.length) {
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

/** At-rules whose rules apply to a page read on a screen: read as if they weren't there. */
const READ_AT_RULE = /^@(media\s+(all|screen)|supports\b)/i;
const SETS_A_COLOUR = /(^|[;{\s])(color|-webkit-text-fill-color|background(-color|-image)?)\s*:/i;

function keyOf(c: Compound): string {
  if (c.id) return `#${c.id}`;
  if (c.classes.length) return `.${c.classes[0]}`;
  return c.tag ?? "*";
}

/** Rules of a page's `<style>` elements, by what their last compound names, keeping those that say whether text is seen. */
export class PageRules {
  private readonly byKey = new Map<string, Rule[]>();
  private order = 0;
  private rules = 0;
  /**
   * Whether every colour the sheets give is read here: not when a rule that isn't read (an at-rule's, one whose
   * selector isn't read, one past the limits) sets a colour or a background, as text's contrast can't then be told.
   */
  coloursKnown = true;

  /** `unread`: a sheet that wasn't read (one for print, say) was there: its colours can't be told. */
  constructor(sheets: string[], unread = false) {
    if (unread) this.coloursKnown = false;
    const all = sheets.join("\n");
    if (all.length > MAX_SHEET_CHARACTERS) this.coloursKnown = false;
    const css = all.slice(0, MAX_SHEET_CHARACTERS).replace(/\/\*[\s\S]*?\*\//g, "");
    // A sheet it imports can set any colour.
    if (/@import/i.test(css)) this.coloursKnown = false;
    this.read(css, 0);
  }

  private read(css: string, depth: number): void {
    for (const { selectors, body } of rulesIn(css)) {
      if (this.rules >= MAX_RULES) {
        this.coloursKnown = false;
        return;
      }
      if (!selectors.startsWith("@")) this.addRule(selectors, body);
      else if (READ_AT_RULE.test(selectors) && depth < MAX_AT_DEPTH) this.read(body, depth + 1);
      else if (SETS_A_COLOUR.test(body)) this.coloursKnown = false;
    }
  }

  private addRule(selectors: string, body: string): void {
    const parsed = selectors.split(",").map(selectorOf);
    const unread = parsed.some((s) => s === null) || body.length > MAX_DECLARATIONS;
    if (unread && SETS_A_COLOUR.test(body)) this.coloursKnown = false;
    const style = new Map([...declarations(body)].filter(([property]) => TELLING.test(property)));
    // A rule too long to read can't be told: it is taken to hide what it matches.
    if (body.length > MAX_DECLARATIONS) style.set("display", "none");
    if (!style.size) return;
    for (const selector of parsed) {
      if (!selector) continue;
      this.rules++;
      const rule = { selector, style, weight: weightOf(selector), order: this.order++ };
      const key = keyOf(selector.compounds[selector.compounds.length - 1]!);
      const list = this.byKey.get(key) ?? [];
      list.push(rule);
      this.byKey.set(key, list);
    }
  }

  get size(): number {
    return this.byKey.size;
  }

  /** The style the rules give an element, in the order they apply. */
  styleOf(el: StyledElement, ancestors: Ancestors | null): Style {
    const style: Style = new Map();
    if (!this.byKey.size) return style;
    const id = el.getAttribute("id");
    const keys = ["*", el.tagName.toLowerCase(), ...(id ? [`#${id}`] : []), ...[...classesOf(el)].map((c) => `.${c}`)];
    const matching = new Set<Rule>();
    const budget: Budget = { steps: MAX_ANCESTOR_STEPS };
    for (const key of keys) {
      for (const rule of this.byKey.get(key) ?? []) if (!matching.has(rule) && matches(rule.selector, el, ancestors, budget)) matching.add(rule);
    }
    const ordered = [...matching].sort((a, b) => a.weight - b.weight || a.order - b.order);
    for (const rule of ordered) for (const [property, value] of rule.style) style.set(property, value);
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

/** CSS's named colours, as hex. */
const NAMED_LIST =
  "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 " +
  "blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 " +
  "chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b " +
  "darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgrey a9a9a9 darkgreen 006400 darkkhaki bdb76b darkmagenta 8b008b " +
  "darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f " +
  "darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 " +
  "deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 " +
  "fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 grey 808080 green 008000 " +
  "greenyellow adff2f honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa " +
  "lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff " +
  "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgrey d3d3d3 lightgreen 90ee90 lightpink ffb6c1 lightsalmon ffa07a " +
  "lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 " +
  "lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd " +
  "mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a " +
  "mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 " +
  "navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 " +
  "palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 " +
  "peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f " +
  "royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d " +
  "silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f " +
  "steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 " +
  "white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32";

function namedColours(): Map<string, string> {
  const words = NAMED_LIST.split(" ");
  const named = new Map<string, string>();
  for (let i = 0; i + 1 < words.length; i += 2) named.set(words[i]!, words[i + 1]!);
  return named;
}
const NAMED = namedColours();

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

/** A function's arguments, whether written with commas or spaces (and a slash before the alpha). */
const argumentsOf = (args: string) => args.split(/[\s,/]+/).filter(Boolean);

function fromRgb(args: string): Rgba | null {
  const parts = argumentsOf(args);
  if (parts.length < 3 || parts.length > 4) return null;
  const alpha = parts[3] === undefined ? 1 : amount(parts[3], 1);
  const [r, g, b] = parts.slice(0, 3).map((p) => amount(p, 255));
  if ([r, g, b, alpha].some((n) => !Number.isFinite(n))) return null;
  return { r: r!, g: g!, b: b!, a: alpha };
}

const HUE_UNIT: Record<string, number> = { "": 1, deg: 1, turn: 360, rad: 180 / Math.PI, grad: 0.9 };

/** A saturation or lightness, from 0 to 1 (`50%`, or `50` in the newer syntax). */
const fraction = (text: string) => Number.parseFloat(text) / 100;

function fromHsl(args: string): Rgba | null {
  const parts = argumentsOf(args);
  if (parts.length < 3 || parts.length > 4) return null;
  const hue = /^(-?[\d.]+)(deg|turn|rad|grad|)$/.exec(parts[0]!);
  if (!hue) return null;
  const h = ((((Number(hue[1]) * HUE_UNIT[hue[2]!]!) % 360) + 360) % 360) / 360;
  const s = fraction(parts[1]!);
  const l = fraction(parts[2]!);
  const alpha = parts[3] === undefined ? 1 : amount(parts[3], 1);
  if ([h, s, l, alpha].some((n) => !Number.isFinite(n))) return null;
  // CSS Color 4's conversion.
  const channel = (n: number) => {
    const k = (n + h * 12) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return { r: channel(0), g: channel(8), b: channel(4), a: alpha };
}

/** A colour the page names, or null when it isn't one this can read (a variable, `currentColor`, oklch(), color-mix()…). */
export function parseColor(value: string | undefined): Rgba | null {
  const text = (value ?? "").trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(text);
  if (hex) return fromHex(hex[1]!);
  const rgb = /^rgba?\(([^()]{1,80})\)$/.exec(text);
  if (rgb) return fromRgb(rgb[1]!);
  const hsl = /^hsla?\(([^()]{1,80})\)$/.exec(text);
  if (hsl) return fromHsl(hsl[1]!);
  const named = NAMED.get(text);
  return named ? fromHex(named) : null;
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

/** Words of the `background` shorthand that say nothing of its colour. */
const BACKGROUND_WORDS = /^(none|initial|unset|revert|no-repeat|repeat(-x|-y)?|space|round|center|top|bottom|left|right|fixed|scroll|local|cover|contain|auto|(padding|border|content)-box|text|-?[\d.]+(px|em|rem|%|vw|vh)?)$/;

/** What a background says: a colour, "picture" (an image or gradient), "unknown" (a colour this can't read), or null (nothing). */
export type Background = Rgba | "picture" | "unknown" | null;

/** The colour of a `background-color`. */
function backgroundColour(value: string): Background {
  const colour = parseColor(value);
  if (colour) return colour;
  if (/^(inherit|initial|unset|revert)$/.test(value)) return null;
  return "unknown";
}

/** The colour the `background` shorthand gives, if it says one. */
function shorthandColour(value: string): Background {
  const words = value.split(/\s+(?![^()]*\))/).filter(Boolean);
  const named = words.find((word) => parseColor(word) !== null);
  if (named) return parseColor(named);
  if (words.every((word) => BACKGROUND_WORDS.test(word))) return null;
  return "unknown";
}

/** What a style puts behind text. A picture (any image or gradient) makes the text's contrast impossible to tell. */
export function backgroundOf(style: Style): Background {
  const image = style.get("background-image") ?? "";
  const shorthand = style.get("background");
  if (/url\(|gradient\(|image-set\(|element\(|paint\(/.test(image + (shorthand ?? ""))) return "picture";
  if (image && image !== "none") return "unknown";
  const colour = style.get("background-color");
  if (colour !== undefined) return backgroundColour(colour);
  if (shorthand === undefined) return null;
  return shorthandColour(shorthand);
}
