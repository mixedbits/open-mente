import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIMITS, mountSolid, parseSpec, renderFigure, type RenderResult, type TurnHost } from "../index.ts";
import { Report } from "../report.ts";
import { paintOrder } from "./order.ts";
import { renderSolid } from "./render.ts";
import type { Scene3 } from "./types.ts";
import { LIGHT } from "../theme.ts";

const EXAMPLES = new URL("../../examples/", import.meta.url).pathname;
const examples = readdirSync(EXAMPLES)
  .filter((file) => file.startsWith("solid-") && file.endsWith(".json"))
  .sort()
  .map((file) => ({ name: file, text: readFileSync(EXAMPLES + file, "utf8") }));

type Drawn = Extract<RenderResult, { ok: true }>;

function drawn(spec: unknown, options: Parameters<typeof renderFigure>[1] = {}): Drawn {
  const result = renderFigure(spec, options);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result;
}

function sceneOf(spec: unknown): Scene3 {
  const parsed = parseSpec(spec);
  if (parsed.spec === undefined || parsed.spec.type !== "solid") throw new Error(parsed.errors.join("; "));
  return parsed.spec;
}

/** What must never be in a figure: something that runs, loads or links, or a number that is not one. */
function expectInert(svg: string): void {
  expect(svg).not.toMatch(/<script|<foreignObject|<image|<a[\s>]|\son[a-z]+\s*=|href|javascript:/i);
  expect(svg).not.toMatch(/NaN|Infinity|undefined/);
}

const cylinder = { id: "c", cylinder: [2, 5] };

describe("the 3D examples", () => {
  it("are the ten the engine is judged on, and draw with nothing to say", () => {
    expect(examples).toHaveLength(10);
    for (const example of examples) {
      const result = drawn(example.text);
      expect(result.warnings, example.name).toEqual([]);
      expect(result.mustFix, example.name).toEqual([]);
      expectInert(result.svg);
    }
  });

  it("draw in the dark theme, at a phone's width, and the same every time", () => {
    for (const example of examples) {
      const dark = drawn(example.text, { theme: "dark" });
      expectInert(dark.svg);
      expect(dark.svg).not.toBe(drawn(example.text).svg);
      expectInert(drawn(example.text, { maxWidth: 390 }).svg);
      expect(drawn(example.text).svg).toBe(drawn(example.text).svg);
    }
  });

  it("stay small and quick", () => {
    for (const example of examples) {
      for (let k = 0; k < 5; k++) drawn(example.text);
      const started = performance.now();
      const result = drawn(example.text);
      expect(performance.now() - started, example.name).toBeLessThan(40);
      expect(result.svg.length, example.name).toBeLessThan(40_000);
    }
  });
});

