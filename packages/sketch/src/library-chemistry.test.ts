import { describe, expect, it } from "vitest";
import { distance, drawn, partsOf } from "./gallery.test-helper.ts";
import { textWidth } from "./geometry.ts";
import type { Item, Pt, Scene } from "./types.ts";

/** The chemistry library's gallery: molecules from atoms and bonds, the VSEPR shapes, and equations. */

const SHAPES = `use chemistry
title: Water and methane
w = bent "O" "H" at (40, 50)
m = tetrahedral "C" "H" at (140, 60)
a = pyramidal "N" "H" at (240, 50)
row w m a gap 40`;

const BONDS = `use chemistry
title: Double and triple bonds, and a ring
let $c = (60, 40)
let $o1 = (20, 40)
let $o2 = (100, 40)
atom "O" at $o1; atom "C" at $c; atom "O" at $o2
double $o1 $c; double $c $o2
let $n1 = (160, 40)
let $n2 = (200, 40)
atom "N" at $n1; atom "N" at $n2; triple $n1 $n2
b = benzene at (260, 40)`;

const EQUATIONS = `use chemistry
title: Two reactions
r = text "2 H₂ + O₂"
y = yields "spark"
p = text "2 H₂O"
row r y p at (100, 30)
n = text "N₂ + 3 H₂"
e = equilibrium ""
h = text "2 NH₃"
row n e h at (100, 70)`;

/** Each atom of a molecule: its element and where its centre is. */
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
    const { scene } = drawn(SHAPES);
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
    // Each bond stops 11 short of its atoms' centres (an atom's circle is 10, to fit "Cl"): the atoms are 40 apart.
    expect(lines.map(lengthOf)).toEqual([18, 18, 18, 18, 18, 18, 18]);
    const ring = partsOf(scene, "b");
    expect(kindsOf(ring)).toEqual(["poly", "circle"]);
    expect(ring[0]!.shape.kind === "poly" && ring[0]!.shape.pts.length).toBe(6);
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
