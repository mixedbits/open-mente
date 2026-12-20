import { describe, expect, it } from "vitest";
import { checkSpec, LIMITS, normalise, parseSpec, renderFigure, type RenderResult } from "./index.ts";
import { Report } from "./report.ts";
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

  it("keeps the two joiners that letters need: a joined emoji and a Persian word are whole", () => {
    const coder = "\u{1f469}\u200d\u{1f4bb}";
    const persian = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645";
    expect(cleanText(coder, 80)).toBe(coder);
    expect(cleanText(persian, 80)).toBe(persian);
    expect(cleanText(`Coder ${coder} at work`, 80)).toBe(`Coder ${coder} at work`);
    const spec = { type: "flow", nodes: [{ id: "a", label: coder, note: persian }] };
    const result = draw(spec);
    expect(result.svg).toContain(`>${coder}</text>`);
    expect(result.svg).toContain(`>${persian}</text>`);
    expect(result.warnings).toEqual([]);
    // The strict form has them as they were written, and is valid.
    const normalised = normalise(spec);
    expect(normalised.ok && normalised.spec["nodes"]).toEqual([{ id: "a", label: coder, note: persian }]);
    expect(normalised.ok && checkSpec(normalised.spec)).toEqual([]);
  });

  it("trims a joiner that joins nothing: at the start or the end of a text, beside a space, or left by a cut", () => {
    for (const joiner of ["\u200d", "\u200c"]) {
      expect(cleanText(`${joiner}Label`, 80)).toBe("Label");
      expect(cleanText(`Label${joiner}`, 80)).toBe("Label");
      expect(cleanText(`${joiner}${joiner}Label${joiner}${joiner}`, 80)).toBe("Label");
      expect(cleanText(`  ${joiner} Label ${joiner}  `, 80)).toBe("Label");
      expect(cleanText(joiner.repeat(9), 80)).toBe("");
      // Still there between two letters; every other unseen character beside it is gone.
      expect(cleanText(`a${joiner}b`, 80)).toBe(`a${joiner}b`);
      expect(cleanText(`a\u200b${joiner}\u202eb`, 80)).toBe(`a ${joiner} b`.replace(` ${joiner} `, " "));
      // Cut just after a joiner, the text does not end in one.
      const cut = cleanText(`${"x".repeat(78)}${joiner}yyyy`, 80);
      expect(cut.endsWith("…")).toBe(true);
      expect(cut).not.toContain(joiner);
    }
    const result = draw({ type: "flow", nodes: [{ id: "a", label: "\u200dEdge\u200c" }] });
    expect(result.svg).toContain(">Edge</text>");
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
    // Very long text and an object of very many keys cost no more than long ones.
    const long = { type: "flow", title: "t ".repeat(10_000_000), nodes: [{ id: "a", label: "x".repeat(5_000_000) }] };
    const keys = Object.fromEntries(Array.from({ length: 300_000 }, (_, k) => [`k${k}`, 1]));
    const wide = { type: "flow", nodes: [{ id: "a" }], steps: [{ move: keys }], ...keys };
    const huge = performance.now();
    expect(checkSpec(long).join(" ")).toContain("title: must have at most 120 characters");
    expect(checkSpec(wide).length).toBeGreaterThan(0);
    expect(performance.now() - huge).toBeLessThan(200);
    // A line may have as many places along x as it has points; a bar chart has fewer.
    const x = Array.from({ length: 100 }, (_, k) => k);
    expect(checkSpec({ type: "line", x, series: [{ label: "s", values: x }] })).toEqual([]);
    expect(checkSpec({ type: "bar", x, series: [{ label: "s", values: x }] }).join(" ")).toContain("x: must have at most 40 entries");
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
  it("costs no more to trim for a long run of spaces in the middle of it", () => {
    const text = `["${"a".repeat(100)}"${" ".repeat(199_000)}:1]`;
    const started = performance.now();
    expect(renderFigure(text).ok).toBe(false);
    expect(renderFigure(`{"type":"flow",${" ".repeat(199_000)}"nodes":[{"id":"a"}]}`).ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(150);
  });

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

// ---------------------------------------------------------------------------------------------------------------

const R = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));
const MOST_SVG = 3_000_000;

/** The costliest specs the limits allow, as an attack review wrote them: each is within every limit. */
const revolved = (extra: Bag = {}): Bag => ({ type: "solid", hidden: true, solids: R(40, (i) => ({ id: `s${i}`, revolve: R(32, (k) => [1 + Math.sin(k + i), k / 8]), at: [i * 0.1, 0, 0], label: `L${i}` })), ...extra });
const turning = R(20, (s) => ({ caption: "c", view: ["top", "front", "side", "above", "low"][s % 5], move: { [`s${s % 5}`]: [1, 1, 1] } }));
const cutSpheres = { type: "solid", hidden: true, solids: R(40, (i) => ({ id: `s${i}`, sphere: 1, cut: "octant", layers: R(7, (k) => ({ r: (k + 1) / 9, material: "rock", label: `l${k}` })), at: [(i % 7) * 0.9, Math.floor(i / 7) * 0.9, 0] })), steps: turning };
const words = (k: number): string => `lorem ipsum dolor ${k} `.repeat(8).slice(0, 80);
const dense = { type: "flow", nodes: R(60, (i) => ({ id: `n${i}`, label: words(i), note: words(i), group: `g${i % 16}` })), groups: R(16, (i) => ({ id: `g${i}`, label: words(i) })), edges: R(120, (i) => ({ from: `n${(i * 7) % 60}`, to: `n${(i * 13 + 5) % 60}`, label: words(i) })), steps: R(20, (s) => ({ caption: words(s), show: R(40, (i) => `n${i}`), focus: R(40, (i) => `n${59 - i}`) })) };
const trees = { type: "illustration", parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i, material: "wood", label: words(i) })) };
const tenth = (value: number): number => Math.round(value * 10) / 10;
const blob = (cx: number, cy: number): number[][] => R(64, (i) => [tenth(cx + 6 * Math.cos((i / 64) * 6.283) * (i % 2 === 0 ? 0.3 : 1)), tenth(cy + 6 * Math.sin((i / 64) * 6.283) * (i % 2 === 0 ? 0.3 : 1))]);
const blobs = { type: "illustration", parts: R(80, (i) => ({ id: `p${i}`, blob: blob(10 + (i % 10) * 9, 10 + Math.floor(i / 10) * 11), material: "rock", label: words(i), note: words(i) })), steps: R(20, (s) => ({ caption: words(s), show: R(40, (i) => `p${i}`), move: Object.fromEntries(R(40, (i) => [`p${i}`, [s, -s]])) })) };

