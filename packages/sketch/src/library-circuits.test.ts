import { describe, expect, it } from "vitest";
import { centreOf, distance, drawn, linksOf } from "./gallery.test-helper.ts";
import type { Pt, Scene } from "./types.ts";

/** The circuits library's gallery: parts with two ends, wired with links through corners and junctions. */

const SERIES = `use circuits
title: A series circuit
bat = battery "6 V" at (110, 120)
sw = switch "S" at (50, 30)
l = lamp "Lamp" at (110, 30)
r = resistor "R" at (170, 30)
c1 = corner at (10, 30); c2 = corner at (10, 120)
c3 = corner at (210, 30); c4 = corner at (210, 120)
bat.a -- c2 -- c1 -- sw.a
sw.b -- l.a; l.b -- r.a
r.b -- c3 -- c4 -- bat.b
step: Close the switch: a current flows
flow bat.b -> c4 -> c3`;

const PARALLEL = `use circuits
title: Two lamps in parallel
l1 = lamp "L1" at (110, 30)
l2 = lamp "L2" at (110, 75)
bat = cell1 "" at (110, 130)
am = ammeter "" at (40, 130)
c1 = corner at (60, 30); j1 = junction at (60, 75); c2 = corner at (10, 130)
c3 = corner at (160, 30); j2 = junction at (160, 75); c4 = corner at (160, 130)
c5 = corner at (10, 75)
l1.a -- c1 -- j1 -- l2.a
l1.b -- c3 -- j2 -- l2.b
j2 -- c4 -- bat.b
bat.a -- am.b
am.a -- c2 -- c5 -- j1`;

const PARTS = `use circuits
title: The parts
r = resistor "R"; c = capacitor "C"; i = inductor "L"; d = diode "D"; v = voltmeter "V"; g = ground
row r c i d v g gap 14 at (160, 30)`;

/** Where a wire's end is: the centre of the end, corner or junction it names. */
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
    const { scene } = drawn(SERIES);
    expectWiresJoined(scene);
    expect(linksOf(scene).length).toBe(8);
    for (const end of ["bat.a", "bat.b", "sw.a", "sw.b", "l.a", "l.b", "r.a", "r.b"]) expect(wiresAt(scene, end)).toBe(1);
    for (const corner of ["c1", "c2", "c3", "c4"]) expect(wiresAt(scene, corner)).toBe(2);
    // The ends are 20 either side of a part's centre.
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
    const { scene } = drawn(PARALLEL);
    expectWiresJoined(scene);
    expect(wiresAt(scene, "j1")).toBe(3);
    expect(wiresAt(scene, "j2")).toBe(3);
    const junction = scene.items.find((it) => it.name.startsWith("j1."))!;
    expect(junction.shape).toEqual({ kind: "dot", r: 2.5 });
  });

  it("each part has its two ends and its symbol", () => {
    const { scene, svg } = drawn(PARTS);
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
