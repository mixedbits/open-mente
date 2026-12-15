import { describe, expect, it } from "vitest";
import { fitTable, readTable, type Fit } from "./graphFit.ts";

/** The fit, or a failure with the reason it couldn't be made. */
function fitted(kind: Fit["kind"], xs: number[], ys: number[]): Fit {
  const fit = fitTable(kind, xs, ys);
  if (typeof fit === "string") throw new Error(fit);
  return fit;
}

describe("a table and the curve fitted to it (GC4)", () => {
  it("reads pairs typed or pasted from a spreadsheet, passing over a heading", () => {
    expect(readTable("x\ty\n1\t2\n2, 4\n3 6\n−1; −2")).toEqual({ xs: [1, 2, 3, -1], ys: [2, 4, 6, -2], unread: [] });
    expect(readTable("1 2\nseven 3\n4").unread).toEqual(["seven 3", "4"]);
  });

  it("fits a line, with r² 1 through points on it", () => {
    const fit = fitted("linear", [0, 1, 2, 3], [1, 3, 5, 7]);
    expect(fit.f(10)).toBeCloseTo(21, 9);
    expect(fit.tex).toBe("y = 2x + 1");
    expect(fit.r2).toBeCloseTo(1, 12);
    const rough = fitted("linear", [0, 1, 2, 3], [0, 2, 1, 3]);
    expect(rough.r2).toBeCloseTo(0.64, 9);
  });

  it("fits a parabola, an exponential and a power", () => {
    const parabola = fitted("quadratic", [-2, -1, 0, 1, 2], [9, 4, 1, 0, 1]);
    expect(parabola.tex).toBe("y = x^2 - 2x + 1");
    const growth = fitted("exponential", [0, 1, 2, 3], [3, 6, 12, 24]);
    expect(growth.f(4)).toBeCloseTo(48, 9);
    expect(growth.tex).toBe("y = 3e^{0.6931x}");
    const power = fitted("power", [1, 2, 3, 4], [2, 16, 54, 128]);
    expect(power.f(5)).toBeCloseTo(250, 6);
    expect(power.tex).toBe("y = 2x^{3}");
  });

  it("says why a fit can't be made", () => {
    expect(fitTable("quadratic", [1, 2], [1, 2])).toMatch(/at least 3 points/);
    expect(fitTable("exponential", [1, 2], [1, -2])).toMatch(/every y above 0/);
    expect(fitTable("power", [0, 2], [1, 2])).toMatch(/every x above 0/);
    expect(fitTable("linear", [1, 1, 1], [1, 2, 3])).toMatch(/same/);
    expect(fitTable("linear", [123456.7, 123456.7, 123456.7], [1, 2, 3])).toMatch(/same/);
  });
});
