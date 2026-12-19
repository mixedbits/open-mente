import { describe, expect, it } from "vitest";
import { checkSpec, LIMITS, normalise, parseSpec, renderFigure, type RenderResult } from "./index.ts";
import { cleanText } from "./text.ts";

/**
 * What an attack review found, each as a test: inputs that threw, text that reached the picture malformed, ids
 * that two drawings of one spec shared, a version that slipped past its check.
 */

type Bag = Record<string, unknown>;
type Drawn = Extract<RenderResult, { ok: true }>;
const FLOW = { type: "flow", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] };

function draw(spec: unknown, options?: Parameters<typeof renderFigure>[1]): Drawn {
  const result = renderFigure(spec, options);
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

function wellFormed(text: string): boolean {
  try {
    encodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
}

describe("a figure with steps and a caption that looks like a replacement pattern", () => {
  it("carries its timeline whole: `$&`, `$'` and their like are text", () => {
    for (const caption of ["$& and $' and $` and $$ and $1 and $<x>", "<svg $&", "'$'"]) {
      const result = draw({ ...FLOW, steps: [{ caption, show: ["a"] }] });
      const attribute = /<svg data-timeline='([^']*)'/.exec(result.svg);
      expect(attribute, caption).not.toBeNull();
      const read = JSON.parse(attribute![1]!.replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")) as { steps: { c: string }[] };
      expect(read.steps[0]!.c).toBe(caption);
      expect(result.svg.match(/<svg /g)).toHaveLength(1);
      expect(result.svg.endsWith("</svg>")).toBe(true);
    }
  });
});

describe("text that is not well formed", () => {
  it("never reaches the picture with half a character in it", () => {
    for (const text of ["lone \ud800 high", "lone \udc00 low", "\udbff", "ok 😀 pair", "\ud800𐀀"]) {
      const result = draw({ type: "flow", title: text, nodes: [{ id: "a", label: text, note: text }], steps: [{ caption: text, show: ["a"] }] });
      expect(wellFormed(result.svg), JSON.stringify(text)).toBe(true);
      expect(wellFormed(JSON.stringify(result.timeline))).toBe(true);
      expect(wellFormed(result.notes.join(""))).toBe(true);
    }
    expect(draw({ type: "flow", nodes: [{ id: "a", label: "ok 😀 pair" }] }).svg).toContain("😀");
    const refused = renderFigure({ type: "flow", nodes: [{ id: "a", "bad\ud800key": 1, kind: "x\udc00" }] });
    expect(wellFormed(JSON.stringify(refused))).toBe(true);
  });

  it("is cleaned of every character that cannot be seen: format, tag and filler characters, by their Unicode class", () => {
    const unseen = ["؜", "­", "᠎", "ㅤ", "ᅟ", "ᅠ", "⠀", "￹", "￻", "\u{e0001}", "\u{e0041}", "\u{e007f}", "​", "‎", "‮", "⁦", "﻿", "ﾠ", "͏"];
    for (const character of unseen) {
      const cleaned = cleanText(`a${character}b`, 80);
      expect(cleaned === "ab" || cleaned === "a b", `U+${character.codePointAt(0)!.toString(16)}`).toBe(true);
      expect(cleanText(character.repeat(5), 80).trim()).toBe("");
    }
    // What is left is what can be read.
    expect(cleanText("Größe 東京 naïve", 80)).toBe("Größe 東京 naïve");
    const result = draw({ type: "flow", nodes: [{ id: "a", label: "safe‮\u{e0041}ㅤtext" }] });
    expect(result.svg).toMatch(/>safe ?text<\/text>/);
  });

  it("is cut before it is cleaned, so a very long text costs no more than a long one", () => {
    const long = "‮ a ".repeat(60_000);
    const started = performance.now();
    expect(cleanText(long, 80).length).toBeLessThanOrEqual(80);
    expect(performance.now() - started).toBeLessThan(20);
  });
});

describe("the ids inside a figure", () => {
  it("differ between two drawings of one spec that differ in width, step, panels or theme", () => {
    const spec = { ...FLOW, steps: [{ show: ["a"] }, { show: ["b"] }] };
    const idsOf = (options: Parameters<typeof renderFigure>[1]): Set<string> => new Set([...draw(spec, options).svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!));
    const drawings = [idsOf({ maxWidth: 680 }), idsOf({ maxWidth: 400 }), idsOf({ maxWidth: 680, step: 1 }), idsOf({ maxWidth: 680, stepsAsPanels: true }), idsOf({ maxWidth: 680, theme: "dark" })];
    for (const ids of drawings) expect(ids.size).toBeGreaterThan(0);
    for (let a = 0; a < drawings.length; a++) {
      for (let b = a + 1; b < drawings.length; b++) {
        const shared = [...drawings[a]!].filter((id) => drawings[b]!.has(id));
        expect(shared, `${a} and ${b}`).toEqual([]);
      }
    }
    // The same drawing twice is the same drawing.
    expect(draw(spec, { maxWidth: 680 }).svg).toBe(draw(spec, { maxWidth: 680 }).svg);
  });
});

describe("a spec given as a value, not as text", () => {
  it("never makes the engine throw: deep, circular, huge, or of types JSON does not have", () => {
    const circular: Bag = { type: "flow", nodes: [{ id: "a" }] };
    circular["self"] = circular;
    (circular["nodes"] as unknown[]).push(circular);
    let deep: unknown = "leaf";
    for (let k = 0; k < 20_000; k++) deep = [deep];
    const wide = { type: "flow", nodes: Array.from({ length: 300_000 }, (_, k) => ({ id: `n${k}` })) };
    const getter = { type: "flow", get nodes(): never { throw new Error("getter"); } };
    const hostile: unknown[] = [
      circular,
      { type: "flow", nodes: [{ id: "a", label: deep }] },
      { type: "illustration", parts: deep },
      wide,
      { type: "flow", nodes: [{ id: 10n, label: 5n ** 80n }], title: Symbol("t"), caption: () => "x" },
      { type: "flow", nodes: [{ id: "a", label: new Date(0), note: /x/g, kind: new Map(), color: new Uint8Array(4) }] },
      { type: "bar", x: ["a"], series: [{ label: "s", values: new Float64Array(1e6) }] },
      new Proxy({}, { get: () => { throw new Error("proxy"); }, ownKeys: () => { throw new Error("keys"); } }),
      getter,
      Object.create(null),
      { type: "flow", nodes: [{ id: "x".repeat(300_000) }] },
    ];
    for (const [index, input] of hostile.entries()) {
      for (const options of [undefined, { stepsAsPanels: true }, { step: 1 }]) {
        let result: RenderResult | undefined;
        expect(() => (result = renderFigure(input, options)), `renderFigure ${index}`).not.toThrow();
        expect(result!.ok === true || result!.errors.length > 0, `${index}`).toBe(true);
      }
      expect(() => normalise(input), `normalise ${index}`).not.toThrow();
      expect(() => parseSpec(input), `parseSpec ${index}`).not.toThrow();
      expect(() => checkSpec(input), `checkSpec ${index}`).not.toThrow();
    }
  });

  it("is held to the size a spec as text is held to, with one error that says so", () => {
    const wide = { type: "flow", nodes: Array.from({ length: 300_000 }, (_, k) => ({ id: `n${k}` })) };
    const big = renderFigure(wide);
    expect(!big.ok && big.errors).toEqual([expect.stringMatching(/^spec: is larger than a spec may be \(about \d+ characters as JSON; the limit is 200000\)$/)]);
    let deep: unknown = 1;
    for (let k = 0; k < 200; k++) deep = { a: deep };
    const nested = renderFigure({ type: "flow", nodes: [{ id: "a" }], extra: deep });
    expect(!nested.ok && nested.errors).toEqual(["spec: is nested more than 64 deep"]);
    const started = performance.now();
    renderFigure(wide);
    expect(performance.now() - started).toBeLessThan(60);
    // A spec just under the limit as a value is read like its text.
    const fits = { type: "flow", nodes: Array.from({ length: 60 }, (_, k) => ({ id: `n${k}`, label: "x".repeat(70) })) };
    expect(renderFigure(fits).ok).toBe(true);
    expect(LIMITS.input).toBe(200_000);
  });

  it("is checked against the schema without walking past what the schema allows", () => {
    const started = performance.now();
    const problems = checkSpec({ type: "flow", nodes: Array.from({ length: 2_000_000 }, () => ({ id: "a", zz: 1 })) });
    expect(performance.now() - started).toBeLessThan(250);
    expect(problems.join(" ")).toContain("nodes: must have at most 60 entries");
    expect(problems.length).toBeLessThanOrEqual(12);
    const circular: Bag = { type: "flow", nodes: [] };
    (circular["nodes"] as unknown[]).push(circular);
    expect(() => checkSpec(circular)).not.toThrow();
  });
});

describe("what a host passes beside the spec", () => {
  it("is held to sane ranges, whatever it is, and never makes the engine throw", () => {
    const options: unknown[] = [null, 7, "wide", [], { maxWidth: 0.4 }, { maxWidth: 1 }, { maxWidth: 17 }, { maxWidth: 1e308 }, { maxWidth: 1e15 }, { maxWidth: -5 }, { maxWidth: Number.NaN }, { maxWidth: "680" }, { maxWidth: {} }, { step: Number.NaN }, { step: 1e308 }, { step: -5 }, { step: "2" }, { step: {} }, { id: 'a"><script>' }, { id: "x".repeat(33) }, { id: 5 }, { id: null }, { theme: "<x>" }, { theme: { toString: () => "dark" } }, { stepsAsPanels: 1 }, { stepsAsPanels: true, maxWidth: 1 }, { stepsAsPanels: true, maxWidth: 1e308 }, { print: "yes" }];
    const spec = { ...FLOW, steps: [{ show: ["a"] }, { show: ["b"] }] };
    for (const given of options) {
      let result: RenderResult | undefined;
      expect(() => (result = renderFigure(spec, given as never)), JSON.stringify(given)).not.toThrow();
      expect(result!.ok, JSON.stringify(given)).toBe(true);
      if (!result!.ok) continue;
      expect(result!.width, JSON.stringify(given)).toBeGreaterThanOrEqual(160);
      expect(result!.width, JSON.stringify(given)).toBeLessThanOrEqual(4000);
      expect(Number.isFinite(result!.height) && result!.height > 0 && result!.height < 40_000, JSON.stringify(given)).toBe(true);
      expect(result!.svg).not.toMatch(/NaN|Infinity|undefined|<script/);
    }
  });
});

describe("the version, against ways round its check", () => {
  const body = '"type":"flow","nodes":[{"id":"a"}]';

  it("is read from the text as it came: a later version anywhere refuses the spec, whatever is written after it or mended", () => {
    const refused = [
      `{"version":2,${body},"version":1}`,
      `{"version":1,${body},"version":2}`,
      `{"version":1,"version":3,"version":1,${body}}`,
      // A later version that only the repair pass would move out of the way.
      `{${body},"x":[1,"version":2]}`,
      `{"version":1,${body},"x":[1,"version":2]}`,
      `Here you go:\n\`\`\`figure\n{"version":2,${body}}\n\`\`\``,
      `{"Version":2,${body}}`,
      `{"VERSION": "v2",${body}}`,
      `{"version" :\n 2,${body},}`,
    ];
    for (const text of refused) {
      const result = renderFigure(text);
      expect(result.ok, text).toBe(false);
      if (!result.ok) expect(result.errors, text).toEqual([expect.stringContaining("is a later version of the format")]);
    }
  });

  it("is read under any case of its key in a value too, and a spec that says 1 every time is read", () => {
    for (const key of ["Version", "VERSION", "vErSiOn"]) {
      const later = renderFigure({ [key]: 2, ...FLOW });
      expect(!later.ok && later.errors[0], key).toContain("is a later version");
      expect(renderFigure({ [key]: 1, ...FLOW }).ok, key).toBe(true);
    }
    expect(renderFigure(`{"version":1,${body},"version":1}`).ok).toBe(true);
    expect(renderFigure(`{"version":1,${body},"x":[1,"version":1]}`).ok).toBe(true);
    // The word in a label is a label.
    expect(renderFigure({ type: "flow", nodes: [{ id: "a", label: '"version": 2' }] }).ok).toBe(true);
    expect(renderFigure(JSON.stringify({ type: "flow", nodes: [{ id: "a", label: '"version": 2' }] })).ok).toBe(true);
  });
});

describe("text round a spec", () => {
  it("is trimmed of a byte-order mark, no-break spaces and line separators before the spec is read", () => {
    const text = JSON.stringify(FLOW);
    const plain = draw(text, { id: "t" });
    const round: [string, string][] = [["﻿", ""], ["  ", " "], ["", " "], ["﻿ \n", "   "], ["​", "​"]];
    for (const [before, after] of round) {
      const result = renderFigure(before + text + after, { id: "t" });
      expect(result.ok, JSON.stringify(before + after)).toBe(true);
      if (!result.ok) continue;
      expect(result.warnings, JSON.stringify(before + after)).toEqual([]);
      expect(result.svg).toBe(plain.svg);
    }
  });
});

describe("what a message quotes of a spec", () => {
  it("is cut to 40 characters, keys and ids as well as values, and is one line", () => {
    const long = "k".repeat(500);
    const specs: unknown[] = [
      { type: "flow", [long]: 1, nodes: [{ id: "a", [long]: 1, kind: long, color: long }], edges: [{ from: long, to: "a" }] },
      { type: "illustration", parts: [{ id: long, rect: [1, 1, 9, 9], material: long, in: long }], steps: [{ show: [long], move: { [long]: [1, 1] }, turn: { [long]: "x" }, set: { [long]: long }, [long]: 1 }] },
      { type: "solid", solids: [{ id: "s", box: 1, on: long, [long]: 2 }], dims: [{ of: long, measure: long }], lines: [{ from: `${long}.top`, to: `s.${long}` }], view: long },
      { type: "sequence", participants: [{ id: "a", kind: long }], messages: [{ from: long, to: "a", kind: long, [long]: 1 }] },
      { type: long },
      { version: long, ...FLOW },
    ];
    let messages = 0;
    for (const spec of specs) {
      const result = renderFigure(spec);
      const said = result.ok ? result.notes : [...result.errors, ...result.warnings];
      for (const message of said) {
        messages += 1;
        const run = /k{41,}/.exec(message);
        expect(run, message.slice(0, 200)).toBeNull();
        expect(message).not.toMatch(/[\n\r]/);
      }
    }
    expect(messages).toBeGreaterThan(15);
  });
});
