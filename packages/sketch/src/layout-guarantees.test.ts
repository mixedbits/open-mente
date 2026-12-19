import { describe, expect, it } from "vitest";
import { linkCrossings, labelsOnThings, linksThroughShapes, outsidePicture } from "./checks.test-helper.ts";
import { GALLERY } from "./gallery.ts";
import { read, still } from "./index.ts";
import type { Item, Pt } from "./types.ts";

// What the layout promises for every sketch (SK14's rewrite): no link through a shape, no label on a label, a shape
// or an arrowhead, nothing outside the picture, and no more crossings than before.

/** Crossings in each laid-out gallery sketch before the rewrite: the rewrite may only lower them. */
const CROSSINGS_BEFORE: Record<string, number> = { "placing-an-order": 2, "web-app": 1, queue: 0, "food-web": 0, "a-request": 0 };

/** Shapes with labelled links in rows, a grid, a tree and a graph, both ways. */
const MORE = [
  'a = rect "Sensor"\nb = rect "Filter"\nc = rect "Store"\nd = rect "Alarm"\ngrid 2 a b c d\na -> b "raw readings"\nc -> d "over the limit"\na -> c "every second"',
  'ceo = rect "CEO"\ncto = rect "CTO"\ncfo = rect "CFO"\neng = rect "Engineering"\nceo -> cto "reports"\nceo -> cfo "reports"\ncto -> eng\nlayout tree',
  'use systems\nc = service "Checkout"\np = database "Primary"\nr = database "Replica"\nq = service "Report"\nc -> p "writes"\np --> r "async, ~40s lag"\nq -> r "reads / scan"',
  'use systems\nc = service "Checkout"\np = database "Primary"\nr = database "Replica"\nq = service "Report"\nc -> p "writes"\np --> r "async, ~40s lag"\nq -> r "reads / scan"\nlayout graph down',
];

function linksOf(items: Item[]): (Item & { shape: { kind: "link" } })[] {
  return items.filter((it): it is Item & { shape: { kind: "link" } } => it.shape.kind === "link");
}

describe("the layout's guarantees", () => {
  it("routes no link through a shape, puts no label on anything, and keeps everything in the picture: the gallery and more", () => {
    const sketches = [...GALLERY.map((s) => [s.name, s.text]), ...MORE.map((text, k) => [`more ${k}`, text])];
    for (const [name, text] of sketches) {
      const scene = read(text!);
      const { svg } = still(scene);
      expect(linksThroughShapes(scene), name).toEqual([]);
      expect(labelsOnThings(scene), name).toEqual([]);
      expect(outsidePicture(scene, svg), name).toEqual([]);
    }
  });

  it("crosses links no more often than before in the laid-out gallery sketches", () => {
    for (const sketch of GALLERY) {
      const before = CROSSINGS_BEFORE[sketch.name];
      if (before === undefined) continue;
      expect(linkCrossings(read(sketch.text)), sketch.name).toBeLessThanOrEqual(before);
    }
  });

  it("keeps the same guarantees in random graphs with labels, both ways", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 200; k++) {
      const count = 3 + Math.floor(rand() * 6);
      const lines = Array.from({ length: count }, (_, i) => (rand() < 0.3 ? `n${i} = circle "${i}"` : `n${i} = rect "Shape ${i}"`));
      for (let e = 0; e < count * 2; e++) {
        const a = Math.floor(rand() * count);
        const b = Math.floor(rand() * count);
        if (a !== b) lines.push(`n${a} -> n${b}${rand() < 0.5 ? ' "a label"' : ""}`);
      }
      const text = lines.join("\n") + (rand() < 0.5 ? "\nlayout graph down" : "");
      const scene = read(text);
      const { svg } = still(scene);
      expect(linksThroughShapes(scene), text).toEqual([]);
      expect(labelsOnThings(scene), text).toEqual([]);
      expect(outsidePicture(scene, svg), text).toEqual([]);
    }
  });

  it("orders each layer so links that needn't cross don't, whatever order they were written in", () => {
    // Written crossed: a over d, b over c, with c written first.
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C"\nd = rect "D"\ne = rect "E"\nf = rect "F"\na -> d\nb -> c\nc -> f\nd -> e\nlayout graph down');
    expect(linkCrossings(scene)).toBe(0);
  });

  it("gives links into one side of a shape their own ends, spread in the order of where they come from", () => {
    const scene = read('h = rect "Hub, a wide one"\na = rect "A"\nb = rect "B"\nc = rect "C"\na -> h\nb -> h\nc -> h\nlayout graph down');
    const ends = linksOf(scene.items).map((l) => ({ from: l.shape.from, end: l.shape.pts.at(-1)! }));
    const xs = ends.map((e) => e.end[0]);
    expect(new Set(xs.map((x) => x.toFixed(2))).size).toBe(3);
    const centreX = (name: string) => scene.items.find((it) => it.name === name)!.x;
    const byEnd = [...ends].sort((p, q) => p.end[0] - q.end[0]).map((e) => e.from);
    const bySource = [...ends].sort((p, q) => centreX(p.from) - centreX(q.from)).map((e) => e.from);
    expect(byEnd).toEqual(bySource);
    expect(linkCrossings(scene)).toBe(0);
  });

  it("never turns a link back on itself: each runs one way along the layers", () => {
    for (const dir of ["down", "right"] as const) {
      const scene = read(GALLERY.find((s) => s.name === "placing-an-order")!.text.replace("layout graph down", `layout graph ${dir}`));
      const axis = dir === "down" ? 1 : 0;
      for (const link of linksOf(scene.items)) {
        const steps = link.shape.pts.slice(1).map((p: Pt, k: number) => p[axis] - link.shape.pts[k]![axis]);
        const moving = steps.filter((s: number) => Math.abs(s) > 1e-6);
        expect(moving.every((s: number) => Math.sign(s) === Math.sign(moving[0]!)), link.name).toBe(true);
      }
    }
  });
});
