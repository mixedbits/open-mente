import { describe, expect, it } from "vitest";
import { FIGURE_CHARS } from "../draw/figure.ts";
import { fieldValue, figureAfterJson, figureInSentence, outsideJson, readReplyEnd, SKETCH_CHARS, sketchAfterJson, sketchInSentence } from "./reply-end.ts";

const SKETCH = 'o = circle "O"\nh1 = circle "H"\nh2 = circle "H"\nrow h1 o h2\no -- h1\no -- h2';
const SENTENCES = '"sentences": [{"text": "The sketch below shows the oxygen.", "passage": null, "quote": null}]';
const GOALS = '"goals": [{"title": "Learn how bonds form", "why": "Section 2 assumes it."}]';
const ARTWORKS = '"artworks": [{"artist": "Johannes Vermeer", "title": "The Milkmaid"}]';
const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
const jsonBlock = (body: string) => "```json\n{" + body + "}\n```";
/** The sketch found, from the field or a block. */
const sketchOf = (text: string) => {
  const end = readReplyEnd(text);
  return end.fieldSketch ?? end.blockSketch;
};

describe("the end of a research tutor's reply (SK9)", () => {
  it("takes the sketch from a fenced block after the JSON, as asked, with the JSON's fields", () => {
    const end = readReplyEnd(`${jsonBlock(`${SENTENCES}, ${GOALS}, ${ARTWORKS}`)}\n\n${fenced(SKETCH)}`);
    expect(end).toMatchObject({ blockSketch: SKETCH, fieldSketch: null, sketchProblem: null, readByField: false });
    expect(end.goals).toEqual([{ title: "Learn how bonds form", why: "Section 2 assumes it." }]);
    expect(end.artworks).toEqual([{ artist: "Johannes Vermeer", title: "The Milkmaid" }]);
  });

  it("takes it from a block before the JSON, or a JSON with no fence, too", () => {
    expect(sketchOf(`${fenced(SKETCH)}\n${jsonBlock(SENTENCES)}`)).toBe(SKETCH);
    // Braces in the sketch's arithmetic don't spoil the JSON found around them.
    const braces = 'repeat $i 1..3:\n  circle 3 at ({$i * 20}, 40)';
    const end = readReplyEnd(`{${SENTENCES}, ${GOALS}}\n${fenced(braces)}`);
    expect(end.blockSketch).toBe(braces);
    expect(end.goals).toHaveLength(1);
  });

  it("takes the sketch field as a string, with escaped or real line breaks, or with its fence", () => {
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(SKETCH)}`)).fieldSketch).toBe(SKETCH);
    // Real line breaks inside the string, which JSON forbids.
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": "${SKETCH.replace(/"/g, '\\"')}"`)).fieldSketch).toBe(SKETCH);
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(fenced(SKETCH))}`)).fieldSketch).toBe(SKETCH);
  });

  it("a fence inside the field's string, with real line breaks, is read as the string, unescaped, not as a block", () => {
    const end = readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": "\`\`\`sketch\nrect \\"A\\"\n\`\`\`"`));
    expect(end).toMatchObject({ fieldSketch: 'rect "A"', blockSketch: null, sketchProblem: null });
    // A sentence holding a fence with real line breaks: the block isn't taken from the raw text either.
    const inSentence = readReplyEnd(jsonBlock(`"sentences": [{"text": "Here: \`\`\`sketch\nrect \\"A\\"\n\`\`\`", "passage": null, "quote": null}]`));
    expect(inSentence).toMatchObject({ fieldSketch: null, blockSketch: null, sketchProblem: null });
  });

  it("takes the sketch field as a list of lines, joined", () => {
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(SKETCH.split("\n"))}`)).fieldSketch).toBe(SKETCH);
  });

  it("says why a sketch field of another kind couldn't be read", () => {
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": {"lines": "o = circle"}`))).toMatchObject({ fieldSketch: null, sketchProblem: '"sketch" is neither text nor a list of lines (object)' });
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ["a = rect", 3]`)).sketchProblem).toBe("\"sketch\" is a list that isn't all text");
    const long = "rect 10 10\n".repeat(SKETCH_CHARS / 10);
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(long)}`)).sketchProblem).toMatch(/over 8000/);
  });

  it("a sketch block left open, as when the reply is cut off, is a lost sketch, and the JSON before it is kept", () => {
    const end = readReplyEnd(`${jsonBlock(`${SENTENCES}, ${GOALS}`)}\n\n\`\`\`sketch\no = circle "O"\nh1 = cir`);
    expect(end).toMatchObject({ blockSketch: null, sketchProblem: "a sketch block was left open (the reply may have been cut off)", readByField: false });
    expect(end.goals).toHaveLength(1);
  });

  it("JSON that doesn't parse whole keeps the fields that can be read on their own", () => {
    // A quote in the sketch left unescaped: the sketch can't be read, the goals and artworks before it can.
    const unescaped = readReplyEnd(jsonBlock(`${SENTENCES}, ${GOALS}, ${ARTWORKS}, "sketch": "o = circle "O"\\nrow o"`));
    expect(unescaped).toMatchObject({ fieldSketch: null, readByField: true, sketchProblem: '"sketch" is in JSON that doesn\'t parse' });
    expect(unescaped.goals).toHaveLength(1);
    expect(unescaped.artworks).toHaveLength(1);
    // Cut off in the sketch's string.
    const cut = readReplyEnd("```json\n{" + `${SENTENCES}, ${GOALS}, "drawing": "a = (3, 1)", "sketch": "o = circle \\"O\\"\\nh1 = ci`);
    expect(cut).toMatchObject({ fieldSketch: null, readByField: true, drawing: "a = (3, 1)" });
    expect(cut.goals).toHaveLength(1);
    expect(cut.sketchProblem).not.toBeNull();
  });

  it("no sketch and no sign of one is no problem", () => {
    expect(readReplyEnd(jsonBlock(SENTENCES))).toMatchObject({ fieldSketch: null, blockSketch: null, sketchProblem: null, readByField: false });
    expect(readReplyEnd("not JSON at all")).toMatchObject({ fieldSketch: null, sketchProblem: null, goals: undefined });
    // Unreadable JSON with no "sketch" key: no sign of one.
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, ${GOALS}, "drawing": "a = (1, "2")"`)).sketchProblem).toBeNull();
  });

  it("reads one top-level field on its own, not a key written in a sentence, a goal's why, or an escaped backslash before a quote", () => {
    const text =
      '{"sentences": [{"text": "It says \\"goals\\": none, \\\\", "sketch": 1}], "goals": [{"title": "A, B", "why": "x\\", \\"sketch\\": \\"rect"}], "drawing": null, "sketch": "a\\nb", broken';
    expect(fieldValue(text, "goals")).toEqual([{ title: "A, B", why: 'x", "sketch": "rect' }]);
    expect(fieldValue(text, "drawing")).toBeNull();
    expect(fieldValue(text, "sketch")).toBe("a\nb");
    expect(fieldValue(text, "artworks")).toBeUndefined();
    expect(fieldValue('{"goals": [{"title": "cut', "goals")).toBeUndefined();
    // A key nested in a goal only: not the reply's sketch.
    expect(fieldValue('{"goals": [{"sketch": "rect"}], broken', "sketch")).toBeUndefined();
  });

  it("finds a sketch written inside a sentence, and what the sentence says without it", () => {
    expect(sketchInSentence(`Here it is: ${fenced(SKETCH)} It shows the bonds.`)).toEqual({ sketch: SKETCH, rest: "Here it is: It shows the bonds." });
    expect(sketchInSentence(fenced(SKETCH))).toEqual({ sketch: SKETCH, rest: "" });
    expect(sketchInSentence("No picture here.")).toBeNull();
  });

  it("finds the block around a JSON reply for a tutor with no sketch field (the goal tutor)", () => {
    const reply = '```json\n{"reply": "Like this: ```sketch\\nrect\\n```", "changes": []}\n```';
    expect(outsideJson(reply)).not.toContain("Like this");
    expect(sketchAfterJson(reply)).toBeNull();
    expect(sketchAfterJson(`${reply}\n\n${fenced(SKETCH)}`)).toBe(SKETCH);
  });
});

describe("a figure at the end of a reply (FE4)", () => {
  const FIGURE = '{"type":"flow","title":"Bonds","nodes":[{"id":"o","label":"O"},{"id":"h","label":"H"}],"edges":[{"from":"o","to":"h"}]}';
  const figureFenced = (spec: string) => "```figure\n" + spec + "\n```";

  it("takes a figure block after the JSON, beside a sketch", () => {
    const end = readReplyEnd(`${jsonBlock(SENTENCES)}\n\n${figureFenced(FIGURE)}\n\n${fenced(SKETCH)}`);
    expect(end.figure).toBe(FIGURE);
    expect(end.blockSketch).toBe(SKETCH);
    expect(figureAfterJson(`${jsonBlock(SENTENCES)}\n${figureFenced(FIGURE)}`)).toBe(FIGURE);
  });

  it("takes a figure field: the spec as text, or as the JSON itself", () => {
    expect(readReplyEnd(`{${SENTENCES}, "figure": ${JSON.stringify(FIGURE)}}`).figure).toBe(FIGURE);
    expect(readReplyEnd(`{${SENTENCES}, "figure": ${FIGURE}}`).figure).toBe(FIGURE);
    expect(readReplyEnd(`{${SENTENCES}, "figure": 3}`).figure).toBeNull();
  });

  it("isn't cut by a ``` inside its strings", () => {
    const spec = '{"type":"flow","title":"Fences ``` inside","nodes":[{"id":"a","label":"A"}]}';
    expect(readReplyEnd(`${jsonBlock(SENTENCES)}\n\n${figureFenced(spec)}`).figure).toBe(spec);
  });

  it("leaves out one over the limit", () => {
    const big = JSON.stringify({ type: "flow", title: "x".repeat(FIGURE_CHARS), nodes: [{ id: "a", label: "A" }] });
    expect(readReplyEnd(`${jsonBlock(SENTENCES)}\n\n${figureFenced(big)}`).figure).toBeNull();
  });

  it("finds one written inside a sentence, and the sentence without it", () => {
    expect(figureInSentence(`Here: ${figureFenced(FIGURE)} It shows the bond.`)).toEqual({ figure: FIGURE, rest: "Here: It shows the bond." });
    expect(figureInSentence("No figure.")).toBeNull();
  });
});
