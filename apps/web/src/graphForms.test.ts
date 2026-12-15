import { describe, expect, it } from "vitest";
import { readGraph, readGraphs } from "./graph.ts";
import { equationSides, inequalityOf, piecewise, restrictionOf } from "./graphForms.ts";
import { sliderLetters } from "./graphSliders.ts";

/** A curve's function, or a failure saying what was read instead. */
function curveOf(text: string): (x: number) => number {
  const g = readGraph(text).graph;
  if (g.kind !== "curve") throw new Error(`${text} was read as ${g.kind}`);
  return g.f;
}

describe("more kinds of expression (GC3)", () => {
  it("splits a line at its equals sign, not at <= or inside braces", () => {
    expect(equationSides("y = {x <= 0: 1, 2}")).toEqual(["y ", " {x <= 0: 1, 2}"]);
    expect(equationSides("x >= 2")).toEqual(["x >= 2"]);
  });

  it("reads a restriction at the end of a line", () => {
    expect(restrictionOf("y = x^2 {0 < x < 2}")).toEqual({ body: "y = x^2", condition: "(0 < x < 2)" });
    expect(restrictionOf("y = x {x > 0}{x < 3}")).toEqual({ body: "y = x", condition: "(x > 0) and (x < 3)" });
    expect(restrictionOf("y = {x < 0: -x, x}")).toEqual({ body: "y = {x < 0: -x, x}", condition: null });
    const f = curveOf("y = x^2 {0 < x < 2}");
    expect(f(1)).toBe(1);
    expect(f(3)).toBeNaN();
    expect(f(-1)).toBeNaN();
    expect(readGraph("y = x^2 {0 < x < 2}").says).toContain("where");
    // A condition on y too, and on a circle's points.
    expect(curveOf("y = x^2 {y < 4}")(3)).toBeNaN();
    const half = readGraph("x^2 + y^2 = 4 {y > 0}").graph;
    if (half.kind !== "implicit2") throw new Error(half.kind);
    expect(half.f(0, -2)).toBeNaN();
    expect(half.f(0, 2)).toBe(0);
    expect(() => readGraph("y = x {0 < q < 1}")).toThrow(/uses q/);
  });

  it("reads a piecewise function written as on paper", () => {
    expect(piecewise("{x < 0: -x, x^2}")).toBe("((x < 0) ? ( -x) : (x^2))");
    const f = curveOf("y = {x < 0: -x, x >= 0: x^2}");
    expect(f(-3)).toBe(3);
    expect(f(2)).toBe(4);
    // Where no piece holds there is no value.
    expect(curveOf("y = {x < 0: 1}")(1)).toBeNaN();
    expect(readGraph("y = {x < 0: -x}").tex).not.toContain("infty");
    expect(curveOf("y = 2 + {x < 1: 0, 1}")(5)).toBe(3);
    expect(() => readGraph("y = {x, x < 0: 1}")).toThrow(/only the last piece/);
    expect(() => readGraph("y = {x < 0: 1")).toThrow(/isn't closed/);
  });

  it("reads an inequality as the region where it holds", () => {
    expect(inequalityOf("y < x^2")).toEqual({ lhs: "y", op: "<", rhs: "x^2" });
    expect(inequalityOf("y = x")).toBeNull();
    expect(() => inequalityOf("0 < y < x")).toThrow(/one inequality/);
    const p = readGraph("y < x^2");
    const g = p.graph;
    if (g.kind !== "region") throw new Error(g.kind);
    expect([g.below, g.strict]).toEqual([true, true]);
    expect(g.f(2, 1)).toBeLessThan(0);
    expect(p.says).toMatch(/dashed/);
    expect(p.tex).toBe("y < {x}^{2}");
    expect(readGraph("x^2 + y^2 >= 9").graph).toMatchObject({ kind: "region", below: false, strict: false });
    expect(readGraph("y ≤ 2x").tex).toContain("\\le");
    expect(readGraph("x > 1").graph).toMatchObject({ kind: "region", x: "x", y: "y" });
    expect(() => readGraph("x + y < z")).toThrow(/in the plane/);
    // Beside curves, on one graph.
    expect(readGraphs("y < x\ny = x^2").map((r) => r.parsed.graph.kind)).toEqual(["region", "curve"]);
  });

  it("reads these forms written as TeX (the formula editor's), and keeps equations with comparisons in them", () => {
    expect(readGraph("$y \\le x^2$").graph).toMatchObject({ kind: "region", below: true, strict: false });
    expect(readGraph("$y \\geq 2x$").graph).toMatchObject({ kind: "region", below: false });
    const f = curveOf("$y = x^2 \\{0<x<2\\}$");
    expect(f(1)).toBe(1);
    expect(f(3)).toBeNaN();
    const g = curveOf("$y=\\left\\{x<0: -x, x^2\\right\\}$");
    expect([g(-2), g(3)]).toEqual([2, 9]);
    expect(curveOf("y = x > 0 ? x : -x")(-3)).toBe(3);
    // Brackets of another kind don't close a brace.
    expect(restrictionOf("y = x^2 (0 < x}").condition).toBeNull();
  });

  it("gives sliders to the letters of these forms", () => {
    expect(sliderLetters("y < a*x")).toEqual(["a"]);
    expect(sliderLetters("y = x^2 {0 < x < b}")).toEqual(["b"]);
    expect(sliderLetters("y = {x < c: 0, x}")).toEqual(["c"]);
  });
});