describe("solids", () => {
  it("draws curved solids as ellipses and circles, not meshes", () => {
    const svg = drawn({ type: "solid", solids: [cylinder] }).svg;
    // A side, a cap, and their outlines: a handful of paths with elliptical arcs.
    expect(svg).toMatch(/A\d/);
    expect((svg.match(/<path/g) ?? []).length).toBeLessThan(12);
    expect(drawn({ type: "solid", solids: [{ sphere: 2 }] }).svg).toContain("<circle");
  });

  it("dashes far edges only when asked, and always for a ghost", () => {
    const box = { box: [4, 3, 2] };
    expect(drawn({ type: "solid", solids: [box] }).svg).not.toContain("stroke-dasharray");
    expect(drawn({ type: "solid", hidden: true, solids: [box] }).svg).toContain("stroke-dasharray");
    expect(drawn({ type: "solid", solids: [{ ...box, ghost: true }] }).svg).toContain("stroke-dasharray");
  });

  it("places a solid on, beside and in another", () => {
    const scene = sceneOf({
      type: "solid",
      solids: [
        { id: "a", box: [4, 4, 2], at: [1, 1, 0] },
        { id: "b", cylinder: [1, 3], on: "a" },
        { id: "c", sphere: 1, beside: "a" },
        { id: "d", sphere: 0.5, in: "a" },
      ],
    });
    const [a, b, c, d] = scene.solids as [Scene3["solids"][0], Scene3["solids"][0], Scene3["solids"][0], Scene3["solids"][0]];
    expect(b.low.z).toBeCloseTo(a.high.z);
    expect((b.low.x + b.high.x) / 2).toBeCloseTo(1);
    expect(c.low.y).toBeCloseTo(a.high.y);
    expect(c.low.z).toBeCloseTo(a.low.z);
    expect((d.low.z + d.high.z) / 2).toBeCloseTo(1);
  });

  it("tilts what stands on a wedge to its slope, and points forces along it", () => {
    const scene = sceneOf({
      type: "solid",
      solids: [{ id: "ramp", wedge: [4, 3, 2] }, { id: "blk", box: [1, 1, 1], on: "ramp" }],
      vectors: [{ from: "blk", dir: "normal", length: 5 }, { from: "blk", dir: "uphill", length: 5 }],
    });
    const [normal, uphill] = scene.arrows as [Scene3["arrows"][0], Scene3["arrows"][0]];
    // A 3-4-5 slope: its normal leans back by 3 in 5, and uphill rises 3 in 5.
    expect(normal.to.z - normal.from.z).toBeCloseTo(4);
    expect(normal.to.y - normal.from.y).toBeCloseTo(-3);
    expect(uphill.to.z - uphill.from.z).toBeCloseTo(3);
  });

  it("names a corner of a solid by signs", () => {
    const scene = sceneOf({ type: "solid", solids: [{ id: "b", box: [4, 6, 3] }], points: [{ at: "b.+-+" }, { at: "b.top" }, { at: "b" }] });
    expect(scene.dots.map((dot) => dot.at)).toEqual([{ x: 2, y: -3, z: 3 }, { x: 0, y: 0, z: 3 }, { x: 0, y: 0, z: 1.5 }]);
  });

  it("paints what is inside a ghost between its far side and its near side", () => {
    const scene = sceneOf({ type: "solid", solids: [{ id: "c", cylinder: [2, 4], ghost: true }, { cone: [2, 4], in: "c" }] });
    const order = paintOrder(scene.solids, { x: 0.8, y: 0.4, z: 0.4 }, scene.size).map((item) => `${item.solid}${item.pass}`);
    expect(order).toEqual(["0back", "1whole", "0front"]);
  });

  it("paints what stands behind first, whichever way it is seen", () => {
    const scene = sceneOf({ type: "solid", solids: [{ box: [1, 1, 1], at: [0, 0, 0] }, { box: [1, 1, 1], at: [3, 0, 0] }] });
    const from = (x: number): number[] => paintOrder(scene.solids, { x, y: 0, z: 0 }, scene.size).map((item) => item.solid);
    expect(from(1)).toEqual([0, 1]);
    expect(from(-1)).toEqual([1, 0]);
  });

  it("dashes a line where it runs inside a solid, and draws a force firm from end to end", () => {
    const box = { id: "b", box: [4, 6, 3] };
    const inside = drawn({ type: "solid", solids: [box], lines: [{ from: "b.+--", to: "b.-++" }] }).svg;
    expect(inside).toContain('stroke-dasharray="3.5 3"');
    const force = drawn({ type: "solid", solids: [box], vectors: [{ from: "b", dir: "down", length: 4 }] }).svg;
    expect(force).not.toContain("stroke-dasharray");
  });

  it("cuts a ball open to show its shells, each with its label", () => {
    const earth = examples.find((example) => example.name.includes("earth"))!.text;
    const svg = drawn(earth).svg;
    for (const label of ["Crust", "Mantle", "Outer core", "Inner core"]) expect(svg).toContain(`>${label}</text>`);
    for (const cut of ["octant", "quarter", "half"]) {
      const result = drawn({ type: "solid", solids: [{ sphere: 3, cut, layers: [{ r: 2, material: "red", label: "Core" }] }] });
      expect(result.mustFix, cut).toEqual([]);
      expectInert(result.svg);
    }
  });

  it("says when shells are given with no cut to see them through", () => {
    const result = drawn({ type: "solid", solids: [{ sphere: 3, layers: [{ r: 2, label: "Core" }] }] });
    expect(result.mustFix.join(" ")).toContain("cut");
  });

  it("draws three views with a dimension on the view that shows it true", () => {
    const svg = drawn(examples.find((example) => example.name.includes("bracket"))!.text).svg;
    for (const caption of ["TOP", "FRONT", "SIDE"]) expect(svg).toContain(`>${caption}</text>`);
    for (const size of ["60", "50", "30", "15"]) expect(svg.split(`>${size}</text>`)).toHaveLength(2);
  });

  it("unfolds a box, a prism, a pyramid, a cylinder and a cone", () => {
    for (const solid of [{ box: [3, 2, 1] }, { prism: [5, 1, 2] }, { pyramid: [4, 2, 3] }, { cylinder: [1, 2] }, { cone: [1, 2] }]) {
      const result = drawn({ type: "solid", net: true, solids: [solid] });
      expect(result.warnings).toEqual([]);
      expect(result.svg).toContain(">NET</text>");
    }
    expect(drawn({ type: "solid", net: true, solids: [{ sphere: 1 }] }).mustFix.join(" ")).toContain("net");
  });

  it("turns the usual view off an arrow that points at the camera, and leaves a named view alone", () => {
    const along = { type: "solid", vectors: [{ to: [Math.cos((28 * Math.PI) / 180), Math.sin((28 * Math.PI) / 180), 0.45] }, { to: [0, 0, 1] }] };
    expect(sceneOf(along).camera.azimuth).not.toBe(28);
    expect(sceneOf({ ...along, view: "iso" }).camera.azimuth).toBe(28);
  });
});

