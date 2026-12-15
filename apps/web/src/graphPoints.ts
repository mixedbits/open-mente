import type { Range } from "./graphSample.ts";

/**
 * The points of a graph worth reading off it (GC2): where each curve crosses zero, its highest and lowest points
 * nearby (local maxima and minima), and where two curves meet. Found from the curves' values over the range drawn,
 * then made exact: a crossing by halving the gap it lies in, a turning point by narrowing in on it.
 */
export type PointKind = "zero" | "maximum" | "minimum" | "intersection";

export interface KeyPoint {
  kind: PointKind;
  x: number;
  y: number;
  /** The curves it lies on, by their place on the graph (two for an intersection). */
  curves: number[];
}

/** How many values each curve is read at, and the most points of each kind kept for a curve (or a pair). */
const SAMPLES = 800;
const EACH_MAX = 20;

type Curve = (x: number) => number;

/** The x values read across the range. */
function xsOf(range: Range): number[] {
  return Array.from({ length: SAMPLES + 1 }, (_, i) => range.min + ((range.max - range.min) * i) / SAMPLES);
}

/** Halve [a, b] until the sign change of h in it is pinned down. */
function bisect(h: Curve, a: number, b: number): number {
  let lo = a;
  let hi = b;
  let hLo = h(lo);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const hMid = h(mid);
    if (hMid === 0) return mid;
    if (Math.sign(hMid) === Math.sign(hLo)) {
      lo = mid;
      hLo = hMid;
    } else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Where h is zero across the range: at a value read as exactly zero, or where it changes sign between two values and
 * is close to zero where it does (a jump across an asymptote, 1/x at 0, changes sign too, but isn't a zero).
 */
function zerosOf(h: Curve, xs: number[]): number[] {
  const hs = xs.map(h);
  // Zero everywhere (a curve drawn twice): no single points.
  if (hs.filter((v) => v === 0).length > xs.length / 4) return [];
  const found: number[] = [];
  for (let i = 0; i < xs.length && found.length < EACH_MAX; i++) {
    const a = hs[i]!;
    if (a === 0) {
      found.push(xs[i]!);
      continue;
    }
    const b = hs[i + 1];
    if (b === undefined || b === 0 || !Number.isFinite(a) || !Number.isFinite(b) || Math.sign(a) === Math.sign(b)) continue;
    const root = bisect(h, xs[i]!, xs[i + 1]!);
    const scale = Math.max(Math.abs(a), Math.abs(b));
    if (Math.abs(h(root)) <= 1e-6 * (1 + scale)) found.push(root);
  }
  return found;
}

/** Narrow [a, b] in on its highest point (or lowest, with the sign turned), by golden sections. */
function narrow(f: Curve, a: number, b: number, sign: 1 | -1): number {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let lo = a;
  let hi = b;
  for (let i = 0; i < 80; i++) {
    const c = hi - ratio * (hi - lo);
    const d = lo + ratio * (hi - lo);
    if (sign * f(c) >= sign * f(d)) hi = d;
    else lo = c;
  }
  return (lo + hi) / 2;
}

/**
 * The turning points of f: a value above both its neighbours (a maximum) or below both (a minimum), made exact. A
 * spike at an asymptote also stands above its neighbours: it is left out when narrowing in finds values far beyond
 * the ones around it.
 */
function turnsOf(f: Curve, xs: number[]): { kind: "maximum" | "minimum"; x: number; y: number }[] {
  const ys = xs.map(f);
  const found: { kind: "maximum" | "minimum"; x: number; y: number }[] = [];
  for (let i = 1; i < xs.length - 1 && found.length < EACH_MAX; i++) {
    const [before, here, after] = [ys[i - 1]!, ys[i]!, ys[i + 1]!];
    if (![before, here, after].every(Number.isFinite)) continue;
    let sign: 1 | -1;
    if (here > before && here >= after) sign = 1;
    else if (here < before && here <= after) sign = -1;
    else continue;
    const x = narrow(f, xs[i - 1]!, xs[i + 1]!, sign);
    const y = f(x);
    const rise = Math.abs(here - before) + Math.abs(after - here);
    if (!Number.isFinite(y) || sign * (y - here) < -1e-12 || Math.abs(y - here) > rise) continue;
    found.push({ kind: sign === 1 ? "maximum" : "minimum", x, y });
  }
  return found;
}

/** A value that is zero but for rounding is zero. */
const tidy = (v: number, scale: number) => (Math.abs(v) < 1e-12 * (1 + scale) ? 0 : v);

/**
 * Where h is zero: where it crosses zero, and where it touches zero without crossing (x^2 at 0; two curves that meet
 * at a tangent), found as a turning point at zero.
 */
function meetsOf(h: Curve, xs: number[], width: number): number[] {
  const found = zerosOf(h, xs);
  for (const t of turnsOf(h, xs)) {
    const near = found.some((x) => Math.abs(x - t.x) < width * 1e-6);
    if (Math.abs(t.y) < 1e-9 && !near) found.push(t.x);
  }
  return found.sort((a, b) => a - b);
}

/** The key points of curves y = f(x) drawn over a range: each curve's zeros and turning points, and where each two meet. */
export function keyPoints(curves: Curve[], range: Range): KeyPoint[] {
  const xs = xsOf(range);
  const width = range.max - range.min;
  const points: KeyPoint[] = [];
  curves.forEach((f, c) => {
    for (const x of meetsOf(f, xs, width)) points.push({ kind: "zero", x: tidy(x, width), y: 0, curves: [c] });
    for (const t of turnsOf(f, xs)) points.push({ kind: t.kind, x: tidy(t.x, width), y: tidy(t.y, Math.abs(t.y)), curves: [c] });
  });
  for (let a = 0; a < curves.length; a++)
    for (let b = a + 1; b < curves.length; b++) {
      const f = curves[a]!;
      const g = curves[b]!;
      for (const x of meetsOf((v) => f(v) - g(v), xs, width)) points.push({ kind: "intersection", x: tidy(x, width), y: f(x), curves: [a, b] });
    }
  return points;
}

/** What a point is, in words: "a zero", "a maximum". */
export function kindSaid(kind: PointKind): string {
  if (kind === "intersection") return "an intersection";
  return `a ${kind}`;
}

/** The view zoomed by a factor (below 1 closer in, above 1 further out) about a point of it. */
export function zoomed(view: [number, number], factor: number, about = (view[0] + view[1]) / 2): [number, number] {
  return [about - (about - view[0]) * factor, about + (view[1] - about) * factor];
}

/** Where tracing goes next along x: a hundredth of the view each key press (a tenth with Shift). */
export function traced(x: number, view: [number, number], direction: 1 | -1, big: boolean): number {
  const step = (view[1] - view[0]) / (big ? 10 : 100);
  return x + direction * step;
}
