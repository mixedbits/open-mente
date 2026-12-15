import { describe, expect, it } from "vitest";
import { readGraph, readGraphs } from "./graph.ts";
import { areaUnder, integralOf, statsOf, summary, withDefinitions } from "./graphCalculus.ts";
import { figure } from "./graphPlot.ts";
import { sliderLetters } from "./graphSliders.ts";

const range = { min: -10, max: 10 };

describe("calculus and statistics helpers (GC5)", () => {
  it("writes out a function defined by name, and its derivatives", () => {
    expect(withDefinitions(["f(x) = x^3", "f'(x)"])).toEqual(["f(x) = x^3", "(3 * x ^ 2)"]);
    expect(withDefinitions(["g(x) = sin(x)", "y = g''(x)", "y = 2g(x - 1)"])).toEqual(["g(x) = sin(x)", "y = (-sin(x))", "y = 2(sin((x - 1)))"]);
    expect(() => withDefinitions(["f'(x)"])).toThrow(/define f/);
    expect(() => withDefinitions(["f(x) = floor(x)", "f'(x)"])).toThrow(/can't be worked out/);
    // Brackets inside the brackets, and a function of itself.
    expect(withDefinitions(["f(x) = x^2", "y = f(sin(x))", "y = f(f(x))"])).toEqual(["f(x) = x^2", "y = ((sin(x)) ^ 2)", "y = (((x ^ 2)) ^ 2)"]);
    expect(() => withDefinitions(["f(x) = x^2", "f''''(x)"])).toThrow(/Up to 3 primes/);
  });

  it("takes a long derivative quickly, and refuses one that grows too long", () => {
    const start = performance.now();
    for (const f of ["x^x^x^x", "sin(cos(tan(sin(cos(tan(x^2+1))))))"]) {
      try {
        withDefinitions([`f(x) = ${f}`, "f'''(x)"]);
      } catch (e) {
        expect((e as Error).message).toMatch(/too long/);
      }
    }
    expect(withDefinitions(["f(x) = sin(cos(x))", "f''(x)"])[1]).toContain("sin");
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it("gives no slider to a function's name, to an area's words, or to its variable", () => {
    expect(sliderLetters("f(x) = a*x^3\nf'(x)")).toEqual(["a"]);
    expect(sliderLetters("integral k*x^2 from 0 to b")).toEqual(["k", "b"]);
    expect(sliderLetters("area under sin(t) dt from 0 to pi")).toEqual([]);
    expect(sliderLetters("histogram 1, 2, c")).toEqual(["c"]);
  });

  it("draws f and its derivative on one graph", () => {
    const read = readGraphs("f(x) = x^3 - 3x\nf'(x)");
    expect(read.map((r) => r.text)).toEqual(["f(x) = x^3 - 3x", "f'(x)"]);
    expect(read[1]!.parsed.tex).toMatch(/^f'\(x\) = 3/);
    const d = read[1]!.parsed.graph;
    if (d.kind !== "curve") throw new Error(d.kind);
    expect(d.f(2)).toBe(9);
  });

  it("reads an area asked for, plainly or typeset", () => {
    expect(integralOf("integral x^2 from 0 to 2")).toEqual({ body: "x^2", variable: "x", from: "0", to: "2" });
    expect(integralOf("area under sin(t) dt from 0 to pi")).toEqual({ body: "sin(t)", variable: "t", from: "0", to: "pi" });
    expect(integralOf("$\\int_{0}^{2} x^2 \\, dx$")).toEqual({ body: "$x^2$", variable: "x", from: "$0$", to: "$2$" });
    expect(integralOf("y = x^2")).toBeNull();
  });

  it("works out the area under a curve, shaded, with its value said", () => {
    expect(areaUnder((x) => x * x, 0, 3)).toBeCloseTo(9, 10);
    expect(areaUnder((x) => 1 / x, -1, 1)).toBeNull();
    // An area that runs off to an infinity between the values read isn't given as a number.
    expect(areaUnder((x) => 1 / (x * x), -1, 2)).toBeNull();
    expect(areaUnder(Math.tan, 0, 2)).toBeNull();
    expect(areaUnder(Math.sqrt, 0, 1)).toBeCloseTo(2 / 3, 4);
    const p = readGraph("integral x^2 from 0 to 2");
    const g = p.graph;
    if (g.kind !== "curve" || !g.area) throw new Error("no area");
    expect(g.area.value).toBeCloseTo(8 / 3, 10);
    expect(p.says).toContain("is 2.6667");
    expect(p.tex).toContain("\\int_{0}^{2}");
    expect(readGraph("area under sin(x) from 0 to pi").says).toContain("is 2");
    expect(readGraph("$\\int_{0}^{1} x \\, dx$").says).toContain("is 0.5");
    expect(() => readGraph("integral x^2 from 2 to 0")).toThrow(/smaller end/);
    const { data } = figure({ kind: "plane", range, ranged: false, items: readGraphs("integral x^2 from 0 to 2") }, (f) => f, { ink: "#000", grid: "#ccc" }, { margin: {} });
    expect(data[1]).toMatchObject({ fill: "tozeroy" });
  });

  it("draws a histogram or a box plot of a list, with what it shows said", () => {
    expect(statsOf("histogram 1, 2, 2, 3")).toEqual({ kind: "histogram", values: ["1", "2", "2", "3"] });
    expect(statsOf("box plot [4, 8, 15]")).toEqual({ kind: "box", values: ["4", "8", "15"] });
    expect(summary([1, 2, 3, 4, 5])).toEqual({ min: 1, q1: 2, median: 3, q3: 4, max: 5, mean: 3 });
    const hist = readGraph("histogram 1, 2, 2, 3, 7");
    expect(hist.graph).toEqual({ kind: "stats", plot: "histogram", values: [1, 2, 2, 3, 7] });
    expect(hist.says).toBe("A histogram of 5 values: mean 3, median 2.");
    expect(readGraph("a = 10\nboxplot 1, 2, a").says).toBe("A box plot of 3 values: least 1, lower quartile 1.5, median 2, upper quartile 6, greatest 10.");
    expect(() => readGraph("histogram 1, two")).toThrow(/isn't a number/);
  });
});
