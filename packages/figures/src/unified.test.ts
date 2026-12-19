import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DARK, FIGURES_BRIEF, FIGURES_HELP, LIGHT, LIMITS, renderFigure, type RenderResult } from "./index.ts";

const EXAMPLES = new URL("../examples/", import.meta.url).pathname;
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

function example(name: string): string {
  return examples.find((entry) => entry.name === `${name}.json`)!.text;
}

/** Every message the engine writes is `where: what`, on one line. */
const MESSAGE = /^[^:\n]+: [^\n]+$/;

const disc = (extra: object = {}) => ({ ellipse: [50, 40, 12], material: "rock", ...extra });

/** One small spec of each family, to say the same thing of all of them. */
const ONE_OF_EACH = {
  diagram: { type: "flow", title: "T", subtitle: "S", caption: "C", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] },
  sequence: { type: "sequence", title: "T", subtitle: "S", caption: "C", participants: ["a", "b"], messages: [{ from: "a", to: "b", label: "hi" }] },
  chart: { type: "bar", title: "T", subtitle: "S", caption: "C", x: ["p", "q"], series: [{ label: "s", values: [1, 2] }] },
  figure: { type: "figure", title: "T", subtitle: "S", caption: "C", parts: [disc({ label: "Rock" })] },
};

describe("one entry point", () => {
  it("draws every example of every kind, in both themes, with the same shape of result", () => {
    expect(examples.length).toBeGreaterThanOrEqual(26);
    for (const { name, text } of examples) {
      for (const theme of ["light", "dark"] as const) {
        const result = drawn(text, { theme });
        // A 3D figure also answers with the way to draw it again from another side, and where it is seen from.
        const keys = Object.keys(result).filter((key) => key !== "frame" && key !== "view");
        expect(keys.sort(), name).toEqual(["advice", "height", "mustFix", "notes", "ok", "svg", "warnings", "width"]);
        expect(result.frame !== undefined, name).toBe(name.startsWith("solid-"));
        expect(result.warnings, name).toEqual([]);
        expect(result.svg.startsWith("<svg"), name).toBe(true);
        expect(result.svg.endsWith("</svg>"), name).toBe(true);
        expect(result.svg, name).not.toMatch(/NaN|undefined|Infinity/);
      }
    }
  });

  it('reads an illustration as "type": "illustration", under other names, or from its parts alone', () => {
    const parts = [disc()];
    const plain = drawn({ type: "illustration", parts });
    expect(plain.warnings).toEqual([]);
    // The name the type had before the format was fixed, which the specs models wrote use: read without a word.
    expect(drawn({ type: "figure", parts }).warnings).toEqual([]);
    expect(renderFigure({ type: "figure", parts }, { id: "t" })).toEqual(renderFigure({ type: "illustration", parts }, { id: "t" }));
    const untyped = drawn({ parts });
    expect(untyped.warnings).toEqual(['type: missing; read as "illustration" because the spec has parts']);
    expect(untyped.width).toBe(plain.width);
    // A type that is given and wrong is not guessed at.
    const wrong = renderFigure({ type: "pentagram", parts });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.errors[0]).toContain("must be one of: architecture, state, flow, sequence, bar");
  });

  it("takes the same options for every kind", () => {
    for (const [kind, spec] of Object.entries(ONE_OF_EACH)) {
      const svg = drawn(spec, { id: "fig7", theme: "dark" }).svg;
      expect(svg, kind).toContain(`fill="${DARK.canvas}"`);
      expect(svg, kind).not.toContain(`fill="${LIGHT.canvas}"`);
      for (const id of svg.matchAll(/ id="([^"]+)"/g)) expect(id[1], kind).toMatch(/^fig7-[a-z0-9]+$/);
      // An id that is not a plain name is replaced by one made from the spec.
      const hostile = drawn(spec, { id: '"><script>' }).svg;
      expect(hostile, kind).not.toContain("script");
      expect(drawn(spec, { maxWidth: 400 }).width, kind).toBeLessThanOrEqual(400);
      expect(drawn(spec, { maxWidth: Number.NaN }).width, kind).toBe(drawn(spec).width);
    }
    expect(drawn(ONE_OF_EACH.figure, { maxWidth: 640 }).width).toBe(640);
  });

  it("never throws, whatever it is given", () => {
    const junk: unknown[] = [undefined, null, 0, "", "{", "[1]", [], {}, { type: 7 }, { type: "figure" }, { type: "figure", parts: "x" }];
    junk.push({ type: "figure", parts: [null, 3, "x", {}, { blob: "x" }, { ellipse: [] }, { tree: {} }], flows: [null, { path: 3 }], panels: [null, 7] });
    junk.push({ type: "figure", parts: [disc({ repeat: 4, in: {}, fuse: [], anchor: "x", label: {}, cut: "yes" })], labels: 9, columns: "x" });
    junk.push({ type: "flow", nodes: [null, 3, [], {}], edges: [null, 3, { from: {}, to: [] }], groups: [null, 3, {}] });
    junk.push({ type: "sequence", participants: [null, 3, {}], messages: [null, { note: {}, over: 3 }] });
    junk.push({ type: "line", series: [null, 3, { values: "x", points: 7 }], x: "x" });
    for (const input of junk) {
      for (const maxWidth of [undefined, 320, -5, 1e9]) {
        const result = renderFigure(input, { maxWidth });
        if (result.ok) expect(result.svg).not.toMatch(/NaN|undefined|Infinity/);
        else expect(result.errors.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("one design system", () => {
  /** The attributes a text was drawn with, by its content. */
  function styleOf(svg: string, text: string): string {
    const match = new RegExp(`<text([^>]*)>${text}</text>`).exec(svg);
    if (!match) throw new Error(`no text "${text}"`);
    // Where it sits down the page differs with what is above it; everything else is the style.
    return match[1]!.replace(/ y="[^"]*"/, "");
  }

  it("sets the title, subtitle and caption of every kind the same way, on the same surface", () => {
    for (const theme of [LIGHT, DARK]) {
      const svgs = Object.values(ONE_OF_EACH).map((spec) => drawn(spec, { theme: theme.name }).svg);
      for (const text of ["T", "S", "C"]) {
        const styles = new Set(svgs.map((svg) => styleOf(svg, text)));
        expect([...styles], `${text} in ${theme.name}`).toHaveLength(1);
      }
      for (const svg of svgs) {
        expect(svg).toContain(`font-family='${theme.font}'`);
        expect(svg).toContain(`fill="${theme.canvas}" stroke="${theme.groupBorder}"`);
        expect(styleOf(svg, "T")).toContain(`fill="${theme.text}"`);
        expect(styleOf(svg, "C")).toContain(`fill="${theme.textMuted}"`);
      }
    }
  });

  it("draws an illustration's text, leaders and arrows in the theme's colours", () => {
    const spec = {
      type: "figure",
      parts: [disc({ label: "Rock", note: "a note" })],
      flows: [{ path: [[10, 10], [40, 20]], color: "blue", label: "Flow" }],
    };
    for (const theme of [LIGHT, DARK]) {
      const svg = drawn(spec, { theme: theme.name }).svg;
      expect(svg).toContain(`stroke="${theme.leader}"`);
      expect(svg).toContain(`fill="${theme.flows.blue.fill}"`);
      expect(svg).toMatch(new RegExp(`font-weight="600"[^>]*fill="${theme.text}">Rock<`));
      expect(svg).toMatch(new RegExp(`fill="${theme.textMuted}">a note<`));
    }
    expect(LIGHT.flows.blue.fill).toBe(LIGHT.hues.blue.solid);
    expect(LIGHT.flows.blue.fill).toBe(LIGHT.series[0]);
  });

  it("wraps a long title and caption inside the figure instead of running out of it", () => {
    const long = "word ".repeat(60).trim();
    for (const spec of [ONE_OF_EACH.chart, ONE_OF_EACH.figure]) {
      const result = drawn({ ...spec, title: long, caption: long }, { maxWidth: 420 });
      expect(result.width).toBeLessThanOrEqual(420);
      expect(result.svg).toContain("…");
    }
  });
});

describe("lenient reading, the same for every kind", () => {
  it("ignores unknown keys with a warning that names the known ones", () => {
    const cases: [object, string][] = [
      [{ ...ONE_OF_EACH.diagram, colour: "red" }, 'spec: unknown key "colour" ignored (known: version, type, title, subtitle, caption, nodes, edges, groups, direction, steps, animate)'],
      [{ type: "flow", nodes: [{ id: "a", fill: "#f00", shape: "star" }] }, 'nodes[0]: unknown key "fill", "shape" ignored (known: id, label, note, kind, group, color)'],
      [{ type: "flow", nodes: ["a", "b"], edges: [{ from: "a", to: "b", weight: 3 }] }, 'edges[0]: unknown key "weight" ignored (known: id, from, to, label, kind, arrows)'],
      [{ ...ONE_OF_EACH.sequence, lifelines: true }, 'spec: unknown key "lifelines" ignored (known: version, type, title, subtitle, caption, participants, messages, steps, animate)'],
      [{ ...ONE_OF_EACH.chart, colors: ["red"] }, 'spec: unknown key "colors" ignored'],
      [{ type: "bar", x: ["p"], series: [{ label: "s", values: [1], fill: "red" }] }, 'series[0]: unknown key "fill" ignored (known: label, values, points, color)'],
      [{ ...ONE_OF_EACH.figure, background: "black" }, 'spec: unknown key "background" ignored (known: version, type, title, subtitle, caption, labels, columns, parts, flows, panels, steps, animate)'],
      [{ type: "figure", parts: [disc({ fill: "red" })] }, 'parts[0]: unknown key "fill" ignored (known: id, material'],
      [{ type: "figure", parts: [disc()], flows: [{ path: [[0, 0], [30, 30]], dashed: true }] }, 'flows[0]: unknown key "dashed" ignored (known: id, path, color, label, note)'],
    ];
    for (const [spec, warning] of cases) {
      const result = drawn(spec);
      expect(result.warnings.join("\n")).toContain(warning);
      expect(result.svg).not.toMatch(/#f00|star|black/);
    }
  });

  it("reads the other spellings it knows without a word", () => {
    expect(drawn({ type: "flowchart", steps: [{ name: "A", type: "start" }, { name: "B" }], links: [{ source: "A", target: "B", text: "go" }] }).warnings).toEqual([]);
    expect(drawn({ type: "figure", parts: [{ circle: [50, 50, 9], material: "stone" }] }).warnings).toEqual([]);
  });

  it("replaces a name it does not know with the default, and says so", () => {
    const architecture = drawn({ type: "architecture", nodes: [{ id: "a", label: "Ledger", kind: "blockchain" }] });
    expect(architecture.warnings).toHaveLength(1);
    expect(architecture.warnings[0]).toMatch(/^nodes\[0\]\.kind: "blockchain" is not one of: user, client, .*; drawn as a service, or what its label suggests$/);
    const flow = drawn({ type: "flow", nodes: [{ id: "a", kind: "hexagon" }] });
    expect(flow.warnings[0]).toBe('nodes[0].kind: "hexagon" is not one of: start, end, decision, io, step; drawn as a step');
    const figure = drawn({ type: "figure", parts: [disc({ material: "adamantium", shade: "neon" })], flows: [{ path: [[0, 0], [30, 30]], color: "#f00" }] });
    expect(figure.warnings[0]).toMatch(/^parts\[0\]\.material: "adamantium" is not one of: rock, .*; "grey" used$/);
    expect(figure.warnings[1]).toMatch(/^parts\[0\]\.shade: "neon" is not one of: .*; "round" used$/);
    expect(figure.warnings[2]).toMatch(/^flows\[0\]\.color: "#f00" is not one of: red, .*; "dark" used$/);
  });

  it("leaves out what it cannot read and draws the rest", () => {
    const diagram = drawn({ type: "state", nodes: ["a", {}, 7], edges: [{ from: "a", to: "b" }, { from: "a" }] });
    expect(diagram.warnings).toEqual([
      "nodes[1]: has no id and no label; left out",
      "nodes[2]: is not an object; left out",
      'edges[0].to: "b" is not a node; one was made for it',
      'edges[1]: needs both "from" and "to"; left out',
    ]);
    const figure = drawn({ type: "figure", parts: [disc(), { hexagon: [1, 2, 3] }, { rect: [0, 0, "wide", 5] }] });
    expect(figure.warnings).toEqual([
      "parts[1]: needs exactly one shape (blob, poly, path, ellipse, rect, capsule, ring, sector, band, tube, tree, link); left out",
      "parts[2].rect[2]: must be a number",
      "parts[2]: left out: its shape could not be read",
    ]);
  });

  it("refuses only what cannot be drawn at all, in the same words for every kind", () => {
    const refused: [unknown, string][] = [
      ["{", "spec: is not valid JSON at line 1 column 2: expected a \"key\" in double quotes after «{» but the text ends"],
      [[], 'spec: must be a JSON object with a "type"'],
      [{ type: "flow", nodes: Array.from({ length: LIMITS.nodes + 1 }, (_, k) => `n${k}`) }, `nodes: has ${LIMITS.nodes + 1} entries; the limit is ${LIMITS.nodes}`],
      [{ type: "sequence", participants: Array.from({ length: 13 }, (_, k) => `p${k}`) }, "participants: has 13 entries; the limit is 12"],
      [{ type: "pie", slices: Array.from({ length: 13 }, () => ({ label: "a", value: 1 })) }, "slices: has 13 entries; the limit is 12"],
      [{ type: "figure", parts: Array.from({ length: LIMITS.parts + 1 }, () => disc()) }, `parts: has ${LIMITS.parts + 1} entries; the limit is ${LIMITS.parts}`],
      [{ type: "figure", parts: [disc()], flows: Array.from({ length: 17 }, () => ({ path: [[0, 0], [9, 9]] })) }, "flows: has 17 entries; the limit is 16"],
      [{ type: "flow" }, 'nodes: a flow diagram needs a list of { "id", "label" }'],
      [{ type: "figure", parts: [] }, 'parts: nothing to draw: an illustration needs "parts", each with one shape'],
    ];
    for (const [spec, error] of refused) {
      const result = renderFigure(spec);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors).toEqual([error]);
    }
  });

  it("writes every message as `where: what`, a bounded number of times", () => {
    const messy = {
      type: "figure",
      parts: Array.from({ length: LIMITS.parts }, (_, k) => disc({ material: `m${k}`, bogus: k, in: `x${k}`, label: `Part ${k} ${"long ".repeat(20)}` })),
    };
    const result = drawn(messy);
    expect(result.warnings).toHaveLength(LIMITS.warnings);
    expect(result.notes.length).toBeLessThanOrEqual(LIMITS.warnings + LIMITS.notes);
    for (const message of result.notes) expect(message).toMatch(MESSAGE);
    const refused = renderFigure({ type: "figure", parts: Array.from({ length: 500 }, () => 0) });
    if (!refused.ok) for (const message of refused.errors) expect(message).toMatch(MESSAGE);
  });
});

describe("notes for a second look", () => {
  it("start with the warnings, so one list says everything a revised spec could fix", () => {
    const result = drawn({ type: "state", nodes: ["a"], edges: [{ from: "a", to: "b", colour: "red" }] });
    expect(result.warnings).toHaveLength(2);
    expect(result.notes.slice(0, 2)).toEqual(result.warnings);
    expect(result.notes).toContain('edges[0].to: "b" is not a node; one was made for it');
  });

  it("say nothing about a figure with nothing wrong", () => {
    for (const name of ["web-app", "chart-bar", "login-sequence", "figure-04-earth", "figure-00-readme"]) {
      expect(drawn(example(name)).notes, name).toEqual([]);
    }
  });

  it("say when an edge's label found no clear place", () => {
    expect(drawn(example("tcp-states")).notes).toEqual(['edge label "timeout": sits on another edge: no clear place along its edge; shorten or drop it']);
  });

  it("say when a node's text was cut, a loop was dropped, or an edge could not be drawn", () => {
    const notes = drawn({
      type: "architecture",
      nodes: [{ id: "a", label: "A very long label indeed that goes on and on past any card's width and then some more", group: "g" }, "b"],
      groups: [{ id: "g" }],
      edges: [{ from: "b", to: "b", label: "one" }, { from: "b", to: "b", label: "two" }, { from: "g", to: "a" }],
    }).notes;
    expect(notes).toContain('node "a": its label is too long for the node and was cut; shorten it');
    expect(notes).toContain('node "b": has 2 edges to itself; only the first is drawn');
    expect(notes).toContain(`edge "g" to "a": could not be drawn: an edge can't join a group and something inside it`);
  });

  it("say when a figure is wider than it will be shown and its text would be too small", () => {
    const notes = drawn(example("login-sequence"), { maxWidth: 390 }).notes;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^figure: is \d+ px wide; shown at 390 px its text would be [\d.]+ px \(under 11 px\): use fewer participants or shorter labels$/);
    // An illustration and a chart are laid out to the width, so their text stays its size.
    expect(drawn(example("figure-06-water-cycle"), { maxWidth: 390 }).notes.join()).not.toContain("under 11 px");
    expect(drawn(example("chart-scatter"), { maxWidth: 390 }).notes.join()).not.toContain("under 11 px");
  });

  it("say what a chart had to thin or fold", () => {
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const bar = drawn({ type: "bar", x: months, series: [{ label: "s", values: months.map((_, k) => k) }] }, { maxWidth: 420 });
    expect(bar.notes[0]).toMatch(/^x: the names would run into each other, so only every \w+ is written/);
    const pie = drawn({ type: "pie", slices: Array.from({ length: 10 }, (_, k) => ({ label: `s${k}`, value: 10 - k })) });
    expect(pie.notes).toEqual(['slices: more than 7: the last 4 are shown together as "Other"; put the largest first']);
  });

  it("say when a label's leader runs across an arrow", () => {
    const notes = drawn(example("figure-06-water-cycle")).notes;
    expect(notes).toContain(`label "Clouds": its leader runs across flow "Evaporation"; move the part or the flow's path`);
  });

  it("say when a part reaches past the canvas, is hidden, or is labelled at too great a length", () => {
    const notes = drawn({
      type: "figure",
      parts: [
        disc({ label: "Buried" }),
        { rect: [20, 10, 60, 60], material: "water" },
        { ellipse: [140, 40, 8], material: "sand", label: "Mountain" },
        disc({ ellipse: [20, 20, 3], label: "A name that is far too long to fit in a label column however wide the figure may be drawn" }),
      ],
      flows: [{ path: [[10, 10], [10, 10.5]] }],
    }).notes;
    expect(notes).toContain('label "Buried": nothing of its part shows: it is covered by later parts or an arrow; draw it later or move it');
    expect(notes).toContain('part "Mountain": reaches 48 units past the 0–100 width, so the whole drawing is framed wider and drawn smaller');
    expect(notes).toContain('label "A name that is far too long to fit in a…": is too long for its column and was cut; shorten it');
    expect(notes.join("\n")).toMatch(/flows\[0\]: its path is too short to show as an arrow, so it is drawn longer; make it at least \d+ units long/);
  });

  it("say when labels do not fit beside the drawing", () => {
    const parts = Array.from({ length: 19 }, (_, k) => disc({ ellipse: [5 + k * 5, 40, 2], label: `Label ${k}`, note: "a note long enough to wrap over lines in a column" }));
    const notes = drawn({ type: "figure", parts }).notes;
    expect(notes).toContain("labels: 19 on one drawing, where their leaders start to tangle; label only what matters");
    // Labels taller than the drawing are given the height they need: nothing collides, so nothing is said.
    expect(notes.join("\n")).not.toMatch(/need more height/);
    const panels = Array.from({ length: 6 }, () => ({ parts: [disc({ ellipse: [70, 40, 5], label: "A fairly long label" })] }));
    const crowded = drawn({ type: "figure", parts: [disc()], panels, columns: 4 }, { maxWidth: 600 }).notes;
    expect(crowded.join("\n")).toContain("so they are numbered with a key below");
  });

  it("cost little: a figure with every kind of note still draws in a few milliseconds", () => {
    const text = example("figure-06-water-cycle");
    for (let k = 0; k < 30; k++) drawn(text);
    const started = performance.now();
    for (let k = 0; k < 20; k++) drawn(text);
    expect((performance.now() - started) / 20).toBeLessThan(25);
  });
});

describe("the instructions a model is given", () => {
  const readme = readFileSync(new URL("../HELP.md", import.meta.url), "utf8").trim();

  it("are HELP.md, as a string, and short", () => {
    expect(FIGURES_HELP).toBe(readme);
    expect([...FIGURES_HELP].length).toBeLessThan(7000);
    expect([...FIGURES_BRIEF].length).toBeLessThan(1050);
    for (const type of ["architecture", "state", "flow", "sequence", "bar", "line", "area", "scatter", "pie", "donut", "histogram", "plot", "illustration", "solid"]) {
      expect(FIGURES_HELP, type).toContain(`\`${type}\``);
      expect(FIGURES_BRIEF, type).toContain(`\`${type}\``);
    }
  });

  it("give examples that draw without a warning or a note", () => {
    const blocks = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]!);
    expect(blocks).toHaveLength(5);
    for (const block of blocks) {
      const result = drawn(block);
      expect(result.warnings).toEqual([]);
      expect(result.notes).toEqual([]);
    }
  });

  it("name only keys, kinds and materials the reader knows", () => {
    // Every word offered in a list of the help is accepted without a warning.
    const listed = (heading: string): string[] => {
      const match = new RegExp(`${heading}([^.]*)\\.`).exec(readme);
      if (!match) throw new Error(`no list "${heading}"`);
      return match[1]!.split(",").map((word) => word.trim());
    };
    const colours = listed("Colours: ");
    expect(colours).toHaveLength(13);
    // The materials are listed by name, and then every colour is one too.
    const named = listed("Materials: ");
    expect(named.pop()).toBe("and every colour");
    const materials = [...named, ...colours];
    expect(materials).toHaveLength(43);
    for (const material of materials) expect(drawn({ type: "figure", parts: [disc({ material })] }).warnings, material).toEqual([]);
    for (const color of colours) expect(drawn({ type: "figure", parts: [disc()], flows: [{ path: [[0, 0], [30, 30]], color }] }).warnings, color).toEqual([]);
    const kinds = listed("Architecture `kind`: ");
    expect(kinds).toHaveLength(22);
    for (const kind of kinds) expect(drawn({ type: "architecture", nodes: [{ id: "a", kind }] }).warnings, kind).toEqual([]);
  });
});
