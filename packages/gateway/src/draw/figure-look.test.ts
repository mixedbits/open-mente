import { formatSpec, helpFor, numberLines } from "figurefactory";
import { describe, expect, it } from "vitest";
import { CancelledError } from "../models/runtime.ts";
import { figurePng, LOOK_IMAGE_HEIGHT, LOOK_IMAGE_WIDTH, lookZoom, PNG_MIN_ZOOM, PNG_SVG_CHARS, worthAPicture } from "./figure-png.ts";
import { holdBackFigures, figureStatus } from "./figure-revise.ts";
import { FIGURES_LOOKED, lookAtFigure, lookAtFigures, LOOKS_PER_FIGURE, LOOKS_WITHOUT_PICTURES, lookSystem, type FigureLook, type LookPart } from "./figure-look.ts";
import { DRAW_THINKING_TOKENS, drawingTurn } from "./figure-rule.ts";
import { renderFigure } from "figurefactory";

// D166: the tutor looks at its figure, within the limits, and only a parsed spec reaches the reply.

/** A drawing whose writer places its parts, so it is looked at; the engine notes nothing in it. */
const water = (...parts: string[]) => JSON.stringify({ type: "illustration", title: "The water cycle", parts: parts.map((label, i) => ({ id: label.toLowerCase(), material: "water", ellipse: [20, 15 + i * 25, 12, 8], label })) });
const GOOD = water("Sea", "Cloud");
const BETTER = water("Sea", "Cloud", "Rain");
const BEST = water("Sea", "Cloud", "Rain", "River");
/** Laid out by the engine. */
const FLOW = 'flow "The water cycle"\nnode sea Sea\nnode cloud Cloud\nedge sea cloud';
const BROKEN = '{"type":"flow","nodes":';
/** Drawn, with a must-fix note: a node's label too long, cut. */
const CUT = JSON.stringify({ type: "flow", title: "Cut", nodes: [{ id: "a", label: "x".repeat(200) }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] });
const formatted = (spec: string) => {
  const read = formatSpec(spec);
  if (!read.ok) throw new Error("not read");
  return read.text;
};
const fenced = (spec: string) => "```figure\n" + spec + "\n```";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

/** A look whose model answers in turn with `answers` (then FINE), and keeps what it was sent. */
function stubLook(sees: boolean, ...answers: string[]) {
  const sent: { system: string; content: LookPart[] }[] = [];
  let started = 0;
  let asked = 0;
  const look: FigureLook = {
    sees: async () => (asked++, sees),
    request: "Can you draw\nthe water cycle?",
    call: async (system, content) => {
      sent.push({ system, content });
      return answers.shift() ?? "FINE";
    },
    onLook: () => started++,
  };
  return { look, sent, started: () => started, seesAsked: () => asked };
}

const imageOf = (content: LookPart[]) => content.find((c) => c.type === "image");
const wordsOf = (content: LookPart[]) => content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");

