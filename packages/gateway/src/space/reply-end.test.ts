import { describe, expect, it } from "vitest";
import { fieldValue, LOST_SKETCH, mentionsPicture, readReplyEnd, SKETCH_CHARS, sketchInSentence } from "./reply-end.ts";
import { hasDrawing, read } from "@openmente/sketch";

const SKETCH = 'o = circle "O"\nh1 = circle "H"\nh2 = circle "H"\nrow h1 o h2\no -- h1\no -- h2';
const SENTENCES = '"sentences": [{"text": "The sketch below shows the oxygen.", "passage": null, "quote": null}]';
const GOALS = '"goals": [{"title": "Learn how bonds form", "why": "Section 2 assumes it."}]';
const ARTWORKS = '"artworks": [{"artist": "Johannes Vermeer", "title": "The Milkmaid"}]';
const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
const jsonBlock = (body: string) => "```json\n{" + body + "}\n```";

describe("the end of a research tutor's reply (SK9)", () => {
  it("takes the sketch from a fenced block after the JSON, as asked, with the JSON's fields", () => {
    const end = readReplyEnd(`${jsonBlock(`${SENTENCES}, ${GOALS}, ${ARTWORKS}`)}\n\n${fenced(SKETCH)}`);
    expect(end).toMatchObject({ sketch: SKETCH, sketchProblem: null, readByField: false });
    expect(end.goals).toEqual([{ title: "Learn how bonds form", why: "Section 2 assumes it." }]);
    expect(end.artworks).toEqual([{ artist: "Johannes Vermeer", title: "The Milkmaid" }]);
  });

  it("takes it from a block before the JSON, or a JSON with no fence, too", () => {
    expect(readReplyEnd(`${fenced(SKETCH)}\n${jsonBlock(SENTENCES)}`).sketch).toBe(SKETCH);
    // Braces in the sketch's arithmetic don't spoil the JSON found around them.
    const braces = 'repeat $i 1..3:\n  circle 3 at ({$i * 20}, 40)';
    const end = readReplyEnd(`{${SENTENCES}, ${GOALS}}\n${fenced(braces)}`);
    expect(end.sketch).toBe(braces);
    expect(end.goals).toHaveLength(1);
  });

  it("takes the sketch field as a string, with escaped or real line breaks, or with its fence", () => {
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(SKETCH)}`)).sketch).toBe(SKETCH);
    // Real line breaks inside the string, which JSON forbids.
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": "${SKETCH.replace(/"/g, '\\"')}"`)).sketch).toBe(SKETCH);
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(fenced(SKETCH))}`)).sketch).toBe(SKETCH);
  });

  it("takes the sketch field as a list of lines, joined", () => {
    const end = readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(SKETCH.split("\n"))}`));
    expect(end.sketch).toBe(SKETCH);
  });

  it("says why a sketch field of another kind couldn't be read", () => {
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": {"lines": "o = circle"}`))).toMatchObject({ sketch: null, sketchProblem: '"sketch" is neither text nor a list of lines (object)' });
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ["a = rect", 3]`)).sketchProblem).toBe("\"sketch\" is a list that isn't all text");
    const long = "rect 10 10\n".repeat(SKETCH_CHARS / 10);
    expect(readReplyEnd(jsonBlock(`${SENTENCES}, "sketch": ${JSON.stringify(long)}`)).sketchProblem).toMatch(/over 8000/);
  });

  it("a sketch block left open, as when the reply is cut off, is a lost sketch, and the JSON before it is kept", () => {
    const end = readReplyEnd(`${jsonBlock(`${SENTENCES}, ${GOALS}`)}\n\n\`\`\`sketch\no = circle "O"\nh1 = cir`);
    expect(end).toMatchObject({ sketch: null, sketchProblem: "a sketch block was left open (the reply may have been cut off)", readByField: false });
    expect(end.goals).toHaveLength(1);
  });

  it("JSON that doesn't parse whole keeps the fields that can be read on their own", () => {
    // A quote in the sketch left unescaped: the sketch can't be read, the goals and artworks before it can.
    const unescaped = readReplyEnd(jsonBlock(`${SENTENCES}, ${GOALS}, ${ARTWORKS}, "sketch": "o = circle "O"\\nrow o"`));
    expect(unescaped).toMatchObject({ sketch: null, readByField: true, sketchProblem: '"sketch" is in JSON that doesn\'t parse' });
    expect(unescaped.goals).toHaveLength(1);
    expect(unescaped.artworks).toHaveLength(1);
    // Cut off in the sketch's string.
    const cut = readReplyEnd("```json\n{" + `${SENTENCES}, ${GOALS}, "drawing": "a = (3, 1)", "sketch": "o = circle \\"O\\"\\nh1 = ci`);
    expect(cut).toMatchObject({ sketch: null, readByField: true, drawing: "a = (3, 1)" });
    expect(cut.goals).toHaveLength(1);
    expect(cut.sketchProblem).not.toBeNull();
  });

  it("no sketch and no sign of one is no problem", () => {
    expect(readReplyEnd(jsonBlock(SENTENCES))).toMatchObject({ sketch: null, sketchProblem: null, readByField: false });
    expect(readReplyEnd("not JSON at all")).toMatchObject({ sketch: null, sketchProblem: null, readByField: true, goals: undefined });
  });

  it("reads one field on its own: strings, lists, objects, null; not a key inside a sentence's text", () => {
    const text = '{"sentences": [{"text": "It says \\"goals\\": none"}], "goals": [{"title": "A, B"}], "drawing": null, "sketch": "a\\nb", broken';
    expect(fieldValue(text, "goals")).toEqual([{ title: "A, B" }]);
    expect(fieldValue(text, "drawing")).toBeNull();
    expect(fieldValue(text, "sketch")).toBe("a\nb");
    expect(fieldValue(text, "artworks")).toBeUndefined();
    expect(fieldValue('{"goals": [{"title": "cut', "goals")).toBeUndefined();
  });

  it("finds a sketch written inside a sentence, and what the sentence says without it", () => {
    expect(sketchInSentence(`Here it is: ${fenced(SKETCH)} It shows the bonds.`)).toEqual({ sketch: SKETCH, rest: "Here it is: It shows the bonds." });
    expect(sketchInSentence(fenced(SKETCH))).toEqual({ sketch: SKETCH, rest: "" });
    expect(sketchInSentence("No picture here.")).toBeNull();
  });

  it("knows a reply that speaks of a picture", () => {
    expect(mentionsPicture([{ text: "The sketch below shows the oxygen." }])).toBe(true);
    expect(mentionsPicture([{ text: "In this diagram, the arrows are bonds." }])).toBe(true);
    expect(mentionsPicture([{ text: "Oxygen has six valence electrons." }])).toBe(false);
  });

  it("the stand-in for a lost sketch draws nothing, so the app says it couldn't be drawn", () => {
    expect(hasDrawing(read(LOST_SKETCH))).toBe(false);
    expect(read(LOST_SKETCH).problems).toEqual([]);
  });
});
