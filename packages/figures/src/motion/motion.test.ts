import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIGURES_HELP, LIMITS, renderFigure, type RenderResult, type Timeline } from "../index.ts";

const EXAMPLES = new URL("../../examples/motion/", import.meta.url).pathname;
const examples = readdirSync(EXAMPLES)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => ({ name, text: readFileSync(EXAMPLES + name, "utf8") }));

type Drawn = Extract<RenderResult, { ok: true }>;

function drawn(spec: unknown, options: Parameters<typeof renderFigure>[1] = {}): Drawn {
  const result = renderFigure(spec, options);
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

function timelineOf(result: Drawn): Timeline {
  if (result.timeline === undefined) throw new Error("no timeline");
  return result.timeline;
}

const graph = (steps: unknown, extra: object = {}) => ({
  type: "architecture",
  nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }],
  edges: [{ from: "a", to: "b", label: "ab" }, { from: "b", to: "c" }],
  steps,
  ...extra,
});

const picture = (steps: unknown) => ({
  type: "figure",
  parts: [
    { id: "pot", rect: [20, 20, 60, 60], material: "steel", label: "Pot" },
    { id: "soup", rect: [25, 40, 50, 35], material: "water", in: "pot", label: "Soup" },
    { id: "lid", rect: [18, 14, 64, 6], material: "metal", label: "Lid" },
  ],
  flows: [{ id: "heat", path: [[50, 98], [50, 84]], color: "red", label: "Heat" }],
  steps,
});

/** Everything in a timeline that is not a caption: what the runtime writes into styles and looks up elements by. */
function checkTimeline(timeline: Timeline): void {
  expect(timeline.steps.length).toBeLessThanOrEqual(LIMITS.steps);
  for (const [key, opacity] of timeline.init) {
    expect(key).toMatch(/^[a-z0-9~]+$/);
    expect(Number.isFinite(opacity)).toBe(true);
  }
  for (const step of timeline.steps) {
    expect(step.d).toBeLessThanOrEqual(2500);
    for (const action of step.a) {
      expect(String(action[1])).toMatch(/^[a-z0-9~]+$/);
      action.forEach((entry, k) => {
        if (k !== 1) expect(Number.isFinite(entry)).toBe(true);
      });
      expect(Number(action[2]) + Number(action[3])).toBeLessThanOrEqual(2501);
    }
  }
}

