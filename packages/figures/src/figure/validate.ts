/**
 * Turns an untrusted figure spec (JSON text or an already parsed value) into the typed model, or into a list of
 * plain messages saying what to fix. Everything is checked here, once: numbers are finite and in range, names come
 * from the closed lists, counts are under the limits, and text is cleaned. The renderer trusts the model it is given.
 */
import type { Pt } from "./geometry.ts";
import { FLOW_COLOUR_NAMES, MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./materials.ts";
import type { FlowColourName, MaterialName, ShadeName, TextureName } from "./materials.ts";
import { parsePathData } from "./pathdata.ts";
import { cleanText } from "./text.ts";
import { LIMITS } from "./types.ts";
import type { Figure, Flow, LabelSides, Part, Repeat, Scene, Shape } from "./types.ts";

export type ParseResult = { ok: true; figure: Figure } | { ok: false; errors: string[] };

type Json = Record<string, unknown>;

const SHAPE_KEYS = ["blob", "poly", "path", "ellipse", "rect", "capsule", "ring", "sector", "band", "tube", "tree"] as const;
type ShapeKey = (typeof SHAPE_KEYS)[number];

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
};

const PART_KEYS = ["id", "material", "texture", "shade", "cut", "label", "note", "in", "fuse", "repeat", "anchor"];
const FIGURE_KEYS = ["title", "caption", "height", "labels", "columns", "parts", "flows", "panels"];
const PANEL_KEYS = ["title", "parts", "flows"];
const FLOW_KEYS = ["path", "color", "width", "label", "note"];
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,23}$/;

/** Collects what is wrong with a spec, up to a limit, so one bad figure can't produce an endless report. */
class Problems {
  readonly list: string[] = [];

  add(where: string, message: string): void {
    if (this.list.length < LIMITS.errors) this.list.push(`${where}: ${message}`);
  }
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function checkKeys(value: Json, allowed: readonly string[], where: string, problems: Problems): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) problems.add(where, `unknown key "${cleanText(key, 30)}" (allowed: ${allowed.join(", ")})`);
  }
}

function readNumber(value: unknown, low: number, high: number, where: string, problems: Problems): number | undefined {
  if (!isFiniteNumber(value)) {
    problems.add(where, "must be a number");
    return undefined;
  }
  if (value < low || value > high) {
    problems.add(where, `must be between ${low} and ${high}`);
    return undefined;
  }
  return value;
}

function readOptionalNumber(
  value: unknown,
  fallback: number,
  low: number,
  high: number,
  where: string,
  problems: Problems,
): number {
  if (value === undefined) return fallback;
  return readNumber(value, low, high, where, problems) ?? fallback;
}

function readPoint(value: unknown, where: string, problems: Problems): Pt | undefined {
  if (!Array.isArray(value) || value.length !== 2) {
    problems.add(where, "must be a point [x, y]");
    return undefined;
  }
  const x = readNumber(value[0], LIMITS.coordMin, LIMITS.coordMax, where, problems);
  const y = readNumber(value[1], LIMITS.coordMin, LIMITS.coordMax, where, problems);
  if (x === undefined || y === undefined) return undefined;
  return { x, y };
}

function readPoints(value: unknown, least: number, where: string, problems: Problems): Pt[] | undefined {
  if (!Array.isArray(value)) {
    problems.add(where, "must be a list of points [[x, y], …]");
    return undefined;
  }
  if (value.length < least || value.length > LIMITS.points) {
    problems.add(where, `must have ${least} to ${LIMITS.points} points`);
    return undefined;
  }
  const points: Pt[] = [];
  for (let i = 0; i < value.length; i++) {
    const point = readPoint(value[i], `${where}[${i}]`, problems);
    if (!point) return undefined;
    points.push(point);
  }
  return points;
}

