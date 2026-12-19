/**
 * Reads a 3D spec (`"type": "solid"`) into a scene, the same lenient way every other kind is read: a solid it
 * cannot read is left out with a warning, a name outside a closed list is replaced, and only a spec with nothing
 * left to draw or a list over its limit is refused. Relations between solids ("on", "beside", "in") and points
 * named by reference ("box.+-+") are worked out here, so the scene that leaves holds only places in the world.
 */
import { MATERIAL_NAMES, MATERIALS, type MaterialName } from "../figure/materials.ts";
import {
  AXES,
  LINE_COLOR_ALIASES,
  MATERIAL_ALIASES,
  MEASURE_ALIASES,
  MEASURES,
  OBJECTS,
  SOLID_PLACE_ALIASES,
  SOLID_SHAPE_ALIASES,
  SOLID_SHAPE_OPTIONS,
  SOLID_SHAPES,
  VECTOR_DIRECTION_ALIASES,
  VECTOR_DIRECTIONS,
  VIEW_ALIASES,
} from "../format.ts";
import { LIMITS } from "../limits.ts";
import { type Bag, isBag, listOf, table, textOf, titlesOf, wordOf } from "../read.ts";
import { quoted, type Report } from "../report.ts";
import type { Pt } from "../svg.ts";
import { FLOW_NAMES, type FlowName } from "../theme.ts";
import { ballBody, boundsOf, frameAlong, ownBox, ownPoint, type LayerDraft, polyBody, prismBody, pyramidBody, rectangleOutline, regularOutline, roundBody, sheetBody } from "./build.ts";
import type { AngleMark, Arrow, Axes, BallBody, Body, Dimension, Dot, Look, Measure, NetSource, Scene3, Segment, ShapeName, Solid, ViewName } from "./types.ts";
import { hiddenShare } from "./occlude.ts";
import { penetration } from "./order.ts";
import { CUT_NAMES, type CutName, VIEW_NAMES, VIEWS } from "./types.ts";
import { add, along, cameraAt, dot, type Frame, norm, ORIGIN, scale, sub, turned, unit, vec, type Vec3, WORLD, X_AXIS, Y_AXIS, Z_AXIS } from "./vec.ts";

const SHAPE_KEYS = SOLID_SHAPES;
const SHAPE_ALIASES: Readonly<Record<string, ShapeName>> = SOLID_SHAPE_ALIASES;
const DEFAULT_MATERIAL: MaterialName = "sky";

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A size: more than nothing and not beyond what the engine draws. */
function readSize(value: unknown, where: string, out: Report): number | undefined {
  if (!isNumber(value)) {
    out.warn(where, "must be a number");
    return undefined;
  }
  if (value < LIMITS.solidMin || value > LIMITS.solidMax) {
    out.warn(where, `must be between ${LIMITS.solidMin} and ${LIMITS.solidMax}`);
    return undefined;
  }
  return value;
}

function readCoordinate(value: unknown, where: string, out: Report): number | undefined {
  if (!isNumber(value) || Math.abs(value) > LIMITS.solidMax) {
    out.warn(where, `must be a number between -${LIMITS.solidMax} and ${LIMITS.solidMax}`);
    return undefined;
  }
  return value;
}

/** The sizes of a shape: an array of `names.length` numbers (a lone number is an array of one). */
function readSizes(value: unknown, names: readonly string[], where: string, out: Report): number[] | undefined {
  const list = isNumber(value) ? [value] : value;
  if (!Array.isArray(list) || list.length < names.length) {
    out.warn(where, `needs [${names.join(", ")}]`);
    return undefined;
  }
  const sizes: number[] = [];
  for (let i = 0; i < names.length; i++) {
    const size = readSize(list[i], `${where}.${names[i]}`, out);
    if (size === undefined) return undefined;
    sizes.push(size);
  }
  return sizes;
}

function readPoint3(value: unknown, where: string, out: Report): Vec3 | undefined {
  if (!Array.isArray(value) || value.length < 3) {
    out.warn(where, "must be [x, y, z]");
    return undefined;
  }
  const x = readCoordinate(value[0], where, out);
  const y = readCoordinate(value[1], where, out);
  const z = readCoordinate(value[2], where, out);
  if (x === undefined || y === undefined || z === undefined) return undefined;
  return vec(x, y, z);
}

function readPairs(value: unknown, least: number, where: string, out: Report): Pt[] | undefined {
  if (!Array.isArray(value) || value.length < least) {
    out.warn(where, `needs at least ${least} [a, b] pairs`);
    return undefined;
  }
  if (value.length > LIMITS.profilePoints) {
    out.warn(where, `has ${value.length} points; the limit is ${LIMITS.profilePoints}`);
    return undefined;
  }
  const points: Pt[] = [];
  for (let i = 0; i < value.length; i++) {
    const pair: unknown = value[i];
    if (!Array.isArray(pair) || pair.length < 2) {
      out.warn(`${where}[${i}]`, "must be [a, b]");
      return undefined;
    }
    const a = readCoordinate(pair[0], `${where}[${i}]`, out);
    const b = readCoordinate(pair[1], `${where}[${i}]`, out);
    if (a === undefined || b === undefined) return undefined;
    points.push({ x: a, y: b });
  }
  return points;
}

function readLabel(value: unknown, limit: number): string | undefined {
  const text = textOf(value, limit);
  if (text === "") return undefined;
  return text;
}

function readId(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "" || value.length > 40) return undefined;
  return value;
}

function readMaterial(value: unknown, where: string, out: Report): MaterialName {
  if (value === undefined) return DEFAULT_MATERIAL;
  const word = wordOf(value);
  const name = MATERIAL_NAMES.find((entry) => entry === word) ?? MATERIAL_NAMES.find((entry) => entry === MATERIAL_ALIASES[word]);
  if (name !== undefined) return name;
  out.warn(where, `unknown material "${quoted(String(value))}"; drawn as ${DEFAULT_MATERIAL}`);
  return DEFAULT_MATERIAL;
}

// ---------------------------------------------------------------------------------------------------------------
// Shapes

/** A solid before it is placed: how to build its body in a frame, and what it needs to know to be placed. */
type Maker = {
  shape: ShapeName;
  build: (frame: Frame) => Body;
  /** How far its own origin sits above its lowest point: a ball is given by its centre. */
  lift: number;
  /** Where something placed on it sits, in its own frame, when not on top. */
  seat?: (frame: Frame) => Frame;
  net?: NetSource;
  /** Points given in the world already: it is not moved or turned. */
  fixed?: boolean;
  /** The same shape stretched between two points: a rod, a bond, a pointer; and how thick it is. */
  between?: (frame: Frame, length: number) => Body;
  radius?: number;
};

function cutCells(cut: CutName | undefined): number[] {
  if (cut === "octant") return [7];
  if (cut === "quarter") return [3, 7];
  if (cut === "half") return [1, 3, 5, 7];
  return [];
}

/** A sphere's shells as read: those inside it, and the one written at its own radius, which is the sphere itself. */
type Shells = { inside: LayerDraft[]; own?: LayerDraft };

