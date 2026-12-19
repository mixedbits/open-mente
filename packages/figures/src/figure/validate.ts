/**
 * Reads an illustration's spec (`"type": "figure"`) into the typed model. Everything is checked here, once: numbers
 * are finite and in range, names come from the closed lists, counts are under the limits, and text is cleaned. The
 * renderer trusts the model it is given.
 *
 * Like the rest of the reader it is lenient: a key it does not know is ignored, a part it cannot read is left out, a
 * material or colour outside the lists is replaced by the default, a reference to nothing is dropped. Each of these
 * is a warning; the figure is drawn from what is left.
 */
import { type Bounds, BOUNDS, COLOR_ALIASES, LABEL_SIDES, LINK_SIDES, LINK_WITHOUT, MATERIAL_ALIASES, OBJECTS, PART_FORMATS, PART_SHAPE_ALIASES, PART_SHAPES, type PartShape } from "../format.ts";
import { LIMITS } from "../limits.ts";
import { type Bag, isBag, textOf } from "../read.ts";
import { Entry, nameIn, NO_ALIASES, titlesOf } from "../reading.ts";
import { quoted, Report } from "../report.ts";
import type { Pt } from "../svg.ts";
import { FLOW_NAMES, type FlowName } from "../theme.ts";
import { MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./materials.ts";
import type { MaterialName, ShadeName, TextureName } from "./materials.ts";
import { parsePathData } from "./pathdata.ts";
import { buildGeometry } from "./shapes.ts";
import type { Figure, Flow, LabelSides, LinkEnd, Part, Repeat, Scene, Shape } from "./types.ts";

const SHAPE_KEYS = PART_SHAPES;
type ShapeKey = PartShape;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readNumber(value: unknown, low: number, high: number, where: string, out: Report): number | undefined {
  if (!isFiniteNumber(value)) {
    out.warn(where, "must be a number");
    return undefined;
  }
  if (value < low || value > high) {
    out.warn(where, `must be between ${low} and ${high}`);
    return undefined;
  }
  return value;
}

/** A number beside a shape, such as its `width`: the fallback when the key is not there or cannot be read. */
function readOption(entry: Entry, key: string, fallback: number, bounds: Bounds, out: Report): number {
  const value = entry.raw(key);
  if (value === undefined) return fallback;
  const number = readNumber(value, bounds[0], bounds[1], `${entry.where}.${key}`, out);
  if (number === undefined) return fallback;
  entry.put(key, number);
  return number;
}

/** A whole number beside a shape, such as a tree's `depth`: read as a number in its bounds, then rounded. */
function readCount(entry: Entry, key: string, fallback: number, bounds: Bounds, out: Report): number {
  const value = entry.raw(key);
  if (value === undefined) return fallback;
  const number = readNumber(value, bounds[0], bounds[1], `${entry.where}.${key}`, out);
  if (number === undefined) return fallback;
  entry.put(key, Math.round(number));
  return Math.round(number);
}

function readPoint(value: unknown, where: string, out: Report): Pt | undefined {
  if (!Array.isArray(value) || value.length !== 2) {
    out.warn(where, "must be a point [x, y]");
    return undefined;
  }
  const x = readNumber(value[0], LIMITS.coordMin, LIMITS.coordMax, where, out);
  const y = readNumber(value[1], LIMITS.coordMin, LIMITS.coordMax, where, out);
  if (x === undefined || y === undefined) return undefined;
  return { x, y };
}

function readPoints(value: unknown, least: number, where: string, out: Report): Pt[] | undefined {
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list of points [[x, y], …]");
    return undefined;
  }
  if (value.length < least || value.length > LIMITS.outlinePoints) {
    out.warn(where, `must have ${least} to ${LIMITS.outlinePoints} points`);
    return undefined;
  }
  const points: Pt[] = [];
  for (let i = 0; i < value.length; i++) {
    const point = readPoint(value[i], `${where}[${i}]`, out);
    if (!point) return undefined;
    points.push(point);
  }
  return points;
}