describe("steps", () => {
  it("leaves a figure without steps exactly as it was", () => {
    const result = drawn(graph(undefined));
    expect(result.timeline).toBeUndefined();
    expect(result.svg).not.toContain("data-k");
    expect(result.svg).not.toContain("data-timeline");
  });

  it("plays every example: a bounded timeline, a still for each step, and panels", () => {
    expect(examples.length).toBe(8);
    for (const { text } of examples) {
      const result = drawn(text, { maxWidth: 760 });
      const timeline = timelineOf(result);
      checkTimeline(timeline);
      expect(result.mustFix).toEqual([]);
      expect(result.svg).not.toMatch(/<script|<foreignObject|\son[a-z]+=/i);
      for (let step = 0; step <= timeline.steps.length; step++) {
        const still = drawn(text, { maxWidth: 760, step });
        expect(still.svg).not.toContain("data-timeline");
        expect(still.width).toBe(result.width);
        expect(still.height).toBe(result.height);
      }
      const panels = drawn(text, { maxWidth: 760, stepsAsPanels: true });
      expect(panels.svg.match(/<svg /g)!.length).toBe(timeline.steps.length + 1);
      expect(panels.svg).toContain(">(a)<");
    }
  });

  it("hides what a later step shows, and draws the last step by default", () => {
    const spec = graph([{ caption: "one", show: ["a"] }, { caption: "two", show: ["b", "c"] }]);
    const before = drawn(spec, { step: 0 }).svg;
    expect(before).toContain('<g data-k="n0" display="none">');
    expect(before).toContain('<g data-k="e0" display="none">');
    const first = drawn(spec, { step: 1 }).svg;
    expect(first).toContain('<g data-k="n0">');
    expect(first).toContain('<g data-k="n1" display="none">');
    const last = drawn(spec).svg;
    expect(last).not.toContain('display="none"');
    // An edge no step names comes with the nodes it joins.
    const shows = timelineOf(drawn(spec)).steps[1]!.a.map((action) => action[1]);
    expect(shows).toContain("e0");
  });

  it("dims what is out of focus for that step only", () => {
    const spec = graph([{ focus: ["a"] }, { caption: "all" }]);
    expect(drawn(spec, { step: 1 }).svg).toContain('<g data-k="n1" opacity="0.26">');
    expect(drawn(spec, { step: 2 }).svg).not.toContain("opacity=\"0.26\"");
  });

  it("runs along an edge either way and marks where it arrives", () => {
    const result = drawn(graph([{ run: ["a>b"] }, { run: ["b>a"] }]));
    const [there, back] = timelineOf(result).steps;
    const bead = (step: typeof there) => step!.a.find((action) => action[1] === "e0~b")!;
    expect(Number(bead(there)[5])).toBeLessThan(0);
    expect([bead(back)[4], bead(back)[5]]).toEqual([bead(there)[5], bead(there)[4]]);
    expect(there!.a.some((action) => action[1] === "n1~r" && action[4] === 1)).toBe(true);
    expect(back!.a.some((action) => action[1] === "n0~r" && action[4] === 1)).toBe(true);
  });

  it("moves a part, what is inside it and its leader, and puts a still where the step leaves them", () => {
    const result = drawn(picture([{ move: { lid: [0, -10] }, turn: { lid: 20 } }, { move: { pot: [5, 0] } }]));
    const [lift, slide] = timelineOf(result).steps;
    const keys = (step: typeof lift) => step!.a.map((action) => action[1]);
    expect(keys(lift)).toEqual(expect.arrayContaining(["p2", "l2"]));
    // The soup is inside the pot: its clip goes with the pot.
    expect(keys(slide)).toEqual(expect.arrayContaining(["p0", "p0~x", "l0"]));
    expect(drawn(picture([{ move: { lid: [0, -10] } }]), { step: 1 }).svg).toMatch(/<g data-k="p2" transform="translate\(0 -[\d.]+\)">/);
  });

  it("changes a part's material by a copy that shows in its place", () => {
    const spec = picture([{ set: { soup: "lava" } }, { set: { soup: "water" } }]);
    const result = drawn(spec);
    expect(result.warnings).toEqual([]);
    const [heat, cool] = timelineOf(result).steps;
    expect(heat!.a.some((action) => action[1] === "p2" && action[4] === 1)).toBe(true);
    expect(cool!.a.some((action) => action[1] === "p2" && action[4] === 0)).toBe(true);
    // The label still names the part it was written on.
    expect(drawn(spec, { step: 1 }).svg).toContain(">Soup<");
  });

  it("reveals a figure in a natural order when it only says animate", () => {
    const cases = [
      graph(undefined, { animate: true }),
      { type: "sequence", participants: ["a", "b"], messages: [{ from: "a", to: "b", label: "hi" }, { note: "n", over: ["b"] }, { from: "b", to: "a", label: "yo" }], animate: true },
      { type: "bar", x: ["p", "q"], series: [{ name: "s", values: [1, 2] }, { name: "t", values: [2, 1] }], animate: true },
      { type: "pie", slices: [{ label: "A", value: 1 }, { label: "B", value: 2 }], animate: true },
      { ...picture(undefined), animate: true },
    ];
    for (const spec of cases) {
      const result = drawn(spec);
      const timeline = timelineOf(result);
      checkTimeline(timeline);
      expect(timeline.steps.length).toBeGreaterThan(0);
      expect(timeline.init.length).toBeGreaterThan(0);
      expect(result.mustFix).toEqual([]);
    }
  });

  it("still reads steps as another word for nodes or messages when the figure has no list of its own", () => {
    const flow = drawn({ type: "flow", steps: [{ id: "a", label: "Wash" }, { id: "b", label: "Dry" }], edges: [{ from: "a", to: "b" }] });
    expect(flow.svg).toContain(">Wash<");
    expect(flow.timeline).toBeUndefined();
  });
});

