/**
 * Reads an illustration's spec (`"type": "figure"`) into the typed model. Everything is checked here, once: numbers
 * are finite and in range, names come from the closed lists, counts are under the limits, and text is cleaned. The
 * renderer trusts the model it is given.
 *
 * Like the rest of the reader it is lenient: a key it does not know is ignored, a part it cannot read is left out, a
 * material or colour outside the lists is replaced by the default, a reference to nothing is dropped. Each of these
 * is a warning; the figure is drawn from what is left.
 */
import { LIMITS } from "../limits.ts";
import { type Bag, isBag, textOf, titlesOf, wordOf } from "../read.ts";
import { quoted, Report } from "../report.ts";
import type { Pt } from "../svg.ts";
import { FLOW_NAMES, type FlowName } from "../theme.ts";
import { MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./materials.ts";
import type { MaterialName, ShadeName, TextureName } from "./materials.ts";
import { parsePathData } from "./pathdata.ts";
import { buildGeometry } from "./shapes.ts";
import type { Figure, Flow, LabelSides, LinkEnd, Part, Repeat, Scene, Shape } from "./types.ts";

const SHAPE_KEYS = ["blob", "poly", "path", "ellipse", "rect", "capsule", "ring", "sector", "band", "tube", "tree", "link"] as const;
type ShapeKey = (typeof SHAPE_KEYS)[number];

/** Other words a spec may use for a shape. */
const SHAPE_ALIASES: Record<string, ShapeKey> = { circle: "ellipse", polygon: "poly" };

/** The keys that go with each shape, besides the ones every part may have. */
const SHAPE_OPTIONS: Record<ShapeKey, readonly string[]> = {
  blob: [],
  poly: [],
  path: [],
  ellipse: ["rot"],
  rect: ["r"],
  capsule: ["width"],
  ring: [],
  sector: ["inner"],
  band: [],
  tube: ["width"],
  tree: ["angle", "length", "depth", "spread", "width", "seed"],
  link: ["width", "coils"],
};

const PART_KEYS = ["id", "material", "label", "note", "in", "fuse", "cut", "shade", "texture", "repeat", "anchor"];
const FIGURE_KEYS = ["type", "title", "subtitle", "caption", "labels", "parts", "flows", "panels"];
const PANEL_KEYS = ["title", "note", "parts", "flows"];
const FLOW_KEYS = ["path", "color", "label", "note", "width"];
const REPEAT_KEYS = ["along", "inside", "count", "turn"];

/** Other words for a material: what a spec is likely to write for something the list has under another name. */
const MATERIAL_ALIASES: Record<string, MaterialName> = {
  stone: "rock",
  granite: "bedrock",
  concrete: "bedrock",
  dirt: "soil",
  earth: "soil",
  mud: "clay",
  snow: "ice",
  smoke: "ash",
  iron: "steel",
  copper: "metal",
  plant: "leaf",
  grass: "leaf",
  bark: "wood",
  skin: "tissue",
  flesh: "tissue",
  blood: "red",
  liquid: "fluid",
  oil: "fluid",
  gas: "vapour",
  steam: "vapour",
  vapor: "vapour",
  gray: "grey",
  black: "dark",
  violet: "purple",
  cyan: "teal",
  gold: "yellow",
  amber: "yellow",
  rose: "pink",
};

const FLOW_ALIASES: Record<string, FlowName> = {
  gray: "grey",
  black: "dark",
  violet: "purple",
  cyan: "teal",
  gold: "yellow",
  amber: "yellow",
  pink: "red",
  rose: "red",
};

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

function readOptionalNumber(value: unknown, fallback: number, low: number, high: number, where: string, out: Report): number {
  if (value === undefined) return fallback;
  return readNumber(value, low, high, where, out) ?? fallback;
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
function readName<T extends string>(value: unknown, names: readonly T[], aliases: Record<string, T>, fallback: T, where: string, out: Report): T {
  const word = wordOf(value);
  if ((names as readonly string[]).includes(word)) return word as T;
  const other = aliases[word];
  if (other !== undefined) return other;
  const given = typeof value === "string" ? `"${quoted(value)}"` : "it";
  out.warn(where, `${given} is not one of: ${names.join(", ")}; "${fallback}" used`);
  return fallback;
}

function readFlag(value: unknown, where: string, out: Report): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") out.warn(where, "must be true or false");
  return value === true;
}

function positive(value: number | undefined, where: string, out: Report): number | undefined {
  if (value === undefined) return undefined;
  if (value <= 0) {
    out.warn(where, "sizes must be greater than 0");
    return undefined;
  }
  return value;
}

function readTubeWidth(value: unknown, where: string, out: Report): [number, number] | undefined {
  if (value === undefined) return [3, 3];
  if (Array.isArray(value) && value.length === 2) {
    const start = readNumber(value[0], 0.2, 40, where, out);
    const end = readNumber(value[1], 0.2, 40, where, out);
    if (start === undefined || end === undefined) return undefined;
    return [start, end];
  }
  const width = readNumber(value, 0.2, 40, where, out);
  if (width === undefined) return undefined;
  return [width, width];
}

const LINK_SIDES = ["left", "right", "top", "bottom"] as const;
type LinkSide = (typeof LINK_SIDES)[number];

/** An end of a link as the spec wrote it: the id of a part (its middle, or the middle of one side), or a point. */
type LinkEndDraft = { id: string; side?: LinkSide } | { at: Pt };

/** `"block.left"` is the middle of the left side of the part "block"; any other text is an id. */
function readLinkTarget(text: string): { id: string; side?: LinkSide } {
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
    const id = typeof entry === "string" ? readId(entry) : undefined;
    if (id !== undefined) {
      ends.push(readLinkTarget(id));
      continue;
    }
    const at = readPoint(entry, where, out);
    if (at) ends.push({ at });
  }
  if (ends.length === 2) return [ends[0]!, ends[1]!];
  out.warn(where, 'must be two ends, each the id of a part ("id", or "id.left", .right, .top, .bottom) or a point [x, y]');
  return undefined;
}

