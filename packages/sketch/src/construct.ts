import type { PathStep, Pt } from "./types.ts";

/**
 * Geometry to build with (SK5): points placed by angle and distance, lengths, angles, perpendiculars, tangents and
 * intersections, called in a sketch's arithmetic (`{polar((0, 0), 30, 90)}`), and the regular shapes, angle marks and
 * wedge and hash bonds the reader makes from them. Angles are in degrees, counterclockwise from the right, as for `arc`
 * (y grows down, so "up" is 90).
 */

export type Value = number | Pt;

const EPS = 1e-9;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function degrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** The direction from a to b, in degrees from 0 up to 360. */
function heading(a: Pt, b: Pt): number {
  const d = degrees(Math.atan2(a[1] - b[1], b[0] - a[0]));
  return d < 0 ? d + 360 : d;
}

function length(a: Pt, b: Pt): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** The point at a distance and an angle from another. */
export function polar(from: Pt, distance: number, angle: number): Pt {
  return [from[0] + distance * Math.cos(radians(angle)), from[1] - distance * Math.sin(radians(angle))];
}

/** The angle at `vertex` between the arms to a and b, 0 to 180. */
function angleAt(a: Pt, vertex: Pt, b: Pt): number {
  const turn = Math.abs(heading(vertex, a) - heading(vertex, b));
  return turn > 180 ? 360 - turn : turn;
}

/** The length from a to b, which must be more than none. */
function armLength(a: Pt, b: Pt): number {
  const len = length(a, b);
  if (len < EPS) throw new Error("a line needs two different points");
  return len;
}

function positiveRadius(r: number): void {
  if (!(r > 0)) throw new Error("a circle's radius is a positive number");
}

/** The unit vector from a to b. */
function unit(a: Pt, b: Pt): Pt {
  const len = armLength(a, b);
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
}

/** The point `distance` from p along the perpendicular to a→b, turned counterclockwise (to the left as drawn). */
function perpendicular(a: Pt, b: Pt, p: Pt, distance: number): Pt {
  const [ux, uy] = unit(a, b);
  return [p[0] + uy * distance, p[1] - ux * distance];
}

function parallel(a: Pt, b: Pt, p: Pt, distance: number): Pt {
  const [ux, uy] = unit(a, b);
  return [p[0] + ux * distance, p[1] + uy * distance];
}

/** Where the perpendicular from p meets the line through a and b. */
function foot(a: Pt, b: Pt, p: Pt): Pt {
  const [ux, uy] = unit(a, b);
  const t = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
  return [a[0] + ux * t, a[1] + uy * t];
}

/** Where the line through a and b crosses the line through c and d. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): Pt {
  const [ux, uy] = unit(a, b);
  const [vx, vy] = unit(c, d);
  const cross = ux * vy - uy * vx;
  if (Math.abs(cross) < EPS) throw new Error("the lines are parallel: they don't meet");
  const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / cross;
  return [a[0] + ux * t, a[1] + uy * t];
}

/** The k-th point (1 or 2, in the order from a to b) where the line through a and b crosses a circle. */
function cut(a: Pt, b: Pt, centre: Pt, r: number, k: number): Pt {
  positiveRadius(r);
  const f = foot(a, b, centre);
  const gap = length(f, centre);
  if (gap > r + EPS) throw new Error("the line misses the circle");
  const half = Math.sqrt(Math.max(0, r * r - gap * gap));
  return parallel(a, b, f, which(k) === 1 ? -half : half);
}

/** The k-th point (1 or 2) where a tangent from p touches a circle; p itself when p is on the circle. */
function tangent(p: Pt, centre: Pt, r: number, k: number): Pt {
  positiveRadius(r);
  const d = length(p, centre);
  if (d < r - EPS) throw new Error("the point is inside the circle: no tangent from it");
  const spread = degrees(Math.acos(Math.min(1, r / d)));
  const side = which(k) === 1 ? spread : -spread;
  return polar(centre, r, heading(centre, p) + side);
}

function which(k: number): 1 | 2 {
  if (k !== 1 && k !== 2) throw new Error("pick 1 or 2 of the two points");
  return k;
}

interface Helper {
  /** Each form the helper takes: p a point, n a number. */
  forms: string[];
  run: (a: Value[]) => Value;
}

const p = (a: Value[], i: number) => a[i] as Pt;
const n = (a: Value[], i: number) => a[i] as number;