function readLayers(value: unknown, outer: number, where: string, out: Report): Shells {
  if (value === undefined) return { inside: [] };
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list of { r, material, label }");
    return { inside: [] };
  }
  const layers: LayerDraft[] = [];
  let own: LayerDraft | undefined;
  value.slice(0, LIMITS.shells - 1).forEach((raw: unknown, i) => {
    const at = `${where}[${i}]`;
    if (!isBag(raw)) {
      out.warn(at, "must be { r, material, label }");
      return;
    }
    out.checkKeys(raw, OBJECTS.layer, at);
    const r = readSize(raw["r"], `${at}.r`, out);
    if (r === undefined) return;
    const isOwn = Math.abs(r - outer) <= outer * 1e-6;
    if (r > outer && !isOwn) {
      out.leftOut(at, `r ${r} is not inside the sphere (r ${outer}); left out`);
      return;
    }
    const layer: LayerDraft = { r, material: readMaterial(raw["material"], `${at}.material`, out) };
    const label = readLabel(raw["label"], LIMITS.label);
    const note = readLabel(raw["note"], LIMITS.note);
    if (label !== undefined) layer.label = label;
    if (note !== undefined) layer.note = note;
    // A shell as large as the sphere is the sphere: the outermost shell written as a layer like the rest.
    if (isOwn) own ??= layer;
    else layers.push(layer);
  });
  if (value.length > LIMITS.shells - 1) out.warn(where, `has ${value.length} shells; the first ${LIMITS.shells - 1} are drawn`);
  const shells: Shells = { inside: layers.sort((a, b) => b.r - a.r) };
  if (own !== undefined) shells.own = own;
  return shells;
}

/** The frame a cut ball's cells follow: turned so that what is cut away opens toward the camera. */
function cutFrame(origin: Vec3, cut: CutName, azimuth: number): Frame {
  // An octant or a quarter is cut between x and y, so those sit either side of the camera; a half is cut across
  // x, which then points a little off the camera so the flat face is seen nearly square.
  const turn = cut === "half" ? azimuth - 18 : azimuth - 45;
  return turned({ ...WORLD, origin }, turn);
}

