import type { Range } from "./graphSample.ts";

/**
 * The curve where F(x, y) = 0, drawn finely (GC3): F is read over a coarse grid, and each square it changes sign
 * across is read again on a fine grid of its own, where the curve is traced through it in short straight pieces
 * (marching squares). So the curve is as fine as a grid many times finer, for the work of only the squares it passes
 * through. Where F changes sign by jumping through an infinity (y = tan(x) written as y - tan(x) = 0), the piece's
 * middle is far from zero, and it is left out: no false line across an asymptote.
 */

/** Squares across the coarse grid, and how many each square it passes through is cut into, each way. */
const COARSE = 120;
const FINE = 8;
/** The most fine squares read in all: a curve that fills the view is drawn at the coarse grid's quality beyond it. */
const FINE_MAX = 2000;

type F = (x: number, y: number) => number;

/**
 * Which side of the curve a value is on. Zero counts as above: a corner exactly on the curve (a line through the
 * grid's corners) is then never two crossings at once, so each square has none, two or four.
 */
const above = (v: number) => v >= 0;

/** Pieces of the curve, as one trace's points: each piece two points, then a gap (null). */
export interface Pieces {
  x: (number | null)[];
  y: (number | null)[];
}

/**
 * Where F is zero along an edge from p (value a) to q (value b), or null when the sign changes through an infinity
 * instead (an asymptote): halving the edge towards the change, |F| shrinks at a zero and grows at an asymptote.
 */
function crossing(f: F, p: [number, number], q: [number, number], a: number, b: number): [number, number] | null {
  let lo = p;
  let hi = q;
  let fLo = a;
  let fHi = b;
  for (let i = 0; i < 6; i++) {
    const mid: [number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
    const v = f(mid[0], mid[1]);
    if (!Number.isFinite(v)) return null;
    if (above(v) === above(fLo)) {
      lo = mid;
      fLo = v;
    } else {
      hi = mid;
      fHi = v;
    }
  }
  if (Math.min(Math.abs(fLo), Math.abs(fHi)) > Math.min(Math.abs(a), Math.abs(b))) return null;
  // The zero between the last two, as a straight line between them would have it.
  const t = fLo === fHi ? 0.5 : fLo / (fLo - fHi);
  return [lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t];
}

/**
 * The pieces of the curve in one square, from F at its corners (bottom-left, bottom-right, top-right, top-left).
 * Each piece joins two edges the sign changes across; with all four, the value at the middle decides which pairs.
 */
function square(f: F, x0: number, y0: number, w: number, h: number, v: [number, number, number, number], out: Pieces) {
  if (!v.every(Number.isFinite)) return;
  const a = v[0];
  const corners: [number, number][] = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]];
  // Bottom (a→b), right (b→c), top (d→c), left (a→d).
  const edges: [number, number][] = [[0, 1], [1, 2], [3, 2], [0, 3]];
  const crossings: ([number, number] | null)[] = [];
  for (const [i, j] of edges) {
    if (above(v[i]!) === above(v[j]!)) continue;
    crossings.push(crossing(f, corners[i]!, corners[j]!, v[i]!, v[j]!));
  }
  // A change of sign through an asymptote isn't part of the curve: no piece through it.
  if (crossings.length < 2 || crossings.some((p) => p === null)) return;
  const found = crossings as [number, number][];
  let pairs: [number, number][] = [[0, 1]];
  if (found.length === 4) {
    const middle = f(x0 + w / 2, y0 + h / 2);
    // The middle on a's side: a's corner is cut off from the others' along bottom-left, so bottom meets right, top meets left.
    pairs = above(middle) === above(a) ? [[0, 1], [2, 3]] : [[0, 3], [1, 2]];
  }
  for (const [i, j] of pairs) {
    const p = found[i]!;
    const q = found[j]!;
    out.x.push(p[0], q[0], null);
    out.y.push(p[1], q[1], null);
  }
}

/** F's values over a grid of n squares each way: rows by y, then by x. */
function valuesOver(f: F, rx: Range, ry: Range, n: number): number[][] {
  const rows: number[][] = [];
  for (let j = 0; j <= n; j++) {
    const y = ry.min + ((ry.max - ry.min) * j) / n;
    const row: number[] = [];
    for (let i = 0; i <= n; i++) row.push(f(rx.min + ((rx.max - rx.min) * i) / n, y));
    rows.push(row);
  }
  return rows;
}

/** Do the four values change sign (the curve may pass through)? */
function changes(v: number[]): boolean {
  const finite = v.filter(Number.isFinite);
  if (finite.length < 4) return false;
  return finite.some((x) => above(x) !== above(finite[0]!));
}

/**
 * The pieces of the curve where F(x, y) = 0 over a view. `fineMax` is how many squares may be read finely: fewer when
 * several curves share a graph that must be drawn quickly (the tutor's).
 */
export function implicitPieces(f: F, rx: Range, ry: Range, fineMax = FINE_MAX): Pieces {
  const out: Pieces = { x: [], y: [] };
  const coarse = valuesOver(f, rx, ry, COARSE);
  const w = (rx.max - rx.min) / COARSE;
  const h = (ry.max - ry.min) / COARSE;
  let fineRead = 0;
  for (let j = 0; j < COARSE; j++)
    for (let i = 0; i < COARSE; i++) {
      const corners: [number, number, number, number] = [coarse[j]![i]!, coarse[j]![i + 1]!, coarse[j + 1]![i + 1]!, coarse[j + 1]![i]!];
      if (!changes(corners)) continue;
      const x0 = rx.min + w * i;
      const y0 = ry.min + h * j;
      if (fineRead >= fineMax) {
        square(f, x0, y0, w, h, corners, out);
        continue;
      }
      fineRead++;
      const fine = valuesOver(f, { min: x0, max: x0 + w }, { min: y0, max: y0 + h }, FINE);
      for (let fj = 0; fj < FINE; fj++)
        for (let fi = 0; fi < FINE; fi++) {
          const v: [number, number, number, number] = [fine[fj]![fi]!, fine[fj]![fi + 1]!, fine[fj + 1]![fi + 1]!, fine[fj + 1]![fi]!];
          square(f, x0 + (w / FINE) * fi, y0 + (h / FINE) * fj, w / FINE, h / FINE, v, out);
        }
    }
  return out;
}