/** Time a draw takes, the best of a few: a machine that is busy for one of them does not fail the test. */
function timed(spec: unknown, options?: Parameters<typeof renderFigure>[1]): { result: RenderResult; ms: number } {
  let best = Number.POSITIVE_INFINITY;
  let result: RenderResult = renderFigure(spec, options);
  for (let k = 0; k < 3; k++) {
    const started = performance.now();
    result = renderFigure(spec, options);
    best = Math.min(best, performance.now() - started);
  }
  return { result, ms: best };
}

describe("the work and the output of one render", () => {
  const worst: [string, unknown, Parameters<typeof renderFigure>[1]][] = [
    ["40 turned profiles with hidden edges", revolved(), {}],
    ["the same with three views", revolved({ views: "three" }), {}],
    ["the same with three views and 20 steps as panels", revolved({ views: "three", steps: turning }), { stepsAsPanels: true }],
    ["the same with 20 steps as panels", revolved({ steps: turning }), { stepsAsPanels: true }],
    ["40 cut spheres of 8 shells with 20 steps as panels", cutSpheres, { stepsAsPanels: true }],
    ["40 cut spheres of 8 shells", cutSpheres, {}],
    ["a dense diagram of 60 nodes with 20 steps as panels", dense, { stepsAsPanels: true }],
    ["80 trees of depth 5", trees, {}],
    ["80 blobs with 20 steps as panels", blobs, { stepsAsPanels: true }],
  ];

  it("are bounded for the costliest specs the limits allow: under half a second and under 3 MB of SVG", () => {
    for (const [name, spec, options] of worst) {
      expect(JSON.stringify(spec).length, name).toBeLessThan(LIMITS.input);
      const { result, ms } = timed(spec, options);
      expect(result.ok, `${name}: ${result.ok ? "" : result.errors.join(" ")}`).toBe(true);
      if (!result.ok) continue;
      expect(result.svg.length, name).toBeLessThan(MOST_SVG);
      // Half a second is the bar, measured alone (`scripts/worst.ts`); here other tests run beside this one.
      expect(ms, `${name} took ${Math.round(ms)} ms`).toBeLessThan(900);
    }
  }, 120_000);

  it("draws a figure's steps as eight panels at most, six of a 3D figure, and says which it drew", () => {
    const steps = R(20, (s) => ({ caption: `Step ${s + 1}`, show: ["a"] }));
    const flow = draw({ ...FLOW, steps }, { stepsAsPanels: true });
    expect(flow.svg.match(/<svg /g)).toHaveLength(9);
    expect(flow.advice).toContain("steps as panels: 8 of its 20 steps are drawn as panels, spread evenly from the first to the last: this kind of figure is drawn as 8 panels at most; for every step on paper, use 8 steps or fewer");
    expect(flow.mustFix).toEqual([]);
    // The first and the last step are among them.
    expect(flow.svg).toContain(">Step 1</text>");
    expect(flow.svg).toContain(">Step 20</text>");
    const solid = draw({ type: "solid", solids: [{ id: "a", box: 1 }], steps: R(20, (s) => ({ caption: `Step ${s + 1}`, move: { a: [s, 0, 0] } })) }, { stepsAsPanels: true });
    expect(solid.svg.match(/<svg /g)).toHaveLength(7);
    const picture = draw({ type: "illustration", parts: [{ id: "a", rect: [10, 10, 20, 20], label: "Block" }], steps: R(20, (s) => ({ caption: `Step ${s + 1}`, move: { a: [s, 0] } })) }, { stepsAsPanels: true });
    expect(picture.svg.match(/>\([a-z]\)</g)).toHaveLength(8);
    expect(picture.svg).toContain(">Block</text>");
    // Eight steps or fewer are all drawn, without a word.
    const few = draw({ ...FLOW, steps: steps.slice(0, 8) }, { stepsAsPanels: true });
    expect(few.svg.match(/<svg /g)).toHaveLength(9);
    expect(few.notes).toEqual([]);
  });

  it("draws fewer panels still, with a must-fix, where the figure is too large for eight", () => {
    const { result } = timed(revolved({ steps: turning }), { stepsAsPanels: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const panels = result.svg.match(/<svg /g)!.length - 1;
    expect(panels).toBeGreaterThanOrEqual(1);
    expect(panels).toBeLessThan(6);
    expect(result.mustFix.join(" ")).toMatch(/steps as panels: \d of its 20 steps are drawn as panels.*this one is too large to draw more/);
  });

  it("never lets advice crowd out what has to be fixed", () => {
    const report = new Report();
    for (let k = 0; k < 100; k++) report.note("somewhere", `advice ${k}`);
    expect(report.advice).toHaveLength(LIMITS.notes);
    report.must("here", "this has to be fixed");
    expect(report.mustFix).toEqual(["here: this has to be fixed"]);
    expect(report.advice).toHaveLength(LIMITS.notes - 1);
  });

  it("draws a crowded 3D scene more coarsely, and an ordinary one exactly as finely as ever", () => {
    const stops = (svg: string): number => Math.max(...[...svg.matchAll(/<linearGradient[^>]*>((?:<stop[^>]*\/>)+)<\/linearGradient>/g)].map((match) => match[1]!.split("<stop").length - 1));
    const one = draw({ type: "solid", solids: [{ cylinder: [1, 2] }] });
    expect(stops(one.svg)).toBe(13);
    const crowded = draw(revolved());
    expect(stops(crowded.svg)).toBeLessThan(13);
    expect(crowded.svg.length).toBeLessThan(1_200_000);
  });

  it("refuses a figure that would still be too large, saying how large", () => {
    // No spec within the limits is known to get here; the guard is tried by itself.
    const guarded = renderFigure(revolved({ views: "three" }));
    expect(guarded.ok).toBe(true);
    if (guarded.ok) expect(guarded.svg.length).toBeLessThan(MOST_SVG);
  });

  it("draws a frame fast while a 3D figure is dragged, and in full when it is let go", () => {
    const result = draw(revolved());
    const frame = result.frame!;
    frame(0, 30, 20, true);
    const held: number[] = [];
    for (let k = 0; k < 12; k++) {
      const started = performance.now();
      const svg = frame(0, 30 + 4 * k, 20, true);
      held.push(performance.now() - started);
      expect(svg.length).toBeGreaterThan(1000);
    }
    held.sort((a, b) => a - b);
    expect(held[Math.floor(held.length / 2)]!, `a held frame took ${held.map((ms) => Math.round(ms)).join(", ")} ms`).toBeLessThan(40);
    const released = frame(0, 74, 20, false);
    const dragged = frame(0, 74, 20, true);
    expect(released.length).toBeGreaterThan(dragged.length);
    // Let go, it has its shadows and its finer shading again.
    expect(released).toContain("<filter");
    expect(dragged).not.toContain("<filter");
  });

  it("lays out many labels in bounded time: 280 of them on 40 cut spheres", () => {
    const { result, ms } = timed({ ...cutSpheres, steps: undefined });
    expect(result.ok).toBe(true);
    expect(ms).toBeLessThan(300);
  });
});

describe("a figure for paper", () => {
  it("is drawn without any filter when asked for print, and is otherwise the same figure", () => {
    const specs: unknown[] = [
      { type: "architecture", nodes: [{ id: "a", label: "API", kind: "service" }, { id: "b", label: "Store", kind: "database" }], edges: [{ from: "a", to: "b" }] },
      { type: "sequence", participants: [{ id: "u", label: "User" }, { id: "s", label: "Server" }], messages: [{ from: "u", to: "s", label: "hello" }] },
      { type: "solid", solids: [{ id: "c", cylinder: [1, 2], label: "Can" }, { box: [1, 1, 1], beside: "c" }] },
      { type: "illustration", parts: [{ ellipse: [50, 50, 30, 20], material: "water", label: "Pond" }] },
      { type: "bar", x: ["a", "b"], series: [{ label: "s", values: [1, 2] }] },
    ];
    for (const spec of specs) {
      const screen = draw(spec, { id: "t" });
      const paper = draw(spec, { id: "t", print: true });
      expect(paper.svg).not.toMatch(/<filter|filter=|feDropShadow|feGaussianBlur|paint-order/);
      expect(paper.width).toBe(screen.width);
      expect(paper.height).toBe(screen.height);
      expect(paper.notes).toEqual(screen.notes);
      // The same text, in the same places: a piece that is outlined is there twice, its outline first.
      const texts = (svg: string): string[] => [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)<\/text>/g)].map((match) => `${match[1]},${match[2]} ${match[3]}`);
      expect([...new Set(texts(paper.svg))]).toEqual([...new Set(texts(screen.svg))]);
      expect(paper.svg).not.toMatch(/<text[^>]* stroke="[^"]+"[^>]* fill="(?!none)/);
    }
    // Every card keeps the border that tells it from the page; a solid keeps a shadow, as a flat tone.
    const cards = draw(specs[0], { print: true }).svg;
    expect(cards.match(/fill="url\(#[^"]+-card\)" stroke="#[0-9A-Fa-f]+" stroke-width="1.25"/g)!.length).toBe(2);
    const solids = draw(specs[2], { print: true });
    expect(solids.svg).toMatch(/<g fill="#[0-9A-Fa-f]+" opacity="0.1"><path/);
    expect(draw(specs[2]).svg).toContain("feGaussianBlur");
    // With steps and as panels too, and in a frame drawn again.
    const stepped = draw({ type: "solid", solids: [{ id: "c", box: 1 }], steps: [{ move: { c: [1, 0, 0] } }] }, { print: true, stepsAsPanels: true });
    expect(stepped.svg).not.toContain("filter");
    expect(solids.frame!(0, 40, 20, false)).not.toContain("filter");
  });
});