function readShape(raw: Bag, shape: ShapeName, written: string, material: MaterialName, where: string, view: ViewName, out: Report): Maker | undefined {
  const value = raw[written];
  const at = `${where}.${written}`;
  switch (shape) {
    case "box": {
      const list = isNumber(value) || (Array.isArray(value) && value.length === 1) ? [value, value, value].flat() : value;
      const sizes = readSizes(list, ["w", "d", "h"], at, out);
      if (!sizes) return undefined;
      const outline = rectangleOutline(sizes[0]!, sizes[1]!);
      return { shape, lift: 0, build: (frame) => prismBody(frame, outline, sizes[2]!), net: { kind: "prism", base: outline, height: sizes[2]! } };
    }
    case "prism":
    case "pyramid": {
      const sizes = readSizes(value, ["sides", "edge", "h"], at, out);
      if (!sizes) return undefined;
      const sides = Math.round(sizes[0]!);
      if (sides < 3 || sides > 12) {
        out.warn(`${at}.sides`, "must be 3 to 12");
        return undefined;
      }
      const outline = regularOutline(sides, sizes[1]!);
      const height = sizes[2]!;
      if (shape === "prism") return { shape, lift: 0, build: (frame) => prismBody(frame, outline, height), net: { kind: "prism", base: outline, height } };
      return { shape, lift: 0, build: (frame) => pyramidBody(frame, outline, height), net: { kind: "pyramid", base: outline, height } };
    }
    case "wedge": {
      const sizes = readSizes(value, ["run", "rise", "depth"], at, out);
      if (!sizes) return undefined;
      const [run, rise, depth] = [sizes[0]!, sizes[1]!, sizes[2]!];
      // The slope runs up along y, so it is seen from the side in the usual view; the triangle is its end face.
      const points = [vec(-depth / 2, -run / 2, 0), vec(-depth / 2, run / 2, 0), vec(-depth / 2, run / 2, rise), vec(depth / 2, -run / 2, 0), vec(depth / 2, run / 2, 0), vec(depth / 2, run / 2, rise)];
      const loops = [[0, 2, 1], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 3, 5, 2]];
      const seat = (frame: Frame): Frame => {
        const uphill = unit(vec(0, run, rise));
        const normal = unit(vec(0, -rise, run));
        const local: Frame = { origin: vec(0, 0, rise / 2), ex: X_AXIS, ey: uphill, ez: normal };
        return {
          origin: add(frame.origin, add(add(scale(frame.ex, local.origin.x), scale(frame.ey, local.origin.y)), scale(frame.ez, local.origin.z))),
          ex: frame.ex,
          ey: add(scale(frame.ey, uphill.y), scale(frame.ez, uphill.z)),
          ez: add(scale(frame.ey, normal.y), scale(frame.ez, normal.z)),
        };
      };
      return { shape, lift: 0, build: (frame) => polyBody(frame, points, loops, true), seat };
    }
    case "extrude": {
      const outline = readPairs(value, 3, at, out);
      const height = readSize(raw["height"], `${where}.height`, out);
      if (!outline || height === undefined) return undefined;
      return { shape, lift: 0, build: (frame) => prismBody(frame, outline, height) };
    }
    case "plane": {
      if (Array.isArray(value) && Array.isArray(value[0])) {
        if (value.length < 3 || value.length > 8) {
          out.warn(at, "needs 3 to 8 points");
          return undefined;
        }
        const points: Vec3[] = [];
        for (let i = 0; i < value.length; i++) {
          const point = readPoint3(value[i], `${at}[${i}]`, out);
          if (!point) return undefined;
          points.push(point);
        }
        return { shape, lift: 0, build: () => sheetBody(points), fixed: true };
      }
      const sizes = readSizes(value, ["w", "d"], at, out);
      if (!sizes) return undefined;
      const corners = rectangleOutline(sizes[0]!, sizes[1]!).map((p) => vec(p.x, p.y, 0));
      const build = (frame: Frame): Body => sheetBody(corners.map((p) => add(frame.origin, add(add(scale(frame.ex, p.x), scale(frame.ey, p.y)), scale(frame.ez, p.z)))));
      return { shape, lift: 0, build };
    }
    case "cylinder":
    case "cone": {
      // Between two points its length is the distance between them, so only the radius is needed.
      const between = raw["from"] !== undefined && raw["to"] !== undefined;
      const sizes = readSizes(value, between ? ["r"] : ["r", "h"], at, out);
      if (!sizes) return undefined;
      if (between && Array.isArray(value) && value.length > 1) out.warn(at, 'between "from" and "to" its length is the distance between them; the height is ignored');
      const r = sizes[0]!;
      const top = shape === "cone" ? 0 : r;
      const build = (frame: Frame, height: number): Body => roundBody(frame, [{ r, z: 0, rim: true }, { r: top, z: height, rim: true }]);
      const height = sizes[1] ?? 1;
      return { shape, lift: 0, build: (frame) => build(frame, height), net: { kind: shape, r, height }, between: build, radius: r };
    }
    case "frustum": {
      const sizes = readSizes(value, ["r1", "r2", "h"], at, out);
      if (!sizes) return undefined;
      return { shape, lift: 0, build: (frame) => roundBody(frame, [{ r: sizes[0]!, z: 0, rim: true }, { r: sizes[1]!, z: sizes[2]!, rim: true }]) };
    }
    case "revolve": {
      const pairs = readPairs(value, 2, at, out);
      if (!pairs) return undefined;
      if (pairs.some((p) => p.x < 0)) {
        out.warn(at, "a radius cannot be negative");
        return undefined;
      }
      const profile = [...pairs].sort((a, b) => a.y - b.y);
      const base = profile[0]!.y;
      const rings = profile.map((p, i) => {
        const before = profile[i - 1];
        const after = profile[i + 1];
        // A ring is an edge at either end and wherever the profile turns a sharp corner.
        let rim = before === undefined || after === undefined;
        if (before && after) {
          const turnIn = Math.atan2(p.x - before.x, p.y - before.y);
          const turnOut = Math.atan2(after.x - p.x, after.y - p.y);
          rim = Math.abs(turnOut - turnIn) > 0.6;
        }
        return { r: p.x, z: p.y - base, rim };
      });
      return { shape, lift: 0, build: (frame) => roundBody(frame, rings) };
    }
    case "sphere":
    case "hemisphere": {
      const sizes = readSizes(value, ["r"], at, out);
      if (!sizes) return undefined;
      const r = sizes[0]!;
      const shells: Shells = shape === "sphere" ? readLayers(raw["layers"], r, `${where}.layers`, out) : { inside: [] };
      const layers = shells.inside;
      let cut: CutName | undefined;
      if (raw["cut"] !== undefined && shape === "sphere") {
        const word = wordOf(raw["cut"]);
        if ((CUT_NAMES as readonly string[]).includes(word)) cut = word as CutName;
        else out.warn(`${where}.cut`, `must be one of: ${CUT_NAMES.join(", ")}; ignored`);
      }
      if (layers.length > 0 && cut === undefined) out.leftOut(`${where}.layers`, 'are inside the sphere and cannot be seen without "cut"');
      // What the sphere says of itself comes first; a layer at its own radius fills in what it left unsaid.
      const own = shells.own;
      const outer: LayerDraft = { r, material: raw["material"] === undefined && own !== undefined ? own.material : material };
      const label = readLabel(raw["label"], LIMITS.label) ?? own?.label;
      const note = readLabel(raw["note"], LIMITS.note) ?? own?.note;
      if (label !== undefined) outer.label = label;
      if (note !== undefined) outer.note = note;
      const drafts: LayerDraft[] = [outer, ...(cut === undefined ? [] : layers)];
      if (shape === "hemisphere") {
        return { shape, lift: 0, build: (frame) => ballBody(frame, drafts, [0, 1, 2, 3], false, true) };
      }
      const chosen = cut;
      const build = (frame: Frame): Body => {
        if (chosen === undefined) return ballBody(frame, drafts, [], false, false);
        return ballBody(cutFrame(frame.origin, chosen, VIEWS[view][0]), drafts, cutCells(chosen), chosen !== "half", false, chosen);
      };
      return { shape, lift: r, build };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Solids and where they go

type Draft = {
  where: string;
  raw: Bag;
  id?: string;
  maker: Maker;
  material: MaterialName;
  look: Look;
  label?: string;
  note?: string;
};

type NamedShape = { shape: ShapeName; written: string };

function shapeOf(raw: Bag): NamedShape | undefined {
  for (const key of Object.keys(raw)) {
    const word = wordOf(key);
    if ((SHAPE_KEYS as readonly string[]).includes(word)) return { shape: word as ShapeName, written: key };
    const alias = SHAPE_ALIASES[word];
    if (alias) return { shape: alias, written: key };
  }
  return undefined;
}

/**
 * `layers` and `height` each go with one shape. On any other they change nothing, and that is said: a spec that
 * wrote one expected something of it.
 */
function noteKeysOfOtherShapes(raw: Bag, shape: ShapeName, where: string, out: Report): void {
  const own = SOLID_SHAPE_OPTIONS[shape];
  if (raw["layers"] !== undefined && !own.includes("layers")) out.warn(`${where}.layers`, `only a sphere has layers; ignored on a ${shape}`);
  if (raw["height"] !== undefined && !own.includes("height")) out.warn(`${where}.height`, `only an extrude has a "height" beside it; ignored on a ${shape} (its height is in its sizes)`);
}

function readDraft(raw: unknown, where: string, view: ViewName, out: Report): Draft | undefined {
  if (!isBag(raw)) {
    out.leftOut(where, "must be an object with a shape; left out");
    return undefined;
  }
  const named = shapeOf(raw);
  if (!named) {
    out.leftOut(where, `has no shape (one of: ${SHAPE_KEYS.join(", ")}); left out`);
    return undefined;
  }
  out.checkKeys(raw, OBJECTS.solid, where, [named.written]);
  noteKeysOfOtherShapes(raw, named.shape, where, out);
  const material = readMaterial(raw["material"], `${where}.material`, out);
  const before = out.warnings.length;
  const maker = readShape(raw, named.shape, named.written, material, where, view, out);
  if (!maker) {
    // Whatever was wrong with its sizes has just been said; the solid itself is what is missing from the picture.
    if (out.warnings.length > before) out.must(where, `${named.shape} could not be read and is left out`);
    return undefined;
  }
  if (raw["cut"] !== undefined && named.shape !== "sphere") {
    out.leftOut(`${where}.cut`, `only a sphere can be cut open; the ${named.shape} is drawn whole (make it a "ghost" to show what is inside it)`);
  }
  let look: Look = MATERIALS[material].alpha < 1 ? "glass" : "solid";
  if (raw["ghost"] === true) look = "ghost";
  return { where, raw, id: readId(raw["id"]), maker, material, look, label: readLabel(raw["label"], LIMITS.label), note: readLabel(raw["note"], LIMITS.note) };
}

const AXIS_FRAMES: Readonly<Record<string, Frame>> = table({
  z: WORLD,
  // A solid's up laid along x or y; its floor plan then stands upright, seen from the front or the side.
  x: { origin: ORIGIN, ex: Y_AXIS, ey: Z_AXIS, ez: X_AXIS },
  y: { origin: ORIGIN, ex: X_AXIS, ey: Z_AXIS, ez: Y_AXIS },
});

/** The gap left between a solid and the one it is placed beside, as a part of the narrower of the two. */
const BESIDE_GAP = 0.15;

/** Places every draft, following each relation to the solid it names first. */
class Placer {
  private readonly drafts: readonly Draft[];
  private readonly out: Report;
  private readonly indexById = new Map<string, number>();
  private readonly state: number[];
  readonly solids: (Solid | undefined)[];
  /** For a solid placed on or in another: that other, which carries it when a step moves it. */
  readonly carriers = new Map<Solid, Solid>();

  constructor(drafts: readonly Draft[], out: Report) {
    this.drafts = drafts;
    this.out = out;
    this.state = drafts.map(() => 0);
    this.solids = drafts.map(() => undefined);
    drafts.forEach((draft, index) => {
      if (draft.id === undefined) return;
      if (this.indexById.has(draft.id)) out.warn(`${draft.where}.id`, `"${quoted(draft.id)}" is used twice; the first keeps it`);
      else this.indexById.set(draft.id, index);
    });
  }

  indexOf(id: string): number | undefined {
    return this.indexById.get(id);
  }

  /** The solid a relation names, placed; nothing (with a warning) when there is none or it leads back here. */
  private target(value: unknown, where: string): Solid | undefined {
    if (value === undefined) return undefined;
    const id = readId(value);
    const index = id === undefined ? undefined : this.indexById.get(id);
    if (index === undefined) {
      this.out.leftOut(where, `names no solid ("${quoted(String(value))}"); ignored`);
      return undefined;
    }
    if (this.state[index] === 1) {
      this.out.leftOut(where, `"${quoted(String(value))}" is placed by this solid in turn (a cycle); ignored`);
      return undefined;
    }
    return this.place(index);
  }

  /**
   * A point given as [x, y, z] or by reference: "id" is the middle of a solid, "id.+-+" a corner of its own box
   * by the sign of x, y and z (0 for the middle of that side), "id.top" and "id.bottom" the middles of those. The
   * box is square to the world for a solid that is, and the solid's own for one that is tilted or turned.
   */
  point(value: unknown, where: string): Vec3 | undefined {
    return this.pointOn(value, where)?.at;
  }

  /** The same point, with the solid it was given by reference to. */
  pointOn(value: unknown, where: string): { at: Vec3; on?: Solid } | undefined {
    if (Array.isArray(value)) {
      const at = readPoint3(value, where, this.out);
      return at === undefined ? undefined : { at };
    }
    if (typeof value !== "string") {
      this.out.warn(where, 'must be [x, y, z] or a reference such as "id" or "id.+-+"');
      return undefined;
    }
    const [id, part] = value.split(".", 2);
    const solid = this.target(id, where);
    if (!solid) return undefined;
    let signs = part ?? "000";
    signs = SOLID_PLACE_ALIASES[signs] ?? signs;
    if (signs === "top") signs = "00+";
    if (signs === "bottom") signs = "00-";
    if (!/^[+\-0]{3}$/.test(signs)) {
      this.out.warn(where, `"${quoted(value)}": after the dot give three signs such as +-+ (0 for the middle), or top, bottom`);
      return undefined;
    }
    const share = (sign: string): number => {
      if (sign === "+") return 1;
      if (sign === "-") return 0;
      return 0.5;
    };
    // A corner of the solid's own box: of a tilted or turned solid, a corner of the solid and not of the air round it.
    const box = ownBox(solid.body, solid.frame);
    return { at: ownPoint(box, [share(signs[0]!), share(signs[1]!), share(signs[2]!)]), on: solid };
  }

  place(index: number): Solid | undefined {
    if (this.state[index] === 2) return this.solids[index];
    this.state[index] = 1;
    const solid = this.build(this.drafts[index]!);
    this.solids[index] = solid;
    this.state[index] = 2;
    return solid;
  }

  private build(draft: Draft): Solid {
    const { raw, where, maker } = draft;
    const out = this.out;
    let frame: Frame = WORLD;
    const build = maker.build;

    const axis = raw["axis"] === undefined ? "z" : wordOf(raw["axis"]);
    if (AXIS_FRAMES[axis]) frame = AXIS_FRAMES[axis];
    else out.warn(`${where}.axis`, `must be one of: ${AXES.join(", ")}; ignored`);
    if (raw["turn"] !== undefined) {
      if (isNumber(raw["turn"])) frame = turned(frame, raw["turn"]);
      else out.warn(`${where}.turn`, "must be a number of degrees; ignored");
    }

    const between = raw["from"] !== undefined || raw["to"] !== undefined;
    if (between && (maker.shape === "cylinder" || maker.shape === "cone")) {
      const ends = this.rodEnds(raw, where, maker.radius ?? 0);
      const from = ends?.from;
      const to = ends?.to;
      if (from && to && maker.between && norm(sub(to, from)) >= LIMITS.solidMin) {
        const rod = frameAlong(from, sub(to, from));
        return this.finish(draft, maker.between(rod, norm(sub(to, from))), rod);
      }
      out.leftOut(where, '"from" and "to" must be two different points; drawn upright at the origin');
    } else if (between) {
      out.warn(where, '"from" and "to" place a cylinder or a cone only; ignored');
    }
    if (maker.fixed) return this.finish(draft, build(WORLD), WORLD);

    const given = [raw["at"], raw["on"], raw["beside"], raw["in"]].filter((value) => value !== undefined).length;
    if (given > 1) out.warn(where, 'give one of "at", "on", "beside", "in"; the first of them in that order is used');

    if (raw["at"] !== undefined) {
      const at = readPoint3(raw["at"], `${where}.at`, out);
      if (at) return this.finish(draft, build({ ...frame, origin: at }), { ...frame, origin: at });
    }
    const under = raw["at"] === undefined ? this.target(raw["on"], `${where}.on`) : undefined;
    if (under?.seat) {
      const seat = under.seat;
      const placed = { ...seat, origin: along(seat.origin, seat.ez, maker.lift) };
      return this.carried(this.finish(draft, build(placed), placed), under);
    }
    // Built once at the origin to learn its size, then moved so the right point of it meets the right point of
    // the solid it is placed against.
    const trial = boundsOf(build(frame));
    const middle = scale(add(trial.low, trial.high), 0.5);
    let origin = ORIGIN;
    const beside = under || raw["at"] !== undefined ? undefined : this.target(raw["beside"], `${where}.beside`);
    const inside = under || beside || raw["at"] !== undefined ? undefined : this.target(raw["in"], `${where}.in`);
    if (under) {
      origin = vec((under.low.x + under.high.x) / 2 - middle.x, (under.low.y + under.high.y) / 2 - middle.y, under.high.z - trial.low.z);
    } else if (beside) {
      // A little apart: touching, the two run into one shape in the picture.
      const gap = BESIDE_GAP * Math.min(beside.high.y - beside.low.y, trial.high.y - trial.low.y);
      origin = vec((beside.low.x + beside.high.x) / 2 - middle.x, beside.high.y - trial.low.y + gap, beside.low.z - trial.low.z);
    } else if (inside) {
      origin = sub(scale(add(inside.low, inside.high), 0.5), middle);
    }
    const placed = { ...frame, origin };
    return this.carried(this.finish(draft, build(placed), placed), under ?? inside);
  }

  private carried(solid: Solid, carrier: Solid | undefined): Solid {
    if (carrier !== undefined) this.carriers.set(solid, carrier);
    return solid;
  }

  /** Every ball whose place does not hang on another solid's, placed: a rod may end inside any of them. */
  private freeBalls(): BallBody[] {
    const balls: BallBody[] = [];
    this.drafts.forEach((draft, index) => {
      if (draft.maker.shape !== "sphere" || this.state[index] === 1) return;
      const related = ["on", "beside", "in"].some((key) => draft.raw[key] !== undefined);
      if (related && this.state[index] !== 2) return;
      const body = this.place(index)?.body;
      if (body?.kind === "ball") balls.push(body);
    });
    return balls;
  }

  /**
   * The two ends of a rod. An end inside a ball, whether given by the ball's id or as a point, stops at the ball's
   * surface: a bond then meets an atom the way a stick meets a ball, and which of the two is in front is never in
   * doubt.
   */
  private rodEnds(raw: Bag, where: string, radius: number): { from: Vec3; to: Vec3 } | undefined {
    const from = this.point(raw["from"], `${where}.from`);
    const to = this.point(raw["to"], `${where}.to`);
    if (!from || !to) return undefined;
    const gap = norm(sub(to, from));
    if (gap < LIMITS.solidMin) return { from, to };
    const balls = this.freeBalls();
    /** How far from `end`, going `direction` along the rod, the rod comes out of the largest ball that `end` is in. */
    const inset = (end: Vec3, direction: Vec3): number => {
      let most = 0;
      for (const ball of balls) {
        const r = ball.layers[0]!.r;
        const offset = sub(end, ball.centre);
        if (r <= radius || norm(offset) >= r) continue;
        const along = dot(offset, direction);
        const out = -along + Math.sqrt(Math.max(0, along * along - (dot(offset, offset) - r * r)));
        // Just inside the surface, by as much as the rod's rim dips into the ball's curve.
        const dip = r - Math.sqrt(r * r - radius * radius);
        most = Math.max(most, out - dip);
      }
      return most;
    };
    const direction = unit(sub(to, from));
    const start = inset(from, direction);
    const end = inset(to, scale(direction, -1));
    if (start + end >= gap) return { from, to };
    return { from: along(from, direction, start), to: along(to, direction, -end) };
  }

  private finish(draft: Draft, body: Body, frame: Frame): Solid {
    const bounds = boundsOf(body);
    const solid: Solid = { shape: draft.maker.shape, material: draft.material, look: draft.look, body, frame, low: bounds.low, high: bounds.high };
    if (draft.id !== undefined) solid.id = draft.id;
    if (draft.label !== undefined) solid.label = draft.label;
    if (draft.note !== undefined) solid.note = draft.note;
    if (draft.maker.seat) solid.seat = draft.maker.seat(frame);
    if (draft.maker.net) solid.net = draft.maker.net;
    return solid;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Marks

function readMarks<T>(value: unknown, where: string, out: Report, read: (raw: Bag, at: string) => T | undefined): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list");
    return [];
  }
  if (out.tooMany(where, value.length, LIMITS.marks)) return [];
  const marks: T[] = [];
  value.forEach((raw: unknown, i) => {
    const at = `${where}[${i}]`;
    if (!isBag(raw)) {
      out.leftOut(at, "must be an object; left out");
      return;
    }
    const mark = read(raw, at);
    if (mark === undefined) out.must(at, "could not be read and is left out");
    else marks.push(mark);
  });
  return marks;
}

const DIRECTIONS: Readonly<Record<string, Vec3>> = table({ up: Z_AXIS, down: vec(0, 0, -1), x: X_AXIS, y: Y_AXIS, z: Z_AXIS });

function readColour(value: unknown, where: string, out: Report): FlowName | undefined {
  if (value === undefined) return undefined;
  const word = wordOf(value);
  const name = FLOW_NAMES.find((entry) => entry === word) ?? FLOW_NAMES.find((entry) => entry === LINE_COLOR_ALIASES[word]);
  if (name !== undefined) return name;
  out.warn(where, `must be one of: ${FLOW_NAMES.join(", ")}; drawn dark`);
  return undefined;
}

/** The solid a point reference such as "block" or "block.top" starts from, for directions that follow it. */
function solidOfRef(value: unknown, placer: Placer): Solid | undefined {
  if (typeof value !== "string") return undefined;
  const index = placer.indexOf(value.split(".", 1)[0]!);
  if (index === undefined) return undefined;
  return placer.place(index);
}

function readDirection(value: unknown, from: Solid | undefined, where: string, out: Report): Vec3 | undefined {
  if (Array.isArray(value)) {
    const direction = readPoint3(value, where, out);
    if (!direction || norm(direction) < 1e-9) return undefined;
    return unit(direction);
  }
  const written = typeof value === "string" ? value.trim().toLowerCase() : "";
  const text = VECTOR_DIRECTION_ALIASES[written] ?? written;
  const negative = text.startsWith("-");
  const word = negative ? text.slice(1) : text;
  let direction = DIRECTIONS[word];
  // Directions that follow the solid the arrow starts on: off its surface, and up or down the slope it lies on.
  const frame = from?.frame ?? WORLD;
  if (word === "normal") direction = frame.ez;
  if (word === "uphill") direction = frame.ey;
  if (word === "downhill") direction = scale(frame.ey, -1);
  if (!direction) {
    out.warn(where, `must be [x, y, z] or one of: ${VECTOR_DIRECTIONS.join(", ")}`);
    return undefined;
  }
  return negative ? scale(direction, -1) : direction;
}

// ---------------------------------------------------------------------------------------------------------------

function readView(value: unknown, out: Report): ViewName {
  if (value === undefined) return "iso";
  const word = typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  if ((VIEW_NAMES as string[]).includes(word)) return word as ViewName;
  const alias = VIEW_NAMES.find((name) => name === VIEW_ALIASES[word]);
  if (alias) return alias;
  out.warn("view", `must be one of: ${VIEW_NAMES.join(", ")}; drawn as iso`);
  return "iso";
}

function readAxes(value: unknown, reach: number, out: Report): Axes | undefined {
  if (value === undefined || value === false) return undefined;
  const axes: Axes = { origin: ORIGIN, length: reach, labels: ["x", "y", "z"] };
  if (value === true) return axes;
  if (isNumber(value)) {
    const length = readSize(value, "axes", out);
    if (length !== undefined) axes.length = length;
    return axes;
  }
  if (!isBag(value)) {
    out.warn("axes", "must be true, a length, or { length, labels }");
    return axes;
  }
  out.checkKeys(value, OBJECTS.axes, "axes");
  if (value["length"] !== undefined) axes.length = readSize(value["length"], "axes.length", out) ?? reach;
  if (value["at"] !== undefined) axes.origin = readPoint3(value["at"], "axes.at", out) ?? ORIGIN;
  const labels = listOf(value["labels"]);
  if (labels.length >= 3) axes.labels = [textOf(labels[0], 12), textOf(labels[1], 12), textOf(labels[2], 12)];
  return axes;
}

/** The turns from the usual view's own place that are tried, to either side of it and of its mirror image. */
const AZIMUTH_TURNS = [0, 12, -12, 24, -24, 36, -36];
/** What a candidate loses for each degree it is turned, and for being mirrored: the usual view wins a tie. */
const TURN_COST = 0.0008;
const MIRROR_COST = 0.03;
/** A view that scores this (of 2.25: every line long, every angle open, nothing behind anything) is not bettered. */
const GOOD_VIEW = 1.95;
/** A line shown at this part of its length or more is shown well enough: no view is preferred for showing more. */
const SHOWN_ENOUGH = 0.7;
/** A line or an arrow shown at less than this part of its length is worth a note. */
const READABLE_LENGTH = 0.4;
/** A solid this much behind another, both taken as balls, is worth sampling to see how much of it is hidden. */
const LOOK_CLOSER = 0.3;
/** A solid with more than this part of its near side behind others is worth a note. */
const MOSTLY_HIDDEN = 0.7;

/** What the camera should show well: every line, arrow, dimension and rod as a direction, and every solid as a ball. */
type Sight = { directions: Vec3[]; blobs: Blob[]; pairs: BlobPair[] };

/** Two solids' balls, worked out once for every camera tried: from the first to the second, and their radii. */
type BlobPair = { between: Vec3; r: number; other: number };

/** A solid as a ball of about its own volume at its middle, and its place among the scene's solids. */
type Blob = { centre: Vec3; r: number; solid: number };

/** How much of the ball `far` lies behind the ball `near` in a camera's picture, from 0 to 1; 0 when it is the nearer. */
function blobCover(far: Blob, near: Blob, camera: { toward: Vec3; right: Vec3; up: Vec3 }): number {
  return pairCover({ between: sub(near.centre, far.centre), r: far.r, other: near.r }, camera);
}

function pairCover(pair: BlobPair, camera: { toward: Vec3; right: Vec3; up: Vec3 }): number {
  if (dot(pair.between, camera.toward) <= 0) return 0;
  const apart = Math.hypot(dot(pair.between, camera.right), dot(pair.between, camera.up));
  return Math.max(0, Math.min(1, (pair.other + pair.r - apart) / (2 * pair.r)));
}

function sightOf(solids: readonly Solid[], arrows: readonly Arrow[], segments: readonly Segment[], dimensions: readonly Dimension[]): Sight {
  const directions: Vec3[] = [];
  const lay = (from: Vec3 | undefined, to: Vec3 | undefined): void => {
    if (from !== undefined && to !== undefined && norm(sub(to, from)) > 1e-9) directions.push(unit(sub(to, from)));
  };
  for (const mark of [...arrows, ...segments, ...dimensions]) lay(mark.from, mark.to);
  for (const dimension of dimensions) {
    // A measure of a solid with flat faces is read along one of its edges: that edge is a line to show, too.
    const solid = dimension.solid === undefined ? undefined : solids[dimension.solid];
    if (solid === undefined || solid.body.kind !== "poly") continue;
    const edge = { w: 0, l: 1, h: 2, r: 0, d: 0 }[dimension.measure ?? "w"];
    directions.push(ownBox(solid.body, solid.frame).axes[edge]!);
  }
  const blobs: Blob[] = [];
  solids.forEach((solid, index) => {
    const body = solid.body;
    if (body.kind === "round") {
      const first = body.rings[0]!;
      const last = body.rings[body.rings.length - 1]!;
      // A rod is read by its length, as a line is.
      if (norm(sub(last.centre, first.centre)) > 3 * Math.max(first.r, last.r)) lay(first.centre, last.centre);
    }
    if (solid.look !== "solid" || body.kind === "sheet") return;
    const extent = sub(solid.high, solid.low);
    // A ball of about the solid's own volume, at its middle: enough to tell which solids fall on top of each other.
    const r = body.kind === "ball" ? body.layers[0]!.r : Math.cbrt(Math.max(extent.x * extent.y * extent.z, 1e-12)) / 2;
    blobs.push({ centre: scale(add(solid.low, solid.high), 0.5), r, solid: index });
  });
  const pairs: BlobPair[] = [];
  for (const far of blobs) {
    for (const near of blobs) if (near !== far) pairs.push({ between: sub(near.centre, far.centre), r: far.r, other: near.r });
  }
  return { directions, blobs, pairs };
}

/** How well a camera looking back along `toward` shows the scene: more is better. */
function sightScore(sight: Sight, camera: { toward: Vec3; right: Vec3; up: Vec3 }): number {
  let least = 1;
  let sum = 0;
  for (const direction of sight.directions) {
    // Past a good part of its length a line reads as well as it ever will: what counts then is the rest.
    const shown = Math.min(1, Math.sqrt(Math.max(0, 1 - dot(direction, camera.toward) ** 2)) / SHOWN_ENOUGH);
    least = Math.min(least, shown);
    sum += shown;
  }
  const mean = sight.directions.length === 0 ? 1 : sum / sight.directions.length;
  let worst = 0;
  let covered = 0;
  for (const pair of sight.pairs) {
    const cover = pairCover(pair, camera);
    worst = Math.max(worst, cover);
    covered += cover;
  }
  const meanCover = sight.blobs.length === 0 ? 0 : covered / sight.blobs.length;
  return least + 0.25 * mean + leastOpening(sight.directions, camera) - 0.8 * worst - 0.3 * meanCover;
}

/** The most directions that are compared two by two: a scene with more has lines every way already. */
const MOST_PAIRS_OF = 12;

/**
 * How open the angles between the scene's lines stay on the page, from 0 to 1, by the pair that closes most: two
 * lines that part widely in space and lie nearly on top of each other in the picture are told apart no better
 * than one seen end-on. Each line is taken the way it was given, from its start to its end, so two that leave a
 * point in opposite directions count as wide apart.
 */
function leastOpening(directions: readonly Vec3[], camera: { right: Vec3; up: Vec3 }): number {
  const few = directions.slice(0, MOST_PAIRS_OF);
  const flat = few.map((direction) => ({ x: dot(direction, camera.right), y: dot(direction, camera.up) }));
  let least = 1;
  for (let i = 0; i < few.length; i++) {
    for (let j = i + 1; j < few.length; j++) {
      const apart = Math.acos(Math.max(-1, Math.min(1, dot(few[i]!, few[j]!))));
      // Lines that run the same way in space say nothing about the view.
      if (apart < 0.2) continue;
      const lengths = Math.hypot(flat[i]!.x, flat[i]!.y) * Math.hypot(flat[j]!.x, flat[j]!.y);
      if (lengths < 1e-6) return 0;
      const onPage = Math.acos(Math.max(-1, Math.min(1, (flat[i]!.x * flat[j]!.x + flat[i]!.y * flat[j]!.y) / lengths)));
      least = Math.min(least, onPage / apart);
    }
  }
  return least;
}

/**
 * Where the camera stands. A view the spec named is used as it is, except the usual one (`iso`), which is what a
 * spec writes when it has no view in mind. The usual view is turned, or mirrored, to where the lines, arrows and
 * rods are least foreshortened and the solids least on top of each other: the engine, not the model, is the one
 * that can see that coming.
 */
function chooseCamera(view: ViewName, given: boolean, sight: Sight): { azimuth: number; elevation: number } {
  const [azimuth, elevation] = VIEWS[view];
  if (given && view !== "iso") return { azimuth, elevation };
  // The usual view as it is, when it already shows everything well: most scenes are looked at no further.
  if (sightScore(sight, cameraAt(azimuth, elevation)) >= GOOD_VIEW) return { azimuth, elevation };
  let best: number = azimuth;
  let bestScore = -Infinity;
  for (const mirrored of [false, true]) {
    // The mirror image is only looked at when no turn of the usual view shows everything well.
    if (mirrored && bestScore >= GOOD_VIEW) break;
    for (const turn of AZIMUTH_TURNS) {
      const candidate = (mirrored ? -azimuth : azimuth) + turn;
      const score = sightScore(sight, cameraAt(candidate, elevation)) - Math.abs(turn) * TURN_COST - (mirrored ? MIRROR_COST : 0);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = candidate;
      }
    }
  }
  return { azimuth: best, elevation };
}

/** What a mark is called in a note: its label, or its place in its list. */
function markName(list: string, index: number, mark: { label?: string }): string {
  if (mark.label !== undefined && mark.label !== "") return `${list}[${index}] "${quoted(mark.label)}"`;
  return `${list}[${index}]`;
}

/**
 * Notes on what the camera, once chosen, shows badly: a line or an arrow pointing nearly at it, a solid that
 * stands mostly behind others. Advice: the figure is drawn all the same.
 */
function noteSight(scene: Pick<Scene3, "solids" | "arrows" | "segments" | "size">, blobs: readonly Blob[], camera: { azimuth: number; elevation: number }, out: Report): void {
  const eye = cameraAt(camera.azimuth, camera.elevation);
  const check = (list: string, marks: readonly { from: Vec3; to: Vec3; label?: string }[]): void => {
    marks.forEach((mark, index) => {
      const length = norm(sub(mark.to, mark.from));
      if (length < 1e-9) return;
      const shown = Math.sqrt(Math.max(0, 1 - dot(unit(sub(mark.to, mark.from)), eye.toward) ** 2));
      if (shown >= READABLE_LENGTH) return;
      out.note(markName(list, index, mark), `points nearly at the viewer and is drawn at ${Math.round(shown * 100)}% of its length; name a "view" that sees it from the side`);
    });
  };
  check("vectors", scene.arrows);
  check("lines", scene.segments);
  for (const far of blobs) {
    // Looked at closely only when, taken as balls, another solid falls well across it: most are looked at no further.
    if (!blobs.some((near) => near !== far && blobCover(far, near, eye) > LOOK_CLOSER)) continue;
    const solid = scene.solids[far.solid]!;
    const share = hiddenShare(scene.solids, far.solid, eye, scene.size);
    if (share <= MOSTLY_HIDDEN) continue;
    const name = solid.label !== undefined ? `solid "${quoted(solid.label)}"` : `solids[${far.solid}]`;
    out.note(name, `is ${Math.round(share * 100)}% hidden behind other solids from this view; move it, make what is in front a ghost, or name another "view"`);
  }
}

/** Two opaque solids that run this far into each other, as a part of the smaller one's size, are worth a note. */
const RUNS_INTO = 0.08;

function solidName(solid: Solid, index: number): string {
  if (solid.label !== undefined) return `"${quoted(solid.label)}"`;
  if (solid.id !== undefined) return `"${quoted(solid.id)}"`;
  return `solids[${index}]`;
}

function boxesMeet(a: Solid, b: Solid): boolean {
  return a.low.x < b.high.x && b.low.x < a.high.x && a.low.y < b.high.y && b.low.y < a.high.y && a.low.z < b.high.z && b.low.z < a.high.z;
}

/**
 * Notes on opaque solids that run into each other. They are painted one after the other, whole: where two share
 * space, the one painted last covers the other there, which is right from some sides and wrong from others.
 */
function noteOverlaps(solids: readonly Solid[], out: Report): void {
  const opaque = (solid: Solid): boolean => solid.look === "solid" && solid.body.kind !== "sheet";
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i]!;
      const b = solids[j]!;
      if (!opaque(a) || !opaque(b) || !boxesMeet(a, b)) continue;
      const smaller = Math.min(norm(sub(a.high, a.low)), norm(sub(b.high, b.low)));
      if (penetration(a, b) <= smaller * RUNS_INTO) continue;
      out.note(`solids ${solidName(a, i)} and ${solidName(b, j)}`, 'share space, so which is drawn in front of the other may be wrong from some sides; move them apart, or make one a "ghost"');
    }
  }
}

