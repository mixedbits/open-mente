import { describe, expect, it } from "vitest";
import { drawsMade, figuresFor, FIGURES_MAX, phoneFigures, StillCache } from "./figures.ts";

const fence = (n: number) => "```geometry\n" + `A = (0, 0)\nB = (${n}, 0)\nC = (0, 3)\npolygon A B C\nside A B: ${n} cm` + "\n```";

describe("a question's figures for the phone (GM2)", () => {
  it("sends at most three, each block once", () => {
    const prompt = [1, 2, 2, 3, 4, 5].map(fence).join("\n\nand\n\n");
    const figures = phoneFigures(prompt);
    expect(figures).toHaveLength(FIGURES_MAX);
    expect(figures.map((f) => f.svg.includes("3 cm"))).toEqual([false, false, true]);
  });

  it("keeps them drawn for the same prompt, so asking again doesn't draw them again", () => {
    const prompt = `Find the area.\n\n${fence(7)}`;
    phoneFigures(prompt);
    const drawn = drawsMade();
    expect(phoneFigures(prompt)).toEqual(phoneFigures(prompt));
    // Kept by the block drawn, not the prompt: another prompt with the same figure draws nothing either.
    phoneFigures(`${prompt}\n`);
    expect(drawsMade()).toBe(drawn);
  });
});

describe("a question's figure blocks for the phone (FE4)", () => {
  const spec = JSON.stringify({ type: "flow", title: "Order flow", nodes: [{ id: "a", label: "Placed" }, { id: "b", label: "Paid" }], edges: [{ from: "a", to: "b" }] });

  it("sends each as a light still, marked as a figure", () => {
    const [figure] = phoneFigures("What comes next?\n\n```figure\n" + spec + "\n```");
    expect(figure).toMatchObject({ block: spec, figure: true, alt: "Order flow" });
    expect(figure!.svg).toMatch(/^<svg /);
    expect(figure!.svg).toContain("Placed");
    expect(figure!.width).toBeLessThanOrEqual(480);
  });

  it("leaves out one the engine refuses, which the phone shows as couldn't be drawn", () => {
    expect(phoneFigures("```figure\n<svg onload=alert(1)></svg>\n```")).toEqual([]);
  });
});

describe("a question's figures, at the limits (FE4)", () => {
  const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const t = (v: number) => Math.round(v * 10) / 10;
  const heavy = (n: number) => JSON.stringify({ type: "solid", hidden: true, views: "three", solids: R(40, (i) => ({ id: `s${i}`, revolve: R(32, (k) => [t(1 + Math.sin(k + i + n)), t(k / 8)]), at: [t(i * 0.1), 0, 0] })) });
  const stepped = JSON.stringify({ type: "flow", title: "Two steps", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }], steps: [{ caption: "one", show: ["a"] }, { caption: "two", show: ["b"] }] });

  it("sends no still too large for the phone: it says so there instead", () => {
    const figures = phoneFigures(R(3, (i) => "```figure\n" + heavy(i) + "\n```").join("\n\n"));
    expect(figures).toEqual([]);
  });

  it("sends a still without the steps' timeline", () => {
    const [figure] = phoneFigures("```figure\n" + stepped + "\n```");
    expect(figure!.svg).not.toContain("data-timeline");
  });

  it("names each still, and leaves out the picture of one the phone already has", () => {
    const prompt = "```figure\n" + stepped + "\n```";
    const [first] = figuresFor(prompt, new Set());
    expect(first).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{16}$/), figure: true });
    const [again] = figuresFor(prompt, new Set([(first as { id: string }).id]));
    expect(again).toEqual({ id: (first as { id: string }).id, kept: true });
  });
});

describe("the phone's drawn stills, kept (FE4)", () => {
  const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const t = (v: number) => Math.round(v * 10) / 10;
  // A 3D figure of six solids turned from profiles: over a megabyte of SVG, too large for the phone.
  const large = (n: number) => JSON.stringify({ type: "solid", hidden: true, views: "three", solids: R(6, (i) => ({ id: `s${i}`, revolve: R(32, (k) => [t(1 + Math.sin(k + i + n)), t(k / 8)]), at: [t(i * 0.1), 0, 0] })) });
  const small = (n: number) => JSON.stringify({ type: "solid", title: `Cylinder ${n}`, solids: [{ id: "c", cylinder: [2, 3 + n / 10], material: "blue" }] });

  it("draws nothing again after the first poll, for sixty questions with a large 3D figure each, or one that fits", () => {
    const prompts = R(60, (q) => `Practice ${q}\n\n\`\`\`figure\n${q % 2 ? large(q) : small(q)}\n\`\`\``) as string[];
    const before = drawsMade();
    for (const prompt of prompts) figuresFor(prompt, new Set());
    expect(drawsMade() - before).toBe(60);
    for (let poll = 0; poll < 2; poll++) {
      const started = performance.now();
      const sent = prompts.map((prompt) => figuresFor(prompt, new Set()));
      expect(drawsMade() - before).toBe(60);
      expect(performance.now() - started).toBeLessThan(300);
      expect(sent.filter((figures) => figures.length === 1)).toHaveLength(30);
    }
  });

  it("keeps the most recently asked for: one asked again isn't let go first", () => {
    const cache = new StillCache(3, 1_000_000);
    cache.set("a", null);
    cache.set("b", null);
    cache.set("c", null);
    expect(cache.has("a")).toBe(true);
    cache.get("a");
    cache.set("d", null);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
  });

  it("keeps no more SVG than its bound, letting the least recent go", () => {
    const cache = new StillCache(100, 25);
    const drawn = (n: number) => ({ block: "b", svg: "x".repeat(n), width: 1, height: 1, alt: "", id: "i" });
    cache.set("a", drawn(10));
    cache.set("b", drawn(10));
    cache.set("c", drawn(10));
    expect(cache.has("a")).toBe(false);
    expect(cache.has("c")).toBe(true);
  });
});