/** A fixed-length list of numbers such as an ellipse's `[cx, cy, rx, ry]`; the last `optional` may be left off. */
function readNumbers(value: unknown, names: readonly string[], optional: number, where: string, out: Report): number[] | undefined {
  const shortest = names.length - optional;
  if (!Array.isArray(value) || value.length < shortest || value.length > names.length) {
    out.warn(where, `must be [${names.join(", ")}]`);
    return undefined;
  }
  const numbers: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const number = readNumber(value[i], LIMITS.coordMin, LIMITS.coordMax, `${where}[${i}]`, out);
    if (number === undefined) return undefined;
    numbers.push(number);
  }
  return numbers;
}

function readText(value: unknown, limit: number): string | undefined {
  return textOf(value, limit) || undefined;
}

/**
 * A name from a closed list. A word the list does not have is looked up among its other names; failing that it is
 * replaced by `fallback` and the spec is told which names there are.
 */
function readName<T extends string>(value: unknown, names: readonly T[], aliases: Readonly<Record<string, string>>, fallback: T, where: string, out: Report): T {
  const name = nameIn(value, names, aliases);
  if (name !== undefined) return name;
  const given = typeof value === "string" ? `"${quoted(value)}"` : "it";
  out.warn(where, `${given} is not one of: ${names.join(", ")}; "${fallback}" used`);
  return fallback;
}

/** A flag of an object: true or false, written down when it is one of the two. */
function readFlag(entry: Entry, key: string, out: Report, unsaid = false): boolean {
  const value = entry.raw(key);
  if (value === undefined) return unsaid;
  if (typeof value !== "boolean") {
    // What is neither is read as if nothing had been said.
    out.warn(`${entry.where}.${key}`, "must be true or false");
    return unsaid;
  }
  entry.put(key, value);
  return value;
}

function positive(value: number | undefined, where: string, out: Report): number | undefined {
  if (value === undefined) return undefined;
  if (value <= 0) {
    out.warn(where, "sizes must be greater than 0");
    return undefined;
  }
  return value;
}

function readTubeWidth(entry: Entry, out: Report): [number, number] | undefined {
  const value = entry.raw("width");
  const where = `${entry.where}.width`;
  const [least, most] = BOUNDS.tubeWidth;
  if (value === undefined) return [3, 3];
  if (Array.isArray(value) && value.length === 2) {
    const start = readNumber(value[0], least, most, where, out);
    const end = readNumber(value[1], least, most, where, out);
    if (start === undefined || end === undefined) return undefined;
    entry.put("width", [start, end]);
    return [start, end];
  }
  const width = readNumber(value, least, most, where, out);
  if (width === undefined) return undefined;
  entry.put("width", width);
  return [width, width];
}

type LinkSide = (typeof LINK_SIDES)[number];

/** An end of a link as the spec wrote it: text that names a part (or the middle of one of its sides), or a point. */
type LinkEndDraft = { text: string } | { at: Pt };

/**
 * What a link's end names. The whole text is an id where a part has it; otherwise `"block.left"` is the middle of
 * the left side of the part "block".
 */
function readLinkTarget(text: string, parts: ReadonlySet<string>): { id: string; side?: LinkSide } {
  if (parts.has(text)) return { id: text };
  const dot = text.lastIndexOf(".");
  const side = LINK_SIDES.find((name) => name === text.slice(dot + 1));
  if (dot <= 0 || side === undefined) return { id: text };
  return { id: text.slice(0, dot), side };
}

/** Where on a part's box a link's end sits. */
function linkSpot(box: { x: number; y: number; w: number; h: number }, side: LinkSide | undefined): Pt {
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  if (side === "left") return { x: box.x, y: middle.y };
  if (side === "right") return { x: box.x + box.w, y: middle.y };
  if (side === "top") return { x: middle.x, y: box.y };
  if (side === "bottom") return { x: middle.x, y: box.y + box.h };
  return middle;
}

function readLinkEnds(value: unknown, where: string, out: Report): [LinkEndDraft, LinkEndDraft] | undefined {
  const ends: LinkEndDraft[] = [];
  for (const entry of Array.isArray(value) ? value.slice(0, 2) : []) {
    const text = typeof entry === "string" ? readId(entry) : undefined;
    if (text !== undefined) {
      ends.push({ text });
      continue;
    }
    const at = readPoint(entry, where, out);
    if (at) ends.push({ at });
  }
  if (ends.length === 2) return [ends[0]!, ends[1]!];
  out.warn(where, 'must be two ends, each the id of a part ("id", or "id.left", .right, .top, .bottom) or a point [x, y]');
  return undefined;
}

