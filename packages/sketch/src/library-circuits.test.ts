import { describe, expect, it } from "vitest";
import { CIRCUIT_PARTS, PARALLEL_CIRCUIT, SERIES_CIRCUIT } from "./gallery.ts";
import { centreOf, distance, drawn, linksOf } from "./gallery.test-helper.ts";
import type { Pt, Scene } from "./types.ts";

/** The circuits library's gallery: parts with two ends, wired with links through corners and junctions. */

/** Where a wire's end is: the center of the end, corner or junction it names. */
function endAt(scene: Scene, name: string): Pt {
  return centreOf(scene, name);
}

/** Each wire meets what it joins: its first point on the dot at its start, its last on the dot at its end. */
function expectWiresJoined(scene: Scene): void {
  for (const wire of linksOf(scene)) {
    if (wire.shape.kind !== "link") continue;
    const pts = wire.shape.pts;
    expect(distance(pts[0]!, endAt(scene, wire.shape.from))).toBeLessThan(2.6);
    expect(distance(pts[pts.length - 1]!, endAt(scene, wire.shape.to))).toBeLessThan(2.6);
  }
}

/** How many wires meet at a name. */
function wiresAt(scene: Scene, name: string): number {
  return linksOf(scene).filter((w) => w.shape.kind === "link" && (w.shape.from === name || w.shape.to === name)).length;
}

describe("the circuits library's gallery", () => {
  it("a series circuit: one loop through the battery, switch, lamp and resistor, every wire on its ends", () => {
    const { scene } = drawn(SERIES_CIRCUIT);
    expectWiresJoined(scene);
    expect(linksOf(scene).length).toBe(8);
    for (const end of ["bat.a", "bat.b", "sw.a", "sw.b", "l.a", "l.b", "r.a", "r.b"]) expect(wiresAt(scene, end)).toBe(1);
    for (const corner of ["c1", "c2", "c3", "c4"]) expect(wiresAt(scene, corner)).toBe(2);
    // The ends are 20 either side of a part's center.
    expect(centreOf(scene, "l.a")).toEqual([90, 30]);
    expect(centreOf(scene, "l.b")).toEqual([130, 30]);
    // A wire runs flush to a corner's dot, so the corner's lines meet.
    const up = linksOf(scene).find((w) => w.shape.kind === "link" && w.shape.from === "c2" && w.shape.to === "c1")!;
    expect(up.shape.kind === "link" && up.shape.pts).toEqual([
      [10, 119.4],
      [10, 30.6],
    ]);
    expect(scene.steps.length).toBe(2);
  });

  it("a parallel circuit: two branches between two junctions, three wires at each", () => {
    const { scene } = drawn(PARALLEL_CIRCUIT);
    expectWiresJoined(scene);
    expect(wiresAt(scene, "j1")).toBe(3);
    expect(wiresAt(scene, "j2")).toBe(3);
    const junction = scene.items.find((it) => it.name.startsWith("j1."))!;
    expect(junction.shape).toEqual({ kind: "dot", r: 2.5 });
  });

  it("each part has its two ends and its symbol", () => {
    const { scene, svg } = drawn(CIRCUIT_PARTS);
    for (const part of ["r", "c", "i", "d", "v"]) {
      const [a, b] = [centreOf(scene, `${part}.a`), centreOf(scene, `${part}.b`)];
      expect(b[0] - a[0]).toBeCloseTo(40);
      expect(b[1]).toBeCloseTo(a[1]);
    }
    expect(centreOf(scene, "g.a")[1]).toBeLessThan(centreOf(scene, "g")[1]);
    expect(svg).toContain(">V</text>");
    expect(scene.items.filter((it) => it.name.startsWith("i.") && it.shape.kind === "arc").length).toBe(4);
  });
});
