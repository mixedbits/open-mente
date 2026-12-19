import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIGURES_HELP, LIMITS, needsRevision, renderFigure, type RenderResult } from "./index.ts";
import { readJson } from "./repair.ts";
import { READABLE, TYPE } from "./theme.ts";

/**
 * The specs a real model wrote for 18 prompts, first shot and after one look at its own picture
 * (`examples/live`): what the engine has to draw well, since this is what it is given. The two first shots that
 * were not valid JSON are kept as the text they came in.
 */
const LIVE = new URL("../examples/live/", import.meta.url).pathname;
const live = readdirSync(LIVE)
  .sort()
  .map((name) => ({ name, text: readFileSync(LIVE + name, "utf8") }));

/** The width of the card a figure is shown in by the host the live run was made for. */
const CARD = 680;

type Drawn = Extract<RenderResult, { ok: true }>;

function onCard(spec: unknown, maxWidth: number = CARD): Drawn {
  const result = renderFigure(spec, { maxWidth });
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

function liveSpec(name: string): string {
  const found = live.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no live spec ${name}`);
  return found.text;
}

/** The size a node's text is shown at once the figure is fitted to `maxWidth`. */
function shownText(result: Drawn, maxWidth: number = CARD): number {
  return TYPE.node * Math.min(1, maxWidth / result.width);
}

function shownHeight(result: Drawn, maxWidth: number = CARD): number {
  return result.height * Math.min(1, maxWidth / result.width);
}

describe("the specs a real model wrote", () => {
  it("are all here: 32 that parsed, and the two first shots that did not", () => {
    expect(live.filter((entry) => entry.name.endsWith(".json"))).toHaveLength(32);
    expect(live.filter((entry) => entry.name.endsWith(".txt")).map((entry) => entry.name)).toEqual(["11-water-molecule-first.txt", "4-plant-cell-first.txt"]);
  });

  it("all draw, readable on the card, with nothing that has to be fixed", () => {
    for (const { name, text } of live) {
      const result = renderFigure(text, { maxWidth: CARD });
      expect(result.ok, name).toBe(true);
      if (!result.ok) continue;
      expect(result.svg, name).not.toMatch(/NaN|undefined|Infinity/);
      expect(shownText(result), name).toBeGreaterThanOrEqual(READABLE);
      expect(result.mustFix, name).toEqual([]);
      expect(needsRevision(result), name).toBe(false);
    }
  });

  it("draw the two first shots that were not valid JSON, saying what was repaired", () => {
    for (const name of ["4-plant-cell-first.txt", "11-water-molecule-first.txt"]) {
      const result = onCard(liveSpec(name));
      expect(result.warnings, name).toHaveLength(3);
      expect(result.warnings[0], name).toBe("spec: repaired: the JSON was taken from inside the text around it; send the JSON object alone");
      expect(result.warnings[1], name).toMatch(/^spec: repaired: \d "key": value pair\(s\) were written inside an array and were moved out beside it/);
      // They were written before the format was fixed, when an ellipse's turn was spelt "rot": still read, and said once.
      expect(result.warnings[2], name).toMatch(/^parts\[\d+\]: "rot" is read as "turn": write "turn"$/);
    }
  });

  it("lay the wide first shots out to be read: the diagram asked to go right, the long sequence", () => {
    const shortener = onCard(liveSpec("13-url-shortener-first.json"));
    expect(shownText(shortener)).toBeGreaterThanOrEqual(READABLE);
    expect(shortener.advice.join("\n")).toMatch(/direction: "right" would make the text 3\.9 px at 680 px wide, so the diagram is laid out downward/);
    const light = onCard(liveSpec("14-traffic-light-first.json"));
    expect(light.width).toBeLessThanOrEqual(CARD);
    const oauth = onCard(liveSpec("15-oauth-first.json"));
    expect(shownText(oauth)).toBeGreaterThanOrEqual(12);
    expect(oauth.advice).toEqual([]);
  });

  it("draw a state's detail, so two states with one label and two details differ", () => {
    const light = onCard(liveSpec("14-traffic-light-first.json"));
    expect(light.svg).toContain("Walkers: Walk<");
    expect(light.svg).toContain("Walkers: flashing Don&#39;t walk");
  });

  it("set four panels out as a grid on the card, not as a column", () => {
    const before = 1797;
    const engine = onCard(liveSpec("6-four-stroke-first.json"));
    expect(engine.height).toBeLessThan(before / 2);
    expect(engine.svg).toContain("(d)");
  });

  it("no longer say that labels need more height, and keep quiet about 15 labels", () => {
    for (const { name, text } of live) {
      const notes = onCard(text).notes.join("\n");
      expect(notes, name).not.toMatch(/need more height|read best/);
    }
  });

  it("show an arrow that was too short to see, and say so as advice", () => {
    const bridge = onCard(liveSpec("8-bridge-first.json"));
    expect(bridge.advice.join("\n")).toMatch(/flow "Weight of deck \+ traffic": its path is too short to show as an arrow, so it is drawn longer; make it at least \d+ units long/);
  });

  it("keep edges out of group titles", () => {
    for (const name of ["13-url-shortener-first.json", "13-url-shortener-revised.json", "9-transformer-first.json", "9-transformer-revised.json"]) {
      expect(onCard(liveSpec(name)).notes.join("\n"), name).not.toMatch(/runs through the title/);
    }
  });

  it("give a drawing with labels on both sides more than a third of the card", () => {
    const neuron = onCard(liveSpec("1-neuron-first.json"));
    const frame = /<clipPath id="[^"]+"><rect x="[\d.-]+" y="[\d.-]+" width="([\d.]+)"/.exec(neuron.svg);
    expect(Number(frame?.[1])).toBeGreaterThan(CARD * 0.45);
  });
});

describe("a direction is a wish", () => {
  const chain = (count: number, direction?: string) => ({
    type: "architecture",
    direction,
    nodes: Array.from({ length: count }, (_, k) => ({ id: `n${k}`, label: `Service number ${k}` })),
    edges: Array.from({ length: count - 1 }, (_, k) => ({ from: `n${k}`, to: `n${k + 1}` })),
  });

  it("is kept where the text stays readable", () => {
    const short = onCard(chain(3, "right"));
    expect(short.width).toBeGreaterThan(short.height);
    expect(short.advice).toEqual([]);
    const wideCard = onCard(chain(9, "right"), 2400);
    expect(wideCard.width).toBeGreaterThan(wideCard.height);
  });

  it("gives way where it would put the text under 11 px, with a note", () => {
    const long = onCard(chain(9, "right"));
    expect(long.height).toBeGreaterThan(long.width);
    expect(shownText(long)).toBe(TYPE.node);
    expect(long.advice).toHaveLength(1);
    expect(long.advice[0]).toMatch(/^direction: "right" would make the text [\d.]+ px at 680 px wide, so the diagram is laid out downward; leave "direction" out$/);
    expect(needsRevision(long)).toBe(false);
  });

  it("splits a layer too wide both ways, so a hub with many spokes can still be read", () => {
    const spokes = Array.from({ length: 14 }, (_, k) => ({ id: `s${k}`, label: `Spoke service ${k}` }));
    const hub = { type: "architecture", nodes: [{ id: "hub", label: "Hub" }, ...spokes], edges: spokes.map((spoke) => ({ from: "hub", to: spoke.id })) };
    const result = onCard(hub);
    expect(shownText(result)).toBeGreaterThanOrEqual(READABLE);
    expect(result.mustFix).toEqual([]);
    for (const spoke of spokes) expect(result.svg).toContain(spoke.label);
  });
});

describe("a sequence diagram on a narrow card", () => {
  const spec = {
    type: "sequence",
    participants: [
      { id: "a", label: "Browser of the user" },
      { id: "b", label: "Application server" },
      { id: "c", label: "Identity provider" },
    ],
    messages: [
      { from: "a", to: "b", label: "Open the page that needs a signed-in user to see it" },
      { from: "b", to: "c", label: "Ask who this is, giving the code the browser brought back" },
      { from: "c", to: "b", label: "Here is a token", kind: "reply" },
    ],
  };

  it("wraps names and labels and shares the lanes out before it shrinks", () => {
    const wide = onCard(spec, 2000);
    expect(wide.width).toBeGreaterThan(CARD);
    const narrow = onCard(spec);
    expect(narrow.width).toBeLessThanOrEqual(CARD);
    expect(narrow.height).toBeGreaterThan(wide.height);
    expect(narrow.mustFix).toEqual([]);
    // Every word is still there, on more lines.
    expect(narrow.svg).toContain("signed-in");
    expect(narrow.svg).not.toContain("…");
  });

  it("says what was cut when a label is too long even for three lines", () => {
    const long = { ...spec, messages: [{ from: "a", to: "b", label: "word ".repeat(15) + "end" }] };
    const result = onCard(long, 420);
    expect(result.mustFix.join("\n")).toMatch(/message "word word word[^"]*": is too long for 3 lines between its lanes and was cut; shorten it/);
    expect(needsRevision(result)).toBe(true);
  });
});

describe("whether a result is worth another round", () => {
  const disc = (extra: object = {}) => ({ ellipse: [50, 40, 12], material: "rock", ...extra });

  it("is when nothing was drawn", () => {
    expect(needsRevision(renderFigure("{"))).toBe(true);
    expect(needsRevision(renderFigure({ type: "figure", parts: [] }))).toBe(true);
  });

  it("is when something asked for is missing, cut or hidden, or the text is too small", () => {
    const leftOut = onCard({ type: "figure", parts: [disc(), { material: "rock" }] });
    expect(leftOut.mustFix).toEqual(["parts[1]: needs exactly one shape (blob, poly, path, ellipse, rect, capsule, ring, sector, band, tube, tree, link); left out"]);
    const cut = onCard({ type: "flow", nodes: [{ id: "a", label: "word ".repeat(16) }], edges: [] });
    expect(cut.mustFix).toEqual(['node "a": its label is too long for the node and was cut; shorten it']);
    const hidden = onCard({ type: "figure", parts: [disc({ label: "Buried" }), { rect: [20, 10, 60, 60], material: "water" }] });
    expect(hidden.mustFix.join("\n")).toContain("nothing of its part shows");
    const noLength = onCard({ type: "figure", parts: [disc()], flows: [{ path: [[10, 10], [10, 10]], label: "Nowhere" }] });
    expect(noLength.mustFix).toEqual(['flow "Nowhere": has no length, so no arrow is drawn; give its path two points apart']);
    const names = Array.from({ length: 12 }, (_, k) => `Participant number ${k}`);
    const small = onCard({ type: "sequence", participants: names, messages: [{ from: names[0], to: names[11], label: "hello" }] }, 400);
    expect(small.mustFix.join("\n")).toMatch(/figure: is \d+ px wide; shown at 400 px its text would be [\d.]+ px \(under 11 px\)/);
    for (const result of [leftOut, cut, hidden, noLength, small]) expect(needsRevision(result)).toBe(true);
  });

  it("is not when there is only advice, a repair or a replaced word", () => {
    const advised = onCard({ type: "figure", parts: [disc()], flows: [{ path: [[10, 10], [10, 12]], label: "Short" }] });
    expect(advised.advice).toHaveLength(1);
    const repaired = onCard('{"type":"figure","parts":[{"ellipse":[50,40,12,6,"turn":30],"material":"rock"},]}');
    expect(repaired.warnings).toHaveLength(2);
    const replaced = onCard({ type: "flow", nodes: [{ id: "a", label: "A", kind: "wizard" }], edges: [] });
    expect(replaced.warnings).toHaveLength(1);
    for (const result of [advised, repaired, replaced]) expect(needsRevision(result)).toBe(false);
  });

  it("keeps every message in `notes` once, warnings first", () => {
    const result = onCard({ type: "figure", parts: [disc({ label: "Buried" }), { rect: [20, 10, 60, 60], material: "water" }, { material: "rock" }] });
    expect(result.notes).toEqual([...new Set([...result.warnings, ...result.mustFix, ...result.advice])]);
    expect(result.notes.slice(0, result.warnings.length)).toEqual(result.warnings);
    expect(new Set(result.notes).size).toBe(result.notes.length);
  });

  it("says when a figure is much taller than its card", () => {
    const nodes = Array.from({ length: 30 }, (_, k) => ({ id: `n${k}`, label: `Step ${k}` }));
    const edges = nodes.slice(1).map((node, k) => ({ from: `n${k}`, to: node.id }));
    const tall = onCard({ type: "flow", nodes, edges });
    expect(tall.advice.join("\n")).toMatch(/figure: is \d+ px tall at 680 px wide, more than a screen: use fewer nodes, or split it into two diagrams/);
    expect(shownHeight(tall)).toBeGreaterThan(CARD * 1.75);
  });
});

describe("the repair of JSON a model wrote", () => {
  function repaired(text: string): { value: unknown; repairs: string[] } {
    const read = readJson(text);
    if (!read.ok) throw new Error(read.message);
    return { value: read.value, repairs: read.repairs };
  }

  it("leaves valid JSON alone", () => {
    expect(repaired('{"a":[1,2,{"b":"x, ]"}]}')).toEqual({ value: { a: [1, 2, { b: "x, ]" }] }, repairs: [] });
  });

  it("moves a pair written inside an array out to the object the array belongs to", () => {
    expect(repaired('{"ellipse":[82,60,4,2,"rot":30],"material":"leaf"}').value).toEqual({ ellipse: [82, 60, 4, 2], rot: 30, material: "leaf" });
    expect(repaired('{"rect":["r":2,1,2,3,4]}').value).toEqual({ rect: [1, 2, 3, 4], r: 2 });
    expect(repaired('{"a":[[1,"k":"v"],2]}').value).toEqual({ a: [[1], 2], k: "v" });
    expect(repaired('{"a":[1,"k":{"x":[1,2]},2]}').value).toEqual({ a: [1, 2], k: { x: [1, 2] } });
    expect(repaired('{"a":[1,"k":2]}').repairs).toEqual(['1 "key": value pair(s) were written inside an array and were moved out beside it; an array holds numbers only']);
  });

  it("drops a comma before a closing bracket", () => {
    expect(repaired('{"a":[1,2,],"b":{"c":1,},}')).toEqual({ value: { a: [1, 2], b: { c: 1 } }, repairs: ["3 comma(s) before a closing bracket were dropped"] });
  });

  it("takes the JSON out of a fenced block or of prose", () => {
    const spec = { type: "figure", parts: [] };
    expect(repaired("Here it is:\n```figure\n" + JSON.stringify(spec) + "\n```\nDone.").value).toEqual(spec);
    expect(repaired("```\nnot this\n```\n```json\n" + JSON.stringify(spec) + "\n```").value).toEqual(spec);
    expect(repaired(`Sure! ${JSON.stringify(spec)} Hope that helps.`).value).toEqual(spec);
    expect(repaired("```json\n" + JSON.stringify(spec)).value).toEqual(spec);
  });

  it("does not touch what is inside strings", () => {
    expect(repaired('{"a":["x\\"y, ]", "k": 1],}').value).toEqual({ a: ['x"y, ]'], k: 1 });
    expect(repaired('{"label":"[1,2,\\"rot\\":3,]",}').value).toEqual({ label: '[1,2,"rot":3,]' });
  });

  it("does not guess at anything else: a missing comma, a doubled one, single quotes, a bare word", () => {
    for (const text of ['{"a":1 "b":2}', '{"a":[1,,2]}', "{'a':1}", '{"a":tru}', '[1,"a":2]', '{"a":[1,2', "", "   ", "no json here", '{"a":"open'])
      expect(readJson(text).ok, text).toBe(false);
  });

  it("says where the JSON stops being JSON and shows the text around it, on one line", () => {
    const text = '{"type":"figure","parts":[\n{"ellipse":[82,60,4 2],"rot":30,"material":"leaf"}]}';
    const read = readJson(text);
    expect(read).toEqual({ ok: false, message: 'is not valid JSON at line 2 column 21: expected "," or "]" after «arts":[ {"ellipse":[82,60,4 » but found «2],"rot":30,"material":"leaf»' });
    const refused = renderFigure("{\n\"type\": \"flow\",\n\"nodes\": [}\n");
    expect(refused).toEqual({ ok: false, errors: ['spec: is not valid JSON at line 3 column 11: expected a value or "]" after «{ "type": "flow", "nodes": [» but found «}»'], warnings: [] });
  });

  it("gives the same answer through the engine as a spec written right", () => {
    const right = onCard('{"type":"figure","parts":[{"ellipse":[50,40,12,6],"turn":30,"material":"rock"}]}', 700);
    const slipped = onCard('Here:\n```figure\n{"type":"figure","parts":[{"ellipse":[50,40,12,6,"turn":30],"material":"rock",},]}\n```', 700);
    expect(slipped.width).toBe(right.width);
    expect(slipped.height).toBe(right.height);
    expect(slipped.warnings).toHaveLength(3);
  });
});

