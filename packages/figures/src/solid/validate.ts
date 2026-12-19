/**
 * Reads a 3D spec (`"type": "solid"`) into a scene, the same lenient way every other kind is read: a solid it
 * cannot read is left out with a warning, a name outside a closed list is replaced, and only a spec with nothing
 * left to draw or a list over its limit is refused. Relations between solids ("on", "beside", "in") and points
 * named by reference ("box.+-+") are worked out here, so the scene that leaves holds only places in the world.
 */
import { MATERIAL_NAMES, MATERIALS, type MaterialName } from "../figure/materials.ts";
import {
  AXES,
  BOUNDS,
  COLOR_ALIASES,
  CUTS,
  FLAT_MEASURES,
  MATERIAL_ALIASES,
  MEASURE_ALIASES,
  MEASURES,
  OBJECTS,
  type ObjectFormat,
  ROUND_MEASURES,
  SOLID_PLACE_ALIASES,
  SOLID_SHAPE_ALIASES,
  SOLID_SHAPE_OPTIONS,
  SOLID_SHAPES,
  THREE_VIEWS,
  VECTOR_DIRECTION_ALIASES,
  VECTOR_DIRECTIONS,
  VIEW_ALIASES,
} from "../format.ts";
import { LIMITS } from "../limits.ts";
import { type Bag, isBag, listOf, table, textOf, wordOf } from "../read.ts";
import { Entry, nameIn, NO_ALIASES, readName, titlesOf } from "../reading.ts";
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

function readMaterial(entry: Entry, out: Report): MaterialName {
  const value = entry.raw("material");
  if (value === undefined) return DEFAULT_MATERIAL;
  const name = nameIn<MaterialName>(value, MATERIAL_NAMES, MATERIAL_ALIASES);
  if (name !== undefined) {
    entry.put("material", name);
    return name;
  }
  out.warn(`${entry.where}.material`, `unknown material "${quoted(String(value))}"; drawn as ${DEFAULT_MATERIAL}`);
  return DEFAULT_MATERIAL;
}

/** A label or a note of an object, written down when there is one. */
function readText(entry: Entry, key: string, limit: number): string | undefined {
  const text = entry.text(key, limit);
  if (text === "") return undefined;
  return text;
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
  /** How high it stands when it is not stretched between two points. */
  height?: number;
};

function cutCells(cut: CutName | undefined): number[] {
  if (cut === "octant") return [7];
  if (cut === "quarter") return [3, 7];
  if (cut === "half") return [1, 3, 5, 7];
  return [];
}

/** A sphere's shells as read: those inside it, and the one written at its own radius, which is the sphere itself. */
type Shells = { inside: LayerDraft[]; own?: LayerDraft };

function readLayers(solid: Entry, outer: number, out: Report): Shells {
  const value = solid.raw("layers");
  const where = `${solid.where}.layers`;
  if (value === undefined) return { inside: [] };
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list of { r, material, label }");
    return { inside: [] };
  }
  const layers: LayerDraft[] = [];
  const written: Bag[] = [];
  let own: LayerDraft | undefined;
  value.slice(0, LIMITS.shells - 1).forEach((raw: unknown, i) => {
    const at = `${where}[${i}]`;
    if (!isBag(raw)) {
      out.warn(at, "must be { r, material, label }");
      return;
    }
    const entry = new Entry(raw, OBJECTS.layer, at, out);
    const r = readSize(entry.raw("r"), `${at}.r`, out);
    if (r === undefined) return;
    const isOwn = Math.abs(r - outer) <= outer * 1e-6;
    if (r > outer && !isOwn) {
      out.leftOut(at, `r ${r} is not inside the sphere (r ${outer}); left out`);
      return;
    }
    entry.put("r", r);
    const layer: LayerDraft = { r, material: readMaterial(entry, out) };
    const label = readText(entry, "label", LIMITS.label);
    const note = readText(entry, "note", LIMITS.note);
    if (label !== undefined) layer.label = label;
    if (note !== undefined) layer.note = note;
    if (entry.canon !== undefined) written.push(entry.canon);
    // A shell as large as the sphere is the sphere: the outermost shell written as a layer like the rest.
    if (isOwn) own ??= layer;
    else layers.push(layer);
  });
  if (value.length > LIMITS.shells - 1) out.warn(where, `has ${value.length} shells; the first ${LIMITS.shells - 1} are drawn`);
  solid.put("layers", written);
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

