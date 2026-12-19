import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIMITS, parseSpec, renderFigure } from "../index.ts";
import { Report } from "../report.ts";
import { readSpec } from "../spec.ts";
import { themeOf } from "../theme.ts";
import { spreadColumn } from "./callouts.ts";
import { parsePathData } from "./pathdata.ts";
import { type Illustration, renderIllustration } from "./render.ts";

const examplesDir = join(import.meta.dirname, "../../examples");
const examples = readdirSync(examplesDir)
  .filter((file) => file.startsWith("figure-") && file.endsWith(".json"))
  .sort()
  .map((file) => ({ name: file, spec: readFileSync(join(examplesDir, file), "utf8") }));

/** A spec written as an object in a test is an illustration unless it says otherwise. */
function asFigure(input: unknown): unknown {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  return { type: "figure", ...input };
}

type DrawOptions = { theme?: "light" | "dark"; width?: number };

/** Draws an illustration through its own renderer, which also says where every label ended up. */
function drawn(input: unknown, options: DrawOptions = {}): Illustration {
  const report = new Report();
  const spec = readSpec(asFigure(input), report);
  if (spec === undefined || spec.type !== "figure") throw new Error(report.errors.join("; "));
  return renderIllustration(spec, themeOf(options.theme ?? "light"), "t", options.width ?? 820, report);
}

function svgOf(input: unknown, options: Parameters<typeof renderFigure>[1] = {}): string {
  const result = renderFigure(asFigure(input), options);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.svg;
}

function errorsOf(input: unknown): string[] {
  return parseSpec(asFigure(input)).errors;
}

function warningsOf(input: unknown): string[] {
  return parseSpec(asFigure(input)).warnings;
}

const circle = (extra: object = {}) => ({ ellipse: [50, 30, 10], material: "rock", ...extra });

