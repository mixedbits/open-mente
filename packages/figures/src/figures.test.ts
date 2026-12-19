import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "./expr.ts";
import { LIMITS, renderFigure } from "./index.ts";
import { layoutLayered } from "./layered.ts";
import { formatNumber, niceTicks } from "./scale.ts";
import { measure, wrap } from "./text.ts";

const EXAMPLES = new URL("../examples/", import.meta.url).pathname;

function svgOf(spec: unknown, theme: "light" | "dark" = "light"): string {
  const result = renderFigure(spec, { theme });
  if (!result.ok) throw new Error(result.errors.join(" "));
  return result.svg;
}

/** What must never appear in a figure, whatever the spec: a number that is not one, or a value that was missing. */
function expectClean(svg: string): void {
  expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
}

/** A small generator with a fixed seed, so a "random" graph is the same on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe("examples", () => {
  for (const file of readdirSync(EXAMPLES).filter((name) => name.endsWith(".json"))) {
    it(`draws ${file} in both themes without warnings`, () => {
      const text = readFileSync(EXAMPLES + file, "utf8");
      for (const theme of ["light", "dark"] as const) {
        const result = renderFigure(text, { theme });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.warnings).toEqual([]);
        expectClean(result.svg);
        expect(result.width).toBeGreaterThan(100);
        expect(result.height).toBeGreaterThan(60);
      }
    });
  }

  it("draws the same SVG for the same spec every time", () => {
    for (const file of readdirSync(EXAMPLES).filter((name) => name.endsWith(".json"))) {
      const text = readFileSync(EXAMPLES + file, "utf8");
      expect(svgOf(text)).toBe(svgOf(text));
    }
  });
});

describe("hostile specs", () => {
  const payload = `"><script>alert(1)</script><img src=x onerror=alert(1)>&'`;

  it("escapes markup wherever a spec's text is drawn", () => {
    const svgs = [
      svgOf({
        type: "architecture",
        title: payload,
        subtitle: payload,
        nodes: [{ id: "a", label: payload, detail: payload, kind: payload, group: "g" }, { id: "b" }],
        groups: [{ id: "g", label: payload }],
        edges: [{ from: "a", to: "b", label: payload, style: payload }],
      }),
      svgOf({ type: "sequence", title: payload, participants: [payload, "b"], messages: [{ from: payload, to: "b", label: payload }, { note: payload, over: ["b"] }] }),
      svgOf({ type: "bar", title: payload, source: payload, unit: "<b>", x: [payload], yLabel: payload, series: [{ name: payload, values: [1] }, { name: payload, values: [2] }] }),
      svgOf({ type: "donut", slices: [{ label: payload, value: 1 }] }),
      svgOf({ type: "plot", functions: [{ label: payload, expr: "x" }] }),
    ];
    for (const svg of svgs) {
      expect(svg).not.toMatch(/<script|<img|<b>/i);
      // Every tag in the output is one of the engine's own.
      const tags = new Set([...svg.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]));
      for (const tag of tags) {
        expect(["svg", "defs", "linearGradient", "stop", "filter", "feDropShadow", "pattern", "circle", "path", "text", "g", "rect", "clipPath"]).toContain(tag);
      }
    }
  });

  it("never lets a spec choose a colour, a font or an id", () => {
    const svg = svgOf({
      type: "flow",
      nodes: [{ id: 'x" onload="alert(1)', label: "A", tone: "red;}</style>", color: "#ff0000", fill: "url(javascript:1)" }],
      edges: [],
    });
    expect(svg).not.toMatch(/ff0000|javascript|onload|<\/style/);
  });

  it("refuses more than the limits allow, naming the limit", () => {
    const nodes = Array.from({ length: 10_000 }, (_, k) => ({ id: `n${k}` }));
    const result = renderFigure({ type: "architecture", nodes, edges: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain(String(LIMITS.nodes));
    expect(renderFigure({ type: "line", series: [{ values: Array.from({ length: 100_000 }, () => 1) }] }).ok).toBe(false);
    expect(renderFigure("x".repeat(LIMITS.input + 1)).ok).toBe(false);
  });

  it("refuses what is not a spec with a message, and never throws", () => {
    for (const input of [null, 42, "not json", "[]", {}, { type: "pentagram" }, { type: "flow" }, { type: "bar", series: "x" }, { type: "plot", functions: [] }]) {
      const result = renderFigure(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it("draws cycles, edges from a node to itself, doubled edges and edges to nothing", () => {
    const svg = svgOf({
      type: "state",
      nodes: ["a", "b", "c"],
      edges: [
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "c", to: "a" },
        { from: "a", to: "a", label: "again" },
        { from: "a", to: "b" },
        { from: "b", to: "a" },
        { from: "*", to: "a" },
        { from: "c", to: "*" },
        { from: "a" },
      ],
    });
    expectClean(svg);
    expect(svg).toContain("again");
  });

  it("refuses groups nested inside themselves, and draws an edge between a group and its own node as nothing", () => {
    const looped = renderFigure({ type: "architecture", nodes: ["a"], groups: [{ id: "g", parent: "h" }, { id: "h", parent: "g" }], edges: [] });
    expect(looped.ok).toBe(false);
    expectClean(svgOf({ type: "architecture", nodes: [{ id: "a", group: "g" }, "b"], groups: [{ id: "g" }], edges: [{ from: "g", to: "a" }, { from: "b", to: "g" }] }));
  });

  it("leaves out numbers that are not finite, and says so", () => {
    const result = renderFigure({ type: "line", x: ["a", "b", "c", "d"], series: [{ name: "s", values: [1, Number.NaN, Number.POSITIVE_INFINITY, "7", "junk", 3] }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectClean(result.svg);
    expect(result.warnings.join(" ")).toContain("not finite");
    expectClean(svgOf({ type: "scatter", trend: true, series: [{ points: [[1, 1], [Number.NaN, 2], [1, 1], [1, 1]] }] }));
    expectClean(svgOf({ type: "histogram", values: [5, 5, 5, 5] }));
    expectClean(svgOf({ type: "bar", x: ["a"], series: [{ values: [0] }] }));
    expectClean(svgOf({ type: "bar", x: ["a", "b"], stacked: true, series: [{ values: [1e300, -1e300] }, { values: [1e-300, 5] }] }));
  });
});

describe("functions", () => {
  it("reads arithmetic the way it is written on paper", () => {
    expect(compile("2x^2 + 3(x - 1)").fn?.(2)).toBe(11);
    expect(compile("-x^2").fn?.(3)).toBe(-9);
    expect(compile("2**3 + sqrt(16) / abs(-2)").fn?.(0)).toBe(10);
    expect(compile("sin(pi / 2) + ln(e)").fn?.(0)).toBeCloseTo(2);
  });

  it("is no way to run code", () => {
    for (const text of ["constructor(x)", "x.constructor", "alert(1)", "x; 1", "toString(x)", "__proto__(x)", "x = 1", "`x`", "1 +", "((x)", ""]) {
      const result = compile(text);
      expect(result.fn).toBeUndefined();
      expect(result.error).not.toBe("");
    }
    const drawn = renderFigure({ type: "plot", functions: ["sin(x)", "process.exit(1)"] });
    expect(drawn.ok).toBe(true);
    if (drawn.ok) expect(drawn.warnings.join(" ")).toContain("left out");
  });

  it("stops at deep nesting, and draws poles without a line up the page", () => {
    expect(compile("(".repeat(100) + "x" + ")".repeat(100)).fn).toBeUndefined();
    expect(compile("-".repeat(119) + "x").fn?.(1)).toBe(-1);
    expectClean(svgOf({ type: "plot", functions: ["1/x", "tan(x)", "ln(x)", "sqrt(-1)"], domain: [-5, 5] }));
  });
});

describe("bounded work", () => {
  it("lays out the densest graph the limits allow in well under a frame's patience", () => {
    const random = seeded(11);
    const nodes = Array.from({ length: LIMITS.nodes }, (_, k) => ({ id: `n${k}`, label: `Node ${k}`, group: `g${k % LIMITS.groups}` }));
    const groups = Array.from({ length: LIMITS.groups }, (_, k) => ({ id: `g${k}`, label: `Group ${k}`, parent: k % 4 === 0 ? undefined : `g${k - 1}` }));
    const edges = Array.from({ length: LIMITS.edges }, () => ({
      from: `n${Math.floor(random() * LIMITS.nodes)}`,
      to: `n${Math.floor(random() * LIMITS.nodes)}`,
      label: "an edge label",
    }));
    for (const type of ["architecture", "state", "flow"]) {
      const started = performance.now();
      const result = renderFigure({ type, nodes, groups, edges });
      const took = performance.now() - started;
      expect(result.ok).toBe(true);
      if (result.ok) expectClean(result.svg);
      // Generous for a loaded CI machine; on a laptop this takes a few tens of milliseconds.
      expect(took).toBeLessThan(1500);
    }
  });

  it("returns a layout for a complete graph, where no order is free of crossings", () => {
    const count = 24;
    const edges = [];
    for (let a = 0; a < count; a++) {
      for (let b = 0; b < count; b++) {
        if (a !== b) edges.push({ from: a, to: b, labelWidth: 40, labelHeight: 18 });
      }
    }
    const started = performance.now();
    const out = layoutLayered({
      direction: "right",
      compact: false,
      nodes: Array.from({ length: count }, () => ({ w: 120, h: 50, group: -1, lead: 0 })),
      groups: [],
      edges,
    });
    expect(performance.now() - started).toBeLessThan(1500);
    expect(out.nodes).toHaveLength(count);
    for (const box of out.nodes) expect(Number.isFinite(box.x + box.y)).toBe(true);
  });

  it("keeps boxes in one layer from overlapping", () => {
    const random = seeded(5);
    const count = 30;
    const out = layoutLayered({
      direction: "down",
      compact: true,
      nodes: Array.from({ length: count }, () => ({ w: 80 + Math.floor(random() * 100), h: 44, group: -1, lead: 0 })),
      groups: [],
      edges: Array.from({ length: 45 }, () => ({ from: Math.floor(random() * count), to: Math.floor(random() * count), labelWidth: 0, labelHeight: 0 })),
    });
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        const p = out.nodes[a]!;
        const q = out.nodes[b]!;
        const apart = p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y;
        expect(apart).toBe(true);
      }
    }
  });
});

describe("text and numbers", () => {
  it("measures and wraps any text without running long", () => {
    expect(measure("", 13)).toBe(0);
    expect(measure("漢字🙂é́", 13)).toBeGreaterThan(20);
    const lines = wrap("supercalifragilisticexpialidocious ".repeat(40), 100, 13, 600, 2);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(measure(line, 13, 600)).toBeLessThanOrEqual(100);
  });

  it("picks round ticks and writes numbers plainly", () => {
    expect(niceTicks(0, 47).values).toEqual([0, 10, 20, 30, 40, 50]);
    expect(niceTicks(3, 3).values.length).toBeGreaterThan(1);
    expect(niceTicks(-0.4, 0.9).values).toContain(0);
    expect(formatNumber(1234.5, 0.5, 2000)).toBe("1,234.5");
    expect(formatNumber(66000, 20000, 100000, "$")).toBe("$66K");
    expect(formatNumber(-5, 5, 20, "%")).toBe("−5%");
  });
});
