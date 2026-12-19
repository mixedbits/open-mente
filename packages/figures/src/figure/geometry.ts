/**
 * Plane geometry the figure engine draws with: smooth curves through a handful of points, ribbons of a varying
 * width along a path, and the point-in-shape tests that anchor a callout. Everything works in pixels of the final
 * drawing and is bounded by the number of points handed in.
 */

export type Pt = { x: number; y: number };

export type Box = { x: number; y: number; w: number; h: number };

/** A cubic Bézier piece from `p0` to `p1`. */
export type Cubic = { p0: Pt; c1: Pt; c2: Pt; p1: Pt };

/** How many straight pieces a curve piece is cut into for hit tests and lengths. */
const STEPS_PER_CUBIC = 8;

/** A coordinate as it is written into the SVG: one decimal is below what the eye can see at any size we draw. */
export function fmt(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (Object.is(rounded, -0)) return "0";
  return String(rounded);
}

export function pt(x: number, y: number): Pt {
  return { x, y };
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** How far a control point reaches toward its neighbours: a sixth of their gap is the Catmull-Rom spline. */
const TENSION = 1 / 6;

function controlAfter(previous: Pt, here: Pt, next: Pt): Pt {
  return { x: here.x + (next.x - previous.x) * TENSION, y: here.y + (next.y - previous.y) * TENSION };
}

function controlBefore(here: Pt, next: Pt, afterNext: Pt): Pt {
  return { x: next.x - (afterNext.x - here.x) * TENSION, y: next.y - (afterNext.y - here.y) * TENSION };
}

/** The smooth closed curve through every point, in order. */
export function smoothClosed(points: readonly Pt[]): Cubic[] {
  const count = points.length;
  const cubics: Cubic[] = [];
  for (let i = 0; i < count; i++) {
    const previous = points[(i - 1 + count) % count]!;
    const here = points[i]!;
    const next = points[(i + 1) % count]!;
    const afterNext = points[(i + 2) % count]!;
    cubics.push({ p0: here, c1: controlAfter(previous, here, next), c2: controlBefore(here, next, afterNext), p1: next });
  }
  return cubics;
}

/** The smooth open curve through every point, from the first to the last. */
export function smoothOpen(points: readonly Pt[]): Cubic[] {
  const cubics: Cubic[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const here = points[i]!;
    const next = points[i + 1]!;
    const previous = points[i - 1] ?? here;
    const afterNext = points[i + 2] ?? next;
    cubics.push({ p0: here, c1: controlAfter(previous, here, next), c2: controlBefore(here, next, afterNext), p1: next });
  }
  return cubics;
}

function cubicAt(cubic: Cubic, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * cubic.p0.x + b * cubic.c1.x + c * cubic.c2.x + d * cubic.p1.x,
    y: a * cubic.p0.y + b * cubic.c1.y + c * cubic.c2.y + d * cubic.p1.y,
  };
}

/** The curve as a run of points: its start, then `steps` points a piece. */
export function flatten(cubics: readonly Cubic[], steps: number = STEPS_PER_CUBIC): Pt[] {
  const first = cubics[0];
  if (!first) return [];
  const points: Pt[] = [first.p0];
  for (const cubic of cubics) {
    for (let k = 1; k <= steps; k++) points.push(cubicAt(cubic, k / steps));
  }
  return points;
}

/** SVG path data for a run of cubic pieces that follow one another. */
export function cubicsToPath(cubics: readonly Cubic[], closed: boolean): string {
  const first = cubics[0];
  if (!first) return "";
  let d = `M${fmt(first.p0.x)} ${fmt(first.p0.y)}`;
  for (const cubic of cubics) {
    d += `C${fmt(cubic.c1.x)} ${fmt(cubic.c1.y)} ${fmt(cubic.c2.x)} ${fmt(cubic.c2.y)} ${fmt(cubic.p1.x)} ${fmt(cubic.p1.y)}`;
  }
  if (closed) d += "Z";
  return d;
}

/** The pieces of a curve continued from a path already begun (no leading move). */
export function cubicsToSegments(cubics: readonly Cubic[]): string {
  let d = "";
  for (const cubic of cubics) {
    d += `C${fmt(cubic.c1.x)} ${fmt(cubic.c1.y)} ${fmt(cubic.c2.x)} ${fmt(cubic.c2.y)} ${fmt(cubic.p1.x)} ${fmt(cubic.p1.y)}`;
  }
  return d;
}