/** `angle(a, b)`: the direction from a to b; `angle(a, v, b)`: the angle at v. */
function angleOf(a: Value[]): number {
  armLength(p(a, 0), p(a, 1));
  if (a.length === 2) return heading(p(a, 0), p(a, 1));
  armLength(p(a, 1), p(a, 2));
  return angleAt(p(a, 0), p(a, 1), p(a, 2));
}

/** The helpers a sketch's arithmetic can call. */
export const HELPERS: Record<string, Helper> = {
  polar: { forms: ["pnn"], run: (a) => polar(p(a, 0), n(a, 1), n(a, 2)) },
  mid: { forms: ["pp"], run: (a) => [(p(a, 0)[0] + p(a, 1)[0]) / 2, (p(a, 0)[1] + p(a, 1)[1]) / 2] },
  toward: { forms: ["ppn"], run: (a) => parallel(p(a, 0), p(a, 1), p(a, 0), n(a, 2)) },
  dist: { forms: ["pp"], run: (a) => length(p(a, 0), p(a, 1)) },
  angle: { forms: ["pp", "ppp"], run: (a) => angleOf(a) },
  perp: { forms: ["pppn"], run: (a) => perpendicular(p(a, 0), p(a, 1), p(a, 2), n(a, 3)) },
  parallel: { forms: ["pppn"], run: (a) => parallel(p(a, 0), p(a, 1), p(a, 2), n(a, 3)) },
  foot: { forms: ["ppp"], run: (a) => foot(p(a, 0), p(a, 1), p(a, 2)) },
  meet: { forms: ["pppp"], run: (a) => meet(p(a, 0), p(a, 1), p(a, 2), p(a, 3)) },
  cut: { forms: ["pppnn"], run: (a) => cut(p(a, 0), p(a, 1), p(a, 2), n(a, 3), n(a, 4)) },
  tangent: { forms: ["ppnn"], run: (a) => tangent(p(a, 0), p(a, 1), n(a, 2), n(a, 3)) },
};

/** Calls a helper, its inputs checked against its forms. */
export function callHelper(name: string, args: Value[]): Value {
  const helper = HELPERS[name]!;
  const form = args.map((v) => (Array.isArray(v) ? "p" : "n")).join("");
  if (!helper.forms.includes(form)) {
    const wanted = helper.forms.map((f) => [...f].map((c) => (c === "p" ? "point" : "number")).join(", "));
    throw new Error(`${name} takes (${wanted.join(") or (")})`);
  }
  return helper.run(args);
}

/** The corners of a regular shape around (0, 0), its bottom side level. */
export function regularPoints(sides: number, r: number): Pt[] {
  const start = 270 - 180 / sides;
  return Array.from({ length: sides }, (_, k) => polar([0, 0], r, start + (k * 360) / sides));
}

/** The radius of a regular shape with sides of a given length. */
export function radiusForSide(sides: number, side: number): number {
  return side / (2 * Math.sin(Math.PI / sides));
}

/** The arc of an angle mark at `vertex` between the arms to a and b, the smaller way round; undefined if an arm has no length or the arms point the same way. */
export function angleArc(a: Pt, vertex: Pt, b: Pt): { from: number; to: number } | undefined {
  if (length(vertex, a) < EPS || length(vertex, b) < EPS) return undefined;
  const ha = heading(vertex, a);
  const hb = heading(vertex, b);
  const turn = (hb - ha + 360) % 360;
  if (turn < EPS || 360 - turn < EPS) return undefined;
  if (turn <= 180) return { from: ha, to: ha + turn };
  return { from: hb, to: hb + 360 - turn };
}

/** A wedge bond: a solid triangle from a point at `a` to `width` wide at `b`. */
export function wedgePoints(a: Pt, b: Pt, width: number): Pt[] {
  const len = length(a, b) || 1;
  const nx = ((b[1] - a[1]) / len) * (width / 2);
  const ny = ((a[0] - b[0]) / len) * (width / 2);
  return [a, [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny]];
}

/** A hash bond: short strokes across the line from a to b, growing to `width` at b. */
export function hashSteps(a: Pt, b: Pt, width: number): PathStep[] {
  const [, left, right] = wedgePoints(a, b, width);
  const count = Math.max(3, Math.min(20, Math.round(length(a, b) / 4)));
  const steps: PathStep[] = [];
  for (let k = 1; k <= count; k++) {
    const t = k / count;
    steps.push({ op: "M", to: [a[0] + (left![0] - a[0]) * t, a[1] + (left![1] - a[1]) * t] });
    steps.push({ op: "L", to: [a[0] + (right![0] - a[0]) * t, a[1] + (right![1] - a[1]) * t] });
  }
  return steps;
}
