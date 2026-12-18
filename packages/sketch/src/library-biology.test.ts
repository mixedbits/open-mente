import { describe, expect, it } from "vitest";
import { centreOf, drawn, itemOf, partsOf } from "./gallery.test-helper.ts";
import { boxOf } from "./geometry.ts";
import { plan } from "./index.ts";

/** The biology library's gallery: a cell and its parts, a neuron, DNA, mitosis in steps and a food web. */

const CELL = `use biology
title: An animal cell
c = cell "Animal cell" at (100, 60)
step: Its nucleus holds the DNA
highlight c.nucleus`;

const PARTS = `use biology
title: Parts of living things
n = neuron "Neuron"
d = dna "DNA"
m = membrane "Cell membrane"
mi = mitochondrion "Mitochondrion"
row n d m mi gap 20 at (210, 50)`;

const MITOSIS = `use biology
title: Mitosis
size 460 90
step: Interphase: the cell copies its DNA
i = interphase "Interphase"
step: Prophase: the chromosomes condense
p = prophase "Prophase"
step: Metaphase: they line up across the middle
m = metaphase "Metaphase"
step: Anaphase: the copies are pulled apart
a = anaphase "Anaphase"
step: Telophase: two nuclei form, and the cell divides
t = telophase "Telophase"
row i p m a t gap 12 at (230, 60)`;

const FOOD_WEB = `use biology
title: A food web
g = producer "Grass"
r = consumer "Rabbit"
h = consumer "Grasshopper"
b = consumer "Bird"
f = consumer "Fox"
d = decomposer "Fungi"
g -> r; g -> h; h -> b; r -> f; b -> f; f -> d
layout graph down`;

describe("the biology library's gallery", () => {
  it("an animal cell: its named parts inside its membrane, the nucleus highlighted in a step", () => {
    const { scene } = drawn(CELL);
    const byName = new Map(scene.items.map((it) => [it.name, it]));
    const membrane = boxOf(itemOf(scene, "c.membrane"), byName)!;
    for (const part of ["c.nucleus", "c.er", "c.m1", "c.m2", "c.m3"]) {
      const b = boxOf(itemOf(scene, part), byName)!;
      expect(b.x0 > membrane.x0 && b.x1 < membrane.x1 && b.y0 > membrane.y0 && b.y1 < membrane.y1).toBe(true);
    }
    expect(centreOf(scene, "c.membrane")).toEqual([100, 60]);
    expect(scene.motions[0]!.motions[0]).toMatchObject({ verb: "highlight", targets: ["c.nucleus"] });
  });

  it("a neuron, a DNA ladder, the membrane's two layers and a mitochondrion, side by side", () => {
    const { scene, svg } = drawn(PARTS);
    const x = ["n", "d", "m", "mi"].map((name) => centreOf(scene, name)[0]);
    for (let k = 1; k < x.length; k++) expect(x[k]!).toBeGreaterThan(x[k - 1]!);
    expect(partsOf(scene, "d").filter((it) => it.shape.kind === "curve").length).toBe(2);
    expect(partsOf(scene, "d").filter((it) => it.shape.kind === "line").length).toBe(20);
    expect(partsOf(scene, "m").filter((it) => it.shape.kind === "circle").length).toBe(20);
    expect(itemOf(scene, "n.axon").shape.kind).toBe("line");
    expect(svg).toContain(">Cell membrane</text>");
  });

  it("mitosis: one phase a step, left to right, each shown in its own step", () => {
    const { scene } = drawn(MITOSIS);
    const phases = ["i", "p", "m", "a", "t"];
    expect(scene.steps.length).toBe(5);
    phases.forEach((name, k) => expect(itemOf(scene, name).step).toBe(k));
    const x = phases.map((name) => centreOf(scene, name)[0]);
    for (let k = 1; k < x.length; k++) expect(x[k]!).toBeGreaterThan(x[k - 1]!);
    // In the first step only interphase shows.
    const first = plan(scene)[0]!.end;
    expect(first.get(partsOf(scene, "i")[0]!.name)?.opacity ?? 1).toBe(1);
    expect(first.get(partsOf(scene, "t")[0]!.name)?.opacity).toBe(0);
  });

  it("a food web, top down: the producer first, then what eats it, the decomposer last", () => {
    const { scene } = drawn(FOOD_WEB);
    const y = (name: string) => centreOf(scene, name)[1];
    expect(y("g")).toBeLessThan(y("r"));
    expect(y("r")).toBeCloseTo(y("h"));
    expect(y("h")).toBeLessThan(y("b"));
    expect(y("b")).toBeLessThan(y("f"));
    expect(y("f")).toBeLessThan(y("d"));
  });
});