function writtenPoints(points: readonly Pt[]): number[][] {
  return points.map((point) => [point.x, point.y]);
}

function readShape(entry: Entry, key: ShapeKey, value: unknown, out: Report): Shape | undefined {
  const where = entry.where;
  const at = `${where}.${key}`;
  switch (key) {
    case "link": {
      // A rod whose ends are found once every part is known: until then it lies at the origin.
      if (!readLinkEnds(value, at, out)) return undefined;
      const width = readOption(entry, "width", 4, BOUNDS.rodWidth, out);
      const rod: Shape = { kind: "capsule", a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, width };
      // Coils that cannot be read leave a plain rod, as none would.
      const coils = readCount(entry, "coils", 0, BOUNDS.coils, out);
      if (coils > 0) rod.coils = coils;
      return rod;
    }
    case "blob":
    case "poly": {
      const points = readPoints(value, 3, at, out);
      if (!points) return undefined;
      entry.putShape(key, writtenPoints(points));
      return { kind: key, points };
    }
    case "path": {
      if (typeof value !== "string") {
        out.warn(at, 'must be path data text, such as "M10 10 C20 0 40 0 50 10 L50 40 Z"');
        return undefined;
      }
      const parsed = parsePathData(value);
      if (!parsed.ok) {
        out.warn(at, parsed.error);
        return undefined;
      }
      entry.putShape(key, value);
      return { kind: "path", subpaths: parsed.subpaths };
    }
    case "ellipse": {
      const numbers = readNumbers(value, ["cx", "cy", "rx", "ry"], 1, at, out);
      if (!numbers) return undefined;
      const rx = positive(numbers[2], at, out);
      if (rx === undefined) return undefined;
      // A circle gives one radius.
      const ry = numbers[3] === undefined ? rx : positive(numbers[3], at, out);
      if (ry === undefined) return undefined;
      const rot = readOption(entry, "turn", 0, BOUNDS.partTurn, out);
      entry.putShape(key, numbers);
      return { kind: "ellipse", cx: numbers[0]!, cy: numbers[1]!, rx, ry, rot };
    }
    case "rect": {
      const numbers = readNumbers(value, ["x", "y", "w", "h"], 0, at, out);
      if (!numbers) return undefined;
      const w = positive(numbers[2], at, out);
      const h = positive(numbers[3], at, out);
      if (w === undefined || h === undefined) return undefined;
      const r = readOption(entry, "r", 0, BOUNDS.rectRadius, out);
      entry.putShape(key, numbers);
      return { kind: "rect", x: numbers[0]!, y: numbers[1]!, w, h, r: Math.min(r, w / 2, h / 2) };
    }
    case "capsule": {
      const numbers = readNumbers(value, ["x1", "y1", "x2", "y2"], 0, at, out);
      if (!numbers) return undefined;
      const width = readOption(entry, "width", 4, BOUNDS.rodWidth, out);
      entry.putShape(key, numbers);
      return { kind: "capsule", a: { x: numbers[0]!, y: numbers[1]! }, b: { x: numbers[2]!, y: numbers[3]! }, width };
    }
    case "ring": {
      const numbers = readNumbers(value, ["cx", "cy", "outer", "inner"], 0, at, out);
      if (!numbers) return undefined;
      const outer = positive(numbers[2], at, out);
      const inner = positive(numbers[3], at, out);
      if (outer === undefined || inner === undefined) return undefined;
      if (inner >= outer) {
        out.warn(at, "the inner radius must be smaller than the outer");
        return undefined;
      }
      entry.putShape(key, numbers);
      return { kind: "ring", cx: numbers[0]!, cy: numbers[1]!, outer, inner };
    }
    case "sector": {
      if (!Array.isArray(value) || value.length !== 5) {
        out.warn(at, "must be [cx, cy, r, fromDegrees, toDegrees]");
        return undefined;
      }
      const [least, most] = BOUNDS.sectorAngle;
      const cx = readNumber(value[0], LIMITS.coordMin, LIMITS.coordMax, at, out);
      const cy = readNumber(value[1], LIMITS.coordMin, LIMITS.coordMax, at, out);
      const r = positive(readNumber(value[2], 0, LIMITS.coordMax, at, out), at, out);
      const from = readNumber(value[3], least, most, at, out);
      const to = readNumber(value[4], least, most, at, out);
      if (cx === undefined || cy === undefined || r === undefined || from === undefined || to === undefined) return undefined;
      const sweep = Math.abs(to - from);
      if (sweep < 1 || sweep > 359) {
        out.warn(at, "the two angles must be 1 to 359 degrees apart");
        return undefined;
      }
      const inner = readOption(entry, "inner", 0, [0, r * 0.98], out);
      entry.putShape(key, [cx, cy, r, from, to]);
      return { kind: "sector", cx, cy, r, inner, from: Math.min(from, to), to: Math.max(from, to) };
    }
    case "band": {
      if (!Array.isArray(value) || value.length !== 2) {
        out.warn(at, "must be [topPoints, bottomPoints]");
        return undefined;
      }
      const top = readPoints(value[0], 2, `${at}[0]`, out);
      const bottom = readPoints(value[1], 2, `${at}[1]`, out);
      if (!top || !bottom) return undefined;
      entry.putShape(key, [writtenPoints(top), writtenPoints(bottom)]);
      return { kind: "band", top, bottom };
    }
    case "tube": {
      const points = readPoints(value, 2, at, out);
      const width = readTubeWidth(entry, out);
      if (!points || !width) return undefined;
      entry.putShape(key, writtenPoints(points));
      return { kind: "tube", points, widthStart: width[0], widthEnd: width[1] };
    }
    case "tree": {
      const root = readPoint(value, at, out);
      if (!root) return undefined;
      const length = readOption(entry, "length", 20, BOUNDS.treeLength, out);
      entry.putShape(key, [root.x, root.y]);
      return {
        kind: "tree",
        root,
        angle: readOption(entry, "angle", 90, BOUNDS.treeAngle, out),
        length,
        depth: readCount(entry, "depth", 3, [1, LIMITS.treeDepth], out),
        spread: readOption(entry, "spread", 32, BOUNDS.treeSpread, out),
        width: readOption(entry, "width", Math.max(0.8, length / 9), BOUNDS.treeWidth, out),
        seed: readCount(entry, "seed", 1, BOUNDS.seed, out),
      };
    }
  }
}

