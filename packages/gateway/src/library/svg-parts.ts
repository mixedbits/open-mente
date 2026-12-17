import { Parser } from "htmlparser2";
import { readCss } from "./original-css.ts";

/**
 * How much an SVG makes a browser draw (OV2, D135). A part of one can be drawn again by reference (`<use>`, a pattern,
 * a mask, a marker), and that part can do so too: twenty small groups, each drawing the one before twice, are a million
 * shapes. Browsers draw them all, and the app stands still meanwhile. So what the references add is counted first, and
 * never too low: where it can't be told, the answer is Infinity.
 */

interface Part {
  name: string;
  id: string;
  classes: string[];
  inSvg: boolean;
  parent: Part | null;
  children: Part[];
  /** How many corners its own line has, at most: a marker can be drawn at each. */
  corners: number;
  refs: Ref[];
}
interface Ref {
  id: string;
  /** "once": drawn for this part. "each": for every part in it, as a fill is inherited. "corner": at every corner in it. */
  drawn: "once" | "each" | "corner";
}
/** A rule of a style sheet that draws by reference. */
interface StyleRule {
  selectors: string[];
  refs: Ref[];
}

/** More than this isn't looked through: parts, how deep they nest, and references of a style sheet times parts. */
const MAX_PARTS = 300_000;
const MAX_DEPTH = 700;
const MAX_STYLE_MATCHES = 1_000_000;
/** A larger number of entities, or longer ones, is no drawing program's. */
const MAX_ENTITY_USES = 10_000;
const MAX_ENTITY_LENGTH = 200;
/** A mask or filter is drawn on a surface of its own, which costs as much as this many shapes. */
const SURFACE_PARTS = 50;

/** SVG's attributes that can name a part to draw. */
const DRAWING_ATTRIBUTE = /^(fill|stroke|filter|mask|clip-path|marker-(start|mid|end))$/;

const localName = (name: string) => name.slice(name.indexOf(":") + 1).toLowerCase();

function drawnFor(property: string): Ref["drawn"] {
  if (/^marker/.test(property)) return "corner";
  // A custom property can be used for any of these, by every part inside.
  return /^(fill|stroke|--)/.test(property) ? "each" : "once";
}

