import { cleanLabel, type Token } from "./lexer.ts";
import { type Colour, COLOURS, type Scene } from "./types.ts";

/**
 * The 3D part of a sketch, read into plain data: solids as vertices and faces (curved ones cut into a modest number of
 * flat faces), labels at 3D points, and how the picture is looked at. `views.ts` projects and draws it.
 *
 * x goes right, y goes back and z goes up. A solid is placed by its centre.
 */

export type Vec3 = [number, number, number];

export interface Camera {
  /** Degrees around the up axis; 0 looks at the front. */
  yaw: number;
  /** Degrees above the ground; 90 looks straight down. */
  pitch: number;
}

export interface Solid {
  verts: Vec3[];
  /** Each face's corners, counterclockwise seen from outside. */
  faces: number[][];
  /** A closed solid's faces point out, so the faces turned away are never seen; a plane or mesh is seen from both sides. */
  closed: boolean;
  /** Curved sides: drawn without outlines between their faces. */
  smooth: boolean;
  colour: Colour;
  opacity: number;
  label?: string;
  centre: Vec3;
}

export const VIEW_NAMES = ["front", "top", "right", "left", "back", "bottom", "iso"] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

export interface Three {
  /** Orthographic views drawn as a technical drawing; empty for one view the learner turns. */
  views: ViewName[];
  /** An isometric camera instead of a perspective one. */
  iso: boolean;
  camera: Camera;
  /** Seconds the camera takes to go round once; 0 when it stays still. */
  orbit: number;
  solids: Solid[];
  labels: { text: string; at: Vec3 }[];
  faces: number;
}

export const LIMITS_3D = {
  solids: 40,
  faces: 1500,
  meshPoints: 60,
  meshFaces: 80,
  polyPoints: 60,
  labels: 30,
  size: 1000,
  orbit: 60,
  viewFaces: 500,
};

const SOLIDS = new Set(["box", "sphere", "cylinder", "cone", "plane", "extrude", "mesh"]);
/** Words that start a 3D line. */
export const THREE_WORDS = new Set([...SOLIDS, "view", "views", "camera", "orbit", "label"]);

const SEGMENTS = 16;
const RINGS = 8;
export const ISO_PITCH = (Math.asin(1 / Math.sqrt(3)) * 180) / Math.PI;

type Problem = (message: string) => void;

function word(t: Token | undefined): string | undefined {
  return t?.t === "word" ? t.v : undefined;
}

function threeOf(scene: Scene): Three {
  if (!scene.three)
    scene.three = {
      views: [],
      iso: false,
      camera: { yaw: 30, pitch: 20 },
      orbit: 0,
      solids: [],
      labels: [],
      faces: 0,
    };
  return scene.three;
}

/** Reads one 3D line: a solid, a label, or how the picture is looked at. */
export function readThree(scene: Scene, kind: string, args: Token[], problem: Problem): void {
  const three = threeOf(scene);
  if (kind === "view") return readView(three, args, problem);
  if (kind === "views") return readViews(three, args, problem);
  if (kind === "camera") return readCamera(three, args, problem);
  if (kind === "orbit") return readOrbit(three, args, problem);
  if (kind === "label") return readLabel(three, args, problem);
  readSolid(three, kind, args, problem);
}

function readView(three: Three, args: Token[], problem: Problem): void {
  if (word(args[0]) !== "3d" || args.length > 2 || (args[1] && word(args[1]) !== "iso")) return problem("write view 3d, or view 3d iso");
  three.iso = word(args[1]) === "iso";
  if (three.iso) three.camera = { yaw: 45, pitch: ISO_PITCH };
}

function readViews(three: Three, args: Token[], problem: Problem): void {
  const names: ViewName[] = [];
  for (const t of args) {
    const w = word(t);
    if (w && (VIEW_NAMES as readonly string[]).includes(w) && !names.includes(w as ViewName)) names.push(w as ViewName);
    else return problem("views are some of: front top right left back bottom iso");
  }
  if (!names.length) return problem("views needs at least one view: views front top right iso");
  if (three.faces > LIMITS_3D.viewFaces) return problem(`views are drawn of at most ${LIMITS_3D.viewFaces} faces`);
  three.views = names;
}

function readCamera(three: Three, args: Token[], problem: Problem): void {
  const [yaw, pitch] = args;
  if (args.length !== 2 || yaw?.t !== "num" || pitch?.t !== "num" || Math.abs(pitch.v) > 90) {
    return problem("camera is two angles in degrees, turn then tilt: camera 30 20");
  }
  three.camera = { yaw: yaw.v % 360, pitch: pitch.v };
}

function readOrbit(three: Three, args: Token[], problem: Problem): void {
  const time = args[0];
  if (args.length > 1 || (time && (time.t !== "num" || !time.unit))) return problem("orbit is: orbit, or orbit 8s");
  let seconds = 8;
  if (time?.t === "num") seconds = time.unit === "ms" ? time.v / 1000 : time.v;
  if (!(seconds >= 1 && seconds <= LIMITS_3D.orbit)) return problem(`an orbit takes 1 to ${LIMITS_3D.orbit} seconds`);
  three.orbit = seconds;
}

