import { describe, expect, it } from "vitest";
import { keyPoints, traced, zoomed } from "./graphPoints.ts";

const range = { min: -10, max: 10 };
const kinds = (pts: { kind: string }[]) => pts.map((p) => p.kind);

describe("the key points of a graph (GC2)", () => {
  it("finds a curve's zeros and turning points, exactly", () => {
    const pts = keyPoints([(x) => x * x - 2], range);
    const zeros = pts.filter((p) => p.kind === "zero").map((p) => p.x);
    expect(zeros).toHaveLength(2);
    expect(zeros[0]).toBeCloseTo(-Math.SQRT2, 10);
    expect(zeros[1]).toBeCloseTo(Math.SQRT2, 10);
    const min = pts.find((p) => p.kind === "minimum")!;
    expect(min.x).toBeCloseTo(0, 6);
    expect(min.y).toBeCloseTo(-2, 10);
    expect(pts.filter((p) => p.kind === "maximum")).toEqual([]);
  });

  it("finds a zero where the curve only touches zero", () => {
    const pts = keyPoints([(x) => (x - 1) ** 2], range);
    expect(kinds(pts).sort()).toEqual(["minimum", "zero"]);
    expect(pts.find((p) => p.kind === "zero")!.x).toBeCloseTo(1, 6);
  });

  it("finds no zero or turning point at an asymptote", () => {
    expect(keyPoints([(x) => 1 / x], range)).toEqual([]);
    expect(keyPoints([(x) => 1 / (x * x)], range)).toEqual([]);
  });

  it("finds a cubic's maximum and minimum", () => {
    const pts = keyPoints([(x) => x ** 3 - 3 * x], range);
    const max = pts.find((p) => p.kind === "maximum")!;
    const min = pts.find((p) => p.kind === "minimum")!;
    expect([max.x, max.y]).toEqual([expect.closeTo(-1, 6), expect.closeTo(2, 10)]);
    expect([min.x, min.y]).toEqual([expect.closeTo(1, 6), expect.closeTo(-2, 10)]);
  });

  it("finds where two curves meet, crossing or at a tangent", () => {
    const crossing = keyPoints([(x) => x * x, (x) => x + 2], range).filter((p) => p.kind === "intersection");
    expect(crossing.map((p) => [p.x, p.y, p.curves])).toEqual([
      [expect.closeTo(-1, 9), expect.closeTo(1, 9), [0, 1]],
      [expect.closeTo(2, 9), expect.closeTo(4, 9), [0, 1]],
    ]);
    const tangent = keyPoints([(x) => x * x, (x) => 2 * x - 1], range).filter((p) => p.kind === "intersection");
    expect(tangent).toHaveLength(1);
    expect(tangent[0]!.x).toBeCloseTo(1, 4);
    // A curve drawn twice meets itself everywhere: no points.
    expect(keyPoints([(x) => x, (x) => x], range).filter((p) => p.kind === "intersection")).toEqual([]);
  });

  it("finds a turn read at a value exactly, and none on steps or in rounding", () => {
    expect(keyPoints([(x) => Math.cos(x)], range).find((p) => p.kind === "maximum" && Math.abs(p.x) < 1)!.x).toBe(0);
    expect(keyPoints([(x) => Math.floor(x)], range)).toEqual([]);
    expect(keyPoints([(x) => Math.sign(x)], range).filter((p) => p.kind !== "zero")).toEqual([]);
    expect(keyPoints([(x) => Math.sin(x) ** 2 + Math.cos(x) ** 2, () => 1], range)).toEqual([]);
  });

  it("keeps a wildly swinging curve to a few points", () => {
    expect(keyPoints([(x) => Math.sin(1 / x)], range).length).toBeLessThanOrEqual(60);
  });

  it("zooms about a point and traces by a share of the view", () => {
    expect(zoomed([-10, 10], 0.5)).toEqual([-5, 5]);
    expect(zoomed([0, 10], 2, 2)).toEqual([-2, 18]);
    expect(traced(0, [-10, 10], 1, false)).toBeCloseTo(0.2);
    expect(traced(0, [-10, 10], -1, true)).toBeCloseTo(-2);
  });
});