/** A fixed-length list of numbers such as an ellipse's `[cx, cy, rx, ry]`; the last `optional` may be left off. */
function readNumbers(value: unknown, names: readonly string[], optional: number, where: string, problems: Problems): number[] | undefined {
  const shortest = names.length - optional;
  if (!Array.isArray(value) || value.length < shortest || value.length > names.length) {
    problems.add(where, `must be [${names.join(", ")}]`);
    return undefined;
  }
  const numbers: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const number = readNumber(value[i], LIMITS.coordMin, LIMITS.coordMax, `${where}[${i}]`, problems);
    if (number === undefined) return undefined;
    numbers.push(number);
  }
  return numbers;
}

function readText(value: unknown, limit: number, where: string, problems: Problems): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    problems.add(where, "must be text");
    return undefined;
  }
  const cleaned = cleanText(value, limit);
  return cleaned || undefined;
}

function readName<T extends string>(value: unknown, names: readonly T[], where: string, problems: Problems): T | undefined {
  if (typeof value === "string" && (names as readonly string[]).includes(value)) return value as T;
  problems.add(where, `must be one of: ${names.join(", ")}`);
  return undefined;
}

function readFlag(value: unknown, where: string, problems: Problems): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") problems.add(where, "must be true or false");
  return value === true;
}

function positive(value: number | undefined, where: string, problems: Problems): number | undefined {
  if (value === undefined) return undefined;
  if (value <= 0) {
    problems.add(where, "sizes must be greater than 0");
    return undefined;
  }
  return value;
}

function readTubeWidth(value: unknown, where: string, problems: Problems): [number, number] | undefined {
  if (value === undefined) return [3, 3];
  if (Array.isArray(value) && value.length === 2) {
    const start = readNumber(value[0], 0.2, 40, where, problems);
    const end = readNumber(value[1], 0.2, 40, where, problems);
    if (start === undefined || end === undefined) return undefined;
    return [start, end];
  }
  const width = readNumber(value, 0.2, 40, where, problems);
  if (width === undefined) return undefined;
  return [width, width];
}