function readLabel(three: Three, args: Token[], problem: Problem): void {
  const text = args[0];
  const at = point3(args[2]);
  if (args.length !== 3 || text?.t !== "str" || word(args[1]) !== "at" || !at) return problem('a 3D label is: label "Apex" at (x, y, z)');
  if (three.labels.length >= LIMITS_3D.labels) return problem(`a sketch has at most ${LIMITS_3D.labels} 3D labels`);
  three.labels.push({ text: cleanLabel(text.v), at });
}

/** A token as it was written, near enough to name it in a problem. */
function shown(t: Token): string {
  if (t.t === "pt" || t.t === "tup") return `(${t.v.join(", ")})`;
  return String(t.v);
}

/** A token as a 3D point, if it is one within the limits. */
function point3(t: Token | undefined): Vec3 | undefined {
  if (t?.t !== "tup" || t.v.length !== 3) return undefined;
  if (t.v.some((v) => !(Math.abs(v) <= LIMITS_3D.size))) return undefined;
  return [t.v[0]!, t.v[1]!, t.v[2]!];
}

interface SolidArgs {
  nums: number[];
  pts: [number, number][];
  tups: number[][];
  faces: number[][];
  at: Vec3;
  axis: "x" | "y" | "z";
  colour: Colour;
  opacity: number;
  label?: string;
}

/** A solid's sizes, points and styles, or a problem said and undefined. */
function solidArgs(args: Token[], problem: Problem): SolidArgs | undefined {
  const out: SolidArgs = {
    nums: [],
    pts: [],
    tups: [],
    faces: [],
    at: [0, 0, 0],
    axis: "z",
    colour: "blue",
    opacity: 1,
  };
  let inFaces = false;
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!;
    const w = word(t);
    const next = args[i + 1];
    if (t.t === "num" && !t.unit && !out.pts.length && !out.tups.length) out.nums.push(t.v);
    else if (t.t === "pt" && !inFaces) out.pts.push(t.v);
    else if (t.t === "tup" && inFaces) out.faces.push(t.v);
    else if (t.t === "tup") out.tups.push(t.v);
    else if (t.t === "str" && out.label === undefined) out.label = cleanLabel(t.v);
    else if (w === "faces") inFaces = true;
    else if (w === "at" && point3(next)) {
      out.at = point3(next)!;
      i++;
    } else if (w === "axis" && (word(next) === "x" || word(next) === "y" || word(next) === "z")) {
      out.axis = word(next) as "x";
      i++;
    } else if (w === "opacity" && next?.t === "num") {
      out.opacity = Math.min(1, Math.max(0.1, next.v));
      i++;
    } else if (w && (COLOURS as readonly string[]).includes(w)) out.colour = w as Colour;
    else return void problem(`"${shown(t)}" can't be read in a 3D shape`);
  }
  return out;
}

function readSolid(three: Three, kind: string, args: Token[], problem: Problem): void {
  if (three.solids.length >= LIMITS_3D.solids) return problem(`a sketch has at most ${LIMITS_3D.solids} 3D shapes`);
  const a = solidArgs(args, problem);
  if (!a) return;
  if (a.nums.some((v) => !(v > 0 && v <= LIMITS_3D.size))) return problem(`a ${kind}'s sizes are positive numbers up to ${LIMITS_3D.size}`);
  if (kind !== "mesh" && (a.tups.length || a.faces.length)) return problem(`a ${kind} takes no 3D points but its place: at (x, y, z)`);
  if (kind !== "extrude" && a.pts.length) return problem(`a ${kind} takes no (x, y) points`);
  const shape = buildShape(kind, a, problem);
  if (!shape) return;
  const most = three.views.length ? LIMITS_3D.viewFaces : LIMITS_3D.faces;
  if (three.faces + shape.faces.length > most) return problem(`a sketch has at most ${most} 3D faces${three.views.length ? " in views" : ""}`);
  three.faces += shape.faces.length;
  const verts = shape.verts.map((v) => place(v, a.axis, a.at));
  // Swapping two axes turns the faces inside out, so their corners go the other way round.
  const faces = a.axis === "y" ? shape.faces.map((f) => [...f].reverse()) : shape.faces;
  three.solids.push({
    verts,
    faces,
    closed: shape.closed,
    smooth: shape.smooth,
    colour: a.colour,
    opacity: a.opacity,
    label: a.label,
    centre: a.at,
  });
}

interface Shape3 {
  verts: Vec3[];
  faces: number[][];
  closed: boolean;
  smooth: boolean;
}

/** A shape's local corners turned so its own up axis (z) lies along `axis`, then moved to `at`. */
function place(v: Vec3, axis: "x" | "y" | "z", at: Vec3): Vec3 {
  let p = v;
  if (axis === "x") p = [v[2], v[0], v[1]];
  if (axis === "y") p = [v[0], v[2], v[1]];
  return [p[0] + at[0], p[1] + at[1], p[2] + at[2]];
}