describe("reading an illustration", () => {
  it("reads every example without a warning", () => {
    expect(examples.length).toBeGreaterThanOrEqual(10);
    for (const example of examples) {
      expect(errorsOf(example.spec), example.name).toEqual([]);
      expect(warningsOf(example.spec), example.name).toEqual([]);
    }
  });

  it("keeps the examples within the size a model is asked to write", () => {
    for (const example of examples) expect(example.spec.length, example.name).toBeLessThan(2600);
  });

  it("refuses what is not a figure", () => {
    expect(errorsOf("not json")).toEqual(["spec: is not valid JSON at line 1 column 1: expected a value but found «not json»"]);
    expect(errorsOf("[]")).toEqual(['spec: must be a JSON object with a "type"']);
    expect(errorsOf({})[0]).toContain("nothing to draw");
    expect(errorsOf("x".repeat(LIMITS.input + 1))[0]).toContain("limit");
  });

  it("leaves out a part whose numbers are not finite or are out of range, and says which", () => {
    const bad = [
      [{ ellipse: [Number.NaN, 0, 5] }, "must be a number"],
      [{ ellipse: [Infinity, 0, 5] }, "must be a number"],
      [{ ellipse: [1e9, 0, 5] }, "between"],
      [{ ellipse: ["50", 0, 5] }, "must be a number"],
      [{ ellipse: [50, 30, -4] }, "greater than 0"],
    ] as const;
    for (const [part, message] of bad) {
      const parsed = parseSpec({ type: "figure", parts: [circle(), part] });
      expect(parsed.errors).toEqual([]);
      expect(parsed.warnings[0]).toContain(message);
      expect(parsed.warnings[1]).toBe("parts[1]: left out: its shape could not be read");
      if (parsed.spec?.type === "figure") expect(parsed.spec.scenes[0]!.parts).toHaveLength(1);
    }
    expect(warningsOf('{"type":"figure","parts":[{"blob":[[0,0],[1e999,5],[5,5]]}]}')[0]).toContain("must be a number");
    // With nothing left to draw the spec is refused, and the warnings say why.
    const empty = parseSpec({ type: "figure", parts: [{ ellipse: [Number.NaN, 0, 5] }] });
    expect(empty.errors[0]).toContain("nothing to draw");
    expect(empty.warnings.length).toBe(2);
  });

  it("replaces names outside the closed lists and ignores unknown keys, with a warning each", () => {
    expect(warningsOf({ parts: [circle({ material: "url(#x)" })] })[0]).toContain('is not one of: rock');
    expect(warningsOf({ parts: [circle({ material: "url(#x)" })] })[0]).toContain('"grey" used');
    expect(warningsOf({ parts: [circle({ texture: "<pattern>" })] })[0]).toContain("is not one of");
    expect(warningsOf({ parts: [circle({ shade: "javascript:" })] })[0]).toContain("is not one of");
    expect(warningsOf({ parts: [circle({ style: "fill:red" })] })[0]).toContain('unknown key "style" ignored');
    expect(warningsOf({ parts: [circle()], flows: [{ path: [[0, 0], [9, 9]], color: "#f00" }] })[0]).toContain('"dark" used');
    expect(warningsOf({ parts: [circle()], onload: "alert(1)" })[0]).toContain('unknown key "onload" ignored');
    // None of it reaches the picture.
    const svg = svgOf({ parts: [circle({ material: "url(#x)", texture: "<pattern>", style: "fill:red", id: "a b<" })], onload: "alert(1)" });
    expect(svg).not.toMatch(/url\(#x\)|fill:red|alert|a b</);
  });

  it("reads the other words a spec may use for a material, a colour or a shape", () => {
    expect(warningsOf({ parts: [{ circle: [50, 30, 10], material: "Stone" }], flows: [{ path: [[0, 0], [9, 9]], colour: "gray" }] })).toEqual([]);
  });

  it("holds every count to its limit", () => {
    const many = (count: number) => Array.from({ length: count }, () => circle());
    expect(errorsOf({ parts: many(LIMITS.parts + 1) })[0]).toContain("limit");
    expect(errorsOf({ parts: [circle()], panels: Array.from({ length: 30 }, () => ({})) })[0]).toContain("limit");
    const points = Array.from({ length: 5000 }, (_, i) => [i % 100, i % 50]);
    expect(warningsOf({ parts: [circle(), { blob: points }] })[0]).toContain("points");
    expect(warningsOf({ parts: [circle({ repeat: { along: [[0, 0], [9, 9]], count: 100000 } })] })[0]).toContain("between");
    const repeats = Array.from({ length: 8 }, () => circle({ repeat: { along: [[0, 0], [9, 9]], count: 60 } }));
    expect(warningsOf({ parts: repeats }).join()).toContain("copies");
    expect(warningsOf({ parts: [circle(), { tree: [50, 50], depth: 40 }] })[0]).toContain("between");
    // A spec that is wrong many times over says so a bounded number of times.
    const parsed = parseSpec({ type: "figure", parts: Array.from({ length: 79 }, () => ({ tre: 1 })) });
    expect(parsed.warnings.length).toBe(LIMITS.warnings);
  });

  it("drops clip and fuse loops and dangling references, leaving a figure that draws", () => {
    const loop = { parts: [circle({ id: "a", in: "b" }), circle({ id: "b", in: "a" })] };
    expect(warningsOf(loop).join()).toContain("comes back to itself");
    expect(warningsOf({ parts: [circle({ id: "a", in: "a" })] })[0]).toContain("itself");
    expect(warningsOf({ parts: [circle({ in: "nowhere" })] })[0]).toContain("no part has the id");
    const fused = { parts: [circle({ id: "a", fuse: "b" }), circle({ id: "b", fuse: "a" })] };
    expect(warningsOf(fused).join()).toContain("not itself fused");
    const ids = ["a", "b", "c", "d", "e", "f"];
    const deep = { parts: ids.map((id, i) => circle({ id, in: ids[i + 1] })) };
    deep.parts[5] = circle({ id: "f" });
    expect(warningsOf(deep).join()).toContain("nested more than");
    for (const spec of [loop, fused, deep]) expect(svgOf(spec)).not.toMatch(/NaN|undefined/);
  });

  it("cuts long text and drops characters that hide or reorder it", () => {
    const parsed = parseSpec({ type: "figure", parts: [circle({ label: `a‮b\u0000c ${"x".repeat(500)}` })] });
    if (parsed.spec?.type !== "figure") throw new Error("should parse");
    const label = parsed.spec.scenes[0]!.parts[0]!.label!;
    expect(Array.from(label).length).toBeLessThanOrEqual(LIMITS.label);
    expect(label).not.toMatch(/[\u0000-\u001f‮]/);
  });
});

describe("path data", () => {
  it("reads the supported commands, absolute and relative", () => {
    const result = parsePathData("M10 10 L30 10 l0 20 H20 v-5 C15 25 12 20 10 15 q-2 -3 0 -5 Z");
    expect(result.ok).toBe(true);
  });

  it("refuses everything else", () => {
    for (const bad of ["M0 0 A5 5 0 0 1 9 9 Z", "M0 0 L1e99 5 L5 5", "M0 0 L900 5 L5 5 Z", "L5 5 L6 6", 'M0 0"/><script>', "M0 0 L5", "M0 0"]) {
      expect(parsePathData(bad).ok, bad).toBe(false);
    }
    expect(parsePathData(`M0 0 ${"L1 1 ".repeat(400)}`).ok).toBe(false);
  });

  it("draws a path from its numbers, never from its text", () => {
    const svg = svgOf({ parts: [{ path: "M10,10 L30,10 L30,30 Z", material: "rock" }] });
    expect(svg).not.toContain("M10,10");
  });
});

describe("drawing", () => {
  it("is the same every time", () => {
    for (const example of examples) {
      expect(svgOf(example.spec), example.name).toBe(svgOf(example.spec));
      expect(svgOf(example.spec, { theme: "dark" })).not.toBe(svgOf(example.spec));
    }
  });

  it("escapes text wherever it lands", () => {
    const hostile = '</text><script>alert(1)</script><img src=x onerror="y">&';
    const spec = {
      title: hostile,
      subtitle: hostile,
      caption: hostile,
      parts: [circle({ label: hostile, note: hostile })],
      flows: [{ path: [[10, 10], [40, 40]], label: hostile, note: hostile }],
      panels: [{ title: hostile, note: hostile }],
    };
    for (const maxWidth of [820, 390]) {
      const svg = svgOf(spec, { maxWidth });
      expect(svg).not.toMatch(/<script|<img|onerror="/);
      expect(svg).toContain("&lt;script&gt;");
      const tags = new Set((svg.match(/<[a-zA-Z]+/g) ?? []).map((tag) => tag.slice(1)));
      for (const tag of tags) {
        expect(["svg", "defs", "g", "path", "use", "rect", "circle", "ellipse", "text", "clipPath", "mask", "pattern", "linearGradient", "radialGradient", "stop"]).toContain(tag);
      }
    }
  });

  it("makes its own ids and refuses a hostile prefix", () => {
    const svg = svgOf({ parts: [circle({ id: "evil" })] }, { id: '"><script>' });
    expect(svg).not.toContain("script");
    expect(svg).not.toContain("evil");
    expect(svgOf({ parts: [circle()] }, { id: "fig7" })).toContain('id="fig7-1"');
  });

  it("writes shared paint once, and only what is used", () => {
    const plain = svgOf({ parts: [circle({ material: "red" }), circle({ material: "red" }), circle({ material: "red" })] });
    expect(plain.match(/<radialGradient/g)?.length).toBe(1);
    expect(plain).not.toContain("<pattern");
    expect(plain).not.toContain("<filter");
    expect(svgOf({ parts: [circle({ material: "rock" })] }).match(/<pattern/g)?.length).toBe(1);
  });

  it("frames the drawing to what is drawn, whatever the coordinates", () => {
    const far = drawn({ parts: [{ ellipse: [-40, 140, 8], material: "rock", label: "Far" }] });
    expect(far.labels).toHaveLength(1);
    expect(far.height).toBeLessThan(700);
  });
});

function overlap(a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function checkLabels(result: Illustration, name: string): void {
  result.labels.forEach((label, i) => {
    expect(label.box.x, `${name}: ${label.text}`).toBeGreaterThanOrEqual(0);
    expect(label.box.y, `${name}: ${label.text}`).toBeGreaterThanOrEqual(0);
    expect(label.box.x + label.box.w, `${name}: ${label.text}`).toBeLessThanOrEqual(result.width);
    expect(label.box.y + label.box.h, `${name}: ${label.text}`).toBeLessThanOrEqual(result.height);
    for (const other of result.labels.slice(i + 1)) {
      expect(overlap(label.box, other.box), `${name}: ${label.text} / ${other.text}`).toBe(false);
    }
  });
  for (const marker of result.markers) {
    expect(marker.x).toBeGreaterThanOrEqual(0);
    expect(marker.x + marker.w).toBeLessThanOrEqual(result.width);
    expect(marker.y + marker.h).toBeLessThanOrEqual(result.height);
  }
}

describe("labels", () => {
  it("never overlap and never leave the picture, at any width or theme", () => {
    for (const example of examples) {
      for (const width of [300, 390, 560, 820, 1200]) checkLabels(drawn(example.spec, { width }), `${example.name}@${width}`);
      checkLabels(drawn(example.spec, { theme: "dark" }), example.name);
    }
  });

  it("stay apart when many point at one small place", () => {
    const parts = Array.from({ length: 40 }, (_, i) => ({
      ellipse: [50 + (i % 5), 30 + (i % 4), 1],
      material: "red",
      label: `Part number ${i} with a long name to wrap`,
      note: "and a note that runs on for quite a while so that it must wrap over lines",
    }));
    for (const labels of ["both", "left", "right"]) {
      for (const width of [320, 820]) checkLabels(drawn({ labels, parts }, { width }), `crowd ${labels}@${width}`);
    }
  });

  it("spreads a column without overlap, inside its bounds", () => {
    const tops = spreadColumn([50, 50, 50, 52, 300], [20, 20, 30, 20, 20], 0, 320);
    for (let i = 1; i < tops.length; i++) expect(tops[i]!).toBeGreaterThanOrEqual(tops[i - 1]! + [20, 20, 30, 20][i - 1]!);
    expect(tops[0]).toBeGreaterThanOrEqual(0);
    expect(tops[4]! + 20).toBeLessThanOrEqual(320);
  });
});

describe("bounded work", () => {
  it("draws the largest spec it accepts quickly and to a bounded size", () => {
    const points = Array.from({ length: LIMITS.outlinePoints }, (_, i) => {
      const angle = (i / LIMITS.outlinePoints) * Math.PI * 2;
      return [50 + Math.cos(angle) * (30 + (i % 2) * 15), 50 + Math.sin(angle) * (30 + (i % 2) * 15)];
    });
    const parts: object[] = [{ id: "big", blob: points, material: "rock", label: "Big" }];
    for (let i = 0; i < 4; i++) parts.push({ ellipse: [0, 0, 1], material: "red", repeat: { inside: "big", count: 60, turn: true }, label: `Scatter ${i}` });
    for (let i = 0; i < 20; i++) parts.push({ tree: [50, 50], angle: i * 18, length: 30, depth: LIMITS.treeDepth, material: "leaf", label: `Tree ${i}` });
    while (parts.length < LIMITS.parts) parts.push({ blob: points, material: "water", in: "big", label: `Blob ${parts.length}`, note: "n".repeat(LIMITS.note) });
    const flows = Array.from({ length: LIMITS.flows }, (_, i) => ({ path: points.slice(0, 40 + i), color: ["red", "blue"], label: `Flow ${i}` }));
    const panels = Array.from({ length: LIMITS.panels }, () => ({ title: "t" }));
    const spec = { title: "t".repeat(500), caption: "c".repeat(5000), parts, flows, panels };

    drawn(spec);
    const start = performance.now();
    const result = drawn(spec);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(1500);
    expect(result.svg.length).toBeLessThan(6_000_000);
    checkLabels(result, "largest");
  });

  it("draws a typical figure in a few milliseconds", () => {
    const spec = examples.find((example) => example.name.includes("water-cycle"))!.spec;
    for (let i = 0; i < 30; i++) drawn(spec);
    const start = performance.now();
    for (let i = 0; i < 20; i++) drawn(spec);
    expect((performance.now() - start) / 20).toBeLessThan(25);
  });
});