/** A part as read, before the ids it refers to are looked up. */
type PartDraft = { part: Part; entry: Entry; id?: string; inId?: string; fuseId?: string; repeatInId?: string; repeat?: Entry; linkEnds?: [LinkEndDraft, LinkEndDraft]; where: string };

/** The id of a part, as the spec wrote it. Ids only join parts to each other; none is ever written into the SVG. */
function readId(value: unknown): string | undefined {
  return textOf(value, 40) || undefined;
}

function readRepeat(value: unknown, where: string, out: Report): { repeat: Repeat; insideId?: string; entry: Entry } | undefined {
  if (!isBag(value)) {
    out.warn(where, 'must be {"along": points, "count": n} or {"in": id, "count": n}; ignored');
    return undefined;
  }
  const entry = new Entry(value, OBJECTS.repeat, where, out);
  const count = readCount(entry, "count", 6, [1, LIMITS.repeatCount], out);
  const along = entry.raw("along");
  const inside = entry.raw("in");
  if ((along !== undefined) === (inside !== undefined)) {
    out.warn(where, 'needs exactly one of "along" or "in"; ignored');
    return undefined;
  }
  if (along !== undefined) {
    const path = readPoints(along, 2, `${where}.along`, out);
    if (!path) return undefined;
    entry.put("along", writtenPoints(path));
    if (entry.raw("seed") !== undefined) out.warn(`${where}.seed`, 'goes with "in", where copies are scattered; ignored along a path');
    const follow = readFlag(entry, "follow", out, true);
    return { repeat: { mode: "along", path, count, turn: follow }, entry };
  }
  const insideId = readId(inside);
  if (!insideId) {
    out.warn(`${where}.in`, "must be the id of another part; ignored");
    return undefined;
  }
  const seed = readCount(entry, "seed", 1, BOUNDS.seed, out);
  const follow = readFlag(entry, "follow", out);
  return { repeat: { mode: "inside", target: -1, count, seed, turn: follow }, insideId, entry };
}

type NamedShape = { key: ShapeKey; value: unknown; written: string };