function readShape(raw: Json, key: ShapeKey, where: string, problems: Problems): Shape | undefined {
  const value = raw[key];
  const at = `${where}.${key}`;
  switch (key) {
    case "blob":
    case "poly": {
      const points = readPoints(value, 3, at, problems);
      if (!points) return undefined;
      return { kind: key, points };
    }
    case "path": {
      if (typeof value !== "string") {
        problems.add(at, "must be path data text, such as \"M10 10 C20 0 40 0 50 10 L50 40 Z\"");
        return undefined;
      }
      const parsed = parsePathData(value);
      if (!parsed.ok) {
        problems.add(at, parsed.error);
        return undefined;
      }
      return { kind: "path", subpaths: parsed.subpaths };
    }
    case "ellipse": {
      const numbers = readNumbers(value, ["cx", "cy", "rx", "ry"], 1, at, problems);
      if (!numbers) return undefined;
      const rx = positive(numbers[2], at, problems);
      const ry = positive(numbers[3] ?? numbers[2], at, problems);
      if (rx === undefined || ry === undefined) return undefined;
      const rot = readOptionalNumber(raw.rot, 0, -360, 360, `${where}.rot`, problems);
      return { kind: "ellipse", cx: numbers[0]!, cy: numbers[1]!, rx, ry, rot };
    }
    case "rect": {
      const numbers = readNumbers(value, ["x", "y", "w", "h"], 0, at, problems);
      if (!numbers) return undefined;
      const w = positive(numbers[2], at, problems);
      const h = positive(numbers[3], at, problems);
      if (w === undefined || h === undefined) return undefined;
      const r = readOptionalNumber(raw.r, 0, 0, 50, `${where}.r`, problems);
      return { kind: "rect", x: numbers[0]!, y: numbers[1]!, w, h, r: Math.min(r, w / 2, h / 2) };
    }
    case "capsule": {
      const numbers = readNumbers(value, ["x1", "y1", "x2", "y2"], 0, at, problems);
      if (!numbers) return undefined;
      const width = readOptionalNumber(raw.width, 4, 0.2, 60, `${where}.width`, problems);
      return { kind: "capsule", a: { x: numbers[0]!, y: numbers[1]! }, b: { x: numbers[2]!, y: numbers[3]! }, width };
    }
    case "ring": {
      const numbers = readNumbers(value, ["cx", "cy", "outer", "inner"], 0, at, problems);
      if (!numbers) return undefined;
      const outer = positive(numbers[2], at, problems);
      const inner = positive(numbers[3], at, problems);
      if (outer === undefined || inner === undefined) return undefined;
      if (inner >= outer) {
        problems.add(at, "the inner radius must be smaller than the outer");
        return undefined;
      }
      return { kind: "ring", cx: numbers[0]!, cy: numbers[1]!, outer, inner };
    }
    case "sector": {
      if (!Array.isArray(value) || value.length !== 5) {
        problems.add(at, "must be [cx, cy, r, fromDegrees, toDegrees]");
        return undefined;
      }
      const cx = readNumber(value[0], LIMITS.coordMin, LIMITS.coordMax, at, problems);
      const cy = readNumber(value[1], LIMITS.coordMin, LIMITS.coordMax, at, problems);
      const r = positive(readNumber(value[2], 0, LIMITS.coordMax, at, problems), at, problems);
      const from = readNumber(value[3], -720, 720, at, problems);
      const to = readNumber(value[4], -720, 720, at, problems);
      if (cx === undefined || cy === undefined || r === undefined || from === undefined || to === undefined) return undefined;
      const sweep = Math.abs(to - from);
      if (sweep < 1 || sweep > 359) {
        problems.add(at, "the two angles must be 1 to 359 degrees apart");
        return undefined;
      }
      const inner = readOptionalNumber(raw.inner, 0, 0, r * 0.98, `${where}.inner`, problems);
      return { kind: "sector", cx, cy, r, inner, from: Math.min(from, to), to: Math.max(from, to) };
    }
    case "band": {
      if (!Array.isArray(value) || value.length !== 2) {
        problems.add(at, "must be [topPoints, bottomPoints]");
        return undefined;
      }
      const top = readPoints(value[0], 2, `${at}[0]`, problems);
      const bottom = readPoints(value[1], 2, `${at}[1]`, problems);
      if (!top || !bottom) return undefined;
      return { kind: "band", top, bottom };
    }
    case "tube": {
      const points = readPoints(value, 2, at, problems);
      const width = readTubeWidth(raw.width, `${where}.width`, problems);
      if (!points || !width) return undefined;
      return { kind: "tube", points, widthStart: width[0], widthEnd: width[1] };
    }
    case "tree": {
      const root = readPoint(value, at, problems);
      if (!root) return undefined;
      const length = readOptionalNumber(raw.length, 20, 1, 120, `${where}.length`, problems);
      return {
        kind: "tree",
        root,
        angle: readOptionalNumber(raw.angle, 90, -720, 720, `${where}.angle`, problems),
        length,
        depth: Math.round(readOptionalNumber(raw.depth, 3, 1, LIMITS.treeDepth, `${where}.depth`, problems)),
        spread: readOptionalNumber(raw.spread, 32, 0, 90, `${where}.spread`, problems),
        width: readOptionalNumber(raw.width, Math.max(0.8, length / 9), 0.2, 30, `${where}.width`, problems),
        seed: Math.round(readOptionalNumber(raw.seed, 1, 0, 1_000_000, `${where}.seed`, problems)),
      };
    }
  }
}

/** A part as read, before the ids it refers to are looked up. */
type PartDraft = { part: Part; id?: string; inId?: string; fuseId?: string; repeatInId?: string; where: string };

function readReference(value: unknown, where: string, problems: Problems): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    problems.add(where, "must be the id of another part");
    return undefined;
  }
  return value;
}

