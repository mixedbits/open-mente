import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIMITS, parseSpec, renderFigure, type RenderResult } from "../index.ts";
import { Report } from "../report.ts";
import { hiddenShare } from "./occlude.ts";
import { paintOrder } from "./order.ts";
import { renderSolid } from "./render.ts";
import type { Scene3 } from "./types.ts";
import { cameraAt, dot, norm, sub, unit } from "./vec.ts";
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
    // Beside it with a small gap, so the two do not run into one shape in the picture.
    expect(c.low.y - a.high.y).toBeCloseTo(0.3);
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

  it("measures a tilted or turned solid along its own edges, and names its own corners", () => {
    const spec = {
      type: "solid",
      solids: [{ id: "ramp", wedge: [8, 3.5, 3] }, { id: "blk", box: [1.6, 1.8, 1.1], on: "ramp" }, { id: "spun", box: [2, 1, 1], at: [9, 9, 0], turn: 30 }],
      points: [{ at: "blk.+++", label: "P" }, { at: "spun.+-+", label: "Q" }],
      dims: [{ of: "blk", measure: "h", label: "h" }, { of: "blk", measure: "w", label: "w" }, { of: "spun", measure: "w", label: "s" }],
    };
    const scene = sceneOf(spec);
    const cornerOf = (index: number, at: { x: number; y: number; z: number }): boolean => {
      const body = scene.solids[index]!.body;
      if (body.kind !== "poly") throw new Error("a box");
      return body.vertices.some((vertex) => norm(sub(vertex, at)) < 1e-6);
    };
    expect(cornerOf(1, scene.dots[0]!.at)).toBe(true);
    expect(cornerOf(2, scene.dots[1]!.at)).toBe(true);
    const result = drawn(spec);
    expect(result.mustFix).toEqual([]);
    expectInert(result.svg);
  });

  it("says when a cut is asked of what cannot be cut, and when opaque solids share space", () => {
    const cut = drawn({ type: "solid", solids: [{ cylinder: [2, 4], cut: "half" }] });
    expect(cut.mustFix.join("\n")).toContain("only a sphere can be cut open; the cylinder is drawn whole");
    const crossing = drawn({ type: "solid", solids: [{ id: "a", box: [4, 4, 4] }, { id: "b", box: [4, 4, 4], at: [2, 2, 1], label: "Crate" }] });
    expect(crossing.advice.join("\n")).toContain('solids "a" and "Crate": share space');
    // So does something put inside a ball that is cut open: the ball is painted as one, cut and all.
    const inCut = drawn({ type: "solid", solids: [{ id: "earth", sphere: 4, cut: "octant" }, { box: [1, 1, 1], in: "earth" }] });
    expect(inCut.advice.join("\n")).toContain("share space");
    // Touching is not sharing, nor is standing inside a ghost, nor a rod that ends in a ball.
    const fine = drawn({ type: "solid", solids: [{ id: "a", box: [4, 4, 2] }, { id: "s", sphere: 1, on: "a" }, { id: "g", cylinder: [3, 5], ghost: true, at: [9, 0, 0] }, { cone: [3, 5], in: "g" }, { cylinder: 0.1, from: "s", to: [0, 0, 6] }] });
    expect(fine.advice).toEqual([]);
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

  it("draws a solid's label beside the picture of three views or a net where the picture leaves room, or says that it could not", () => {
    // A tall solid's picture is as high as its row and narrow: the label has room beside it.
    const post = { id: "b", box: [1, 1, 4], label: "Post", note: "pine" };
    for (const layout of [{ views: "three" }, { net: true }]) {
      const result = drawn({ type: "solid", solids: [post], ...layout }, { maxWidth: 760 });
      expect(result.svg).toContain(">Post</text>");
      expect(result.notes).toEqual([]);
      // With no room for it, it is left out and that is said: never dropped without a word.
      const long = { ...post, label: "A post with a very long name indeed", note: undefined };
      const narrow = drawn({ type: "solid", solids: [long], ...layout }, { maxWidth: 300 });
      expect(narrow.svg).not.toContain(">A post with");
      expect(narrow.advice.join(" ")).toContain('label "A post with a very long name indeed": is not drawn');
    }
  });

  it("never makes the picture of three views or a net smaller for a label, and never cuts the label", () => {
    const live = readFileSync(new URL("../../examples/live3d/9-bracket-views-first.json", import.meta.url), "utf8");
    const bare = JSON.parse(live) as { solids: { label?: string }[] };
    delete bare.solids[0]!.label;
    const cases: { labelled: unknown; plain: unknown }[] = [{ labelled: JSON.parse(live), plain: bare }];
    const block = { extrude: [[0, 0], [6, 0], [6, 1], [1, 1], [1, 4], [0, 4]], height: 3 };
    for (const layout of [{ views: "three" }, { net: true }]) {
      const solid = layout.net === true ? { box: [6, 4, 3] } : block;
      cases.push({ labelled: { type: "solid", solids: [{ ...solid, label: "A long label for it" }], ...layout }, plain: { type: "solid", solids: [solid], ...layout } });
    }
    for (const { labelled, plain } of cases) {
      const withLabel = drawn(labelled, { id: "f", maxWidth: 680 });
      const without = drawn(plain, { id: "f", maxWidth: 680 });
      const written = withLabel.svg.match(/>(L-bracket|A long label for it)<\/text>/) !== null;
      // Either the whole label stands beside a picture of the same size, or it is left out and that is said.
      expect(withLabel.svg).not.toMatch(/>[^<]*…<\/text>/);
      if (written) continue;
      expect(withLabel.svg).toBe(without.svg);
      expect(withLabel.advice.join(" ")).toMatch(/label "(L-bracket|A long label for it)": is not drawn: beside the other drawings/);
      expect(withLabel.mustFix).toEqual([]);
    }
    // The live spec that showed it: its label is in its title, and the picture keeps its corner of the three views.
    const bracket = drawn(JSON.parse(live), { maxWidth: 680 });
    expect(bracket.svg).not.toContain("L-brack");
    expect(bracket.advice).toHaveLength(1);
  });

  it("draws a dimension no flat view shows true on the picture of three views", () => {
    const box = { id: "b", box: [4, 3, 2], label: "Crate", note: "pine" };
    const diagonal = drawn({ type: "solid", views: "three", solids: [box], dims: [{ from: "b.---", to: "b.+++", label: "d" }] });
    expect(diagonal.svg.split(">d</text>")).toHaveLength(2);
  });

  it("numbers the labels of a narrow figure, with a key below, as an illustration does", () => {
    const methane = examples.find((example) => example.name.includes("methane"))!.text;
    const wide = drawn(methane, { maxWidth: 680 });
    const narrow = drawn(methane, { maxWidth: 390 });
    expect(wide.svg).not.toMatch(/<circle[^>]*r="8.5"/);
    // Two labels: each has a number on the picture and one in the key.
    expect(narrow.svg.match(/<circle[^>]*r="8.5"/g)).toHaveLength(4);
    expect(narrow.svg).toContain(">Carbon</text>");
    expect(narrow.mustFix).toEqual([]);
    const stepped = drawn({ ...JSON.parse(methane), steps: [{ show: ["Carbon"] }] }, { maxWidth: 390 });
    expect(stepped.svg).toMatch(/data-k="o\d+~c"/);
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
    // "iso" is what a spec writes with no view in mind: it is turned like no view at all.
    expect(sceneOf({ ...along, view: "iso" }).camera.azimuth).toBe(sceneOf(along).camera.azimuth);
    expect(sceneOf({ ...along, view: "right" }).camera.azimuth).toBe(62);
    expect(sceneOf({ type: "solid", solids: [{ box: [2, 2, 2] }] }).camera.azimuth).toBe(28);
    // Seen along it, an arrow is a stub: that is said when a named view leaves it so.
    const stub = drawn({ type: "solid", view: "front", vectors: [{ to: [3, 0.2, 0.2], label: "v" }, { to: [0, 0, 1] }] });
    expect(stub.advice.join("\n")).toContain('vectors[0] "v": points nearly at the viewer');
  });
});