export function readSolidScene(raw: Bag, out: Report): Scene3 | undefined {
  out.checkKeys(raw, OBJECTS.scene, "spec");
  const view = readView(raw["view"], out);
  const rawSolids = listOf(raw["solids"]);
  if (raw["solids"] !== undefined && !Array.isArray(raw["solids"])) out.warn("solids", "must be a list");
  if (out.tooMany("solids", rawSolids.length, LIMITS.solids)) return undefined;

  const drafts: Draft[] = [];
  rawSolids.forEach((entry, i) => {
    const draft = readDraft(entry, `solids[${i}]`, view, out);
    if (draft) drafts.push(draft);
  });
  const placer = new Placer(drafts, out);
  const solids: Solid[] = [];
  const solidIndex = new Map<number, number>();
  drafts.forEach((_, i) => {
    const solid = placer.place(i);
    if (!solid) return;
    solidIndex.set(i, solids.length);
    solids.push(solid);
  });

  for (const solid of solids) {
    const carrier = placer.carriers.get(solid);
    const carrierIndex = carrier === undefined ? -1 : solids.indexOf(carrier);
    if (carrierIndex >= 0) solid.rides = carrierIndex;
  }
  /** An end of a mark: the point, and the index of the solid it was given on, which it then goes with. */
  type End = { at: Vec3; on?: number };
  const endOf = (value: unknown, where: string): End | undefined => {
    const found = placer.pointOn(value, where);
    if (!found) return undefined;
    const end: End = { at: found.at };
    const index = found.on === undefined ? -1 : solids.indexOf(found.on);
    if (index >= 0) end.on = index;
    return end;
  };
  /** What every mark may carry besides its points: a label, and an id for a step to name it by. */
  const named = <T extends { id?: string; label?: string }>(mark: T, raw: Bag): T => {
    const id = readId(raw["id"]);
    if (id !== undefined) mark.id = id;
    const label = readLabel(raw["label"], LIMITS.label);
    if (label) mark.label = label;
    return mark;
  };

  const arrows = readMarks<Arrow>(raw["vectors"], "vectors", out, (mark, at) => {
    out.checkKeys(mark, OBJECTS.vector, at);
    const from = mark["from"] === undefined ? { at: ORIGIN } : endOf(mark["from"], `${at}.from`);
    if (!from) return undefined;
    const arrow: Arrow = { from: from.at, to: from.at };
    if (from.on !== undefined) arrow.fromOn = from.on;
    if (mark["to"] !== undefined) {
      const to = endOf(mark["to"], `${at}.to`);
      if (!to) return undefined;
      arrow.to = to.at;
      if (to.on !== undefined) arrow.toOn = to.on;
    } else {
      const direction = readDirection(mark["dir"], solidOfRef(mark["from"], placer), `${at}.dir`, out);
      const length = mark["length"] === undefined ? 1 : readSize(mark["length"], `${at}.length`, out);
      if (!direction || length === undefined) return undefined;
      arrow.to = along(from.at, direction, length);
    }
    const colour = readColour(mark["color"] ?? mark["colour"], `${at}.color`, out);
    if (colour) arrow.colour = colour;
    return named(arrow, mark);
  });
  const segments = readMarks<Segment>(raw["lines"], "lines", out, (mark, at) => {
    out.checkKeys(mark, OBJECTS.line, at);
    const from = endOf(mark["from"], `${at}.from`);
    const to = endOf(mark["to"], `${at}.to`);
    if (!from || !to) return undefined;
    const segment: Segment = { from: from.at, to: to.at, dashed: mark["dashed"] === true };
    if (from.on !== undefined) segment.fromOn = from.on;
    if (to.on !== undefined) segment.toOn = to.on;
    return named(segment, mark);
  });
  const dots = readMarks<Dot>(raw["points"], "points", out, (mark, at) => {
    out.checkKeys(mark, OBJECTS.point, at);
    const point = endOf(mark["at"], `${at}.at`);
    if (!point) return undefined;
    const dot: Dot = { at: point.at };
    if (point.on !== undefined) dot.atOn = point.on;
    return named(dot, mark);
  });
  const angles = readMarks<AngleMark>(raw["angles"], "angles", out, (mark, at) => {
    out.checkKeys(mark, OBJECTS.angle, at);
    const vertex = endOf(mark["at"], `${at}.at`);
    const from = endOf(mark["from"], `${at}.from`);
    const to = endOf(mark["to"], `${at}.to`);
    if (!vertex || !from || !to) return undefined;
    const angle: AngleMark = { at: vertex.at, from: from.at, to: to.at };
    if (vertex.on !== undefined) angle.atOn = vertex.on;
    if (from.on !== undefined) angle.fromOn = from.on;
    if (to.on !== undefined) angle.toOn = to.on;
    return named(angle, mark);
  });
  const dimensions = readMarks<Dimension>(raw["dims"], "dims", out, (mark, at) => {
    out.checkKeys(mark, OBJECTS.dim, at);
    const label = textOf(mark["label"], LIMITS.label);
    const id = readId(mark["id"]);
    if (mark["of"] !== undefined) {
      const of = readId(mark["of"]);
      const draftIndex = of === undefined ? undefined : placer.indexOf(of);
      const index = draftIndex === undefined ? undefined : solidIndex.get(draftIndex);
      if (index === undefined) {
        out.warn(`${at}.of`, `names no solid ("${quoted(String(mark["of"]))}")`);
        return undefined;
      }
      const word = wordOf(mark["measure"]);
      const measure = MEASURES.find((name) => name === word) ?? MEASURES.find((name) => name === MEASURE_ALIASES[word]);
      if (!measure) {
        out.warn(`${at}.measure`, `must be one of: ${MEASURES.join(", ")}`);
        return undefined;
      }
      const dimension: Dimension = { label, solid: index, measure };
      if (id !== undefined) dimension.id = id;
      return dimension;
    }
    const from = endOf(mark["from"], `${at}.from`);
    const to = endOf(mark["to"], `${at}.to`);
    if (!from || !to) return undefined;
    const dimension: Dimension = { label, from: from.at, to: to.at };
    if (id !== undefined) dimension.id = id;
    if (from.on !== undefined) dimension.fromOn = from.on;
    if (to.on !== undefined) dimension.toOn = to.on;
    return dimension;
  });

  const sight = sightOf(solids, arrows, segments, dimensions);
  const camera = chooseCamera(view, raw["view"] !== undefined, sight);
  // What is cut from a ball opens toward the camera, wherever that ended up.
  for (const solid of solids) {
    const body = solid.body;
    if (body.kind === "ball" && body.cut !== undefined) body.frame = cutFrame(body.centre, body.cut, camera.azimuth);
  }

  // The box everything falls in: what the camera is aimed at and scaled to.
  let low = vec(Infinity, Infinity, Infinity);
  let high = vec(-Infinity, -Infinity, -Infinity);
  const reach = (p: Vec3): void => {
    low = vec(Math.min(low.x, p.x), Math.min(low.y, p.y), Math.min(low.z, p.z));
    high = vec(Math.max(high.x, p.x), Math.max(high.y, p.y), Math.max(high.z, p.z));
  };
  for (const solid of solids) {
    reach(solid.low);
    reach(solid.high);
  }
  const ground = solids.length > 0 ? low.z : 0;
  for (const arrow of arrows) {
    reach(arrow.from);
    reach(arrow.to);
  }
  for (const segment of segments) {
    reach(segment.from);
    reach(segment.to);
  }
  for (const dot of dots) reach(dot.at);
  const marked = solids.length + arrows.length + segments.length + dots.length;
  if (marked === 0 && raw["axes"] === undefined) {
    out.error("solids", `nothing to draw: give "solids", each one of: ${SHAPE_KEYS.join(", ")}`);
    return undefined;
  }
  if (marked === 0) reach(ORIGIN);
  // Axes long enough to pass everything on their positive sides, with a little to spare for the arrowheads.
  const furthest = Math.max(high.x, high.y, high.z, 1e-3);
  const axes = readAxes(raw["axes"], marked === 0 ? 1 : furthest * 1.18, out);
  if (axes) {
    reach(axes.origin);
    reach(add(axes.origin, vec(axes.length, axes.length, axes.length)));
  }
  const size = Math.max(norm(sub(high, low)), 1e-6);
  const centre = scale(add(low, high), 0.5);
  let radius = 0;
  const within = (p: Vec3, margin: number): void => {
    radius = Math.max(radius, norm(sub(p, centre)) + margin);
  };
  for (const solid of solids) {
    if (solid.body.kind === "ball") within(solid.body.centre, solid.body.layers[0]!.r);
    else within(scale(add(solid.low, solid.high), 0.5), norm(sub(solid.high, solid.low)) / 2);
  }
  for (const arrow of arrows) {
    within(arrow.from, 0);
    within(arrow.to, 0);
  }
  for (const segment of segments) {
    within(segment.from, 0);
    within(segment.to, 0);
  }
  for (const dot of dots) within(dot.at, 0);
  if (axes) for (const end of [X_AXIS, Y_AXIS, Z_AXIS]) within(along(axes.origin, end, axes.length), 0);
  radius = Math.max(radius, size * 1e-3);

  const scene: Scene3 = {
    type: "solid",
    ...titlesOf(raw),
    solids,
    arrows,
    segments,
    dots,
    angles,
    dimensions,
    view,
    camera,
    hidden: raw["hidden"] === true,
    centre,
    size,
    ground,
    radius,
    threeViews: raw["views"] === true || wordOf(raw["views"]) === "three",
  };
  if (axes) scene.axes = axes;
  noteSight(scene, sight.blobs, camera, out);
  noteOverlaps(solids, out);
  if (raw["net"] !== undefined && raw["net"] !== false) {
    const wanted = readId(raw["net"]);
    const draftIndex = wanted === undefined ? undefined : placer.indexOf(wanted);
    let index = draftIndex === undefined ? undefined : solidIndex.get(draftIndex);
    if (index === undefined) index = solids.findIndex((solid) => solid.net !== undefined);
    if (index >= 0 && solids[index]?.net !== undefined) scene.net = index;
    else out.leftOut("net", "no solid here unfolds into a net (a box, prism, pyramid, cylinder or cone does)");
  }
  return scene;
}