function readRepeat(value: unknown, where: string, problems: Problems): { repeat: Repeat; insideId?: string } | undefined {
  if (!isObject(value)) {
    problems.add(where, 'must be {"along": points, "count": n} or {"inside": id, "count": n}');
    return undefined;
  }
  checkKeys(value, ["along", "inside", "count", "seed", "turn"], where, problems);
  const count = Math.round(readOptionalNumber(value.count, 6, 1, LIMITS.repeatCount, `${where}.count`, problems));
  const hasAlong = value.along !== undefined;
  const hasInside = value.inside !== undefined;
  if (hasAlong === hasInside) {
    problems.add(where, 'needs exactly one of "along" or "inside"');
    return undefined;
  }
  if (hasAlong) {
    const path = readPoints(value.along, 2, `${where}.along`, problems);
    if (!path) return undefined;
    const turn = value.turn === undefined ? true : readFlag(value.turn, `${where}.turn`, problems);
    return { repeat: { mode: "along", path, count, turn } };
  }
  const insideId = readReference(value.inside, `${where}.inside`, problems);
  if (!insideId) return undefined;
  const seed = Math.round(readOptionalNumber(value.seed, 1, 0, 1_000_000, `${where}.seed`, problems));
  const turn = readFlag(value.turn, `${where}.turn`, problems);
  return { repeat: { mode: "inside", target: -1, count, seed, turn }, insideId };
}

function readPart(raw: unknown, where: string, problems: Problems): PartDraft | undefined {
  if (!isObject(raw)) {
    problems.add(where, "must be an object");
    return undefined;
  }
  const shapeKeys = SHAPE_KEYS.filter((key) => raw[key] !== undefined);
  if (shapeKeys.length !== 1) {
    problems.add(where, `needs exactly one shape: ${SHAPE_KEYS.join(", ")}`);
    return undefined;
  }
  const shapeKey = shapeKeys[0]!;
  checkKeys(raw, [...PART_KEYS, shapeKey, ...SHAPE_OPTIONS[shapeKey]], where, problems);

  const shape = readShape(raw, shapeKey, where, problems);
  const material = raw.material === undefined ? "grey" : readName<MaterialName>(raw.material, MATERIAL_NAMES, `${where}.material`, problems);
  if (!shape || !material) return undefined;

  const part: Part = { shape, material, cut: readFlag(raw.cut, `${where}.cut`, problems) };
  if (raw.texture !== undefined) part.texture = readName<TextureName>(raw.texture, TEXTURE_NAMES, `${where}.texture`, problems);
  if (raw.shade !== undefined) part.shade = readName<ShadeName>(raw.shade, SHADE_NAMES, `${where}.shade`, problems);
  part.label = readText(raw.label, LIMITS.label, `${where}.label`, problems);
  part.note = readText(raw.note, LIMITS.note, `${where}.note`, problems);
  if (raw.anchor !== undefined) part.anchor = readPoint(raw.anchor, `${where}.anchor`, problems);

  const draft: PartDraft = { part, where };
  if (raw.id !== undefined) {
    if (typeof raw.id === "string" && ID_PATTERN.test(raw.id)) draft.id = raw.id;
    else problems.add(`${where}.id`, "must be a short lower-case name (letters, digits, - and _)");
  }
  draft.inId = readReference(raw.in, `${where}.in`, problems);
  draft.fuseId = readReference(raw.fuse, `${where}.fuse`, problems);
  if (raw.repeat !== undefined) {
    const read = readRepeat(raw.repeat, `${where}.repeat`, problems);
    if (read) {
      part.repeat = read.repeat;
      draft.repeatInId = read.insideId;
    }
    if (shape.kind === "tree" || shape.kind === "tube") problems.add(`${where}.repeat`, "a tree or a tube can't be repeated");
    if (draft.fuseId) problems.add(`${where}.repeat`, "a repeated part can't be fused");
  }
  return draft;
}

function readFlowColours(value: unknown, where: string, problems: Problems): [FlowColourName, FlowColourName] | undefined {
  if (value === undefined) return ["dark", "dark"];
  if (Array.isArray(value) && value.length === 2) {
    const from = readName<FlowColourName>(value[0], FLOW_COLOUR_NAMES, where, problems);
    const to = readName<FlowColourName>(value[1], FLOW_COLOUR_NAMES, where, problems);
    if (!from || !to) return undefined;
    return [from, to];
  }
  const colour = readName<FlowColourName>(value, FLOW_COLOUR_NAMES, where, problems);
  if (!colour) return undefined;
  return [colour, colour];
}

