import { describe, expect, it } from "vitest";
import { applyChange, ChangeOpSchema, ChangeRefused, repaired, tryChange, whyRunStays, type ChangeOp } from "./copy-changes.ts";
import type { Block } from "./reader.ts";

// Changes to a reader's copy (RT2, D138): each operation, and code's checks that the author's sentences stay.

const p = (text: string, type: Block["type"] = "paragraph"): Block => ({ type, text });

/** The result of one change, or the reason it was refused. */
function change(blocks: Block[], ...ops: ChangeOp[]): Block[] | string {
  try {
    return applyChange(blocks, ops).blocks;
  } catch (err) {
    if (err instanceof ChangeRefused) return `refused: ${err.message}`;
    throw err;
  }
}

const COPY = [
  p("Sleep and memory", "heading"),
  p("Sleep after learning helps memory. Journal of Sleep Research The effect was not found in mice."),
  p("Participants who slept recalled 20% more words than those who stayed awake, in exam- ple after exam- ple."),
  p("Share on Facebook Share on Twitter"),
  p("The results were clear and the"),
  p("method was simple."),
];

describe("the operations (RT2)", () => {
  it("takes out a whole block, whatever it says", () => {
    expect(change(COPY, { op: "remove", block: 3 })).toEqual([COPY[0], COPY[1], COPY[2], COPY[4], COPY[5]]);
  });

  it("takes out a run of page furniture inside a sentence, and nothing else", () => {
    const [, block] = change(COPY, { op: "take_out", block: 1, text: "Journal of Sleep Research" }) as Block[];
    expect(block!.text).toBe("Sleep after learning helps memory. The effect was not found in mice.");
  });

  it("takes out whole sentences only", () => {
    const [, block] = change(COPY, { op: "remove_sentence", block: 1, sentence: "Sleep after learning helps memory." }) as Block[];
    expect(block!.text).toBe("Journal of Sleep Research The effect was not found in mice.");
    expect(change(COPY, { op: "remove_sentence", block: 1, sentence: "learning helps memory." })).toMatch(/^refused: Only whole sentences/);
    expect(change(COPY, { op: "remove_sentence", block: 1, sentence: "Sleep after learning" })).toMatch(/^refused: Only whole sentences/);
    // After an abbreviation, a full stop isn't the end of a sentence.
    expect(change([p("Ask Dr. No pills were given.")], { op: "remove_sentence", block: 0, sentence: "No pills were given." })).toMatch(/^refused: Only whole sentences/);
    expect(change([p("It works.")], { op: "remove_sentence", block: 0, sentence: "It works." })).toMatch(/take out the block instead/);
  });

  it("moves blocks before or after another", () => {
    const moved = change(COPY, { op: "move", blocks: [4, 5], after: 0 }) as Block[];
    expect(moved.map((b) => b.text.slice(0, 12))).toEqual(["Sleep and me", "The results ", "method was s", "Sleep after ", "Participants", "Share on Fac"]);
    const before = change(COPY, { op: "move", blocks: [3], before: 1 }) as Block[];
    expect(before[1]).toEqual(COPY[3]);
    expect(change(COPY, { op: "move", blocks: [5, 4], after: 0 })).toMatch(/aren't next to each other/);
    expect(change(COPY, { op: "move", blocks: [3], after: 3 })).toMatch(/next to themselves/);
    expect(change(COPY, { op: "move", blocks: [3] })).toMatch(/after one block or before one/);
  });

  it("splits a block between words, and merges blocks next to each other", () => {
    const at = COPY[1]!.text.indexOf("Journal");
    const split = change(COPY, { op: "split", block: 1, at }) as Block[];
    expect(split[1]).toEqual(p("Sleep after learning helps memory."));
    expect(split[2]).toEqual(p("Journal of Sleep Research The effect was not found in mice."));
    expect(change(COPY, { op: "split", block: 1, at: at + 2 })).toMatch(/only be split between words/);
    const merged = change(COPY, { op: "merge", blocks: [4, 5] }) as Block[];
    expect(merged.at(-1)).toEqual(p("The results were clear and the method was simple."));
    expect(change(COPY, { op: "merge", blocks: [3, 5] })).toMatch(/aren't next to each other/);
    // A block keeps its number after earlier operations: the merge names the blocks as they were proposed.
    const both = change(COPY, { op: "remove", block: 3 }, { op: "merge", blocks: [4, 5] }) as Block[];
    expect(both).toHaveLength(4);
  });

  it("changes what a block is, but only a block of prose", () => {
    expect((change(COPY, { op: "retype", block: 4, to: "heading" }) as Block[])[4]).toEqual(p("The results were clear and the", "heading"));
    expect(change(COPY, { op: "retype", block: 0, to: "heading" })).toMatch(/already a heading/);
    expect(change([p("x = 1", "code")], { op: "retype", block: 0, to: "paragraph" })).toMatch(/is a code/);
  });

  it("rebuilds a table from lines of cells, holding exactly their words", () => {
    const lines = [p("Largest wolves"), p("Place Mass"), p("Alaska 79 kg"), p("Spain 70 kg")];
    const [table] = change(lines, { op: "table", blocks: [0, 1, 2, 3], caption: "Largest wolves", head: 1, rows: [["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70 kg"]] }) as Block[];
    expect(table).toMatchObject({ type: "table", caption: "Largest wolves", head: 1 });
    expect(table!.rows).toEqual([[{ text: "Place", header: true }, { text: "Mass", header: true }], [{ text: "Alaska" }, { text: "79 kg" }], [{ text: "Spain" }, { text: "70 kg" }]]);
    expect(table!.text).toBe("Largest wolves\n| Place | Mass |\n|---|---|\n| Alaska | 79 kg |\n| Spain | 70 kg |");
    expect(change(lines, { op: "table", blocks: [0, 1, 2, 3], head: 1, rows: [["Place", "Mass"], ["Alaska"], ["Spain", "70 kg"]] })).toMatch(/same number of cells/);
  });

  it("joins a word split at a line end, keeping the hyphen when it belongs", () => {
    expect((change(COPY, { op: "join", block: 2, word: "exam- ple" }) as Block[])[2]!.text).toBe("Participants who slept recalled 20% more words than those who stayed awake, in example after example.");
    expect((change([p("A well- known result.")], { op: "join", block: 0, word: "well- known", hyphen: true }) as Block[])[0]!.text).toBe("A well-known result.");
  });

  it("repairs characters read wrongly from a PDF", () => {
    const pdf = [p("The ï¬rst ï¬\u0081nding wasnâ€™t signiﬁcant: cafÃ© owners agreed.")];
    let blocks = change(pdf, { op: "repair", block: 0, from: "ï¬\u0081" }, { op: "repair", block: 0, from: "ï¬" }, { op: "repair", block: 0, from: "â€™" }) as Block[];
    blocks = change(blocks, { op: "repair", block: 0, from: "ﬁ" }, { op: "repair", block: 0, from: "Ã©" }) as Block[];
    expect(blocks[0]!.text).toBe("The first finding wasn’t significant: café owners agreed.");
    expect(repaired("â€œ")).toBe("“");
    // "ï¬" alone is "fi"; before "‚" it is the start of "fl", and repairing it alone would change the word's letters.
    expect(change([p("The ï¬‚ow and the ï¬rst.")], { op: "repair", block: 0, from: "ï¬" })).toMatch(/part of longer characters/);
    expect((change([p("The ï¬‚ow and the ï¬rst.")], { op: "repair", block: 0, from: "ï¬‚" }) as Block[])[0]!.text).toBe("The flow and the ï¬rst.");
    expect(repaired("é")).toBeNull();
  });

  it("says of each operation in a proposal whether it was made or why not", () => {
    const tried = tryChange(COPY, [{ op: "remove", block: 3 }, { op: "take_out", block: 1, text: "was not found" }, { op: "merge", blocks: [4, 5] }]);
    expect(tried.outcomes.map((o) => o.refused)).toEqual([null, expect.stringMatching(/“not”/), null]);
    expect(tried.blocks).toHaveLength(4);
    expect(tried.taken).toEqual(["Share on Facebook Share on Twitter"]);
  });
});

describe("the checks keep the author's sentences as they are (RT2)", () => {
  it("refuses a table that sneaks in a word, changes a number or drops one", () => {
    const lines = [p("Place Mass"), p("Alaska 79 kg"), p("Spain 70 kg")];
    const table = (rows: string[][]) => change(lines, { op: "table", blocks: [0, 1, 2], head: 1, rows });
    expect(table([["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70 kg (disputed)"]])).toMatch(/“\(disputed\)” isn't in the text/);
    expect(table([["Place", "Mass"], ["Alaska", "97 kg"], ["Spain", "70 kg"]])).toMatch(/the text has “79” where the table has “97”/);
    expect(table([["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", ""]])).toMatch(/missing/);
    expect(table([["Place", "Mass"], ["Spain", "70 kg"], ["Alaska", "79 kg"]])).toMatch(/^refused/);
    expect(change(lines, { op: "table", blocks: [0, 1, 2], caption: "Wolves are dangerous", head: 1, rows: [["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70 kg"]] })).toMatch(/^refused/);
  });

  it("refuses to take out a run with a number or a negation, or a single word", () => {
    const text = "The drug did not reduce mortality by 40 percent in two trials, and never in children.";
    for (const run of ["did not", "by 40", "40 percent", "in two trials", "and never", "mortality"]) {
      expect(change([p(text)], { op: "take_out", block: 0, text: run }), run).toMatch(/^refused/);
    }
    expect(whyRunStays("isn't significant")).toMatch(/“isn't”/);
    expect(whyRunStays("wasn’t found")).toMatch(/“wasn’t”/);
    expect(whyRunStays("ne marche pas")).toMatch(/“ne”/);
    expect(whyRunStays("one hundred")).toMatch(/number/);
    expect(whyRunStays("Share on Twitter")).toBeNull();
  });

  it("only takes out a run that is there, once, as whole words", () => {
    expect(change([p("A treatment that works.")], { op: "take_out", block: 0, text: "treat ment" })).toMatch(/doesn't have/);
    expect(change([p("Cookies policy. Accept cookies policy. It works.")], { op: "take_out", block: 0, text: "s policy" })).toMatch(/doesn't have/);
    expect(change([p("Read more here. Read more here. The end.")], { op: "take_out", block: 0, text: "Read more here." })).toMatch(/more than once/);
  });

  it("joins only a hyphen and a space inside a word", () => {
    const block = [p("This is pre- and post-war history, not a single- word thing.")];
    expect(change(block, { op: "join", block: 0, word: "pre- and" })).toMatch(/hyphen left open/);
    expect(change(block, { op: "join", block: 0, word: "not a" })).toMatch(/^refused: A join takes/);
    expect(change(block, { op: "join", block: 0, word: "single- word thing" })).toMatch(/^refused: A join takes/);
    expect(change(block, { op: "join", block: 0, word: "single-  wo" })).toMatch(/doesn't have/);
    expect(change([p("Results 19- 20 held.")], { op: "join", block: 0, word: "19- 20" })).toMatch(/^refused: A join takes/);
  });

  it("never touches digits or plain letters when repairing", () => {
    const block = [p("Mortality fell 40% (Ã©tude 2).")];
    expect(change(block, { op: "repair", block: 0, from: "40" })).toMatch(/no digits/);
    expect(change(block, { op: "repair", block: 0, from: "Ã©t" })).toMatch(/no digits, spaces or plain letters/);
    expect(change(block, { op: "repair", block: 0, from: "²" })).toMatch(/^refused/);
    // Bytes that decode to a digit aren't a repair either.
    expect(change([p("xÂ²")], { op: "repair", block: 0, from: "Â²" })).toMatch(/^refused/);
  });

  it("refuses blocks that aren't in the copy, or were taken out by an earlier step", () => {
    expect(change(COPY, { op: "remove", block: 40 })).toMatch(/Block 40 isn't in the copy/);
    expect(change(COPY, { op: "remove", block: 3 }, { op: "retype", block: 3, to: "heading" })).toMatch(/Block 3 isn't in the copy/);
    expect(change(COPY)).toMatch(/nothing to change/);
  });

  it("is inert data: no field the operations don't have, and no other kind of operation", () => {
    expect(ChangeOpSchema.safeParse({ op: "replace", block: 1, find: "not", with: "" }).success).toBe(false);
    expect(ChangeOpSchema.safeParse({ op: "remove", block: 1, html: "<script>alert(1)</script>" }).success).toBe(false);
    expect(ChangeOpSchema.safeParse({ op: "retype", block: 1, to: "script" }).success).toBe(false);
    expect(ChangeOpSchema.safeParse({ op: "take_out", block: 1, text: "a", pattern: ".*" }).success).toBe(false);
  });
});
