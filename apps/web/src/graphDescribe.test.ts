import { describe, expect, it } from "vitest";
import { describeCurves } from "./graphDescribe.ts";
import { keyPoints } from "./graphPoints.ts";
import { keyOnGraph, type Traceable } from "./graphReadOff.ts";

const range = { min: -10, max: 10 };
const view = { x: [-10, 10] as [number, number], y: [-5, 5] as [number, number] };

/** Curves as the Graph tab has them, with their key points. */
function graphOf(...fs: [string, (x: number) => number][]) {
  const curves: Traceable[] = fs.map(([label, f], i) => ({ f, colour: "#000", trace: i, label }));
  return { curves, points: keyPoints(curves.map((c) => c.f), range) };
}

describe("a graph in words, and stepping through it with the keys (GC8)", () => {
  it("says how a curve runs, where it crosses zero, and its values", () => {
    const { curves, points } = graphOf(["$y = x^2 - 4$", (x) => x * x - 4]);
    expect(describeCurves(curves, points, range)).toEqual([
      "$y = x^2 - 4$, from x = −10 to 10: it falls to a minimum at (0, −4), then rises. It crosses zero at x = −2 and 2. Its values run from −4 to 96.",
    ]);
  });

  it("says a line rises throughout, a curve with no value somewhere, and where two meet", () => {
    const { curves, points } = graphOf(["$y = x$", (x) => x], ["$y = \\sqrt{x}$", (x) => Math.sqrt(x)]);
    const [line, root] = describeCurves(curves, points, range);
    expect(line).toContain("it rises throughout");
    expect(line).toContain("It meets $y = \\sqrt{x}$ at (0, 0) and (1, 1).");
    expect(root).toContain("it has no value at some x");
    expect(describeCurves(...Object.values(graphOf(["$y = 3$", () => 3])) as [Traceable[], never], range)[0]).toContain("it is level. It doesn't cross zero. Its value is 3.");
  });

  it("goes from one key point to the next with Page Down and Page Up, and to the view's ends with Home and End", () => {
    const { curves, points } = graphOf(["$y = x^2 - 4$", (x) => x * x - 4]);
    const first = keyOnGraph("PageDown", false, curves, null, view, points);
    expect(first).toEqual({ cursor: { curve: 0, x: expect.closeTo(-2, 6), point: expect.objectContaining({ kind: "zero" }) } });
    const second = keyOnGraph("PageDown", false, curves, "cursor" in first! ? first.cursor : null, view, points);
    expect(second).toEqual({ cursor: { curve: 0, x: 0, point: expect.objectContaining({ kind: "minimum" }) } });
    const back = keyOnGraph("PageUp", false, curves, { curve: 0, x: 0 }, view, points);
    expect(back).toEqual({ cursor: { curve: 0, x: expect.closeTo(-2, 6), point: expect.objectContaining({ kind: "zero" }) } });
    expect(keyOnGraph("PageDown", false, curves, { curve: 0, x: 5 }, view, points)).toBeNull();
    expect(keyOnGraph("End", false, curves, { curve: 0, x: 1 }, view, points)).toEqual({ cursor: { curve: 0, x: 10 } });
    expect(keyOnGraph("Home", false, curves, null, view, points)).toEqual({ cursor: { curve: 0, x: -10 } });
  });
});