function buildShape(kind: string, a: SolidArgs, problem: Problem): Shape3 | undefined {
  const [n0, n1, n2] = a.nums;
  switch (kind) {
    case "box": {
      const w = n0 ?? 20;
      const d = n1 ?? w;
      const h = n2 ?? d;
      return prism(rectangle(w, d), h, false);
    }
    case "sphere":
      return sphere(n0 ?? 10);
    case "cylinder":
      return { ...prism(circle(n0 ?? 10), n1 ?? 20, false), smooth: true };
    case "cone":
      return { ...prism(circle(n0 ?? 10), n1 ?? 20, true), smooth: true };
    case "plane": {
      const w = n0 ?? 40;
      const d = n1 ?? w;
      return {
        verts: rectangle(w, d).map(([x, y]) => [x, y, 0]),
        faces: [[0, 1, 2, 3]],
        closed: false,
        smooth: false,
      };
    }
    case "extrude":
      return extrusion(a, problem);
    case "mesh":
      return mesh(a, problem);
  }
  return undefined;
}

function rectangle(w: number, d: number): [number, number][] {
  return [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
}

function circle(r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a = (2 * Math.PI * i) / SEGMENTS;
    out.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return out;
}

/**
 * A counterclockwise outline raised from -h/2 to h/2: its sides, its bottom, and its top (or, for a cone, sides
 * meeting at a point above its middle).
 */
function prism(outline: [number, number][], h: number, apex: boolean): Shape3 {
  const n = outline.length;
  const verts: Vec3[] = outline.map(([x, y]) => [x, y, -h / 2]);
  const faces: number[][] = [];
  const bottom = Array.from({ length: n }, (_, i) => n - 1 - i);
  faces.push(bottom);
  if (apex) {
    verts.push([0, 0, h / 2]);
    for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n]);
    return { verts, faces, closed: true, smooth: false };
  }
  for (const [x, y] of outline) verts.push([x, y, h / 2]);
  faces.push(Array.from({ length: n }, (_, i) => n + i));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, j, n + j, n + i]);
  }
  return { verts, faces, closed: true, smooth: false };
}

function sphere(r: number): Shape3 {
  const verts: Vec3[] = [[0, 0, r]];
  for (let j = 1; j < RINGS; j++) {
    const phi = (Math.PI * j) / RINGS;
    for (let i = 0; i < SEGMENTS; i++) {
      const theta = (2 * Math.PI * i) / SEGMENTS;
      verts.push([r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi)]);
    }
  }
  const south = verts.length;
  verts.push([0, 0, -r]);
  const ring = (j: number, i: number) => 1 + (j - 1) * SEGMENTS + (i % SEGMENTS);
  const faces: number[][] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    faces.push([0, ring(1, i), ring(1, i + 1)]);
    for (let j = 1; j < RINGS - 1; j++) faces.push([ring(j, i), ring(j + 1, i), ring(j + 1, i + 1), ring(j, i + 1)]);
    faces.push([south, ring(RINGS - 1, i + 1), ring(RINGS - 1, i)]);
  }
  return { verts, faces, closed: true, smooth: true };
}

/** Twice the signed area of an outline: positive when it goes counterclockwise. */
function signedArea(pts: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum;
}

function extrusion(a: SolidArgs, problem: Problem): Shape3 | undefined {
  const h = a.nums[0];
  if (h === undefined || a.pts.length < 3) return void problem("an extrusion is: extrude depth (x, y) (x, y) (x, y) …");
  if (a.pts.length > LIMITS_3D.polyPoints) return void problem(`an extrusion's outline has at most ${LIMITS_3D.polyPoints} points`);
  if (a.pts.some(([x, y]) => !(Math.abs(x) <= LIMITS_3D.size && Math.abs(y) <= LIMITS_3D.size))) {
    return void problem(`an extrusion's points are within ${LIMITS_3D.size}`);
  }
  const area = signedArea(a.pts);
  if (Math.abs(area) < 1e-9) return void problem("an extrusion's outline has no area");
  const outline = area > 0 ? a.pts : [...a.pts].reverse();
  return prism(outline, h, false);
}

function mesh(a: SolidArgs, problem: Problem): Shape3 | undefined {
  const verts = a.tups.filter((t) => t.length === 3) as Vec3[];
  if (verts.length !== a.tups.length || verts.length < 3 || !a.faces.length) {
    return void problem("a mesh is: mesh (x, y, z) (x, y, z) (x, y, z) … faces (0, 1, 2) …");
  }
  if (verts.length > LIMITS_3D.meshPoints || a.faces.length > LIMITS_3D.meshFaces) {
    return void problem(`a mesh has at most ${LIMITS_3D.meshPoints} points and ${LIMITS_3D.meshFaces} faces`);
  }
  if (verts.some((v) => v.some((c) => !(Math.abs(c) <= LIMITS_3D.size)))) return void problem(`a mesh's points are within ${LIMITS_3D.size}`);
  const valid = (f: number[]) => f.every((k) => Number.isInteger(k) && k >= 0 && k < verts.length) && new Set(f).size === f.length;
  if (!a.faces.every(valid)) return void problem("a mesh's faces list its points by number, from 0, each once");
  return { verts, faces: a.faces, closed: false, smooth: false };
}