function readShape(entry: Entry, shape: ShapeName, written: string, material: MaterialName, view: ViewName, out: Report): Maker | undefined {
  const where = entry.where;
  // The key that names the shape is the solid's own word for it, not a key of the table.
  const value = entry.bag[written];
  const at = `${where}.${written}`;
  switch (shape) {
    case "box": {
      const cube = isNumber(value) || (Array.isArray(value) && value.length === 1);
      const list = cube ? [value, value, value].flat() : value;
      const sizes = readSizes(list, ["w", "d", "h"], at, out);
      if (!sizes) return undefined;
      entry.putShape(shape, cube ? sizes[0] : sizes);
      const outline = rectangleOutline(sizes[0]!, sizes[1]!);
      return { shape, lift: 0, build: (frame) => prismBody(frame, outline, sizes[2]!), net: { kind: "prism", base: outline, height: sizes[2]! } };
    }
    case "prism":
    case "pyramid": {
      const sizes = readSizes(value, ["sides", "edge", "h"], at, out);
      if (!sizes) return undefined;
      const sides = Math.round(sizes[0]!);
      if (sides < BOUNDS.sides[0] || sides > BOUNDS.sides[1]) {
        out.warn(`${at}.sides`, `must be ${BOUNDS.sides[0]} to ${BOUNDS.sides[1]}`);
        return undefined;
      }
      entry.putShape(shape, [sides, sizes[1], sizes[2]]);
      const outline = regularOutline(sides, sizes[1]!);
      const height = sizes[2]!;
      if (shape === "prism") return { shape, lift: 0, build: (frame) => prismBody(frame, outline, height), net: { kind: "prism", base: outline, height } };
      return { shape, lift: 0, build: (frame) => pyramidBody(frame, outline, height), net: { kind: "pyramid", base: outline, height } };
    }
    case "wedge": {
      const sizes = readSizes(value, ["run", "rise", "depth"], at, out);
      if (!sizes) return undefined;
      const [run, rise, depth] = [sizes[0]!, sizes[1]!, sizes[2]!];
      entry.putShape(shape, sizes);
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
      const height = readSize(entry.raw("height"), `${where}.height`, out);
      if (!outline || height === undefined) return undefined;
      entry.putShape(shape, outline.map((point) => [point.x, point.y]));
      entry.put("height", height);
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
        entry.putShape(shape, points.map((point) => [point.x, point.y, point.z]));
        return { shape, lift: 0, build: () => sheetBody(points), fixed: true };
      }
      const sizes = readSizes(value, ["w", "d"], at, out);
      if (!sizes) return undefined;
      entry.putShape(shape, sizes);
      const corners = rectangleOutline(sizes[0]!, sizes[1]!).map((p) => vec(p.x, p.y, 0));
      const build = (frame: Frame): Body => sheetBody(corners.map((p) => add(frame.origin, add(add(scale(frame.ex, p.x), scale(frame.ey, p.y)), scale(frame.ez, p.z)))));
      return { shape, lift: 0, build };
    }
    case "cylinder":
    case "cone": {
      // Between two points its length is the distance between them, so only the radius is needed.
      const between = entry.raw("from") !== undefined && entry.raw("to") !== undefined;
      const sizes = readSizes(value, between ? ["r"] : ["r", "h"], at, out);
      if (!sizes) return undefined;
      if (between && Array.isArray(value) && value.length > 1) out.warn(at, 'between "from" and "to" its length is the distance between them; the height is ignored');
      entry.putShape(shape, between ? sizes[0] : sizes);
      const r = sizes[0]!;
      const top = shape === "cone" ? 0 : r;
      const build = (frame: Frame, height: number): Body => roundBody(frame, [{ r, z: 0, rim: true }, { r: top, z: height, rim: true }]);
      const height = sizes[1] ?? 1;
      return { shape, lift: 0, build: (frame) => build(frame, height), net: { kind: shape, r, height }, between: build, radius: r, height };
    }
    case "frustum": {
      const sizes = readSizes(value, ["r1", "r2", "h"], at, out);
      if (!sizes) return undefined;
      entry.putShape(shape, sizes);
      return { shape, lift: 0, build: (frame) => roundBody(frame, [{ r: sizes[0]!, z: 0, rim: true }, { r: sizes[1]!, z: sizes[2]!, rim: true }]) };
    }
    case "revolve": {
      const pairs = readPairs(value, 2, at, out);
      if (!pairs) return undefined;
      if (pairs.some((p) => p.x < 0)) {
        out.warn(at, "a radius cannot be negative");
        return undefined;
      }
      entry.putShape(shape, pairs.map((point) => [point.x, point.y]));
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
      entry.putShape(shape, r);
      const shells: Shells = shape === "sphere" ? readLayers(entry, r, out) : { inside: [] };
      const layers = shells.inside;
      let cut: CutName | undefined;
      const givenCut = entry.raw("cut");
      if (givenCut !== undefined && shape === "sphere") {
        // Cut open, with no word on how: the usual cut, an octant.
        cut = givenCut === true ? "octant" : nameIn<CutName>(givenCut, CUT_NAMES, NO_ALIASES);
        if (cut === undefined) out.warn(`${where}.cut`, `must be one of: ${CUTS.join(", ")}; ignored`);
        else entry.put("cut", cut);
      }
      if (layers.length > 0 && cut === undefined) out.leftOut(`${where}.layers`, 'are inside the sphere and cannot be seen without "cut"');
      // What the sphere says of itself comes first; a layer at its own radius fills in what it left unsaid.
      const own = shells.own;
      const outer: LayerDraft = { r, material: entry.raw("material") === undefined && own !== undefined ? own.material : material };
      const label = readText(entry, "label", LIMITS.label) ?? own?.label;
      const note = readText(entry, "note", LIMITS.note) ?? own?.note;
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
  entry: Entry;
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
function noteKeysOfOtherShapes(entry: Entry, shape: ShapeName, out: Report): void {
  const own = SOLID_SHAPE_OPTIONS[shape];
  const where = entry.where;
  if (entry.raw("layers") !== undefined && !own.includes("layers")) out.warn(`${where}.layers`, `only a sphere has layers; ignored on a ${shape}`);
  if (entry.raw("height") !== undefined && !own.includes("height")) out.warn(`${where}.height`, `only an extrude has a "height" beside it; ignored on a ${shape} (its height is in its sizes)`);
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
  const entry = new Entry(raw, OBJECTS.solid, where, out, [named.written]);
  noteKeysOfOtherShapes(entry, named.shape, out);
  const material = readMaterial(entry, out);
  const before = out.warnings.length;
  const maker = readShape(entry, named.shape, named.written, material, view, out);
  if (!maker) {
    // Whatever was wrong with its sizes has just been said; the solid itself is what is missing from the picture.
    if (out.warnings.length > before) out.must(where, `${named.shape} could not be read and is left out`);
    return undefined;
  }
  if (entry.raw("cut") !== undefined && named.shape !== "sphere") {
    out.leftOut(`${where}.cut`, `only a sphere can be cut open; the ${named.shape} is drawn whole (make it a "ghost" to show what is inside it)`);
  }
  let look: Look = MATERIALS[material].alpha < 1 ? "glass" : "solid";
  if (entry.raw("ghost") === true) {
    look = "ghost";
    entry.put("ghost", true);
  }
  const id = readId(entry.raw("id"));
  if (id !== undefined) entry.put("id", out.ids.declare(id));
  return { where, entry, id, maker, material, look, label: readText(entry, "label", LIMITS.label), note: readText(entry, "note", LIMITS.note) };
}

export const AXIS_FRAMES: Readonly<Record<(typeof AXES)[number], Frame>> = table({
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

  /** The solid one of a solid's relations names ("on", "beside", "in"), written down when there is one. */
  private related(entry: Entry, key: string): Solid | undefined {
    const value = entry.raw(key);
    const solid = this.target(value, `${entry.where}.${key}`);
    if (solid !== undefined && typeof value === "string") entry.put(key, this.out.ids.declare(value));
    return solid;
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

  /** The same point, with the solid it was given by reference to, and the place as the format writes it. */
  pointOn(value: unknown, where: string): { at: Vec3; on?: Solid; written: unknown } | undefined {
    if (Array.isArray(value)) {
      const at = readPoint3(value, where, this.out);
      if (at === undefined) return undefined;
      return { at, written: [at.x, at.y, at.z] };
    }
    if (typeof value !== "string") {
      this.out.warn(where, 'must be [x, y, z] or a reference such as "id" or "id.+-+"');
      return undefined;
    }
    // The whole text is an id where a solid has it; otherwise what follows the last dot is a place on the solid.
    const dot = this.indexById.has(value) ? -1 : value.lastIndexOf(".");
    const id = dot < 0 ? value : value.slice(0, dot);
    const part = dot < 0 ? undefined : value.slice(dot + 1);
    const solid = this.target(id, where);
    if (!solid) return undefined;
    const place = part === undefined ? undefined : (SOLID_PLACE_ALIASES[part] ?? part);
    let signs = place ?? "000";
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
    const name = this.out.ids.declare(id);
    const written = place === undefined ? name : `${name}.${place}`;
    return { at: ownPoint(box, [share(signs[0]!), share(signs[1]!), share(signs[2]!)]), on: solid, written };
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
    const { entry, where, maker } = draft;
    const out = this.out;
    let frame: Frame = WORLD;
    const build = maker.build;

    const axis = readName(entry, "axis", AXES, NO_ALIASES, "ignored", out) ?? "z";
    frame = AXIS_FRAMES[axis];
    const turn = entry.raw("turn");
    if (turn !== undefined) {
      if (isNumber(turn)) {
        frame = turned(frame, turn);
        entry.put("turn", turn);
      } else {
        out.warn(`${where}.turn`, "must be a number of degrees; ignored");
      }
    }

    const between = entry.raw("from") !== undefined || entry.raw("to") !== undefined;
    if (between && (maker.shape === "cylinder" || maker.shape === "cone")) {
      const ends = this.rodEnds(entry, maker.radius ?? 0);
      const from = ends?.from;
      const to = ends?.to;
      if (from && to && maker.between && norm(sub(to, from)) >= LIMITS.solidMin) {
        const rod = frameAlong(from, sub(to, from));
        return this.finish(draft, maker.between(rod, norm(sub(to, from))), rod);
      }
      out.leftOut(where, '"from" and "to" must be two different points; drawn upright at the origin');
      // What is drawn then is the solid standing by itself, as high as it said or one unit: that is written down.
      entry.putShape(maker.shape, [maker.radius ?? 1, maker.height ?? 1]);
    } else if (between) {
      out.warn(where, '"from" and "to" place a cylinder or a cone only; ignored');
    }
    if (maker.fixed) return this.finish(draft, build(WORLD), WORLD);

    const placedAt = entry.raw("at");
    const given = [placedAt, entry.raw("on"), entry.raw("beside"), entry.raw("in")].filter((value) => value !== undefined).length;
    if (given > 1) out.warn(where, 'give one of "at", "on", "beside", "in"; the first of them in that order is used');

    if (placedAt !== undefined) {
      const at = readPoint3(placedAt, `${where}.at`, out);
      if (at) {
        entry.put("at", [at.x, at.y, at.z]);
        return this.finish(draft, build({ ...frame, origin: at }), { ...frame, origin: at });
      }
    }
    const under = placedAt === undefined ? this.related(entry, "on") : undefined;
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
    const beside = under || placedAt !== undefined ? undefined : this.related(entry, "beside");
    const inside = under || beside || placedAt !== undefined ? undefined : this.related(entry, "in");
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
      const related = ["on", "beside", "in"].some((key) => draft.entry.raw(key) !== undefined);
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
  private rodEnds(entry: Entry, radius: number): { from: Vec3; to: Vec3 } | undefined {
    const first = this.pointOn(entry.raw("from"), `${entry.where}.from`);
    const last = this.pointOn(entry.raw("to"), `${entry.where}.to`);
    if (!first || !last) return undefined;
    entry.put("from", first.written);
    entry.put("to", last.written);
    const from = first.at;
    const to = last.at;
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

function readMarks<T>(scene: Entry, key: string, format: ObjectFormat, out: Report, read: (mark: Entry, at: string) => T | undefined): T[] {
  const value = scene.raw(key);
  const where = key;
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    out.warn(where, "must be a list");
    return [];
  }
  if (out.tooMany(where, value.length, LIMITS.marks)) return [];
  const marks: T[] = [];
  const written: Bag[] = [];
  value.forEach((raw: unknown, i) => {
    const at = `${where}[${i}]`;
    if (!isBag(raw)) {
      out.leftOut(at, "must be an object; left out");
      return;
    }
    const entry = new Entry(raw, format, at, out);
    const mark = read(entry, at);
    if (mark === undefined) {
      out.must(at, "could not be read and is left out");
      return;
    }
    marks.push(mark);
    if (entry.canon !== undefined) written.push(entry.canon);
  });
  if (marks.length > 0) scene.put(key, written);
  return marks;
}

/** Where each direction a vector may name points; the three that follow the solid it starts on are worked out there. */
export const DIRECTION_VECTORS: Readonly<Record<(typeof VECTOR_DIRECTIONS)[number], Vec3 | undefined>> = table({
  up: Z_AXIS,
  down: vec(0, 0, -1),
  x: X_AXIS,
  y: Y_AXIS,
  z: Z_AXIS,
  "-x": vec(-1, 0, 0),
  "-y": vec(0, -1, 0),
  "-z": vec(0, 0, -1),
  normal: undefined,
  "-normal": undefined,
  uphill: undefined,
  downhill: undefined,
});

function readColour(entry: Entry, out: Report): FlowName | undefined {
  const value = entry.raw("color");
  if (value === undefined) return undefined;
  const name = nameIn<FlowName>(value, FLOW_NAMES, COLOR_ALIASES);
  if (name !== undefined) {
    entry.put("color", name);
    return name;
  }
  out.warn(`${entry.where}.color`, `must be one of: ${FLOW_NAMES.join(", ")}; drawn dark`);
  return undefined;
}

/** The way a vector points, as a unit vector, and as the format writes it. */
function readDirection(value: unknown, from: Solid | undefined, where: string, out: Report): { toward: Vec3; written: unknown } | undefined {
  if (Array.isArray(value)) {
    const direction = readPoint3(value, where, out);
    if (!direction || norm(direction) < 1e-9) return undefined;
    return { toward: unit(direction), written: [direction.x, direction.y, direction.z] };
  }
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  const name = VECTOR_DIRECTIONS.find((one) => one === text) ?? VECTOR_DIRECTIONS.find((one) => one === VECTOR_DIRECTION_ALIASES[text]);
  if (name === undefined) {
    out.warn(where, `must be [x, y, z] or one of: ${VECTOR_DIRECTIONS.join(", ")}`);
    return undefined;
  }
  // Directions that follow the solid the arrow starts on: off its surface, and up or down the slope it lies on.
  const frame = from?.frame ?? WORLD;
  let toward = DIRECTION_VECTORS[name];
  if (name === "normal") toward = frame.ez;
  if (name === "-normal") toward = scale(frame.ez, -1);
  if (name === "uphill") toward = frame.ey;
  if (name === "downhill") toward = scale(frame.ey, -1);
  if (toward === undefined) return undefined;
  return { toward, written: name };
}

// ---------------------------------------------------------------------------------------------------------------

function readView(scene: Entry, out: Report): ViewName {
  const value = scene.raw("view");
  if (value === undefined) return "iso";
  const name = nameIn<ViewName>(value, VIEW_NAMES, VIEW_ALIASES);
  if (name !== undefined) {
    scene.put("view", name);
    return name;
  }
  out.warn("view", `must be one of: ${VIEW_NAMES.join(", ")}; drawn as iso`);
  return "iso";
}

function readAxes(scene: Entry, reach: number, out: Report): Axes | undefined {
  const value = scene.raw("axes");
  if (value === undefined || value === false) return undefined;
  const axes: Axes = { origin: ORIGIN, length: reach, labels: ["x", "y", "z"] };
  if (value === true) {
    scene.put("axes", true);
    return axes;
  }
  if (isNumber(value)) {
    const length = readSize(value, "axes", out);
    if (length !== undefined) axes.length = length;
    scene.put("axes", length ?? true);
    return axes;
  }
  if (!isBag(value)) {
    out.warn("axes", "must be true, a length, or { length, labels }");
    scene.put("axes", true);
    return axes;
  }
  const entry = new Entry(value, OBJECTS.axes, "axes", out);
  if (entry.raw("length") !== undefined) {
    const length = readSize(entry.raw("length"), "axes.length", out);
    axes.length = length ?? reach;
    entry.put("length", length);
  }
  if (entry.raw("at") !== undefined) {
    const at = readPoint3(entry.raw("at"), "axes.at", out);
    axes.origin = at ?? ORIGIN;
    if (at !== undefined) entry.put("at", [at.x, at.y, at.z]);
  }
  const labels = listOf(entry.raw("labels"));
  if (labels.length >= 3) {
    axes.labels = [textOf(labels[0], 12), textOf(labels[1], 12), textOf(labels[2], 12)];
    entry.put("labels", axes.labels);
  }
  scene.put("axes", entry.canon);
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

/** Which of a solid's edges or rings a measure is taken along, or nothing when the letter means nothing on it. */
function measureOn(solid: Solid, letter: string): Measure | undefined {
  const round = solid.body.kind === "round" || solid.body.kind === "ball";
  if (round) {
    // A ball has no height apart from its diameter.
    if (solid.body.kind === "ball" && letter === "h") return undefined;
    if (ROUND_MEASURES.includes(letter)) return letter as Measure;
    return undefined;
  }
  if (!FLAT_MEASURES.includes(letter)) return undefined;
  // Of a solid with flat faces, `d` is its depth: the edge the engine calls its length.
  if (letter === "d") return "l";
  return letter as Measure;
}

function readHidden(scene: Entry): boolean {
  const hidden = scene.raw("hidden") === true;
  if (hidden) scene.put("hidden", true);
  return hidden;
}

/** Whether the figure is laid out as three views: `"three"`, or one of the other ways of saying it. */
function readThreeViews(scene: Entry, out: Report): boolean {
  const value = scene.raw("views");
  if (value === undefined || value === false) return false;
  const word = typeof value === "string" ? wordOf(value) : value;
  if (!THREE_VIEWS.includes(word)) {
    out.warn("views", 'must be "three"; ignored');
    return false;
  }
  scene.put("views", "three");
  return true;
}

export function readSolidScene(raw: Bag, out: Report): Scene3 | undefined {
  const top = new Entry(raw, OBJECTS.scene, "spec", out);
  const view = readView(top, out);
  const givenSolids = top.raw("solids");
  const rawSolids = listOf(givenSolids);
  if (givenSolids !== undefined && !Array.isArray(givenSolids)) out.warn("solids", "must be a list");
  if (out.tooMany("solids", rawSolids.length, LIMITS.solids)) return undefined;

  const drafts: Draft[] = [];
  rawSolids.forEach((entry, i) => {
    const draft = readDraft(entry, `solids[${i}]`, view, out);
    if (draft) drafts.push(draft);
  });
  const placer = new Placer(drafts, out);
  const solids: Solid[] = [];
  const writtenSolids: Bag[] = [];
  const solidIndex = new Map<number, number>();
  drafts.forEach((draft, i) => {
    const solid = placer.place(i);
    if (!solid) return;
    solidIndex.set(i, solids.length);
    solids.push(solid);
    if (draft.entry.canon !== undefined) writtenSolids.push(draft.entry.canon);
  });
  if (writtenSolids.length > 0) top.put("solids", writtenSolids);

  for (const solid of solids) {
    const carrier = placer.carriers.get(solid);
    const carrierIndex = carrier === undefined ? -1 : solids.indexOf(carrier);
    if (carrierIndex >= 0) solid.rides = carrierIndex;
  }
  /** An end of a mark: the point, and the index of the solid it was given on, which it then goes with. */
  type End = { at: Vec3; on?: number };
  /** The place a mark names under `key`, written down when it can be read. */
  const endOf = (mark: Entry, key: string): End | undefined => {
    const found = placer.pointOn(mark.raw(key), `${mark.where}.${key}`);
    if (!found) return undefined;
    mark.put(key, found.written);
    const end: End = { at: found.at };
    const index = found.on === undefined ? -1 : solids.indexOf(found.on);
    if (index >= 0) end.on = index;
    return end;
  };
  /** What every mark may carry besides its points: a label, and an id for a step to name it by. */
  const named = <T extends { id?: string; label?: string }>(mark: T, entry: Entry): T => {
    const id = readId(entry.raw("id"));
    if (id !== undefined) {
      mark.id = id;
      entry.put("id", out.ids.declare(id));
    }
    const label = readText(entry, "label", LIMITS.label);
    if (label) mark.label = label;
    return mark;
  };

  const arrows = readMarks<Arrow>(top, "vectors", OBJECTS.vector, out, (mark, at) => {
    const from = mark.raw("from") === undefined ? { at: ORIGIN } : endOf(mark, "from");
    if (!from) return undefined;
    const arrow: Arrow = { from: from.at, to: from.at };
    if ("on" in from && from.on !== undefined) arrow.fromOn = from.on;
    if (mark.raw("to") !== undefined) {
      const to = endOf(mark, "to");
      if (!to) return undefined;
      arrow.to = to.at;
      if (to.on !== undefined) arrow.toOn = to.on;
    } else {
      const start = arrow.fromOn === undefined ? undefined : solids[arrow.fromOn];
      const direction = readDirection(mark.raw("dir"), start, `${at}.dir`, out);
      const length = mark.raw("length") === undefined ? 1 : readSize(mark.raw("length"), `${at}.length`, out);
      if (!direction || length === undefined) return undefined;
      mark.put("dir", direction.written);
      if (mark.raw("length") !== undefined) mark.put("length", length);
      arrow.to = along(from.at, direction.toward, length);
    }
    const colour = readColour(mark, out);
    if (colour) arrow.colour = colour;
    return named(arrow, mark);
  });
  const segments = readMarks<Segment>(top, "lines", OBJECTS.line, out, (mark) => {
    const from = endOf(mark, "from");
    const to = endOf(mark, "to");
    if (!from || !to) return undefined;
    const dashed = mark.raw("dashed") === true;
    if (dashed) mark.put("dashed", true);
    const segment: Segment = { from: from.at, to: to.at, dashed };
    if (from.on !== undefined) segment.fromOn = from.on;
    if (to.on !== undefined) segment.toOn = to.on;
    return named(segment, mark);
  });
  const dots = readMarks<Dot>(top, "points", OBJECTS.point, out, (mark) => {
    const point = endOf(mark, "at");
    if (!point) return undefined;
    const dot: Dot = { at: point.at };
    if (point.on !== undefined) dot.atOn = point.on;
    return named(dot, mark);
  });
  const angles = readMarks<AngleMark>(top, "angles", OBJECTS.angle, out, (mark) => {
    const vertex = endOf(mark, "at");
    const from = endOf(mark, "from");
    const to = endOf(mark, "to");
    if (!vertex || !from || !to) return undefined;
    const angle: AngleMark = { at: vertex.at, from: from.at, to: to.at };
    if (vertex.on !== undefined) angle.atOn = vertex.on;
    if (from.on !== undefined) angle.fromOn = from.on;
    if (to.on !== undefined) angle.toOn = to.on;
    return named(angle, mark);
  });
  const dimensions = readMarks<Dimension>(top, "dims", OBJECTS.dim, out, (mark, at) => {
    const label = mark.text("label", LIMITS.label);
    const id = readId(mark.raw("id"));
    if (id !== undefined) mark.put("id", out.ids.declare(id));
    const given = mark.raw("of");
    if (given !== undefined) {
      const of = readId(given);
      const draftIndex = of === undefined ? undefined : placer.indexOf(of);
      const index = draftIndex === undefined ? undefined : solidIndex.get(draftIndex);
      if (of === undefined || index === undefined) {
        out.warn(`${at}.of`, `names no solid ("${quoted(String(given))}")`);
        return undefined;
      }
      const letter = nameIn(mark.raw("measure"), MEASURES, MEASURE_ALIASES);
      if (letter === undefined) {
        out.warn(`${at}.measure`, `must be one of: ${MEASURES.join(", ")}`);
        return undefined;
      }
      const measure = measureOn(solids[index]!, letter);
      if (measure === undefined) {
        const round = solids[index]!.body.kind === "round" || solids[index]!.body.kind === "ball";
        const means = round ? "r (radius), d (diameter) or h (height)" : "w (width), d (depth) or h (height)";
        out.warn(`${at}.measure`, `"${letter}" is not a measure of this solid: give ${means}; ignored`);
        return undefined;
      }
      mark.put("of", out.ids.declare(of));
      mark.put("measure", letter);
      const dimension: Dimension = { label, solid: index, measure };
      if (id !== undefined) dimension.id = id;
      return dimension;
    }
    const from = endOf(mark, "from");
    const to = endOf(mark, "to");
    if (!from || !to) return undefined;
    const dimension: Dimension = { label, from: from.at, to: to.at };
    if (id !== undefined) dimension.id = id;
    if (from.on !== undefined) dimension.fromOn = from.on;
    if (to.on !== undefined) dimension.toOn = to.on;
    return dimension;
  });

  const sight = sightOf(solids, arrows, segments, dimensions);
  const camera = chooseCamera(view, top.raw("view") !== undefined, sight);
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
  if (marked === 0 && top.raw("axes") === undefined) {
    out.error("solids", `nothing to draw: give "solids", each one of: ${SHAPE_KEYS.join(", ")}`);
    return undefined;
  }
  if (marked === 0) reach(ORIGIN);
  // Axes long enough to pass everything on their positive sides, with a little to spare for the arrowheads.
  const furthest = Math.max(high.x, high.y, high.z, 1e-3);
  const axes = readAxes(top, marked === 0 ? 1 : furthest * 1.18, out);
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
    ...titlesOf(top),
    solids,
    arrows,
    segments,
    dots,
    angles,
    dimensions,
    view,
    camera,
    hidden: readHidden(top),
    centre,
    size,
    ground,
    radius,
    threeViews: readThreeViews(top, out),
  };
  if (axes) scene.axes = axes;
  noteSight(scene, sight.blobs, camera, out);
  noteOverlaps(solids, out);
  const net = top.raw("net");
  if (net !== undefined && net !== false) {
    const wanted = readId(net);
    const draftIndex = wanted === undefined ? undefined : placer.indexOf(wanted);
    let index = draftIndex === undefined ? undefined : solidIndex.get(draftIndex);
    const byId = index !== undefined && wanted !== undefined;
    if (index === undefined) index = solids.findIndex((solid) => solid.net !== undefined);
    if (index >= 0 && solids[index]?.net !== undefined) {
      scene.net = index;
      top.put("net", byId && wanted !== undefined ? out.ids.declare(wanted) : true);
    } else {
      out.leftOut("net", "no solid here unfolds into a net (a box, prism, pyramid, cylinder or cone does)");
    }
  }
  out.spec = top.canon;
  return scene;
}
