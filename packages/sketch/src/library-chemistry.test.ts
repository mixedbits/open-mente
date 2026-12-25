import { describe, expect, it } from "vitest";
import { BONDS, EQUATIONS, MOLECULE_SHAPES } from "./gallery.ts";
import { distance, drawn, partsOf } from "./gallery.test-helper.ts";
import { textWidth } from "./geometry.ts";
import type { Item, Pt, Scene } from "./types.ts";

/** The chemistry library's gallery: molecules from atoms and bonds, the VSEPR shapes, and equations. */

/** Each atom of a molecule: its element and where its center is. */
function atomsOf(scene: Scene, molecule: string): { el: string; at: Pt }[] {
  return partsOf(scene, molecule)
    .filter((it) => it.shape.kind === "circle" && it.label)
    .map((it) => ({ el: it.label!, at: [it.x, it.y] as Pt }));
}

/** The angle at v between the arms to a and b, in degrees. */
function angleAt(a: Pt, v: Pt, b: Pt): number {
  const one = Math.atan2(a[1] - v[1], a[0] - v[0]);
  const two = Math.atan2(b[1] - v[1], b[0] - v[0]);
  const turn = Math.abs(one - two) * (180 / Math.PI);
  return turn > 180 ? 360 - turn : turn;
}

/** A two-point line's length, to the nearest whole number. */
function lengthOf(line: Item): number {
  if (line.shape.kind !== "line") return 0;
  const [a, b] = line.shape.pts;
  return Math.round(distance(a!, b!));
}

function kindsOf(parts: Item[]): string[] {
  return parts.map((it) => it.shape.kind);
}

describe("the chemistry library's gallery", () => {
  it("water is bent at 104.5°, with two lone pairs; methane has four bonds, one wedged and one hashed", () => {
    const { scene } = drawn(MOLECULE_SHAPES);
    const water = atomsOf(scene, "w");
    const o = water.find((a) => a.el === "O")!;
    const [h1, h2] = water.filter((a) => a.el === "H");
    expect(angleAt(h1!.at, o.at, h2!.at)).toBeCloseTo(104.5, 1);
    expect(partsOf(scene, "w").filter((it) => it.shape.kind === "dot").length).toBe(4);
    const methane = atomsOf(scene, "m");
    expect(methane.map((a) => a.el).sort()).toEqual(["C", "H", "H", "H", "H"]);
    const c = methane.find((a) => a.el === "C")!;
    const hs = methane.filter((a) => a.el === "H");
    // The two bonds in the page are 109.5° apart.
    expect(angleAt(hs[0]!.at, c.at, hs[1]!.at)).toBeCloseTo(109.5, 1);
    const parts = kindsOf(partsOf(scene, "m"));
    expect(parts.filter((k) => k === "poly").length).toBe(1); // the wedge
    expect(parts.filter((k) => k === "path").length).toBe(1); // the hash
    expect(atomsOf(scene, "a").length).toBe(4);
  });

  it("bonds run between their atoms: two lines for a double bond, three for a triple, each clear of the atoms", () => {
    const { scene } = drawn(BONDS);
    const lines = scene.items.filter((it) => it.shape.kind === "line");
    expect(lines.length).toBe(2 + 2 + 3);
    // Each bond stops 11 short of its atoms' centers (an atom's circle is 10, to fit "Cl"): the atoms are 40 apart.
    expect(lines.map(lengthOf)).toEqual([18, 18, 18, 18, 18, 18, 18]);
    const ring = partsOf(scene, "b");
    expect(kindsOf(ring)).toEqual(["poly", "circle"]);
    expect(ring[0]!.shape.kind === "poly" && ring[0]!.shape.pts.length).toBe(6);
  });

  it("draws a wedge from its atom's outline as long as a plain bond, its wide end clear of the atom it points to", () => {
    const { scene } = drawn(MOLECULE_SHAPES);
    const wedge = partsOf(scene, "m").find((it) => it.shape.kind === "poly")!;
    if (wedge.shape.kind !== "poly") throw new Error("no wedge");
    const [tip, left, right] = wedge.shape.pts.map((p): Pt => [p[0] + wedge.x, p[1] + wedge.y]);
    const wide: Pt = [(left![0] + right![0]) / 2, (left![1] + right![1]) / 2];
    expect(distance(tip!, wide)).toBeGreaterThanOrEqual(18 - 1e-6);
    const atoms = atomsOf(scene, "m");
    const outer = atoms.reduce((best, a) => (distance(a.at, wide) < distance(best.at, wide) ? a : best));
    // The atom's outline is 10 out, with half its stroke; the wedge's corners and half its stroke stay clear of it.
    for (const corner of [left!, right!]) expect(distance(corner, outer.at) - wedge.style.width / 2).toBeGreaterThan(10 + 0.625 + 0.5);
  });

  it("fits a two-letter symbol in an atom's circle", () => {
    const { scene } = drawn('use chemistry\nt = tetrahedral "Si" "Cl"');
    for (const atom of partsOf(scene, "t").filter((it) => it.shape.kind === "circle")) {
      expect(atom.shape.kind === "circle" && atom.shape.r).toBeGreaterThan(textWidth(atom.label!, atom.style.textSize) / 2 + 2);
    }
  });

  it("a reaction arrow and an equilibrium's two half-arrows, in rows of an equation", () => {
    const { scene, svg } = drawn(EQUATIONS);
    expect(kindsOf(partsOf(scene, "y"))).toEqual(["line"]);
    const y = partsOf(scene, "y")[0]!;
    expect(y.shape.kind === "line" && y.shape.heads).toBe("end");
    expect(kindsOf(partsOf(scene, "e"))).toEqual(["line", "line", "line", "line"]);
    // An equilibrium's label sits clear above its top arrow.
    const labelled = drawn('use chemistry\ne = equilibrium "heat"').scene;
    const label = partsOf(labelled, "e").find((it) => it.shape.kind === "text")!;
    const top = partsOf(labelled, "e")[0]!;
    expect(label.label).toBe("heat");
    expect(label.y + label.style.textSize * 0.6).toBeLessThan(top.y - 2 - top.style.width);
    expect(svg).toContain(">spark</text>");
    const centre = (name: string) => scene.items.find((it) => it.name === name)!.x;
    expect(centre("r")).toBeLessThan(centre("p"));
    expect(centre("n")).toBeLessThan(centre("h"));
  });
});