export function polygonToPath(points: readonly Pt[], closed: boolean = true): string {
  let d = "";
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    d += `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`;
  }
  if (closed && d) d += "Z";
  return d;
}

export function boundsOf(points: readonly Pt[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (minX === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function unionBox(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function boxContains(box: Box, p: Pt): boolean {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Whether a point is inside a closed polygon (even-odd rule). */
export function pointInPolygon(p: Pt, polygon: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const crosses = a.y > p.y !== b.y > p.y;
    if (crosses && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return distance(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** The distance from a point to the nearest edge of a closed polygon. */
export function distanceToEdge(p: Pt, polygon: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const d = distanceToSegment(p, polygon[i]!, polygon[j]!);
    if (d < best) best = d;
  }
  return best;
}

export function pathLength(points: readonly Pt[]): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) total += distance(points[i]!, points[i + 1]!);
  return total;
}

export type PathPoint = { at: Pt; angle: number };

/** `count` points evenly spaced by length along a polyline, each with the direction the line runs there. */
export function resample(points: readonly Pt[], count: number): PathPoint[] {
  const first = points[0];
  if (!first || count < 1) return [];
  const total = pathLength(points);
  const result: PathPoint[] = [];
  let segment = 0;
  let walked = 0;
  for (let k = 0; k < count; k++) {
    const target = count === 1 ? total / 2 : (total * k) / (count - 1);
    while (segment + 2 < points.length && walked + distance(points[segment]!, points[segment + 1]!) < target) {
      walked += distance(points[segment]!, points[segment + 1]!);
      segment++;
    }
    const a = points[segment]!;
    const b = points[segment + 1] ?? a;
    const length = distance(a, b);
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, (target - walked) / length));
    result.push({ at: lerp(a, b, t), angle: Math.atan2(b.y - a.y, b.x - a.x) });
  }
  return result;
}

/** Fewer points along the same polygon, for hit tests whose cost grows with the count. */
export function decimate(points: readonly Pt[], limit: number): Pt[] {
  if (points.length <= limit) return [...points];
  const kept: Pt[] = [];
  for (let k = 0; k < limit; k++) kept.push(points[Math.floor((k * points.length) / limit)]!);
  return kept;
}

function halfCircle(centre: Pt, from: Pt, steps: number): Pt[] {
  const start = Math.atan2(from.y - centre.y, from.x - centre.x);
  const radius = distance(centre, from);
  const points: Pt[] = [];
  for (let k = 1; k < steps; k++) {
    const angle = start + (Math.PI * k) / steps;
    points.push({ x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius });
  }
  return points;
}

/**
 * The outline of a ribbon along a spine: `widthAt(t)` is its full width at the fraction `t` of the way along.
 * Rounded ends make it a tube; flat ends leave it open for an arrow head to be joined on.
 */
export function ribbon(spine: readonly PathPoint[], widthAt: (t: number) => number, roundEnds: boolean): Pt[] {
  const left: Pt[] = [];
  const right: Pt[] = [];
  const last = spine.length - 1;
  for (let i = 0; i <= last; i++) {
    const here = spine[i]!;
    const before = spine[i - 1] ?? here;
    const after = spine[i + 1] ?? here;
    // The direction across the spine comes from its neighbours, so a bend widens evenly on both sides.
    const angle = Math.atan2(after.at.y - before.at.y, after.at.x - before.at.x);
    const half = widthAt(last === 0 ? 0 : i / last) / 2;
    const nx = -Math.sin(angle) * half;
    const ny = Math.cos(angle) * half;
    left.push({ x: here.at.x + nx, y: here.at.y + ny });
    right.push({ x: here.at.x - nx, y: here.at.y - ny });
  }
  const outline: Pt[] = [...left];
  const end = spine[last];
  const start = spine[0];
  if (roundEnds && end && left[last]) outline.push(...halfCircle(end.at, left[last]!, 6));
  for (let i = last; i >= 0; i--) outline.push(right[i]!);
  if (roundEnds && start && right[0]) outline.push(...halfCircle(start.at, right[0]!, 6));
  return outline;
}

/** A small repeatable random source, so the same spec always draws the same picture. */
export function seededRandom(seed: number): () => number {
  let state = (seed >>> 0) + 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}