/** The one shape a part names, under the engine's own word for it; nothing if it names none or several. */
function shapeOf(raw: Bag): NamedShape | undefined {
  let found: NamedShape | undefined;
  let count = 0;
  for (const written of Object.keys(raw)) {
    let key: ShapeKey | undefined = PART_SHAPE_ALIASES[written];
    if ((SHAPE_KEYS as readonly string[]).includes(written)) key = written as ShapeKey;
    if (key === undefined || raw[written] === undefined) continue;
    count++;
    found = { key, value: raw[written], written };
  }
  if (count !== 1) return undefined;
  return found;
}

function readPart(raw: unknown, where: string, out: Report): PartDraft | undefined {
  if (!isBag(raw)) {
    out.leftOut(where, "is not an object; left out");
    return undefined;
  }
  const named = shapeOf(raw);
  if (!named) {
    out.leftOut(where, `needs exactly one shape (${SHAPE_KEYS.join(", ")}); left out`);
    return undefined;
  }
  const entry = new Entry(raw, PART_FORMATS[named.key], where, out, [named.written]);

  const shape = readShape(entry, named.key, named.value, out);
  if (!shape) {
    out.leftOut(where, "left out: its shape could not be read");
    return undefined;
  }
  let material: MaterialName = "grey";
  const givenMaterial = entry.raw("material");
  if (givenMaterial !== undefined) {
    const name = nameIn<MaterialName>(givenMaterial, MATERIAL_NAMES, MATERIAL_ALIASES);
    if (name === undefined) material = readName<MaterialName>(givenMaterial, MATERIAL_NAMES, MATERIAL_ALIASES, "grey", `${where}.material`, out);
    else material = name;
    if (name !== undefined) entry.put("material", name);
  }

  const part: Part = { shape, material, cut: readFlag(entry, "cut", out) };
  // How it is shaded and what lies on it: read, and not part of the format.
  if (entry.raw("texture") !== undefined) {
    part.texture = readName<TextureName>(entry.raw("texture"), TEXTURE_NAMES, NO_ALIASES, "none", `${where}.texture`, out);
    entry.put("texture", part.texture);
  }
  if (entry.raw("shade") !== undefined) {
    part.shade = readName<ShadeName>(entry.raw("shade"), SHADE_NAMES, NO_ALIASES, "round", `${where}.shade`, out);
    entry.put("shade", part.shade);
  }
  part.label = entry.text("label", LIMITS.label) || undefined;
  part.note = entry.text("note", LIMITS.note) || undefined;
  if (entry.raw("anchor") !== undefined) {
    part.anchor = readPoint(entry.raw("anchor"), `${where}.anchor`, out);
    if (part.anchor !== undefined) entry.put("anchor", [part.anchor.x, part.anchor.y]);
  }

  const draft: PartDraft = { part, entry, where, id: readId(entry.raw("id")), inId: readId(entry.raw("in")), fuseId: readId(entry.raw("fuse")) };
  if (draft.id !== undefined) entry.put("id", out.ids.declare(draft.id));
  if (named.key === "link") {
    // Read a second time without a report: what is wrong with it has been said.
    draft.linkEnds = readLinkEnds(named.value, where, new Report());
    for (const key of LINK_WITHOUT) {
      if (raw[key] !== undefined) out.warn(`${where}.${key}`, "a link is not clipped, fused or repeated; ignored");
    }
    draft.inId = undefined;
    draft.fuseId = undefined;
    return draft;
  }
  if (entry.raw("repeat") === undefined) return draft;
  if (named.key === "tree" || named.key === "tube") {
    out.warn(`${where}.repeat`, "a tree or a tube can't be repeated; ignored");
    return draft;
  }
  const read = readRepeat(entry.raw("repeat"), `${where}.repeat`, out);
  if (!read) return draft;
  part.repeat = read.repeat;
  draft.repeatInId = read.insideId;
  draft.repeat = read.entry;
  // Copies scattered in another part are written down once that part is found: without it there are none.
  if (read.repeat.mode === "along") entry.put("repeat", read.entry.canon);
  if (draft.fuseId) {
    out.warn(`${where}.fuse`, "a repeated part can't be fused; ignored");
    draft.fuseId = undefined;
  }
  return draft;
}