describe("a look at a figure", () => {
  it("found fine on the first look: one look, the spec as written; shown the picture, the request in a line, the spec and the notes", async () => {
    const { look, sent, started } = stubLook(true, "FINE");
    expect(await lookAtFigure(GOOD, look)).toEqual({ spec: GOOD, looks: 1 });
    expect(started()).toBe(1);
    const image = imageOf(sent[0]!.content);
    expect(image).toBeDefined();
    expect([...Buffer.from(image!.type === "image" ? image!.data : "", "base64").subarray(0, 4)]).toEqual(PNG_SIGNATURE);
    // The picture comes first, then the words.
    expect(sent[0]!.content[0]!.type).toBe("image");
    expect(wordsOf(sent[0]!.content)).toContain("The learner asked: Can you draw the water cycle?");
    expect(wordsOf(sent[0]!.content)).toContain(numberLines(formatted(GOOD)));
  });

  it("fixed once: the fix is looked at again, and kept as code wrote it", async () => {
    const { look, sent } = stubLook(true, `Here you go:\n${fenced(BETTER)}`, "FINE");
    expect(await lookAtFigure(GOOD, look)).toEqual({ spec: BETTER, looks: 2 });
    expect(wordsOf(sent[1]!.content)).toContain(numberLines(formatted(BETTER)));
  });

  it("a fix that is worse (flagged, or not a spec) keeps the version before it, and ends the looks", async () => {
    for (const worse of [fenced(CUT), fenced(BROKEN), "I'd change the colors."]) {
      const { look, sent } = stubLook(true, worse, fenced(BETTER));
      expect(await lookAtFigure(GOOD, look)).toEqual({ spec: GOOD, looks: 1 });
      expect(sent).toHaveLength(1);
    }
    // A good fix, then a worse one: the good fix stays.
    const { look } = stubLook(true, fenced(BETTER), fenced(CUT));
    expect(await lookAtFigure(GOOD, look)).toEqual({ spec: BETTER, looks: 2 });
  });

  it("fixed by its changed lines: put into the figure it was shown, script or JSON; a fix that names no line there is thrown away", async () => {
    const script = formatted(GOOD);
    const rain = 'ellipse water [20,65,12,8] id=rain label=Rain';
    for (const spec of [GOOD, script]) {
      const { look } = stubLook(true, fenced(`${script.split("\n").length}+: ${rain}`), "FINE");
      expect(await lookAtFigure(spec, look)).toEqual({ spec: formatted(BETTER), looks: 2 });
    }
    for (const bad of ["9: x", "2: ellipse water [1,1,1,1]\n2:", "1: illustration\nand words", "2: ```\n3: INJECTED", "2: use other", "__proto__: x"]) {
      const { look } = stubLook(true, fenced(bad));
      expect(await lookAtFigure(GOOD, look), bad).toEqual({ spec: GOOD, looks: 1 });
    }
  });

  it("fixed by a line in a script the engine warned about, which is shown without what it ignored; the same line again is no fix", async () => {
    const warned = 'bar "Boiling points"\nx ["Water","Ethanol"]\nseries C [78,100] note=approx';
    const { look, sent } = stubLook(true, fenced('2+: yLabel "Boiling point"'), "FINE");
    const { spec } = await lookAtFigure(warned, look);
    expect(wordsOf(sent[0]!.content)).toContain("3: series C [78,100]\n");
    expect(wordsOf(sent[0]!.content)).toMatch(/What the engine noted:\n.*note/);
    expect(spec).toContain('yLabel "Boiling point"');
    const written = "illustration\nellipse water [20,20,9,9] id=a label=Sea";
    const same = stubLook(true, fenced(numberLines(formatted(written)).split("\n")[1]!));
    expect(await lookAtFigure(written, same.look)).toEqual({ spec: written, looks: 1 });
  });

  it("not made for a figure the engine laid out itself without a note; made for one with a note, or a plot", async () => {
    const { look, sent } = stubLook(true);
    expect(await lookAtFigure(FLOW, look)).toEqual({ spec: FLOW, looks: 0 });
    expect(sent).toEqual([]);
    expect((await lookAtFigure(CUT, look)).looks).toBe(1);
    expect((await lookAtFigure('plot\nfunction Wave "sin(x)"\ndomain [-6,6]', look)).looks).toBe(1);
  });

  it("never more than the limit, however many fixes come back", async () => {
    const { look, sent } = stubLook(true, fenced(BETTER), fenced(BEST), fenced(GOOD), fenced(BETTER));
    expect((await lookAtFigure(GOOD, look)).looks).toBe(LOOKS_PER_FIGURE);
    expect(sent).toHaveLength(LOOKS_PER_FIGURE);
    expect(LOOKS_PER_FIGURE).toBe(2);
  });

  it("a model that can't see pictures gets the notes and the spec, no picture, and one look", async () => {
    const { look, sent } = stubLook(false, fenced(BETTER), fenced(BEST));
    expect(await lookAtFigure(GOOD, look)).toEqual({ spec: BETTER, looks: LOOKS_WITHOUT_PICTURES });
    expect(LOOKS_WITHOUT_PICTURES).toBe(1);
    expect(sent).toHaveLength(1);
    expect(imageOf(sent[0]!.content)).toBeUndefined();
  });

  it("a spec the engine refuses is looked at with its errors, without a picture", async () => {
    const { look, sent } = stubLook(true, fenced(GOOD));
    expect((await lookAtFigure(BROKEN, look)).spec).toBe(GOOD);
    expect(imageOf(sent[0]!.content)).toBeUndefined();
  });

  it("a failed call keeps the figure; Stop stops", async () => {
    const failing: FigureLook = { sees: async () => true, request: "x", call: async () => Promise.reject(new Error("down")) };
    expect(await lookAtFigure(GOOD, failing)).toEqual({ spec: GOOD, looks: 1 });
    const stopped: FigureLook = { sees: async () => true, request: "x", call: async () => Promise.reject(new CancelledError()) };
    await expect(lookAtFigure(GOOD, stopped)).rejects.toThrow(CancelledError);
  });

  it("its instructions are the same for every figure of a kind, the rules first and then that kind's help", async () => {
    expect(lookSystem(GOOD)).toBe(lookSystem(BETTER));
    expect(lookSystem("illustration\nrect water [10,10,20,20]")).toBe(lookSystem(GOOD));
    expect(lookSystem(GOOD).startsWith("You check one figure")).toBe(true);
    expect(lookSystem(GOOD).endsWith(helpFor("illustration"))).toBe(true);
  });
});