function readShape(raw: Bag, key: ShapeKey, value: unknown, where: string, out: Report): Shape | undefined {
  const at = `${where}.${key}`;
  switch (key) {
    case "link": {
      // A rod whose ends are found once every part is known: until then it lies at the origin.
      if (!readLinkEnds(value, at, out)) return undefined;
      const width = readOptionalNumber(raw["width"], 4, 0.2, 60, `${where}.width`, out);
      const rod: Shape = { kind: "capsule", a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, width };
      if (raw["coils"] !== undefined) rod.coils = Math.round(readOptionalNumber(raw["coils"], 6, 2, 24, `${where}.coils`, out));
      return rod;
    }
    case "blob":
    case "poly": {
      const points = readPoints(value, 3, at, out);
      if (!points) return undefined;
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
      const rot = readOptionalNumber(raw["rot"], 0, -360, 360, `${where}.rot`, out);
      return { kind: "ellipse", cx: numbers[0]!, cy: numbers[1]!, rx, ry, rot };
    }
    case "rect": {
      const numbers = readNumbers(value, ["x", "y", "w", "h"], 0, at, out);
      if (!numbers) return undefined;
      const w = positive(numbers[2], at, out);
      const h = positive(numbers[3], at, out);
      if (w === undefined || h === undefined) return undefined;
      const r = readOptionalNumber(raw["r"], 0, 0, 50, `${where}.r`, out);
      return { kind: "rect", x: numbers[0]!, y: numbers[1]!, w, h, r: Math.min(r, w / 2, h / 2) };
    }
    case "capsule": {
      const numbers = readNumbers(value, ["x1", "y1", "x2", "y2"], 0, at, out);
      if (!numbers) return undefined;
      const width = readOptionalNumber(raw["width"], 4, 0.2, 60, `${where}.width`, out);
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
      return { kind: "ring", cx: numbers[0]!, cy: numbers[1]!, outer, inner };
    }
    case "sector": {
      if (!Array.isArray(value) || value.length !== 5) {
        out.warn(at, "must be [cx, cy, r, fromDegrees, toDegrees]");
        return undefined;
      }
      const cx = readNumber(value[0], LIMITS.coordMin, LIMITS.coordMax, at, out);
      const cy = readNumber(value[1], LIMITS.coordMin, LIMITS.coordMax, at, out);
      const r = positive(readNumber(value[2], 0, LIMITS.coordMax, at, out), at, out);
      const from = readNumber(value[3], -720, 720, at, out);
      const to = readNumber(value[4], -720, 720, at, out);
      if (cx === undefined || cy === undefined || r === undefined || from === undefined || to === undefined) return undefined;
      const sweep = Math.abs(to - from);
      if (sweep < 1 || sweep > 359) {
        out.warn(at, "the two angles must be 1 to 359 degrees apart");
        return undefined;
      }
      const inner = readOptionalNumber(raw["inner"], 0, 0, r * 0.98, `${where}.inner`, out);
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
      return { kind: "band", top, bottom };
    }
    case "tube": {
      const points = readPoints(value, 2, at, out);
      const width = readTubeWidth(raw["width"], `${where}.width`, out);
      if (!points || !width) return undefined;
      return { kind: "tube", points, widthStart: width[0], widthEnd: width[1] };
    }
    case "tree": {
      const root = readPoint(value, at, out);
      if (!root) return undefined;
      const length = readOptionalNumber(raw["length"], 20, 1, 120, `${where}.length`, out);
      return {
        kind: "tree",
        root,
        angle: readOptionalNumber(raw["angle"], 90, -720, 720, `${where}.angle`, out),
        length,
        depth: Math.round(readOptionalNumber(raw["depth"], 3, 1, LIMITS.treeDepth, `${where}.depth`, out)),
        spread: readOptionalNumber(raw["spread"], 32, 0, 90, `${where}.spread`, out),
        width: readOptionalNumber(raw["width"], Math.max(0.8, length / 9), 0.2, 30, `${where}.width`, out),
        seed: Math.round(readOptionalNumber(raw["seed"], 1, 0, 1_000_000, `${where}.seed`, out)),
      };
    }
  }
}