describe("the repair, given hostile text", () => {
  /** Runs `work` and fails if it took longer than a readable spec ever could. */
  function quickly<T>(work: () => T, budgetMs = 400): T {
    const started = performance.now();
    const result = work();
    expect(performance.now() - started).toBeLessThan(budgetMs);
    return result;
  }

  const AT_LIMIT = LIMITS.input;

  it("refuses text over the limit before reading any of it", () => {
    const result = quickly(() => renderFigure("[".repeat(AT_LIMIT + 1)));
    expect(result).toEqual({ ok: false, errors: [`spec: is ${AT_LIMIT + 1} characters; the limit is ${AT_LIMIT}`], warnings: [] });
  });

  it("does bounded work on the worst text the limit allows", () => {
    const hostile = [
      "[".repeat(AT_LIMIT),
      "{".repeat(AT_LIMIT),
      "]".repeat(AT_LIMIT),
      ",".repeat(AT_LIMIT),
      '"'.repeat(AT_LIMIT),
      '"a":'.repeat(AT_LIMIT / 4),
      '["a":'.repeat(AT_LIMIT / 5),
      '{"a":['.repeat(AT_LIMIT / 6),
      "[1,".repeat(AT_LIMIT / 3),
      "```".repeat(AT_LIMIT / 3),
      "```\n".repeat(AT_LIMIT / 4),
      "{}".repeat(AT_LIMIT / 2),
      "\\".repeat(AT_LIMIT),
      '{"a":"' + "\\".repeat(AT_LIMIT - 10),
      " ".repeat(AT_LIMIT),
      "\n".repeat(AT_LIMIT - 1) + "x",
      '{"a":[' + '1,"k":2,'.repeat(AT_LIMIT / 9) + "]}",
      '{"a":[' + '"k":[[[[[[[[1]]]]]]]],'.repeat(AT_LIMIT / 24) + "]",
      "x{" + '"a":1,'.repeat(AT_LIMIT / 7) + "}",
    ];
    for (const text of hostile) {
      expect(text.length).toBeLessThanOrEqual(AT_LIMIT);
      const result = quickly(() => renderFigure(text));
      expect(result.ok, text.slice(0, 24)).toBe(false);
      if (!result.ok) {
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]!.length).toBeLessThan(260);
        expect(result.errors[0]).toMatch(/^[^:\n]+: [^\n]+$/);
      }
    }
  });

  it("gives up on brackets nested deeper than any spec, closed or not", () => {
    for (const depth of [65, 300, 50_000]) {
      const closed = '{"a":' + "[".repeat(depth) + '"k":1' + "]".repeat(depth) + "}";
      const result = quickly(() => readJson(closed));
      expect(result.ok, String(depth)).toBe(false);
    }
    // Deep and valid is the parser's to read, not the repair's.
    expect(readJson("[".repeat(60) + "]".repeat(60)).ok).toBe(true);
  });

  it("lifts many pairs in one pass", () => {
    const pairs = 20_000;
    const read = quickly(() => readJson('{"a":[' + '"k":2,'.repeat(pairs) + "1]}"));
    expect(read).toEqual({ ok: true, value: { a: [1], k: 2 }, repairs: [`${pairs} "key": value pair(s) were written inside an array and were moved out beside it; an array holds numbers only`] });
  });

  it("treats what it lifts and what it shows as text: markup stays inert", () => {
    const attack = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const lifted = onCard(`{"type":"figure","title":${JSON.stringify(attack)},"parts":[{"ellipse":[50,40,12,6,"label":${JSON.stringify(attack)},"onload":"alert(1)","rot":"javascript:alert(1)"],"material":"rock"}]}`);
    // The text is there as text; no element or attribute comes of it.
    expect(lifted.svg).not.toMatch(/<script|<img|\son\w+="|javascript:/);
    expect(lifted.svg).toContain("&lt;script&gt;");
    expect(lifted.warnings.join("\n")).toContain('unknown key "onload" ignored');
    // The pair moved out cannot reach past the part it was written in.
    const scoped = readJson('{"type":"figure","parts":[{"ellipse":[1,2,3,"type":"evil","__proto__":{"x":1}]}]}');
    expect(scoped.ok && (scoped.value as { type: string }).type).toBe("figure");
    expect(({} as { x?: number }).x).toBeUndefined();
    const refused = renderFigure(`{"a":${attack}\u0000\u001b[31m\u2028}`);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.errors[0]).not.toMatch(/[\u0000-\u001f\u2028\u2029]/);
  });

  it("never throws, whatever the bytes", () => {
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    const alphabet = ['{', '}', '[', ']', ',', ':', '"', '\\', "1", "a", " ", "\n", "```", '"k":', "true", "null", "-", ".", "e", "\u0000", "<", "é"];
    for (let round = 0; round < 3000; round++) {
      let text = "";
      const length = next() % 40;
      for (let k = 0; k < length; k++) text += alphabet[next() % alphabet.length];
      const read = readJson(text);
      if (!read.ok) expect(read.message).toMatch(/^is not valid JSON at line \d+ column \d+: expected /);
      expect(() => renderFigure(text)).not.toThrow();
    }
  });
});