describe("hostile steps", () => {
  it("leaves out what names nothing, and says so", () => {
    const result = drawn(graph([{ show: ["ghost", "a"], run: ["a>ghost", "c>a"], focus: [null, 7, {}] }]));
    expect(result.mustFix.join("\n")).toContain('steps[0].show: "ghost" is not the id of anything');
    checkTimeline(timelineOf(result));
  });

  it("keeps markup in a caption as text, in the SVG and in the panels", () => {
    const caption = `</svg><script>alert(1)</script>' onload='x" <img src=x onerror=y> &lt;`;
    const spec = graph([{ caption, show: ["a"] }]);
    const result = drawn(spec);
    expect(timelineOf(result).steps[0]!.c).toContain("<script>");
    expect(result.svg).not.toMatch(/<script|<img/);
    const attribute = /data-timeline='([^']*)'/.exec(result.svg)![1]!;
    expect(attribute).not.toMatch(/[<>]/);
    expect(result.svg.match(/'/g)!.length).toBe(result.svg.match(/font-family='/g)!.length * 2 + 2);
    const panels = drawn(spec, { stepsAsPanels: true }).svg;
    expect(panels).not.toMatch(/<script|<img/);
    expect(panels).toContain("&lt;script&gt;");
  });

  it("uses an id only to look something up: none reaches the SVG or a key", () => {
    const id = `x" onload="alert(1)`;
    const spec = { type: "flow", nodes: [{ id, label: "A" }, { id: "b", label: "B" }], edges: [{ from: id, to: "b", id: "<e>" }], steps: [{ show: [id, "<e>"], run: [`${id}>b`] }] };
    const result = drawn(spec);
    expect(result.svg).not.toContain("onload");
    expect(result.svg).not.toContain("<e>");
    checkTimeline(timelineOf(result));
  });

  // A spec given as an object is as large as its host lets it be; this one is thousands of actions, not millions.
  it("plays twenty steps of forty names at most, however many are given", () => {
    const many: string[] = [];
    for (let k = 0; k < 400; k++) many.push(k % 2 === 0 ? "a" : "b>c");
    const steps: unknown[] = [];
    for (let k = 0; k < 100; k++) steps.push({ caption: "x".repeat(5000), show: many, hide: many, focus: many, run: many, move: Object.fromEntries(many.map((_, i) => [`m${i}`, [1, 1]])) });
    const start = performance.now();
    const result = drawn(graph(steps));
    expect(performance.now() - start).toBeLessThan(400);
    const timeline = timelineOf(result);
    expect(timeline.steps.length).toBe(LIMITS.steps);
    expect(result.mustFix.join("\n")).toContain("steps: has 100 entries; only the first 20 are played");
    for (const step of timeline.steps) {
      expect(step.c.length).toBeLessThanOrEqual(LIMITS.note);
      expect(step.a.length).toBeLessThan(400);
    }
    checkTimeline(timeline);
    expect(result.warnings.length).toBeLessThanOrEqual(LIMITS.warnings);
  });

  it("ignores moves that are not finite, not small, or not of a part", () => {
    const moves = { lid: [Number.NaN, 1], pot: [1e9, 0], soup: "up", heat: [1, 1], nobody: [1, 1], __proto__: [1, 1] };
    const result = drawn(picture([{ move: moves, turn: { lid: 1e12, pot: "x" }, grow: { lid: -5, soup: 1e9 }, set: { lid: "<b>", pot: 3, soup: "nosuch" } }]));
    checkTimeline(timelineOf(result));
    expect(result.svg).not.toContain("NaN");
    expect(drawn(graph([{ move: { a: [5, 5] }, set: { a: "lava" } }])).warnings.join("\n")).toContain("only a part of a figure or a solid can move");
  });

  it("moves parts that are inside each other, back and forth, without the work growing", () => {
    const steps: unknown[] = [];
    for (let k = 0; k < 20; k++) steps.push({ move: { pot: [k % 2 === 0 ? 10 : 0, 0], soup: [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [0, 0]], lid: [0, -k] }, turn: { soup: k * 360 } });
    const result = drawn(picture(steps));
    const timeline = timelineOf(result);
    checkTimeline(timeline);
    for (const step of timeline.steps) expect(step.a.length).toBeLessThan(20);
    for (let step = 0; step <= 20; step++) expect(drawn(picture(steps), { step }).svg).not.toMatch(/NaN|Infinity/);
  });

  it("takes any value for steps, step and animate without throwing", () => {
    for (const steps of [null, 7, "x", {}, [null, 7, "x", []], [{ show: { a: 1 }, move: [1, 2], turn: "x", set: [] }]]) {
      expect(renderFigure(graph(steps)).ok).toBe(true);
      expect(renderFigure(picture(steps), { stepsAsPanels: true }).ok).toBe(true);
    }
    const spec = graph([{ show: ["a"] }]);
    for (const step of [-5, 1e9, Number.NaN, 1.5]) expect(renderFigure(spec, { step }).ok).toBe(true);
    expect(renderFigure({ ...picture([{ show: ["lid"] }]), panels: [{ title: "x", parts: [] }] }).ok).toBe(true);
  });
});

describe("the help", () => {
  it("says how to write steps and stays short", () => {
    expect(FIGURES_HELP).toContain('"steps"');
    expect([...FIGURES_HELP].length).toBeLessThan(7000);
  });
});