function readFlowColours(entry: Entry, out: Report): [FlowName, FlowName] {
  const value = entry.raw("color");
  const where = `${entry.where}.color`;
  if (value === undefined) return ["dark", "dark"];
  if (Array.isArray(value) && value.length === 2) {
    const from = readName<FlowName>(value[0], FLOW_NAMES, COLOR_ALIASES, "dark", where, out);
    const to = readName<FlowName>(value[1], FLOW_NAMES, COLOR_ALIASES, "dark", where, out);
    entry.put("color", [from, to]);
    return [from, to];
  }
  const colour = readName<FlowName>(value, FLOW_NAMES, COLOR_ALIASES, "dark", where, out);
  entry.put("color", colour);
  return [colour, colour];
}

function readFlow(raw: unknown, where: string, out: Report): { flow: Flow; written: Bag | undefined } | undefined {
  if (!isBag(raw)) {
    out.leftOut(where, "is not an object; left out");
    return undefined;
  }
  const entry = new Entry(raw, OBJECTS.flow, where, out);
  const points = readPoints(entry.raw("path"), 2, `${where}.path`, out);
  if (!points) {
    out.leftOut(where, "left out: its path could not be read");
    return undefined;
  }
  entry.put("path", writtenPoints(points));
  const colours = readFlowColours(entry, out);
  const id = readId(entry.raw("id"));
  if (id !== undefined) entry.put("id", out.ids.declare(id));
  const flow: Flow = {
    id,
    points,
    from: colours[0],
    to: colours[1],
    // How bold the arrow is: read, and not part of the format.
    width: readOption(entry, "width", 2.2, BOUNDS.flowWidth, out),
    label: entry.text("label", LIMITS.label) || undefined,
    note: entry.text("note", LIMITS.note) || undefined,
  };
  return { flow, written: entry.canon };
}

function readList(value: unknown, limit: number, where: string, out: Report): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list; ignored");
    return [];
  }
  if (out.tooMany(where, value.length, limit)) return [];
  return value;
}

function readDrafts(value: unknown, where: string, out: Report): PartDraft[] {
  const drafts: PartDraft[] = [];
  const list = readList(value, LIMITS.parts, where, out);
  for (let i = 0; i < list.length; i++) {
    const draft = readPart(list[i], `${where}[${i}]`, out);
    if (draft) drafts.push(draft);
  }
  return drafts;
}

function readFlows(value: unknown, where: string, out: Report): { flows: Flow[]; written: Bag[] } {
  const flows: Flow[] = [];
  const written: Bag[] = [];
  const list = readList(value, LIMITS.flows, where, out);
  for (let i = 0; i < list.length; i++) {
    const read = readFlow(list[i], `${where}[${i}]`, out);
    if (!read) continue;
    flows.push(read.flow);
    if (read.written !== undefined) written.push(read.written);
  }
  return { flows, written };
}

function writtenParts(drafts: readonly PartDraft[]): Bag[] {
  const written: Bag[] = [];
  for (const draft of drafts) {
    const canon = draft.entry.canon;
    if (canon === undefined) continue;
    // A link with an end that names nothing was left out: its ends were never written down.
    if (draft.linkEnds !== undefined && canon["link"] === undefined) continue;
    written.push(canon);
  }
  return written;
}

/** Whether following `inside` from a part ever comes back to it, or runs deeper than the limit. */
function clipChainProblem(parts: readonly Part[], start: number): string | undefined {
  let current = parts[start]!.inside;
  let depth = 0;
  while (current !== undefined) {
    depth++;
    if (current === start) return 'its "in" chain comes back to itself';
    if (depth > LIMITS.clipDepth) return `"in" is nested more than ${LIMITS.clipDepth} deep`;
    current = parts[current]!.inside;
  }
  return undefined;
}