function readFlow(raw: unknown, where: string, problems: Problems): Flow | undefined {
  if (!isObject(raw)) {
    problems.add(where, "must be an object");
    return undefined;
  }
  checkKeys(raw, FLOW_KEYS, where, problems);
  const points = readPoints(raw.path, 2, `${where}.path`, problems);
  const colours = readFlowColours(raw.color, `${where}.color`, problems);
  if (!points || !colours) return undefined;
  return {
    points,
    from: colours[0],
    to: colours[1],
    width: readOptionalNumber(raw.width, 2.2, 0.5, 8, `${where}.width`, problems),
    label: readText(raw.label, LIMITS.label, `${where}.label`, problems),
    note: readText(raw.note, LIMITS.note, `${where}.note`, problems),
  };
}

function readList(value: unknown, limit: number, where: string, problems: Problems): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.add(where, "must be a list");
    return [];
  }
  if (value.length > limit) {
    problems.add(where, `has ${value.length} entries; the limit is ${limit}`);
    return [];
  }
  return value;
}

function readDrafts(value: unknown, where: string, problems: Problems): PartDraft[] {
  const drafts: PartDraft[] = [];
  const list = readList(value, LIMITS.parts, where, problems);
  for (let i = 0; i < list.length; i++) {
    const draft = readPart(list[i], `${where}[${i}]`, problems);
    if (draft) drafts.push(draft);
  }
  return drafts;
}