/** The parts of the same file a style names, from its text as `readCss` writes it: "fill: url(#a)". */
function styleRefs(declarations: string): Ref[] {
  const refs: Ref[] = [];
  for (const declaration of declarations.split(";")) {
    const property = declaration.slice(0, declaration.indexOf(":")).trim().toLowerCase();
    for (const [, id] of declaration.matchAll(/url\(#([^)]+)\)/g)) {
      refs.push({ id: id!, drawn: drawnFor(property) });
      if (property.startsWith("--")) refs.push({ id: id!, drawn: "corner" });
    }
  }
  return refs;
}

class NotCountable extends Error {}

/** A style's text as a browser reads it. Only parts of its own file and plain pictures may be named: anything else can draw more. */
function plainCss(css: string): string {
  const OWN = "https://own.invalid/";
  return readCss(css, OWN)
    .map((piece) => {
      if (typeof piece === "string") return piece;
      if ("sheet" in piece || piece.file === OWN || isUnknownData(piece.file)) throw new NotCountable();
      return "none";
    })
    .join("");
}

/** A `data:` address that isn't a plain picture: another SVG, or a style sheet. */
function isUnknownData(address: string): boolean {
  // An address is read without its spaces and line ends.
  const start = address.slice(0, 200).replace(/[\0- ]/g, "");
  return /^data:/i.test(start) && !/^data:(image\/(png|jpe?g|gif|webp|avif)\b|font\/|application\/(x-)?font)/i.test(start);
}

/** The rules of a sheet that draw by reference. What can't be told of a selector makes it match more, never less. */
function styleRules(css: string): StyleRule[] {
  const rules: StyleRule[] = [];
  const open: string[] = [];
  let start = 0;
  const text = plainCss(css).replace(/"[^"]*"|\/\*\*\//g, "");
  const declared = (end: number) => {
    const refs = styleRefs(text.slice(start, end));
    const prelude = open.at(-1) ?? "";
    const isSelector = !/^\s*(@|from\b|to\b|[\d.]+%)/i.test(prelude);
    if (refs.length > 0) rules.push({ selectors: isSelector ? prelude.split(",") : ["*"], refs });
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "{") {
      open.push(text.slice(start, i));
      start = i + 1;
    } else if (char === "}" || char === ";") {
      declared(i);
      if (char === "}") open.pop();
      start = i + 1;
    }
  }
  return rules;
}

/** Whether a selector's last part could be this element: the only thing looked at, so never "no" when it is "yes". */
function matcher(selector: string): (part: Part) => boolean {
  if (/[\\([&|]/.test(selector)) return () => true;
  const last = selector.trim().toLowerCase().split(/[\s>+~]+/).at(-1)!.replace(/:.*$/s, "");
  const names = last.split(/(?=[.#])/);
  const wanted = names.filter((n) => /^[.#]/.test(n));
  const name = names.find((n) => /^[^.#*]/.test(n)) ?? "";
  return (part) => (!name || part.name === name) && wanted.every((w) => (w[0] === "." ? part.classes.includes(w.slice(1)) : part.id.toLowerCase() === w.slice(1)));
}

function refsOf(name: string, attributes: Record<string, string>): Ref[] {
  const refs: Ref[] = [];
  const isAnimation = /^(animate|set$|discard$)/.test(name);
  for (const [full, value] of Object.entries(attributes)) {
    const attribute = localName(full);
    if (isUnknownData(value)) throw new NotCountable();
    // What an animation changes later isn't followed.
    if (isAnimation && (/url|\\/i.test(value) || (attribute === "attributename" && /href|class|style/i.test(value)))) throw new NotCountable();
    if (attribute === "href" && value.trim().startsWith("#") && name !== "a") refs.push({ id: value.trim().slice(1), drawn: "once" });
    else if (attribute === "style") refs.push(...styleRefs(plainCss(value)));
    else if (DRAWING_ATTRIBUTE.test(attribute)) refs.push(...styleRefs(`${attribute}:${plainCss(value)}`));
  }
  return refs;
}

/** The parts of a document, in their order. */
function readParts(markup: string, isFile: boolean): { parts: Part[]; css: string } {
  const parts: Part[] = [];
  let css = "";
  let current: Part | null = null;
  let depth = 0;
  const parser = new Parser(
    {
      onopentag(full, attributes) {
        const name = localName(full);
        depth++;
        if (depth > MAX_DEPTH || parts.length > MAX_PARTS) throw new NotCountable();
        // A browser moves what stands in a table's rows in front of the table, and so changes which part has an id first.
        if (name === "svg" && /^(table|thead|tbody|tfoot|tr|colgroup)$/.test(current?.name ?? "")) throw new NotCountable();
        const part: Part = {
          name,
          id: attributes.id ?? attributes["xml:id"] ?? "",
          classes: (attributes.class ?? "").toLowerCase().split(/\s+/),
          inSvg: isFile || name === "svg" || (current?.inSvg ?? false),
          parent: current,
          children: [],
          corners: Math.ceil(((attributes.d ?? "").length + (attributes.points ?? "").length) / 2) + 2,
          refs: refsOf(name, attributes),
        };
        current?.children.push(part);
        parts.push(part);
        current = part;
      },
      ontext(text) {
        if (isFile && current?.name === "style") css += text;
      },
      onclosetag() {
        depth--;
        current = current?.parent ?? null;
      },
    },
    { xmlMode: isFile },
  );
  parser.end(markup);
  return { parts, css };
}

function addStyles(parts: Part[], css: string): void {
  const rules = css ? styleRules(css) : [];
  if (rules.reduce((n, rule) => n + rule.refs.length, 0) * parts.length > MAX_STYLE_MATCHES) throw new NotCountable();
  for (const { selectors, refs } of rules) {
    const prelude = selectors.join(",");
    const matchers = /[([]/.test(prelude) ? [() => true] : selectors.map(matcher);
    for (const part of parts) if (matchers.some((matches) => matches(part))) part.refs.push(...refs);
  }
}

interface Drawn {
  ref: Ref;
  target: Part;
}
interface Size {
  parts: number;
  corners: number;
}

/** Counts each part once, with all it draws; the parts it needs first. Not by calling itself: a chain can be long. */
function sizesOf(parts: Part[]): Map<Part, Size> {
  // Of two parts with one id, the first is meant.
  const byId = new Map<string, Part>();
  for (const part of parts) if (part.id && part.inSvg && !byId.has(part.id)) byId.set(part.id, part);
  const drawnBy = (part: Part): Drawn[] =>
    part.refs.flatMap((ref) => {
      const target = byId.get(ref.id);
      // A gradient is cheap, whatever it has. A part that names one it is in draws nothing.
      return target && !/gradient$/.test(target.name) && !isInside(part, target) ? [{ ref, target }] : [];
    });
  const sizes = new Map<Part, Size>();
  const begun = new Set<Part>();
  for (const first of parts) {
    const todo = [first];
    while (todo.length > 0) {
      const part = todo.at(-1)!;
      if (sizes.has(part)) {
        todo.pop();
        continue;
      }
      const drawn = drawnBy(part);
      const missing = [...part.children, ...drawn.map((d) => d.target)].filter((p) => !sizes.has(p));
      if (missing.length > 0) {
        // Back at a part that waits for this one: they draw each other.
        if (begun.has(part)) throw new NotCountable();
        begun.add(part);
        for (const p of missing) todo.push(p);
        continue;
      }
      sizes.set(part, sizeOf(part, drawn, sizes));
      todo.pop();
    }
  }
  return sizes;
}

function isInside(part: Part, outer: Part): boolean {
  for (let p: Part | null = part; p; p = p.parent) if (p === outer) return true;
  return false;
}

function sizeOf(part: Part, drawn: Drawn[], sizes: Map<Part, Size>): Size {
  const size: Size = { parts: 1, corners: part.corners };
  for (const child of part.children) {
    size.parts += sizes.get(child)!.parts;
    size.corners += sizes.get(child)!.corners;
  }
  // What `<use>` brings in is inside this part, and inherits from it.
  const inside = { ...size };
  let added = 0;
  for (const { ref, target } of drawn) {
    if (ref.drawn !== "once") continue;
    const theirs = sizes.get(target)!;
    inside.parts += theirs.parts + (/^(mask|filter)$/.test(target.name) ? SURFACE_PARTS : 0);
    inside.corners += theirs.corners;
  }
  for (const { ref, target } of drawn) {
    if (ref.drawn === "each") added += sizes.get(target)!.parts * inside.parts;
    if (ref.drawn === "corner") added += sizes.get(target)!.parts * inside.corners;
  }
  return { parts: inside.parts + added, corners: inside.corners };
}

/** What is drawn by reference in a page's or a file's markup, beyond the parts it has. */
function partsByReference(markup: string, isFile: boolean): number {
  try {
    const { parts, css } = readParts(markup, isFile);
    addStyles(parts, css);
    const sizes = sizesOf(parts);
    const roots = parts.filter((part) => !part.parent);
    return roots.reduce((n, root) => n + sizes.get(root)!.parts, 0) - parts.length;
  } catch (err) {
    if (err instanceof NotCountable) return Number.POSITIVE_INFINITY;
    throw err;
  }
}

/** More than this drawn by reference, in a page or a file, is refused: a browser takes a second or more for it. */
export const MAX_PARTS_BY_REFERENCE = 50_000;

/** The shapes a page's own SVGs draw by reference. (Its style sheets can't name any: see `readCss`.) */
export const inlinePartsByReference = (body: string): number => (/<use|url\(/.test(body) ? partsByReference(body, false) : 0);

/** The text of an SVG file, its entities written out; null when a browser could read it as something else than is read here. */
function svgText(data: Uint8Array): string | null {
  const bytes = Buffer.from(data);
  if (bytes.includes(0)) return null; // UTF-16, say
  let text = bytes.toString("utf8").replace(/^﻿/, "");
  const encoding = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([^"']*)/.exec(text)?.[1] ?? "utf-8";
  if (!/^(utf-?8|us-ascii|iso-8859-\d+|windows-125\d)$/i.test(encoding)) return null;
  const entities = new Map<string, string>();
  const doctype = /<!DOCTYPE[^[>]*(?:\[([^\]]*)\]\s*)?>/.exec(text);
  for (const [, name, value] of (doctype?.[1] ?? "").matchAll(/<!ENTITY\s+([\w:.-]+)\s+["']([^"'<&%]*)["']\s*>/g)) if (!entities.has(name!)) entities.set(name!, value!);
  const rest = (doctype?.[1] ?? "").replace(/<!ENTITY\s+[\w:.-]+\s+(["'])[^"'<&%]*\1\s*>/g, "");
  if (rest.trim()) return null;
  if (doctype) text = text.replace(doctype[0], "");
  if (/<!(?!--|\[CDATA\[)|<\?xml-stylesheet/i.test(text)) return null;
  if (entities.size === 0) return text;
  const uses = text.match(/&[\w:.-]+;/g)?.length ?? 0;
  if (uses > MAX_ENTITY_USES || [...entities.values()].some((value) => value.length > MAX_ENTITY_LENGTH)) return null;
  return text.replace(/&([\w:.-]+);/g, (whole, name: string) => entities.get(name) ?? whole);
}

/** The shapes an SVG file draws by reference. */
export function filePartsByReference(data: Uint8Array): number {
  const text = svgText(data);
  return text === null ? Number.POSITIVE_INFINITY : partsByReference(text, true);
}