describe("the help a model is given", () => {
  it("stays within what a prompt can carry", () => {
    expect([...FIGURES_HELP].length).toBeLessThan(7000);
  });

  it("says what the live run showed a model needs to be told", () => {
    expect(FIGURES_HELP).toContain("A shape's array holds numbers only");
    expect(FIGURES_HELP).toContain('{"ellipse":[40,30,6,3],"turn":30}');
    expect(FIGURES_HELP).toContain("Leave `direction`");
    expect(FIGURES_HELP).toContain("680 px wide");
    expect(FIGURES_HELP).toContain("Keep names and messages short");
    expect(FIGURES_HELP).toContain("at least 15 units\nlong, kept off labelled parts");
    expect(FIGURES_HELP).toContain("Maps are not a strength");
    // No shape is shown with an option inside its array.
    expect(FIGURES_HELP).not.toMatch(/\[[^\]]*"(turn|rot|r|width|inner)"\s*:/);
  });

  it("has a worked example that draws clean, the turn beside the array", () => {
    const example = /```json\n(\{"type":"illustration"[\s\S]*?)\n```/.exec(FIGURES_HELP)?.[1] ?? "";
    expect(example).toContain('"ellipse":[0,0,2.4,1.6],"turn":20');
    const result = onCard(example);
    expect(result.warnings).toEqual([]);
    expect(result.mustFix).toEqual([]);
  });
});
