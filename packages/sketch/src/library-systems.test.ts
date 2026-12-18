import { describe, expect, it } from "vitest";
import { QUEUE, WEB_APP } from "./gallery.ts";
import { centreOf, drawn, linksOf } from "./gallery.test-helper.ts";
import { boxOf } from "./geometry.ts";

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

  it("a queue between an API and a worker, top down, in steps", () => {
    const { scene } = drawn(QUEUE);
    const y = ["net", "api", "q", "w", "db"].map((n) => centreOf(scene, n)[1]);
    for (let k = 1; k < y.length; k++) expect(y[k]!).toBeGreaterThan(y[k - 1]!);
    expect(scene.steps).toEqual(["", "An order arrives", "A worker takes it"]);
  });
});
