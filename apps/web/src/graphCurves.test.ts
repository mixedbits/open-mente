import { describe, expect, it } from "vitest";
import { readGraph, readGraphs } from "./graph.ts";
import { pairsOf } from "./graphForms.ts";
import { implicitPieces } from "./graphImplicit.ts";
import { figure } from "./graphPlot.ts";
import { sliderLetters } from "./graphSliders.ts";

const range = { min: -10, max: 10 };

/** The points of the pieces of a curve, without the gaps between them. */
function pointsOf(p: { x: (number | null)[]; y: (number | null)[] }): [number, number][] {
  const out: [number, number][] = [];
  p.x.forEach((x, i) => {
    if (x !== null) out.push([x, p.y[i]!]);
  });
  return out;
}

describe("points, curves traced by t, and finer implicit curves (GC3)", () => {
  it("reads a point and a list of points", () => {
    expect(pairsOf("(1, 2)")).toEqual([["1", "2"]]);
    expect(pairsOf("[(1, 2), (3, -4)]")).toEqual([["1", "2"], ["3", "-4"]]);
    expect(pairsOf("(x + 1)")).toBeNull();
    expect(pairsOf("(1, 2) + 3")).toBeNull();
    const one = readGraph("(1, 2)");
    expect(one.graph).toEqual({ kind: "points", xs: [1], ys: [2] });
    expect(one.says).toBe("A point.");
    expect(readGraph("a = 3\n(a, 2a), (sqrt(4), -1)").graph).toEqual({ kind: "points", xs: [3, 2], ys: [6, -1] });
    expect(readGraph("(1, 2), (3, 4), (5, 6) {x > 2}").graph).toEqual({ kind: "points", xs: [3, 5], ys: [4, 6] });
    expect(() => readGraph("(1, q)")).toThrow(/coordinates are numbers/);
  });

  it("reads a pair in t as a curve traced by t, over a range of t a restriction can give", () => {
    const circle = readGraph("(cos(t), sin(t))").graph;
    if (circle.kind !== "parametric") throw new Error(circle.kind);
    expect(circle.t).toEqual({ min: 0, max: 2 * Math.PI });
    expect(circle.fx(0)).toBe(1);
    expect(circle.fy(Math.PI / 2)).toBe(1);
    const half = readGraph("(cos(t), sin(t)) {0 < t < pi}").graph;
    if (half.kind !== "parametric") throw new Error(half.kind);
    expect(half.t).toEqual({ min: 0, max: Math.PI });
    // Beside curves, on one graph; and its letters with no value get sliders.
    expect(readGraphs("(cos(t), sin(t))\ny = x").map((r) => r.parsed.graph.kind)).toEqual(["parametric", "curve"]);
    expect(sliderLetters("(a*cos(t), sin(t))")).toEqual(["a"]);
    expect(sliderLetters("(cos(t), sin(t)) {0 < t < k}")).toEqual(["k"]);
    expect(sliderLetters("(x, x^2)")).toEqual([]);
  });

  it("traces the curve where an equation holds finely, on the curve", () => {
    const pts = pointsOf(implicitPieces((x, y) => x * x + y * y - 9, range, range));
    expect(pts.length).toBeGreaterThan(1000);
    for (const [x, y] of pts) expect(Math.abs(Math.hypot(x, y) - 3)).toBeLessThan(0.002);
  });

  it("draws a line through the grid's corners whole, not dashed", () => {
    const wide = { min: -15, max: 15 };
    const p = implicitPieces((x, y) => y + 2 * x - 2, wide, wide);
    const pts = pointsOf(p);
    // Every stretch of the line in view is covered: no gap wider than a fine square.
    const xs = pts.map(([x]) => x).sort((a, b) => a - b);
    let widest = 0;
    for (let i = 1; i < xs.length; i++) widest = Math.max(widest, xs[i]! - xs[i - 1]!);
    expect(widest).toBeLessThan(0.05);
    expect(xs[0]!).toBeLessThan(-6);
    expect(xs.at(-1)!).toBeGreaterThan(8);
  });

  it("draws no line across an asymptote", () => {
    const p = implicitPieces((x, y) => y - Math.tan(x), range, range);
    expect(p.x.length).toBeGreaterThan(300);
    // Each piece is two points then a gap: at the middle of each, y is close to tan(x) (a piece across an asymptote is far from it).
    const far: number[] = [];
    for (let i = 0; i < p.x.length; i += 3) {
      const x = (p.x[i]! + p.x[i + 1]!) / 2;
      const y = (p.y[i]! + p.y[i + 1]!) / 2;
      if (Math.abs(y - Math.tan(x)) > 5) far.push(x);
    }
    expect(far).toEqual([]);
  });

  it("draws points and curves traced by t with the others", () => {
    const items = readGraphs("(1, 2), (3, 4)\n(cos(t), sin(t))");
    const { data } = figure({ kind: "plane", range, ranged: false, items }, (f) => f, { ink: "#000", grid: "#ccc" }, { margin: {} });
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({ mode: "markers", x: [1, 3], y: [2, 4] });
    expect((data[1] as { x: number[] }).x).toHaveLength(1001);
  });
});
