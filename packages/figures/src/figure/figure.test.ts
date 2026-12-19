import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { spreadColumn } from "./callouts.ts";
import { LIMITS, parseFigure, renderFigure } from "./index.ts";
import type { RenderResult } from "./index.ts";
import { parsePathData } from "./pathdata.ts";

const examplesDir = join(import.meta.dirname, "examples");
const examples = readdirSync(examplesDir)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => ({ name: file, spec: readFileSync(join(examplesDir, file), "utf8") }));

type Drawn = Extract<RenderResult, { ok: true }>;

function drawn(input: unknown, options: Parameters<typeof renderFigure>[1] = {}): Drawn {
  const result = renderFigure(input, options);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result;
}

function errorsOf(input: unknown): string[] {
  const result = parseFigure(input);
  return result.ok ? [] : result.errors;
}

const circle = (extra: object = {}) => ({ ellipse: [50, 30, 10], material: "rock", ...extra });

describe("reading a spec", () => {
  it("reads every example", () => {
    expect(examples.length).toBeGreaterThanOrEqual(10);
    for (const example of examples) expect(errorsOf(example.spec), example.name).toEqual([]);
  });

  it("keeps the examples within the size a model is asked to write", () => {
    for (const example of examples) expect(example.spec.length, example.name).toBeLessThan(2600);
  });

  it("refuses what is not a figure", () => {
    expect(errorsOf("not json")).toEqual(["spec: is not valid JSON"]);
    expect(errorsOf("[]")).toEqual(["spec: must be a JSON object"]);
    expect(errorsOf({})).toEqual(["spec: has no parts to draw"]);
    expect(errorsOf("x".repeat(LIMITS.specChars + 1))[0]).toContain("limit");
  });

  it("refuses numbers that are not finite or are out of range", () => {
    expect(errorsOf({ parts: [{ ellipse: [Number.NaN, 0, 5] }] })[0]).toContain("must be a number");
    expect(errorsOf({ parts: [{ ellipse: [Infinity, 0, 5] }] })[0]).toContain("must be a number");
    expect(errorsOf({ parts: [{ ellipse: [1e9, 0, 5] }] })[0]).toContain("between");
    expect(errorsOf({ parts: [{ ellipse: ["50", 0, 5] }] })[0]).toContain("must be a number");
    expect(errorsOf({ parts: [{ ellipse: [50, 30, -4] }] })[0]).toContain("greater than 0");
    expect(errorsOf('{"parts":[{"blob":[[0,0],[1e999,5],[5,5]]}]}')[0]).toContain("must be a number");
  });

  it("refuses names outside the closed lists and unknown keys", () => {
    expect(errorsOf({ parts: [circle({ material: "url(#x)" })] })[0]).toContain("must be one of");
    expect(errorsOf({ parts: [circle({ texture: "<pattern>" })] })[0]).toContain("must be one of");
    expect(errorsOf({ parts: [circle({ shade: "javascript:" })] })[0]).toContain("must be one of");
    expect(errorsOf({ parts: [circle({ style: "fill:red" })] })[0]).toContain("unknown key");
    expect(errorsOf({ parts: [circle()], flows: [{ path: [[0, 0], [9, 9]], color: "#f00" }] })[0]).toContain("must be one of");
    expect(errorsOf({ parts: [circle()], onload: "alert(1)" })[0]).toContain("unknown key");
    expect(errorsOf({ parts: [circle({ id: "a b<" })] })[0]).toContain("id");
  });

  it("holds every count to its limit", () => {
    const many = (count: number) => Array.from({ length: count }, () => circle());
    expect(errorsOf({ parts: many(LIMITS.parts + 1) })[0]).toContain("limit");
    const points = Array.from({ length: 5000 }, (_, i) => [i % 100, i % 50]);
    expect(errorsOf({ parts: [{ blob: points }] })[0]).toContain("points");
    expect(errorsOf({ parts: [circle({ repeat: { along: [[0, 0], [9, 9]], count: 100000 } })] })[0]).toContain("between");
    const repeats = Array.from({ length: 8 }, () => circle({ repeat: { along: [[0, 0], [9, 9]], count: 60 } }));
    expect(errorsOf({ parts: repeats }).join()).toContain("copies");
    expect(errorsOf({ parts: [{ tree: [50, 50], depth: 40 }] })[0]).toContain("between");
    expect(errorsOf({ parts: [circle()], panels: Array.from({ length: 30 }, () => ({})) })[0]).toContain("limit");
    expect(errorsOf({ parts: Array.from({ length: 79 }, () => ({ tre: 1 })) }).length).toBe(LIMITS.errors);
  });

  it("refuses clip and fuse loops and dangling references", () => {
    const loop = { parts: [circle({ id: "a", in: "b" }), circle({ id: "b", in: "a" })] };
    expect(errorsOf(loop).join()).toContain("comes back to itself");
    expect(errorsOf({ parts: [circle({ id: "a", in: "a" })] })[0]).toContain("itself");
    expect(errorsOf({ parts: [circle({ in: "nowhere" })] })[0]).toContain("no part has the id");
    const fused = { parts: [circle({ id: "a", fuse: "b" }), circle({ id: "b", fuse: "a" })] };
    expect(errorsOf(fused).join()).toContain("not itself fused");
    const ids = ["a", "b", "c", "d", "e", "f"];
    const deep = { parts: ids.map((id, i) => circle({ id, in: ids[i + 1] })) };
    deep.parts[5] = circle({ id: "f" });
    expect(errorsOf(deep).join()).toContain("nested more than");
  });

  it("cuts long text and drops characters that hide or reorder it", () => {
    const result = parseFigure({ parts: [circle({ label: `a‮b\u0000c ${"x".repeat(500)}` })] });
    if (!result.ok) throw new Error("should parse");
    const label = result.figure.scenes[0]!.parts[0]!.label!;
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
    const svg = drawn({ parts: [{ path: "M10,10 L30,10 L30,30 Z", material: "rock" }] }).svg;
    expect(svg).not.toContain("M10,10");
  });
});

