import { describe, expect, it } from "vitest";
import { readGraphBlock } from "./graphBlock.ts";
import { graphBlockOf, isGraphBlock, placeSaid, savedBody } from "./graphSaved.ts";
import { savedSpec } from "./SavedGraphFigure.tsx";

const saved = { id: 1, place: "lesson" as const, sessionId: "s1", title: "A parabola", text: "y = a*x^2\ny = 2x - 1", range: { min: -3, max: 3 }, sliders: { a: { value: 2, min: -10, max: 10, step: 0.1 } }, createdAt: "" };

describe("saved graphs, as graph blocks (GC6)", () => {
  it("writes a graph as a graph block: the sliders' values, its lines, its range", () => {
    const block = graphBlockOf("y = a*x^2\ny = 2x - 1", { min: -3, max: 3 }, { a: 2 });
    expect(block).toBe("```graph\na = 2\ny = a*x^2\ny = 2x - 1\nfrom -3 to 3\n```");
    expect(isGraphBlock(block)).toBe(true);
    expect(isGraphBlock("a passage")).toBe(false);
    expect(isGraphBlock(null)).toBe(false);
  });

  it("draws a saved graph on a worksheet as the tutor's graphs are drawn, at its sliders' values", () => {
    const spec = readGraphBlock(savedBody(saved))!;
    expect(spec.title).toBe("A parabola");
    expect(spec.range).toEqual({ min: -3, max: 3 });
    expect(spec.items.map((i) => i.text)).toEqual(["y = a*x^2", "y = 2x - 1"]);
    const g = spec.items[0]!.parsed.graph;
    if (g.kind !== "curve") throw new Error(g.kind);
    expect(g.f(3)).toBe(18);
  });

  it("reads a saved graph as the Graph tab does, so what a block can't hold is drawn too", () => {
    const spec = savedSpec({ ...saved, text: "y < x^2\ny = {x < 0: -x, x^2} {x > -3}", sliders: {} })!;
    expect(spec.items.map((i) => i.parsed.graph.kind)).toEqual(["region", "curve"]);
    expect(spec.kind).toBe("plane");
    expect(savedSpec({ ...saved, text: "y = (" })).toBeNull();
    // A polar curve goes once round, as in the Graph tab: no range in its block.
    expect(graphBlockOf("r = theta", { min: -10, max: 10 }, {})).not.toContain("from");
  });

  it("says where a graph is kept, from the lesson it was saved with or another", () => {
    expect(placeSaid(saved, "s1")).toBe("with this lesson");
    expect(placeSaid(saved, "s2")).toBe("with a lesson");
    expect(placeSaid({ place: "notebook", sessionId: null }, "s1")).toBe("in the notebook");
    expect(placeSaid({ place: "goal", sessionId: null }, null)).toBe("with the goal");
  });
});