function readFlows(value: unknown, where: string, problems: Problems): Flow[] {
  const flows: Flow[] = [];
  const list = readList(value, LIMITS.flows, where, problems);
  for (let i = 0; i < list.length; i++) {
    const flow = readFlow(list[i], `${where}[${i}]`, problems);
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
function linkParts(drafts: readonly PartDraft[], problems: Problems): Part[] {
  const indexById = new Map<string, number>();
  drafts.forEach((draft, index) => {
    if (!draft.id) return;
    if (indexById.has(draft.id)) problems.add(`${draft.where}.id`, `"${draft.id}" is used twice`);
    indexById.set(draft.id, index);
  });

  const lookUp = (id: string | undefined, self: number, where: string): number | undefined => {
    if (id === undefined) return undefined;
    const index = indexById.get(id);
    if (index === undefined) problems.add(where, `no part has the id "${id}"`);
    else if (index === self) problems.add(where, "a part can't refer to itself");
    else return index;
    return undefined;
  };

  // Each part is copied so that a part shared by several panels is linked separately in each of them.
  const parts = drafts.map((draft) => ({ ...draft.part }));
  let repeatTotal = 0;
  drafts.forEach((draft, index) => {
    const part = parts[index]!;
    part.inside = lookUp(draft.inId, index, `${draft.where}.in`);
    part.fuse = lookUp(draft.fuseId, index, `${draft.where}.fuse`);
    if (part.repeat) {
      repeatTotal += part.repeat.count;
      if (part.repeat.mode === "inside") {
        const target = lookUp(draft.repeatInId, index, `${draft.where}.repeat.inside`);
        if (target === undefined) part.repeat = undefined;
        else part.repeat = { ...part.repeat, target };
        // A scattered part belongs to the region it is scattered in: it is clipped to it, and later scatters keep off it.
        part.inside ??= target;
      }
    }
  });
  if (repeatTotal > LIMITS.repeatTotal) problems.add("parts", `repeats add up to ${repeatTotal} copies; the limit is ${LIMITS.repeatTotal}`);

  drafts.forEach((draft, index) => {
    const problem = clipChainProblem(parts, index);
    if (problem) problems.add(`${draft.where}.in`, problem);
    const parent = parts[index]!.inside;
    if (parent !== undefined && parts[parent]!.repeat) problems.add(`${draft.where}.in`, "a part can't be inside a repeated part");
    // A fused part joins the body of a part that is itself not fused, so a group has one root and no loops.
    const fuse = parts[index]!.fuse;
    if (fuse !== undefined && parts[fuse]!.fuse !== undefined) problems.add(`${draft.where}.fuse`, "must name a part that is not itself fused");
  });
  return parts;
}

function withoutLabels(draft: PartDraft): PartDraft {
  return { ...draft, part: { ...draft.part, label: undefined, note: undefined } };
}

function readScenes(raw: Json, problems: Problems): { scenes: Scene[]; panelled: boolean } {
  const sharedDrafts = readDrafts(raw.parts, "parts", problems);
  const sharedFlows = readFlows(raw.flows, "flows", problems);
  if (raw.panels === undefined) {
    return { scenes: [{ parts: linkParts(sharedDrafts, problems), flows: sharedFlows }], panelled: false };
  }

  const panels = readList(raw.panels, LIMITS.panels, "panels", problems);
  if (panels.length === 0) problems.add("panels", "needs at least one panel");
  const scenes: Scene[] = [];
  panels.forEach((panel, index) => {
    const where = `panels[${index}]`;
    if (!isObject(panel)) {
      problems.add(where, "must be an object");
      return;
    }
    checkKeys(panel, PANEL_KEYS, where, problems);
    // The figure's own parts are drawn in every panel and labelled in the first only.
    const shared = index === 0 ? sharedDrafts : sharedDrafts.map(withoutLabels);
    const drafts = [...shared, ...readDrafts(panel.parts, `${where}.parts`, problems)];
    if (drafts.length > LIMITS.parts) problems.add(where, `has ${drafts.length} parts with the shared ones; the limit is ${LIMITS.parts}`);
    const flows = [...sharedFlows, ...readFlows(panel.flows, `${where}.flows`, problems)];
    if (flows.length > LIMITS.flows) problems.add(where, `has ${flows.length} flows with the shared ones; the limit is ${LIMITS.flows}`);
    scenes.push({
      title: readText(panel.title, LIMITS.label, `${where}.title`, problems),
      parts: linkParts(drafts.slice(0, LIMITS.parts), problems),
      flows: flows.slice(0, LIMITS.flows),
    });
  });
  return { scenes, panelled: true };
}

function parseJsonText(input: string, problems: Problems): unknown {
  if (input.length > LIMITS.specChars) {
    problems.add("spec", `is ${input.length} characters; the limit is ${LIMITS.specChars}`);
    return undefined;
  }
  try {
    return JSON.parse(input);
  } catch {
    problems.add("spec", "is not valid JSON");
    return undefined;
  }
}

/** Reads a figure spec. `input` is JSON text or a value already parsed from it. */
export function parseFigure(input: unknown): ParseResult {
  const problems = new Problems();
  const raw = typeof input === "string" ? parseJsonText(input, problems) : input;
  if (problems.list.length > 0) return { ok: false, errors: problems.list };
  if (!isObject(raw)) return { ok: false, errors: ["spec: must be a JSON object"] };

  checkKeys(raw, FIGURE_KEYS, "spec", problems);
  const { scenes, panelled } = readScenes(raw, problems);
  const figure: Figure = {
    title: readText(raw.title, LIMITS.title, "title", problems),
    caption: readText(raw.caption, LIMITS.caption, "caption", problems),
    height: readOptionalNumber(raw.height, 70, LIMITS.heightMin, LIMITS.heightMax, "height", problems),
    labels: raw.labels === undefined ? "both" : (readName<LabelSides>(raw.labels, ["both", "left", "right"], "labels", problems) ?? "both"),
    panelled,
    scenes,
  };
  if (raw.columns !== undefined) figure.columns = Math.round(readOptionalNumber(raw.columns, 2, 1, 4, "columns", problems));

  const drawsSomething = scenes.some((scene) => scene.parts.length > 0 || scene.flows.length > 0);
  if (!drawsSomething && problems.list.length === 0) problems.add("spec", "has no parts to draw");
  if (problems.list.length > 0) return { ok: false, errors: problems.list };
  return { ok: true, figure };
}
