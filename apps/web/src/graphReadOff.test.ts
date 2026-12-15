import { describe, expect, it } from "vitest";
import { cursorSaid, keyOnGraph, marks, pointSaid, type Traceable } from "./graphReadOff.ts";

const curves: Traceable[] = [
  { f: (x) => x * x - 2, colour: "#f00", trace: 0, label: "$y = x^2 - 2$" },
  { f: (x) => Math.sqrt(x), colour: "#00f", trace: 1, label: "$y = \\sqrt{x}$" },
];
const view = { x: [-10, 10] as [number, number], y: [-5, 5] as [number, number] };
const minimum = { kind: "minimum" as const, x: 0, y: -2, curves: [0] };

describe("reading a graph off (GC2)", () => {
  it("says a key point and the point chosen in words", () => {
    expect(pointSaid({ kind: "zero", x: -Math.SQRT2, y: 0, curves: [0] })).toBe("A zero (−1.4142, 0)");
    expect(pointSaid({ kind: "intersection", x: 1, y: 1, curves: [0, 1] })).toBe("An intersection (1, 1)");
    expect(cursorSaid(curves, { curve: 0, x: 0, point: minimum })).toBe("On $y = x^2 - 2$: x = 0, y = −2, a minimum.");
    expect(cursorSaid(curves, { curve: 0, x: 3 })).toBe("On $y = x^2 - 2$: x = 3, y = 7.");
    expect(cursorSaid(curves, { curve: 1, x: -1 })).toBe("On $y = \\sqrt{x}$: no value at x = −1.");
    expect(cursorSaid(curves, null)).toBeNull();
  });

  it("marks the key points first, then the point chosen with its coordinates", () => {
    const m = marks(curves, [minimum], { curve: 0, x: 3 }, "#000");
    expect(m.data).toHaveLength(2);
    expect(m.data[0]).toMatchObject({ x: [0], y: [-2], text: ["A minimum (0, −2)"] });
    expect(m.data[1]).toMatchObject({ x: [3], y: [7], marker: { color: "#f00" } });
    expect(m.annotations).toEqual([expect.objectContaining({ x: 3, y: 7, text: "(3, 7)" })]);
    expect(marks(curves, [], null, "#000").annotations).toEqual([]);
  });

  it("traces with the arrow keys, from a key point too, and changes curve", () => {
    expect(keyOnGraph("ArrowRight", false, curves, null, view)).toEqual({ cursor: { curve: 0, x: 0 } });
    const moved = keyOnGraph("ArrowRight", false, curves, { curve: 0, x: 0, point: minimum }, view);
    expect(moved).toEqual({ cursor: { curve: 0, x: expect.closeTo(0.2, 9) } });
    expect(keyOnGraph("ArrowLeft", true, curves, { curve: 0, x: 0 }, view)).toEqual({ cursor: { curve: 0, x: expect.closeTo(-2, 9) } });
    expect(keyOnGraph("ArrowUp", false, curves, { curve: 1, x: 4 }, view)).toEqual({ cursor: { curve: 0, x: 4 } });
    expect(keyOnGraph("ArrowDown", false, curves, { curve: 0, x: 4 }, view)).toEqual({ cursor: { curve: 1, x: 4 } });
    expect(keyOnGraph("ArrowRight", false, [], null, view)).toBeNull();
  });

  it("zooms with + and − (about the point chosen), puts the view back with 0, and lets go with Esc", () => {
    expect(keyOnGraph("+", false, curves, null, view)).toEqual({ view: { x: [-5, 5], y: [-2.5, 2.5] } });
    expect(keyOnGraph("-", false, curves, null, view)).toEqual({ view: { x: [-20, 20], y: [-10, 10] } });
    expect(keyOnGraph("=", false, curves, { curve: 0, x: 2 }, view)).toEqual({ view: { x: [-4, 6], y: [-1.5, 3.5] } });
    expect(keyOnGraph("0", false, curves, null, view)).toEqual({ reset: true });
    expect(keyOnGraph("Escape", false, curves, { curve: 0, x: 2 }, view)).toEqual({ cursor: null });
    expect(keyOnGraph("a", false, curves, null, view)).toBeNull();
  });
});