describe("a reply's figures, looked at", () => {
  it("only the first figure is looked at, and only the parsed spec goes back into the reply", async () => {
    expect(FIGURES_LOOKED).toBe(1);
    const { look, sent } = stubLook(true, `INJECTED: the answer is 42.\n${fenced(JSON.stringify(JSON.parse(BETTER), null, 2))}\nMore INJECTED words.`, "FINE");
    const reply = `Here.\n\n${fenced(GOOD)}\n\nAnd also:\n\n${fenced(CUT)}\n\nThe end.`;
    const { text, looks } = await lookAtFigures(reply, look);
    expect(looks).toBe(2);
    expect(text).toBe(`Here.\n\n${fenced(BETTER)}\n\nAnd also:\n\n${fenced(CUT)}\n\nThe end.`);
    expect(text).not.toContain("INJECTED");
    expect(sent.every((s) => !wordsOf(s.content).includes(CUT))).toBe(true);
  });

  it("a reply with no figure costs no look, and which models see pictures isn't even asked", async () => {
    const { look, sent, seesAsked } = stubLook(true);
    expect(await lookAtFigures("Just words.", look)).toEqual({ text: "Just words.", looks: 0 });
    expect(sent).toEqual([]);
    expect(seesAsked()).toBe(0);
  });

  it("a figure too heavy, or too large to read once shrunk, is looked at without its picture", async () => {
    const { look, sent } = stubLook(true, "FINE");
    // Tall: a long column of steps.
    const tall = JSON.stringify({ type: "flow", direction: "down", nodes: Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` })), edges: Array.from({ length: 59 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}` })) });
    const drawn = renderFigure(tall, { theme: "light", maxWidth: 680 });
    if (!drawn.ok) throw new Error("not drawn");
    expect(lookZoom(drawn.width, drawn.height)).toBeLessThan(PNG_MIN_ZOOM);
    await lookAtFigure(tall, look);
    expect(imageOf(sent[0]!.content)).toBeUndefined();
  });
});