/** Looks up the ids the drafts refer to and returns the finished parts of one scene. */
function linkParts(given: readonly PartDraft[], out: Report): Part[] {
  // A link with an end that names nothing, itself or another link has nowhere to go: it is left out before the
  // parts are numbered, so no other reference is thrown off by it.
  const shapes = new Set<string>();
  for (const draft of given) if (draft.id && draft.linkEnds === undefined) shapes.add(draft.id);
  const targetOf = (end: LinkEndDraft): { id: string; side?: LinkSide } | undefined => ("text" in end ? readLinkTarget(end.text, shapes) : undefined);
  const drafts = given.filter((draft) => {
    for (const end of draft.linkEnds ?? []) {
      const target = targetOf(end);
      if (target === undefined || shapes.has(target.id)) continue;
      out.leftOut(`${draft.where}.link`, `no part to attach to has the id "${quoted(target.id)}"; left out`);
      return false;
    }
    return true;
  });
  const indexById = new Map<string, number>();
  drafts.forEach((draft, index) => {
    if (!draft.id) return;
    if (indexById.has(draft.id)) out.warn(`${draft.where}.id`, `"${quoted(draft.id)}" is used twice; references go to the later part`);
    indexById.set(draft.id, index);
  });

  const lookUp = (id: string | undefined, self: number, where: string): number | undefined => {
    if (id === undefined) return undefined;
    const index = indexById.get(id);
    if (index === undefined) out.warn(where, `no part has the id "${quoted(id)}"; ignored`);
    else if (index === self) out.warn(where, "a part can't refer to itself; ignored");
    else return index;
    return undefined;
  };

  // Each part is copied so that a part shared by several panels is linked separately in each of them.
  const parts = drafts.map((draft) => ({ ...draft.part, id: draft.id }));
  let repeatTotal = 0;
  drafts.forEach((draft, index) => {
    const part = parts[index]!;
    part.inside = lookUp(draft.inId, index, `${draft.where}.in`);
    part.fuse = lookUp(draft.fuseId, index, `${draft.where}.fuse`);
    if (part.inside !== undefined && draft.inId !== undefined) draft.entry.put("in", out.ids.declare(draft.inId));
    if (part.fuse !== undefined && draft.fuseId !== undefined) draft.entry.put("fuse", out.ids.declare(draft.fuseId));
    if (!part.repeat) return;
    if (repeatTotal + part.repeat.count > LIMITS.repeatTotal) {
      out.leftOut(`${draft.where}.repeat`, `repeats add up to more than ${LIMITS.repeatTotal} copies; this one is drawn once`);
      part.repeat = undefined;
      return;
    }
    repeatTotal += part.repeat.count;
    if (part.repeat.mode === "inside") {
      const target = lookUp(draft.repeatInId, index, `${draft.where}.repeat.in`);
      if (target === undefined) part.repeat = undefined;
      else part.repeat = { ...part.repeat, target };
      if (target !== undefined && draft.repeatInId !== undefined && draft.repeat !== undefined) {
        draft.repeat.put("in", out.ids.declare(draft.repeatInId));
        draft.entry.put("repeat", draft.repeat.canon);
      }
      // A scattered part belongs to the region it is scattered in: it is clipped to it, and later scatters keep off it.
      part.inside ??= target;
    }
  });

  // A link's ends: the middle of each part it names, as that part is drawn.
  drafts.forEach((draft, index) => {
    if (draft.linkEnds === undefined) return;
    const written: unknown[] = [];
    const ends = draft.linkEnds.map((end, k): LinkEnd | undefined => {
      if ("at" in end) {
        written.push([end.at.x, end.at.y]);
        return { at: end.at };
      }
      const named = readLinkTarget(end.text, shapes);
      const target = lookUp(named.id, index, `${draft.where}.link[${k}]`);
      if (target === undefined) return undefined;
      const id = out.ids.declare(named.id);
      written.push(named.side === undefined ? id : `${id}.${named.side}`);
      const box = buildGeometry(parts[target]!.shape, { scale: 1, dx: 0, dy: 0 }).box;
      return { at: linkSpot(box, named.side), part: target };
    });
    if (written.length === 2) draft.entry.putShape("link", written);
    const part = parts[index]!;
    const [from, to] = ends;
    // An end that names no part leaves a rod of no length, which is not drawn.
    if (from === undefined || to === undefined || part.shape.kind !== "capsule") return;
    part.shape = { ...part.shape, a: from.at, b: to.at };
    part.link = { from, to };
  });

  // What is left of a reference that can't be drawn is dropped, one part at a time, so no loop survives.
  drafts.forEach((draft, index) => {
    const part = parts[index]!;
    const problem = clipChainProblem(parts, index);
    if (problem) {
      out.warn(`${draft.where}.in`, `${problem}; ignored`);
      part.inside = undefined;
    }
    if (part.inside !== undefined && parts[part.inside]!.repeat) {
      out.warn(`${draft.where}.in`, "a part can't be inside a repeated part; ignored");
      part.inside = undefined;
    }
    // A fused part joins the body of a part that is itself not fused, so a group has one root and no loops.
    if (part.fuse !== undefined && parts[part.fuse]!.fuse !== undefined) {
      out.warn(`${draft.where}.fuse`, "must name a part that is not itself fused; ignored");
      part.fuse = undefined;
    }
  });
  return parts;
}

