import { describe, expect, it } from "vitest";
import { QUEUE, WEB_APP } from "./gallery.ts";
import { centreOf, drawn, linksOf } from "./gallery.test-helper.ts";
import { read } from "./index.ts";
import { LIBRARIES } from "./libraries.ts";
import { boxOf, textWidth } from "./geometry.ts";
import type { Scene } from "./types.ts";

/** The systems library's gallery: boxes for the parts of a system, laid out by `layout graph` (SK3). */

describe("the systems library's gallery", () => {
  it("a three-tier web app: each tier in a layer to the right of the one before, no link through a box", () => {
    const { scene, svg } = drawn(WEB_APP);
    const x = (name: string) => centreOf(scene, name)[0];
    expect(x("u")).toBeLessThan(x("c"));
    expect(x("c")).toBeLessThan(x("lb"));
    expect(x("lb")).toBeLessThan(x("a1"));
    expect(x("a1")).toBeCloseTo(x("a2"));
    expect(x("a1")).toBeLessThan(Math.min(x("k"), x("db")));
    expect(linksOf(scene).length).toBe(8);
    const byName = new Map(scene.items.map((it) => [it.name, it]));
    const boxes = ["u", "c", "lb", "a1", "a2", "k", "db"].map((n) => boxOf(byName.get(n)!, byName)!);
    for (const link of linksOf(scene)) {
      if (link.shape.kind !== "link") continue;
      // Every bend of a routed link lies outside every box.
      for (const p of link.shape.pts.slice(1, -1)) {
        for (const b of boxes) expect(p[0] > b.x0 + 0.5 && p[0] < b.x1 - 0.5 && p[1] > b.y0 + 0.5 && p[1] < b.y1 - 0.5).toBe(false);
      }
    }
    expect(svg).toContain(">Postgres</text>");
    expect(svg).toContain(">HTTPS</text>");
  });

  it("links meet a client, cache or queue at its box: nothing drawn beside it moves the ports", () => {
    const { scene } = drawn(WEB_APP);
    for (const name of ["c", "k"]) expect(scene.items.filter((it) => it.name.startsWith(`${name}.`)).map((it) => it.shape.kind)).toEqual(["rect"]);
    expect(drawn('use systems\nq = queue "Jobs"').scene.items.filter((it) => it.name.startsWith("q.")).length).toBe(1);
  });

  it("a database and a cloud are as wide as their labels, and no narrower than an unlabelled one for a short one (SK10, SK12)", () => {
    const { scene } = drawn(QUEUE);
    // The widest part of each that isn't its label: the database's top, the cloud's outline.
    const partWidth = (s: Scene, name: string) => {
      const byName = new Map(s.items.map((it) => [it.name, it]));
      const parts = s.items.filter((it) => it.name.startsWith(`${name}.`) && it.shape.kind !== "text");
      return Math.max(...parts.map((it) => { const b = boxOf(it, byName)!; return b.x1 - b.x0; }));
    };
    expect(partWidth(scene, "db")).toBeGreaterThan(textWidth("Order history", 12));
    expect(partWidth(scene, "net")).toBeGreaterThan(textWidth("Public internet", 12));
    const short = drawn('use systems\nd = database "DB"\nc = cloud "S3"').scene;
    expect(partWidth(short, "d")).toBeCloseTo(60);
    expect(partWidth(short, "c")).toBeGreaterThanOrEqual(60);
    // A label of the longest kind keeps it within bounds.
    const long = drawn(`use systems\nd = database "${"x".repeat(120)}"`).scene;
    expect(partWidth(long, "d")).toBeLessThan(textWidth("x".repeat(80), 12) + 40);
  });

  it("a database or cloud given no label draws whole, at its least width (SK11, SK12)", () => {
    const { scene, svg } = drawn("use systems\nd = database\nc = cloud");
    const byName = new Map(scene.items.map((it) => [it.name, it]));
    const width = (name: string) => {
      const parts = scene.items.filter((it) => it.name.startsWith(`${name}.`) && it.shape.kind !== "text");
      return Math.max(...parts.map((it) => { const b = boxOf(it, byName)!; return b.x1 - b.x0; }));
    };
    // Its label left out is read as nothing: no text is drawn, and nothing is noted.
    expect(scene.problems).toEqual([]);
    expect(scene.items.filter((it) => it.name.startsWith("d.")).map((it) => it.shape.kind)).toEqual(["ellipse", "line", "line", "path"]);
    expect(scene.items.filter((it) => it.shape.kind === "text")).toEqual([]);
    expect(svg).not.toContain("$label");
    expect(svg).not.toContain("<text");
    expect(width("d")).toBeCloseTo(60);
    expect(width("c")).toBeGreaterThanOrEqual(60);
    // Only these two of the libraries' defs read an input's length.
    expect(LIBRARIES.systems!.match(/len\(\$\w+\)/g)).toEqual(["len($label)", "len($label)"]);
    expect(Object.entries(LIBRARIES).filter(([name, text]) => name !== "systems" && text.includes("len("))).toEqual([]);
  });

  it("reads a def's input left out as nothing in a label, and leaves a name no def has as written (SK11)", () => {
    const left = read('def tag $t $u:\n  rect "[$t]"\n  text "$u"\na = tag');
    expect(left.problems).toEqual([]);
    expect(left.items.map((it) => [it.shape.kind, it.label])).toEqual([["rect", "[]"], ["group", undefined]]);
    expect(read('def tag $t:\n  rect "$other"\na = tag').items[0]!.label).toBe("$other");
  });

  it("len() reads a def's input left out as no characters, and a name no def has is still an error (SK11)", () => {
    expect(drawn('def tag $t:\n  rect {len($t) * 10 + 5} 10\na = tag').scene.items.find((it) => it.name === "a._1")?.shape).toMatchObject({ kind: "rect", w: 5 });
    expect(read('def tag $t:\n  rect {len($nope)} 10\na = tag').problems.map((p) => p.message).join(" ")).toContain("$nope isn't text here");
    expect(read('rect {len($t)} 10').problems.map((p) => p.message).join(" ")).toContain("$t isn't text here");
  });

  it("len() gives a text input's length, and refuses a number's name that isn't one", () => {
    expect(drawn('def tag $t:\n  rect {len($t) * 10} 10\na = tag "four"').scene.items.find((it) => it.name === "a._1")?.shape).toMatchObject({ kind: "rect", w: 40 });
    expect(read('def tag $t:\n  rect {len($t)} 10\na = tag (1, 2)').problems.map((p) => p.message).join(" ")).toContain("isn't text here");
    expect(read("rect {len(3)} 10").problems.map((p) => p.message).join(" ")).toContain("len($label)");
  });

  it("a queue between an API and a worker, top down, in steps", () => {
    const { scene } = drawn(QUEUE);
    const y = ["net", "api", "q", "w", "db"].map((n) => centreOf(scene, n)[1]);
    for (let k = 1; k < y.length; k++) expect(y[k]!).toBeGreaterThan(y[k - 1]!);
    expect(scene.steps).toEqual(["", "An order arrives", "A worker takes it"]);
  });
});