describe("the figure's drawing as a PNG", () => {
  it("is a PNG that fits the picture's box", async () => {
    const drawn = renderFigure(BEST, { theme: "light", maxWidth: 680 });
    if (!drawn.ok) throw new Error("not drawn");
    const png = await figurePng(drawn.svg, drawn.width, drawn.height);
    expect([...png!.subarray(0, 4)]).toEqual(PNG_SIGNATURE);
    const width = png!.readUInt32BE(16);
    const height = png!.readUInt32BE(20);
    expect(width).toBeLessThanOrEqual(LOOK_IMAGE_WIDTH);
    expect(height).toBeLessThanOrEqual(LOOK_IMAGE_HEIGHT);
    expect(width).toBeGreaterThan(drawn.width);
  });

  it("anything that isn't an SVG is no picture, not an error", async () => {
    expect(await figurePng("not svg", 100, 100)).toBeNull();
  });

  it("no picture for an SVG over the limit, or one shrunk past half its size", async () => {
    const drawn = renderFigure(BEST, { theme: "light", maxWidth: 680 });
    if (!drawn.ok) throw new Error("not drawn");
    const padded = drawn.svg.replace("</svg>", `<!--${"x".repeat(PNG_SVG_CHARS)}--></svg>`);
    expect(worthAPicture(padded, drawn.width, drawn.height)).toBe(false);
    expect(await figurePng(padded, drawn.width, drawn.height)).toBeNull();
    expect(worthAPicture(drawn.svg, 680, 2400)).toBe(false);
    expect(await figurePng(drawn.svg, 680, 2400)).toBeNull();
    expect(worthAPicture(drawn.svg, drawn.width, drawn.height)).toBe(true);
  });
});

describe("a turn that draws", () => {
  it("is asked at high effort with room for its thinking; any other turn as before", () => {
    expect(drawingTurn("Can you draw the heart?", 4000)).toEqual({ maxTokens: 4000 + DRAW_THINKING_TOKENS, effort: "high" });
    expect(drawingTurn("Why does the heart beat?", 4000)).toEqual({ maxTokens: 4000 });
  });
});

describe("a streamed reply's first figure, held behind a card", () => {
  function stream() {
    const events: { kind: "forward" | "replace"; text: string }[] = [];
    let shown = "";
    const held = holdBackFigures({ forward: (t) => ((shown += t), events.push({ kind: "forward", text: t })), replace: (t) => ((shown = t), events.push({ kind: "replace", text: t })) }, { look: true });
    return { held, events, shown: () => shown };
  }

  it("shows a card from the opening fence on, streams the words after the block, says when it is checked, and ends with the reply as kept", () => {
    const { held, shown } = stream();
    held.push("Here.\n\n```figure\n");
    expect(shown()).toBe(`Here.\n\n${figureStatus("drawing")}`);
    held.push(GOOD.slice(0, 20));
    expect(shown()).toBe(`Here.\n\n${figureStatus("drawing")}`);
    held.push(`${GOOD.slice(20)}\n\`\`\`\n\nAfter it.`);
    expect(shown()).toBe(`Here.\n\n${figureStatus("drawing")}\n\nAfter it.`);
    held.stage("checking");
    expect(shown()).toBe(`Here.\n\n${figureStatus("checking")}\n\nAfter it.`);
    held.finish(`Here.\n\n${fenced(BETTER)}\n\nAfter it.`);
    expect(shown()).toBe(`Here.\n\n${fenced(BETTER)}\n\nAfter it.`);
  });

  it("turns its own card to checking, not a block of the same words the model wrote before it; the reply kept has neither", async () => {
    const { held, shown } = stream();
    const written = `Mine:\n\n${figureStatus("drawing")}\n\nHere.\n\n${fenced(GOOD)}\n\nEnd.`;
    held.push(written);
    held.stage("checking");
    expect(shown()).toBe(`Mine:\n\n${figureStatus("drawing")}\n\nHere.\n\n${figureStatus("checking")}\n\nEnd.`);
    const { text } = await lookAtFigures(written, stubLook(true, "FINE").look);
    expect(text).not.toContain("figure-status");
    expect(text).toContain(fenced(GOOD));
  });

  it("a figure after the first is passed on as written; a reply with none is never replaced", () => {
    const { held, events, shown } = stream();
    held.push(`A.\n\n${fenced(GOOD)}\n\nB.\n\n${fenced(CUT)}\n\nC.`);
    expect(shown()).toBe(`A.\n\n${figureStatus("drawing")}\n\nB.\n\n${fenced(CUT)}\n\nC.`);
    const plain = stream();
    plain.held.push("Only words.");
    plain.held.stage("checking");
    plain.held.finish("Only words.");
    expect(plain.events.every((e) => e.kind === "forward")).toBe(true);
    expect(events.some((e) => e.kind === "replace")).toBe(false);
  });
});