describe("a hostile or broken 3D spec", () => {
  it("never puts markup from a label into the figure", () => {
    const evil = `</text><script>alert(1)</script><a href="javascript:x" onclick="y">`;
    const result = drawn({
      type: "solid",
      title: evil,
      caption: evil,
      solids: [{ id: "c", cylinder: [2, 5], label: evil, note: evil }, { sphere: 2, cut: "octant", beside: "c", layers: [{ r: 1, label: evil }] }],
      vectors: [{ to: [1, 1, 1], label: evil }],
      points: [{ at: [1, 0, 0], label: evil }],
      dims: [{ of: "c", measure: "r", label: evil }],
      axes: { labels: [evil, evil, evil] },
    });
    expect(result.svg).not.toMatch(/<script|<a[\s>]/);
    expect(result.svg).toContain("&lt;script&gt;");
    // Every tag in the figure is one the engine writes.
    for (const tag of result.svg.match(/<[a-zA-Z]+/g) ?? []) {
      expect(["<svg", "<defs", "<path", "<g", "<text", "<circle", "<ellipse", "<stop", "<linearGradient", "<radialGradient", "<filter", "<feGaussianBlur"]).toContain(tag);
    }
  });

  it("leaves out a solid with a size that is not a size, and says so", () => {
    const bad = [NaN, Infinity, -1, 0, 1e30, "2", null];
    for (const size of bad) {
      const result = drawn({ type: "solid", solids: [cylinder, { cylinder: [size, 2] }, { box: [1, size, 1] }, { sphere: size }] });
      expectInert(result.svg);
      expect(result.mustFix.length, String(size)).toBeGreaterThan(0);
    }
    // A flat solid is no solid.
    expect(drawn({ type: "solid", solids: [cylinder, { cylinder: [2, 0] }] }).mustFix.join(" ")).toContain("left out");
  });

  it("refuses a scene with nothing left to draw", () => {
    const result = renderFigure({ type: "solid", solids: [{ cylinder: [2, 0] }, { box: "big" }, 7] });
    expect(result.ok).toBe(false);
  });

  it("refuses hundreds of solids, naming the limit", () => {
    const solids = Array.from({ length: 300 }, (_, i) => ({ sphere: 1, at: [i, 0, 0] }));
    const result = renderFigure({ type: "solid", solids });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toContain(String(LIMITS.solids));
    const marks = Array.from({ length: 300 }, () => ({ to: [1, 1, 1] }));
    expect(renderFigure({ type: "solid", vectors: marks }).ok).toBe(false);
  });

  it("draws the most solids it allows in bounded time", () => {
    const solids = Array.from({ length: LIMITS.solids }, (_, i) => ({ id: `s${i}`, box: [1, 1, 1], at: [(i % 7) * 2, Math.floor(i / 7) * 2, 0], label: `Box ${i}` }));
    const started = performance.now();
    const result = drawn({ type: "solid", hidden: true, solids });
    expect(performance.now() - started).toBeLessThan(400);
    expectInert(result.svg);
  });

  it("breaks a cycle of relations and says where", () => {
    const result = drawn({ type: "solid", solids: [{ id: "a", box: [1, 1, 1], on: "b" }, { id: "b", box: [1, 1, 1], on: "a" }, { id: "c", box: [1, 1, 1], on: "c" }] });
    expect(result.mustFix.join(" ")).toContain("cycle");
    expectInert(result.svg);
    // One of the pair still stands on the other.
    const scene = sceneOf({ type: "solid", solids: [{ id: "a", box: [1, 1, 1], on: "b" }, { id: "b", box: [1, 1, 1], on: "a" }] });
    expect(Math.abs(scene.solids[0]!.low.z - scene.solids[1]!.low.z)).toBeCloseTo(1);
  });

  it("says when a relation or a reference names nothing", () => {
    const result = drawn({ type: "solid", solids: [{ box: [1, 1, 1], on: "nothing" }], lines: [{ from: "ghost.+++", to: [1, 1, 1] }], dims: [{ of: "nobody", measure: "h" }] });
    expect(result.mustFix.join(" ")).toContain("names no solid");
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("draws degenerate marks without a bad number", () => {
    const result = drawn({
      type: "solid",
      solids: [{ id: "b", box: [1, 1, 1] }, { id: "rod", cylinder: 0.1, from: "b", to: "b" }],
      vectors: [{ from: [0, 0, 0], to: [0, 0, 0] }, { dir: [0, 0, 0] }],
      angles: [{ at: [0, 0, 0], from: [0, 0, 0], to: [1, 0, 0] }, { at: [0, 0, 0], from: [1, 0, 0], to: [-1, 0, 0] }],
      dims: [{ from: [1, 1, 1], to: [1, 1, 1], label: "0" }],
      lines: [{ from: [2, 2, 2], to: [2, 2, 2] }],
    });
    expectInert(result.svg);
  });

  it("ignores what it does not know, with a warning", () => {
    const result = drawn({ type: "solid", camera: [1, 2, 3], solids: [{ ...cylinder, colour: "#f00", stroke: 4, material: "kryptonite", axis: "w" }], view: "upside-down" });
    expect(result.warnings.join(" ")).toContain("unknown key");
    expect(result.warnings.join(" ")).toContain("kryptonite");
    expect(result.svg).not.toContain("#f00");
  });

  it("draws from every side without a bad number", () => {
    for (const example of examples) {
      const scene = sceneOf(example.text);
      for (const [azimuth, elevation] of [[0, 0], [90, 0], [0, 90], [0, -90], [45, 45], [180, -30], [270, 88], [123.4, 5.6]] as const) {
        const figure = renderSolid(scene, LIGHT, "t", 680, new Report(), { azimuth, elevation });
        expectInert(figure.svg);
      }
    }
  });
});

describe("turning a 3D figure", () => {
  type Listener = (event: { clientX: number; clientY: number; pointerId: number; key: string; preventDefault(): void }) => void;

  function fakeHost(): TurnHost & { fire(type: string, event: Partial<Parameters<Listener>[0]>): void; attributes: Record<string, string> } {
    const listeners = new Map<string, Listener[]>();
    const attributes: Record<string, string> = {};
    return {
      innerHTML: "",
      tabIndex: -1,
      style: { touchAction: "", cursor: "" },
      attributes,
      setAttribute: (name, value) => {
        attributes[name] = value;
      },
      addEventListener: (type, listener) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      removeEventListener: (type, listener) => {
        listeners.set(type, (listeners.get(type) ?? []).filter((known) => known !== listener));
      },
      fire: (type, event) => {
        for (const listener of listeners.get(type) ?? []) listener({ clientX: 0, clientY: 0, pointerId: 1, key: "", preventDefault: () => undefined, ...event });
      },
    };
  }

  const methane = examples.find((example) => example.name.includes("methane"))!.text;

  it("draws the figure, and redraws it from a new side on a drag", () => {
    const host = fakeHost();
    const mounted = mountSolid(host, methane);
    expect(mounted.ok).toBe(true);
    const first = host.innerHTML;
    expect(first).toContain("<svg");
    host.fire("pointerdown", { clientX: 100, clientY: 100 });
    host.fire("pointermove", { clientX: 160, clientY: 80 });
    expect(host.innerHTML).not.toBe(first);
    expectInert(host.innerHTML);
    const turned = host.innerHTML;
    host.fire("pointerup", {});
    host.fire("pointermove", { clientX: 300, clientY: 300 });
    expect(host.innerHTML).toBe(turned);
  });

  it("turns from the keyboard, and Home puts it back", () => {
    const host = fakeHost();
    mountSolid(host, methane);
    const first = host.innerHTML;
    expect(host.tabIndex).toBe(0);
    expect(host.attributes["aria-label"]).toContain("arrow keys");
    host.fire("keydown", { key: "ArrowLeft" });
    expect(host.innerHTML).not.toBe(first);
    host.fire("keydown", { key: "ArrowUp" });
    host.fire("keydown", { key: "Home" });
    expect(host.innerHTML).toBe(first);
  });

  it("stops listening when disposed, and refuses what is not a 3D figure", () => {
    const host = fakeHost();
    const mounted = mountSolid(host, methane);
    if (!mounted.ok) throw new Error("not mounted");
    const first = host.innerHTML;
    mounted.dispose();
    host.fire("keydown", { key: "ArrowLeft" });
    expect(host.innerHTML).toBe(first);
    expect(mountSolid(fakeHost(), { type: "bar", x: ["a"], series: [{ name: "s", values: [1] }] }).ok).toBe(false);
    expect(mountSolid(fakeHost(), "not json").ok).toBe(false);
  });

  it("redraws a scene of nine solids well inside a frame", () => {
    const scene = sceneOf(methane);
    for (let k = 0; k < 30; k++) renderSolid(scene, LIGHT, "t", 680, new Report(), { azimuth: k, elevation: 20 });
    const times: number[] = [];
    for (let k = 0; k < 60; k++) {
      const started = performance.now();
      renderSolid(scene, LIGHT, "t", 680, new Report(), { azimuth: 28 + k * 5, elevation: 22 + 20 * Math.sin(k / 6) });
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    expect(times[30]!).toBeLessThan(4);
  });
});