describe("drawing", () => {
  it("is the same every time", () => {
    for (const example of examples) {
      expect(drawn(example.spec).svg, example.name).toBe(drawn(example.spec).svg);
      expect(drawn(example.spec, { theme: "dark" }).svg).not.toBe(drawn(example.spec).svg);
    }
  });

  it("escapes text wherever it lands", () => {
    const hostile = '</text><script>alert(1)</script><img src=x onerror="y">&';
    const spec = {
      title: hostile,
      caption: hostile,
      parts: [circle({ label: hostile, note: hostile })],
      flows: [{ path: [[10, 10], [40, 40]], label: hostile, note: hostile }],
      panels: [{ title: hostile, note: hostile }],
    };
    for (const width of [820, 390]) {
      const svg = drawn(spec, { width }).svg;
      expect(svg).not.toMatch(/<script|<img|onerror="/);
      expect(svg).toContain("&lt;script&gt;");
      const tags = new Set((svg.match(/<[a-zA-Z]+/g) ?? []).map((tag) => tag.slice(1)));
      for (const tag of tags) {
        expect(["svg", "defs", "g", "path", "use", "rect", "circle", "ellipse", "text", "clipPath", "mask", "pattern", "linearGradient", "radialGradient", "stop"]).toContain(tag);
      }
    }
  });

  it("makes its own ids and refuses a hostile prefix", () => {
    const svg = drawn({ parts: [circle({ id: "evil" })] }, { idPrefix: '"><script>' }).svg;
    expect(svg).not.toContain("script");
    expect(svg).not.toContain("evil");
    expect(drawn({ parts: [circle()] }, { idPrefix: "fig7" }).svg).toContain('id="fig7-1"');
  });

  it("writes shared paint once, and only what is used", () => {
    const plain = drawn({ parts: [circle({ material: "red" }), circle({ material: "red" }), circle({ material: "red" })] }).svg;
    expect(plain.match(/<radialGradient/g)?.length).toBe(1);
    expect(plain).not.toContain("<pattern");
    expect(plain).not.toContain("<filter");
    expect(drawn({ parts: [circle({ material: "rock" })] }).svg.match(/<pattern/g)?.length).toBe(1);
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

function checkLabels(result: Drawn, name: string): void {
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
    const points = Array.from({ length: LIMITS.points }, (_, i) => {
      const angle = (i / LIMITS.points) * Math.PI * 2;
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