describe("the 3D specs a live run wrote", () => {
  const LIVE = new URL("../../examples/live3d/", import.meta.url).pathname;
  const live = readdirSync(LIVE)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({ name: file, text: readFileSync(LIVE + file, "utf8") }));
  const textOf = (name: string): string => live.find((spec) => spec.name.startsWith(name))!.text;
  const eyeOf = (scene: Scene3) => cameraAt(scene.camera.azimuth, scene.camera.elevation);

  it("all draw, with nothing that must be fixed", () => {
    expect(live.filter((spec) => spec.name.includes("-first"))).toHaveLength(10);
    for (const spec of live) {
      const result = drawn(spec.text, { maxWidth: 680 });
      expect(result.mustFix, spec.name).toEqual([]);
      expectInert(result.svg);
    }
  });

  it("turns the camera to show a space diagonal at most of its length, though the spec said nothing of the view", () => {
    const scene = sceneOf(textOf("3-space-diagonal"));
    const diagonal = scene.segments.find((segment) => segment.label === "d")!;
    const along = unit(sub(diagonal.to, diagonal.from));
    const shown = Math.sqrt(1 - dot(along, eyeOf(scene).toward) ** 2);
    expect(shown).toBeGreaterThanOrEqual(0.7);
  });

  it("turns the usual view, written out as iso, so that no atom sits on top of another", () => {
    const scene = sceneOf(textOf("6-methane"));
    expect(scene.camera.azimuth).not.toBe(28);
    scene.solids.forEach((solid, index) => {
      if (solid.body.kind !== "ball") return;
      expect(hiddenShare(scene.solids, index, eyeOf(scene), scene.size), solid.id).toBeLessThanOrEqual(0.5);
    });
  });

  it("stops a rod given by points at the surface of the balls its ends are in, and ignores its height with a warning", () => {
    const scene = sceneOf(textOf("6-methane"));
    const rod = scene.solids[0]!;
    if (rod.body.kind !== "round") throw new Error("the first solid is a rod");
    const first = rod.body.rings[0]!.centre;
    const last = rod.body.rings[rod.body.rings.length - 1]!.centre;
    // From just inside the carbon (r 0.55) to just inside the hydrogen (r 0.35) at 2.08 from it.
    expect(norm(first)).toBeGreaterThan(0.5);
    expect(norm(first)).toBeLessThan(0.55);
    expect(norm(sub(last, { x: 1.2, y: 1.2, z: 1.2 }))).toBeGreaterThan(0.3);
    expect(norm(sub(last, { x: 1.2, y: 1.2, z: 1.2 }))).toBeLessThan(0.35);
    const result = drawn(textOf("6-methane"));
    expect(result.warnings.filter((warning) => warning.includes("the height is ignored"))).toHaveLength(4);
  });

  it("takes a layer written at the sphere's own radius as the sphere's shell", () => {
    const result = drawn(textOf("5-earth-first"), { maxWidth: 680 });
    expect(result.warnings).toEqual([]);
    expect(result.mustFix).toEqual([]);
    expect(result.svg).toContain(">Crust</text>");
    const scene = sceneOf(textOf("5-earth-first"));
    const body = scene.solids[0]!.body;
    if (body.kind !== "ball") throw new Error("the Earth is a ball");
    expect(body.layers).toHaveLength(5);
    expect(body.layers[0]).toMatchObject({ r: 6.37, material: "rock", label: "Crust" });
    // What the sphere says of itself comes before a layer at its radius; a layer beyond it is still left out.
    const both = sceneOf({ type: "solid", solids: [{ sphere: 2, material: "blue", label: "Sea", cut: "octant", layers: [{ r: 2, material: "rock", label: "Crust" }, { r: 1 }] }] });
    const shell = both.solids[0]!.body;
    if (shell.kind !== "ball") throw new Error("a ball");
    expect(shell.layers[0]).toMatchObject({ material: "blue", label: "Sea" });
    expect(drawn({ type: "solid", solids: [{ sphere: 2, cut: "octant", layers: [{ r: 3 }] }] }).mustFix.join(" ")).toContain("not inside the sphere");
  });

  it("leaves a gap beside, so a cone does not run into the cube it stands by", () => {
    const scene = sceneOf(textOf("10-cube"));
    const cube = scene.solids[0]!;
    const cone = scene.solids[2]!;
    expect(cone.low.y - cube.high.y).toBeCloseTo(0.3);
  });

  it("notes what the chosen view shows badly: a solid behind another, a label a line runs through", () => {
    const behind = drawn({ type: "solid", view: "front", solids: [{ id: "wall", box: [1, 6, 6], at: [4, 0, 0] }, { sphere: 1, at: [0, 0, 3], label: "Ball" }] });
    expect(behind.advice.join("\n")).toMatch(/solid "Ball": is \d+% hidden behind other solids/);
    expect(behind.mustFix.join("\n")).toContain('label "Ball"');
    const crossed = drawn(textOf("4-cross-product"), { maxWidth: 680 });
    expect(crossed.advice.join("\n")).toContain("a line or an edge of the picture runs through it");
    // A ghost hides nothing, and what stands clear is not noted.
    const clear = drawn({ type: "solid", solids: [{ id: "c", cylinder: [2, 4], ghost: true }, { cone: [2, 4], in: "c" }] });
    expect(clear.advice).toEqual([]);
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
  const methane = examples.find((example) => example.name.includes("methane"))!.text;

  it("answers with where it is seen from and a way to draw it again from anywhere", () => {
    const result = drawn(methane);
    expect(result.view).toEqual(sceneOf(methane).camera);
    const frame = result.frame!;
    const first = frame(0, result.view!.azimuth, result.view!.elevation);
    expect(first).toContain("<svg");
    const turned = frame(0, result.view!.azimuth + 40, result.view!.elevation - 10);
    expect(turned).not.toBe(first);
    expectInert(turned);
    expect(frame(0, result.view!.azimuth, result.view!.elevation)).toBe(first);
  });

  it("keeps every label on its side while the figure is held, and places them afresh when it is let go", () => {
    const earth = examples.find((example) => example.name.includes("earth"))!.text;
    const frame = drawn(earth).frame!;
    // A label in the left column ends at its leader, one in the right column starts at it.
    const sidesOf = (svg: string): string[] => {
      const names = [...svg.matchAll(/<text x="[\d.]+" y="[\d.]+" font-size="13" font-weight="600"( text-anchor="end")? fill="[^"]+">([^<]+)</g)];
      return names.map((match) => `${match[2]}:${match[1] === undefined ? "right" : "left"}`).sort();
    };
    const before = sidesOf(frame(0, 28, 22));
    expect(before.length).toBeGreaterThan(2);
    let hopped = false;
    for (let azimuth = 28; azimuth <= 388; azimuth += 6) {
      expect(sidesOf(frame(0, azimuth, 22, true)), `held at ${azimuth}`).toEqual(before);
      if (sidesOf(drawn(earth).frame!(0, azimuth, 22)).join() !== before.join()) hopped = true;
    }
    // The same sweep without holding does move labels across: holding is what kept them.
    expect(hopped).toBe(true);
  });

  it("does not turn a figure laid out as three views or with a net, and refuses what is not a figure", () => {
    for (const name of ["bracket-views", "pyramid-net"]) {
      const result = drawn(examples.find((example) => example.name.includes(name))!.text);
      expect(result.view).toBeUndefined();
      expect(result.frame!(0, 100, 40)).toBe(result.frame!(0, 28, 22));
    }
    const bar = drawn({ type: "bar", x: ["a"], series: [{ name: "s", values: [1] }] });
    expect(bar.frame).toBeUndefined();
    expect(bar.view).toBeUndefined();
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

describe("steps in a 3D figure", () => {
  const ramp = readFileSync(new URL("../../examples/motion/8-block-on-a-ramp.json", import.meta.url), "utf8");
  const SCENE = 4;
  const CAMERA = 5;

  it("shows, hides, dims and runs what a step names, by ids the engine made", () => {
    const result = drawn(ramp);
    const timeline = result.timeline!;
    expect(timeline.steps).toHaveLength(6);
    expect(result.warnings).toEqual([]);
    expect(result.mustFix).toEqual([]);
    expect(timeline.init.map(([key]) => key)).toEqual(expect.arrayContaining(["a0", "v0", "v1", "v2", "v0~t"]));
    // Gravity is drawn in along its line, then something runs down it.
    const kinds = timeline.steps[1]!.a.map((action) => `${action[0]}:${action[1]}`);
    expect(kinds).toEqual(expect.arrayContaining(["2:v0~m", "3:v0~b"]));
    // Focus on friction and the block leaves the ramp dimmed, shadow and all.
    const dimmed = timeline.steps[3]!.a.filter((action) => action[0] === 0 && action[4] === 0.26).map((action) => action[1]);
    expect(dimmed).toEqual(expect.arrayContaining(["o0", "o0~s", "v0", "v1"]));
    expect(dimmed).not.toContain("o1");
    expect(JSON.stringify(timeline)).not.toContain("blk");
  });

  it("turns the camera and moves a solid as actions the player redraws for", () => {
    const timeline = drawn(ramp).timeline!;
    const front = timeline.steps[4]!.a.find((action) => action[0] === CAMERA)!;
    expect(front.slice(4)).toEqual([0, 0]);
    const last = timeline.steps[5]!.a;
    expect(last.some((action) => action[0] === SCENE)).toBe(true);
    expect(last.find((action) => action[0] === CAMERA)!.slice(4)).toEqual([sceneOf(ramp).camera.azimuth, sceneOf(ramp).camera.elevation]);
  });

  it("draws a still of any step: the block where it has slid to, its vectors with it", () => {
    const tailOf = (svg: string): string => /<g data-k="v0"[^>]*>.*?<path d="(M[\d.]+ [\d.]+)L/.exec(svg)?.[1] ?? "";
    const before = drawn(ramp, { step: 4 }).svg;
    const after = drawn(ramp, { step: 6 }).svg;
    expect(tailOf(before)).not.toBe("");
    expect(tailOf(after)).not.toBe(tailOf(before));
    expect(after).toMatch(/<g data-k="v2" display="none">/);
    expectInert(after);
    // A step's view is the camera of its still.
    expect(drawn(ramp, { step: 5 }).svg).not.toBe(drawn(ramp, { step: 4 }).svg);
  });

  it("draws any moment between two steps for the player, at one scale throughout", () => {
    const result = drawn(ramp);
    const frame = result.frame!;
    const sizeOf = (svg: string): string => /viewBox="([^"]+)"/.exec(svg)?.[1] ?? "";
    const frames = [5, 5.25, 5.5, 5.75, 6].map((played) => frame(played, 28, 22));
    expect(new Set(frames).size).toBe(5);
    expect(new Set(frames.map(sizeOf)).size).toBe(1);
    for (const one of frames) expectInert(one);
    expect(frame(Number.NaN, 28, 22)).toContain("<svg");
  });

  it("carries what stands on a moved solid, and what is marked on it", () => {
    const spec = {
      type: "solid",
      solids: [{ id: "cart", box: [4, 2, 1] }, { id: "load", box: [1, 1, 1], on: "cart" }],
      points: [{ id: "p", at: "load.top", label: "P" }],
      steps: [{ caption: "The cart rolls", move: { cart: [0, 5, 0] } }, { caption: "and grows", grow: { cart: 2 }, turn: { cart: 90 } }],
    };
    const result = drawn(spec);
    expect(result.warnings).toEqual([]);
    const pointAt = (svg: string): string => /<g data-k="d0"[^>]*><circle cx="([\d.]+)" cy="([\d.]+)"/.exec(svg)?.slice(1).join(",") ?? "";
    const loadAt = (svg: string): string => /<g data-k="o1"[^>]*>.*?<path d="(M[\d.]+ [\d.]+)/.exec(svg)?.[1] ?? "";
    const stills = [0, 1, 2].map((step) => drawn(spec, { step }).svg);
    expect(new Set(stills.map(pointAt)).size).toBe(3);
    expect(new Set(stills.map(loadAt)).size).toBe(3);
  });

  it("says what a step cannot do in 3D, and plays the rest", () => {
    const result = drawn({
      type: "solid",
      views: "three",
      solids: [{ id: "a", box: [1, 1, 1] }],
      steps: [{ caption: "x", view: "top", run: ["a"], set: { a: "steel" }, show: ["nobody"] }, { caption: "y", view: "sideways", focus: ["a"] }],
    });
    expect(result.warnings.join(" ")).toContain("three views or a net is not turned");
    expect(result.warnings.join(" ")).toContain("only a vector can be run along");
    expect(result.warnings.join(" ")).toContain("only a part of a figure can change material");
    expect(result.timeline!.steps).toHaveLength(2);
  });

  it("reveals a scene asked only to animate, solids first", () => {
    const result = drawn({ ...JSON.parse(examples[0]!.text), animate: true });
    expect(result.timeline!.steps.length).toBeGreaterThan(0);
    expect(result.timeline!.init.some(([key]) => key === "o0")).toBe(true);
  });
});
