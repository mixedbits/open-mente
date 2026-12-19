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
    expect(examples.length).toBe(10);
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
      // An illustration's panels are one figure's; any other kind is drawn once for each step.
      const nestedFigures = JSON.parse(text).type === "illustration" ? 0 : timeline.steps.length;
      expect(panels.svg.match(/<svg /g)!.length).toBe(nestedFigures + 1);
      expect(panels.svg).toContain(">(a)<");
      expect(panels.svg).not.toContain("data-timeline");
    }
  });

  it("draws an illustration's steps as panels of one grid that fit a card, each label where its part first appears", () => {
    const fourStroke = examples.find((example) => example.name.includes("four-stroke"))!.text;
    const still = drawn(fourStroke, { maxWidth: 680 });
    const panels = drawn(fourStroke, { maxWidth: 680, stepsAsPanels: true });
    expect(panels.mustFix).toEqual([]);
    expect(panels.width).toBe(680);
    // Five steps are two rows of panels, not five figures one under the other.
    expect(panels.height).toBeLessThan(still.height * 2.6);
    for (const tag of ["(a)", "(e)"]) expect(panels.svg).toContain(`>${tag}<`);
    expect(panels.svg.match(/>Piston</g)).toHaveLength(1);
    expect(panels.svg.match(/>Burnt gas out</g)).toHaveLength(1);
    // Four steps are two rows of two.
    const four = picture([{ caption: "one" }, { caption: "two", move: { lid: [0, -10] } }, { caption: "three", hide: ["heat"] }, { caption: "four", set: { soup: "lava" } }]);
    const grid = drawn(four, { maxWidth: 680, stepsAsPanels: true });
    const tags = ["(a)", "(b)", "(c)", "(d)"].map((tag) => {
      const at = new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>\\(${tag[1]}\\)<`).exec(grid.svg);
      return { x: Number(at?.[1]), y: Number(at?.[2]) };
    });
    expect(tags[0]!.y).toBe(tags[1]!.y);
    expect(tags[2]!.y).toBeGreaterThan(tags[0]!.y);
    expect(tags[2]!.x).toBe(tags[0]!.x);
    expect(tags[3]!.x).toBe(tags[1]!.x);
    // The lid (the fourth part, after the copy of the soup in lava) is lifted from the second panel on.
    expect(grid.svg.match(/<g data-k="p3" transform="translate\(0 -[\d.]+\)">/g)).toHaveLength(3);
    expect(grid.svg.match(/>Lid</g)).toHaveLength(1);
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

  it("runs round an edge from a node to itself", () => {
    const spec = { type: "state", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "b", label: "again" }], steps: [{ run: ["b>b"] }] };
    const result = drawn(spec);
    expect(result.warnings).toEqual([]);
    const [again] = timelineOf(result).steps;
    const bead = again!.a.find((action) => action[0] === 3 && action[1] === "e1~b");
    expect(bead).toBeDefined();
    expect(Number(bead![3])).toBeGreaterThan(300);
    // It arrives where it left: that node is marked, and the rest dims.
    expect(again!.a.some((action) => action[1] === "n1~r" && action[4] === 1)).toBe(true);
    expect(again!.a.some((action) => action[1] === "n0" && Number(action[4]) < 1)).toBe(true);
    for (const direction of ["right", "down"]) expect(drawn({ ...spec, direction }).svg).toContain('data-k="e1~b"');
  });

  it("grows the segments of stacked bars, and sweeps the slices of a pie round", () => {
    const stacked = { type: "bar", stacked: true, x: ["a", "b"], series: [{ name: "one", values: [1, 2] }, { name: "two", values: [3, 4] }], animate: true };
    const [first, second] = timelineOf(drawn(stacked)).steps;
    const grown = (step: typeof first, key: string) => step!.a.find((action) => action[0] === 1 && action[1] === key);
    // Each grows from its own foot: the second series from the top of the first.
    expect(grown(first, "s0~0")).toBeDefined();
    expect(Number(grown(second, "s1~0")![6])).toBeLessThan(Number(grown(first, "s0~0")![6]));
    for (const type of ["pie", "donut"]) {
      const pie = { type, slices: [{ label: "A", value: 3 }, { label: "B", value: 1 }, { label: "C", value: 6 }], animate: true };
      const result = drawn(pie);
      const [all] = timelineOf(result).steps;
      const swept = all!.a.filter((action) => action[0] === 2).map((action) => action[1]);
      expect(swept).toEqual(["s0~m", "s1~m", "s2~m"]);
      // One after another, round the circle; each row of the list comes in with its slice.
      const starts = all!.a.filter((action) => action[0] === 2).map((action) => Number(action[2]));
      expect(starts[1]).toBeGreaterThan(starts[0]!);
      expect(all!.a.some((action) => action[0] === 0 && action[1] === "s2~t" && action[4] === 1)).toBe(true);
      expect(result.svg).toContain('<path data-k="s2~m"');
      // Without steps a pie is as it was: no mask, no key.
      expect(drawn({ ...pie, animate: undefined }).svg).not.toMatch(/data-k|<mask/);
    }
    expect(drawn({ type: "pie", slices: [{ label: "All", value: 1 }], animate: true }).svg).toContain('data-k="s0~m"');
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
    expect(heat!.a.some((action) => action[1] === "p2~w" && action[4] === 1)).toBe(true);
    expect(cool!.a.some((action) => action[1] === "p2~w" && action[4] === 0)).toBe(true);
    // The soup is clipped inside the pot: it fades as the one group around its pieces.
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

/** The poses of the action on `key` in a step: each as [dx, dy, degrees, scaleX, scaleY]. */
function posesOf(step: Timeline["steps"][number] | undefined, key: string): number[][] {
  const action = step?.a.find((entry) => entry[0] === 1 && entry[1] === key);
  if (action === undefined) throw new Error(`no pose for ${key}`);
  const numbers = action.slice(7).map(Number);
  const poses: number[][] = [];
  for (let k = 0; k < numbers.length; k += 5) poses.push(numbers.slice(k, k + 5));
  return poses;
}

describe("a link", () => {
  const linked = (link: unknown, steps: unknown, more: object = {}) => ({
    type: "figure",
    parts: [
      { id: "wall", rect: [0, 30, 10, 40], material: "rock" },
      { id: "b", rect: [40, 40, 20, 20], material: "wood", label: "Block" },
      { id: "rod", link, width: 3, material: "steel", label: "Rod", ...more },
    ],
    steps,
  });

  it("is a plain rod between its ends in a figure without steps", () => {
    const result = drawn(linked([[10, 50], "b.left"], undefined));
    expect(result.warnings).toEqual([]);
    expect(result.svg).not.toContain("data-k");
    expect(drawn(linked(["wall.right", "b.left"], undefined, { coils: 5 })).warnings).toEqual([]);
  });

  it("stretches and turns to stay on a part that a step moves", () => {
    // The rod is 30 units long, from [10,50] to the middle of the block's left side.
    const result = drawn(linked([[10, 50], "b.left"], [{ move: { b: [15, 0] } }, { move: { b: [0, 30] } }]));
    expect(result.warnings).toEqual([]);
    const [pull, drop] = timelineOf(result).steps;
    const stretched = posesOf(pull, "p2");
    expect(stretched).toHaveLength(12);
    expect(stretched[11]![3]).toBeCloseTo(1.5, 2);
    expect(stretched[5]![3]).toBeCloseTo(1.25, 2);
    expect(posesOf(pull, "p2~o")[11]![2]).toBeCloseTo(0, 1);
    // Then the block is 30 to the right of the rod's start and 30 below it.
    expect(posesOf(drop, "p2~o")[11]![2]).toBeCloseTo(45, 0);
    expect(posesOf(drop, "p2")[11]![3]).toBeCloseTo(Math.SQRT2, 2);
    // The two move in the same time, so the rod is on the block all the way.
    const lengthOf = (step: typeof pull, key: string) => step!.a.find((action) => action[0] === 1 && action[1] === key)![3];
    expect(lengthOf(drop, "p2~o")).toBe(lengthOf(drop, "p1"));
    checkTimeline(timelineOf(result));
    expect(drawn(linked([[10, 50], "b.left"], [{ move: { b: [0, 30] } }]), { step: 1 }).svg).toMatch(/<g data-k="p2~o" transform="[^"]*rotate\(45\)/);
  });

  it("follows a part fused to one that turns, round the turn", () => {
    const spec = {
      type: "figure",
      parts: [
        { id: "wheel", ellipse: [50, 50, 20], material: "metal" },
        { id: "pin", ellipse: [50, 35, 2], material: "dark", fuse: "wheel" },
        { link: [[50, 0], "pin"], width: 2, material: "steel" },
      ],
      steps: [{ turn: { wheel: 180 } }],
    };
    const [half] = timelineOf(drawn(spec)).steps;
    const carried = posesOf(half, "p2~o");
    // Half-way round the pin is out to one side; at the end it is straight below where it began.
    expect(Math.abs(carried[5]![2]!)).toBeGreaterThan(10);
    expect(carried[11]![2]).toBeCloseTo(0, 1);
    expect(posesOf(half, "p2")[11]![3]).toBeCloseTo(65 / 35, 2);
  });

  it("frames in a part that a step swings out of the drawing", () => {
    const swing = (dx: number) => drawn(linked([[10, 50], "b"], [{ move: { b: [dx, 0] } }]), { maxWidth: 700 });
    // Framed wider at the same width, the drawing is less tall.
    expect(swing(200).height).toBeLessThan(swing(1).height);
  });

  it("says what it cannot attach to, and never throws", () => {
    const lost = drawn(linked(["nobody", "b"], [{ move: { b: [5, 0] } }]));
    expect(lost.notes.join("\n")).toContain('no part to attach to has the id "nobody"');
    const moved = drawn(linked([[10, 50], "b"], [{ move: { rod: [5, 5] }, turn: { rod: 30 } }]));
    expect(moved.warnings.join("\n")).toContain("is a link: it goes where its ends go");
    const hostile = [null, 7, "b", [], ["b"], ["rod", "b"], ["b", "b"], [[1e9, Number.NaN], "b"], [{}, []], ["b.left.left", "<script>"], ["__proto__", "constructor"]];
    for (const link of hostile) {
      const result = renderFigure(linked(link, [{ move: { b: [5, 5] }, turn: { b: 720 }, grow: { b: 3 } }], { coils: 1e9, in: "b", fuse: "wall", repeat: { inside: "b", count: 5 } }));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.svg).not.toMatch(/NaN|Infinity|<script/);
    }
  });
});

describe("the help", () => {
  it("says how to write steps and stays short", () => {
    expect(FIGURES_HELP).toContain('"steps"');
    expect([...FIGURES_HELP].length).toBeLessThan(7000);
  });
});