/** A part as read, before the ids it refers to are looked up. */
type PartDraft = { part: Part; id?: string; inId?: string; fuseId?: string; repeatInId?: string; linkEnds?: [LinkEndDraft, LinkEndDraft]; where: string };

/** The id of a part, as the spec wrote it. Ids only join parts to each other; none is ever written into the SVG. */
function readId(value: unknown): string | undefined {
  return textOf(value, 40) || undefined;
}

function readRepeat(value: unknown, where: string, out: Report): { repeat: Repeat; insideId?: string } | undefined {
  if (!isBag(value)) {
    out.warn(where, 'must be {"along": points, "count": n} or {"inside": id, "count": n}; ignored');
    return undefined;
  }
  out.unknownKeys(value, REPEAT_KEYS, ["seed"], where);
  const count = Math.round(readOptionalNumber(value["count"], 6, 1, LIMITS.repeatCount, `${where}.count`, out));
  const hasAlong = value["along"] !== undefined;
  const hasInside = value["inside"] !== undefined;
  if (hasAlong === hasInside) {
    out.warn(where, 'needs exactly one of "along" or "inside"; ignored');
    return undefined;
  }
  if (hasAlong) {
    const path = readPoints(value["along"], 2, `${where}.along`, out);
    if (!path) return undefined;
    const turn = value["turn"] === undefined ? true : readFlag(value["turn"], `${where}.turn`, out);
    return { repeat: { mode: "along", path, count, turn } };
  }
  const insideId = readId(value["inside"]);
  if (!insideId) {
    out.warn(`${where}.inside`, "must be the id of another part; ignored");
    return undefined;
  }
  const seed = Math.round(readOptionalNumber(value["seed"], 1, 0, 1_000_000, `${where}.seed`, out));
  const turn = readFlag(value["turn"], `${where}.turn`, out);
  return { repeat: { mode: "inside", target: -1, count, seed, turn }, insideId };
}

type NamedShape = { key: ShapeKey; value: unknown; written: string };