function withoutLabels(draft: PartDraft): PartDraft {
  return { ...draft, part: { ...draft.part, label: undefined, note: undefined } };
}

function readPanels(top: Entry, out: Report): Bag[] {
  const panels: Bag[] = [];
  const list = readList(top.raw("panels"), LIMITS.panels, "panels", out);
  for (let index = 0; index < list.length; index++) {
    const panel = list[index];
    if (isBag(panel)) panels.push(panel);
    else out.leftOut(`panels[${index}]`, "is not an object; left out");
  }
  return panels;
}

function readScenes(top: Entry, out: Report): { scenes: Scene[]; panelled: boolean } {
  const sharedDrafts = readDrafts(top.raw("parts"), "parts", out);
  const shared = readFlows(top.raw("flows"), "flows", out);
  const panels = readPanels(top, out);
  let scenes: Scene[] = [];
  const writtenPanels: Bag[] = [];
  if (panels.length === 0) scenes = [{ parts: linkParts(sharedDrafts, out), flows: shared.flows }];

  panels.forEach((bag, index) => {
    const where = `panels[${index}]`;
    const panel = new Entry(bag, OBJECTS.panel, where, out);
    // The figure's own parts are drawn in every panel and labelled in the first only.
    const own = readDrafts(panel.raw("parts"), `${where}.parts`, out);
    const ownFlows = readFlows(panel.raw("flows"), `${where}.flows`, out);
    const drafts = [...(index === 0 ? sharedDrafts : sharedDrafts.map(withoutLabels)), ...own];
    const flows = [...shared.flows, ...ownFlows.flows];
    out.tooMany(`${where}.parts with the shared ones`, drafts.length, LIMITS.parts);
    out.tooMany(`${where}.flows with the shared ones`, flows.length, LIMITS.flows);
    scenes.push({
      title: panel.text("title", LIMITS.label) || undefined,
      note: panel.text("note", LIMITS.note) || undefined,
      parts: linkParts(drafts.slice(0, LIMITS.parts), out),
      flows: flows.slice(0, LIMITS.flows),
    });
    if (own.length > 0) panel.put("parts", writtenParts(own));
    if (ownFlows.written.length > 0) panel.put("flows", ownFlows.written);
    if (panel.canon !== undefined) writtenPanels.push(panel.canon);
  });
  if (sharedDrafts.length > 0) top.put("parts", writtenParts(sharedDrafts));
  if (shared.written.length > 0) top.put("flows", shared.written);
  if (writtenPanels.length > 0) top.put("panels", writtenPanels);
  return { scenes, panelled: panels.length > 0 };
}

/** Reads the value of an illustration's spec, already known to be an object. */
export function readIllustration(raw: Bag, out: Report): Figure | undefined {
  const top = new Entry(raw, OBJECTS.figure, "spec", out);
  const { scenes, panelled } = readScenes(top, out);
  if (out.failed) return undefined;
  let labels: LabelSides = "both";
  if (top.raw("labels") !== undefined) {
    labels = readName<LabelSides>(top.raw("labels"), LABEL_SIDES, NO_ALIASES, "both", "labels", out);
    top.put("labels", labels);
  }
  const figure: Figure = { type: "figure", ...titlesOf(top), labels, panelled, scenes };
  if (top.raw("columns") !== undefined) figure.columns = readCount(top, "columns", 2, BOUNDS.columns, out);

  const drawsSomething = scenes.some((scene) => scene.parts.length > 0 || scene.flows.length > 0);
  if (!drawsSomething) {
    out.error("parts", 'nothing to draw: an illustration needs "parts", each with one shape');
    return undefined;
  }
  out.spec = top.canon;
  return figure;
}