/** The one shape a part names, under the engine's own word for it; nothing if it names none or several. */
function shapeOf(raw: Bag): NamedShape | undefined {
  let found: NamedShape | undefined;
  let count = 0;
  for (const written of Object.keys(raw)) {
    let key: ShapeKey | undefined = SHAPE_ALIASES[written];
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
  out.unknownKeys(raw, PART_KEYS, [named.written, ...SHAPE_OPTIONS[named.key]], where);

  const shape = readShape(raw, named.key, named.value, where, out);
  if (!shape) {
    out.leftOut(where, "left out: its shape could not be read");
    return undefined;
  }
  let material: MaterialName = "grey";
  if (raw["material"] !== undefined) material = readName(raw["material"], MATERIAL_NAMES, MATERIAL_ALIASES, "grey", `${where}.material`, out);

  const part: Part = { shape, material, cut: readFlag(raw["cut"], `${where}.cut`, out) };
  if (raw["texture"] !== undefined) part.texture = readName<TextureName>(raw["texture"], TEXTURE_NAMES, {}, "none", `${where}.texture`, out);
  if (raw["shade"] !== undefined) part.shade = readName<ShadeName>(raw["shade"], SHADE_NAMES, {}, "round", `${where}.shade`, out);
  part.label = readText(raw["label"], LIMITS.label);
  part.note = readText(raw["note"], LIMITS.note);
  if (raw["anchor"] !== undefined) part.anchor = readPoint(raw["anchor"], `${where}.anchor`, out);

  const draft: PartDraft = { part, where, id: readId(raw["id"]), inId: readId(raw["in"]), fuseId: readId(raw["fuse"]) };
  if (named.key === "link") {
    // Read a second time without a report: what is wrong with it has been said.
    draft.linkEnds = readLinkEnds(named.value, where, new Report());
    for (const key of ["in", "fuse", "repeat"]) {
      if (raw[key] !== undefined) out.warn(`${where}.${key}`, "a link is not clipped, fused or repeated; ignored");
    }
    draft.inId = undefined;
    draft.fuseId = undefined;
    return draft;
  }
  if (raw["repeat"] === undefined) return draft;
  if (shape.kind === "tree" || shape.kind === "tube") {
    out.warn(`${where}.repeat`, "a tree or a tube can't be repeated; ignored");
    return draft;
  }
  const read = readRepeat(raw["repeat"], `${where}.repeat`, out);
  if (!read) return draft;
  part.repeat = read.repeat;
  draft.repeatInId = read.insideId;
  if (draft.fuseId) {
    out.warn(`${where}.fuse`, "a repeated part can't be fused; ignored");
    draft.fuseId = undefined;
  }
  return draft;
}

function readFlowColours(value: unknown, where: string, out: Report): [FlowName, FlowName] {
  if (value === undefined) return ["dark", "dark"];
  if (Array.isArray(value) && value.length === 2) {
    const from = readName(value[0], FLOW_NAMES, FLOW_ALIASES, "dark", where, out);
    const to = readName(value[1], FLOW_NAMES, FLOW_ALIASES, "dark", where, out);
    return [from, to];
  }
  const colour = readName(value, FLOW_NAMES, FLOW_ALIASES, "dark", where, out);
  return [colour, colour];
}

function readFlow(raw: unknown, where: string, out: Report): Flow | undefined {
  if (!isBag(raw)) {
    out.leftOut(where, "is not an object; left out");
    return undefined;
  }
  out.unknownKeys(raw, FLOW_KEYS, ["colour", "points", "id"], where);
  const points = readPoints(raw["path"] ?? raw["points"], 2, `${where}.path`, out);
  if (!points) {
    out.leftOut(where, "left out: its path could not be read");
    return undefined;
  }
  const colours = readFlowColours(raw["color"] ?? raw["colour"], `${where}.color`, out);
  return {
    id: readId(raw["id"]),
    points,
    from: colours[0],
    to: colours[1],
    width: readOptionalNumber(raw["width"], 2.2, 0.5, 8, `${where}.width`, out),
    label: readText(raw["label"], LIMITS.label),
    note: readText(raw["note"], LIMITS.note),
  };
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

function readFlows(value: unknown, where: string, out: Report): Flow[] {
  const flows: Flow[] = [];
  const list = readList(value, LIMITS.flows, where, out);
  for (let i = 0; i < list.length; i++) {
    const flow = readFlow(list[i], `${where}[${i}]`, out);
    if (flow) flows.push(flow);
  }
  return flows;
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
  const drafts = given.filter((draft) => {
    const lost = (draft.linkEnds ?? []).find((end) => "id" in end && !shapes.has(end.id));
    if (lost === undefined || !("id" in lost)) return true;
    out.leftOut(`${draft.where}.link`, `no part to attach to has the id "${quoted(lost.id)}"; left out`);
    return false;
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
    if (!part.repeat) return;
    if (repeatTotal + part.repeat.count > LIMITS.repeatTotal) {
      out.leftOut(`${draft.where}.repeat`, `repeats add up to more than ${LIMITS.repeatTotal} copies; this one is drawn once`);
      part.repeat = undefined;
      return;
    }
    repeatTotal += part.repeat.count;
    if (part.repeat.mode === "inside") {
      const target = lookUp(draft.repeatInId, index, `${draft.where}.repeat.inside`);
      if (target === undefined) part.repeat = undefined;
      else part.repeat = { ...part.repeat, target };
      // A scattered part belongs to the region it is scattered in: it is clipped to it, and later scatters keep off it.
      part.inside ??= target;
    }
  });

  // A link's ends: the middle of each part it names, as that part is drawn.
  drafts.forEach((draft, index) => {
    if (draft.linkEnds === undefined) return;
    const ends = draft.linkEnds.map((end, k): LinkEnd | undefined => {
      if ("at" in end) return { at: end.at };
      const target = lookUp(end.id, index, `${draft.where}.link[${k}]`);
      if (target === undefined) return undefined;
      const box = buildGeometry(parts[target]!.shape, { scale: 1, dx: 0, dy: 0 }).box;
      return { at: linkSpot(box, end.side), part: target };
    });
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

function readPanels(raw: Bag, out: Report): Bag[] {
  const panels: Bag[] = [];
  const list = readList(raw["panels"], LIMITS.panels, "panels", out);
  for (let index = 0; index < list.length; index++) {
    const panel = list[index];
    if (isBag(panel)) panels.push(panel);
    else out.leftOut(`panels[${index}]`, "is not an object; left out");
  }
  return panels;
}

function readScenes(raw: Bag, out: Report): { scenes: Scene[]; panelled: boolean } {
  const sharedDrafts = readDrafts(raw["parts"], "parts", out);
  const sharedFlows = readFlows(raw["flows"], "flows", out);
  const panels = readPanels(raw, out);
  if (panels.length === 0) {
    return { scenes: [{ parts: linkParts(sharedDrafts, out), flows: sharedFlows }], panelled: false };
  }

  const scenes: Scene[] = [];
  panels.forEach((panel, index) => {
    const where = `panels[${index}]`;
    out.unknownKeys(panel, PANEL_KEYS, [], where);
    // The figure's own parts are drawn in every panel and labelled in the first only.
    const shared = index === 0 ? sharedDrafts : sharedDrafts.map(withoutLabels);
    const drafts = [...shared, ...readDrafts(panel["parts"], `${where}.parts`, out)];
    const flows = [...sharedFlows, ...readFlows(panel["flows"], `${where}.flows`, out)];
    out.tooMany(`${where}.parts with the shared ones`, drafts.length, LIMITS.parts);
    out.tooMany(`${where}.flows with the shared ones`, flows.length, LIMITS.flows);
    scenes.push({
      title: readText(panel["title"], LIMITS.label),
      note: readText(panel["note"], LIMITS.note),
      parts: linkParts(drafts.slice(0, LIMITS.parts), out),
      flows: flows.slice(0, LIMITS.flows),
    });
  });
  return { scenes, panelled: true };
}

function readLabelSides(value: unknown, out: Report): LabelSides {
  if (value === undefined) return "both";
  return readName<LabelSides>(value, ["both", "left", "right"], {}, "both", "labels", out);
}

/** Reads the value of an illustration's spec, already known to be an object. */
export function readIllustration(raw: Bag, out: Report): Figure | undefined {
  out.unknownKeys(raw, FIGURE_KEYS, ["columns", "steps", "animate"], "spec");
  const { scenes, panelled } = readScenes(raw, out);
  if (out.failed) return undefined;
  const figure: Figure = { type: "figure", ...titlesOf(raw), labels: readLabelSides(raw["labels"], out), panelled, scenes };
  if (raw["columns"] !== undefined) figure.columns = Math.round(readOptionalNumber(raw["columns"], 2, 1, 4, "columns", out));

  const drawsSomething = scenes.some((scene) => scene.parts.length > 0 || scene.flows.length > 0);
  if (!drawsSomething) {
    out.error("parts", 'nothing to draw: a figure needs "parts", each with one shape');
    return undefined;
  }
  return figure;
}
