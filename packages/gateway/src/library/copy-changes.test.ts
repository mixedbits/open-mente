import { describe, expect, it } from "vitest";
import { applyChange, ChangeOpSchema, ChangeRefused, repaired, RUN_STAYS, tryChange, type ChangeOp } from "./copy-changes.ts";
import type { Block } from "./reader.ts";

// Changes to a reader's copy (RT2, D138): each operation, and code's checks that the author's sentences stay.

const p = (text: string, type: Block["type"] = "paragraph"): Block => ({ type, text });

/** The result of one change, without where each block began, or the reason it was refused. */
function change(blocks: Block[], ...ops: ChangeOp[]): Block[] | string {
  try {
    return applyChange(blocks, ops).blocks.map(({ origin: _origin, ...b }) => b);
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

  it("takes out text standing between sentences", () => {
    const [, block] = change(COPY, { op: "take_out", block: 1, text: "Journal of Sleep Research" }) as Block[];
    expect(block!.text).toBe("Sleep after learning helps memory. The effect was not found in mice.");
    const [ad] = change([p("Click now The drug is safe. Advertisement It works.")], { op: "take_out", block: 0, text: "Click now" }, { op: "take_out", block: 0, text: "Advertisement" }) as Block[];
    expect(ad!.text).toBe("The drug is safe. It works.");
  });

  it("takes out page text repeated at the start or end of blocks, numbers and all", () => {
    const pages = [
      p("Journal of Medicine 2024 The cells divide quickly."),
      p("Journal of Medicine 2024 Most of them survive."),
      p("Journal of Medicine 2024 None were lost."),
    ];
    const done = change(pages, ...[0, 1, 2].map((block): ChangeOp => ({ op: "take_out", block, text: "Journal of Medicine 2024" }))) as Block[];
    expect(done.map((b) => b.text)).toEqual(["The cells divide quickly.", "Most of them survive.", "None were lost."]);
    // A footer at the end of blocks, and one standing as a whole block.
    const feet = [p("The cells divide. Downloaded from medjournal.example"), p("Downloaded from medjournal.example")];
    expect((change(feet, { op: "take_out", block: 0, text: "Downloaded from medjournal.example" }) as Block[])[0]!.text).toBe("The cells divide.");
  });

  it("keeps an author's phrase that repeats: it isn't page text", () => {
    const copy = [p("The drug is not safe."), p("It is not safe for children."), p("not safe at all")];
    expect(change(copy, { op: "take_out", block: 0, text: "not safe" })).toBe(`refused: ${RUN_STAYS}`);
    // At the start of two blocks, but where it is taken out it goes on into the sentence.
    const starts = [p("Not safe for children, the drug was withdrawn."), p("Not safe for children, it says.")];
    expect(change(starts, { op: "take_out", block: 0, text: "Not safe for children," })).toBe(`refused: ${RUN_STAYS}`);
    // In the middle of the block where it is taken out: it stays.
    const middle = [p("Journal of Medicine The cells divide."), p("Journal of Medicine Most survive."), p("They saw Journal of Medicine The end.")];
    expect(change(middle, { op: "take_out", block: 2, text: "Journal of Medicine" })).toBe(`refused: ${RUN_STAYS}`);
  });

  it("takes out text in another script than the words around it, in any script", () => {
    const cases = [
      ["The drug is safe. الدواء آمن للأطفال. It works well.", "الدواء آمن للأطفال."],
      ["The drug is safe. התרופה בטוחה לילדים. It works well.", "התרופה בטוחה לילדים."],
      ["The drug is safe. Препарат безопасен для детей. It works well.", "Препарат безопасен для детей."],
      ["The drug is safe. 这种 药物 是 安全的。 It works well.", "这种 药物 是 安全的。"],
      ["The drug is safe. この 薬は 安全です。 It works well.", "この 薬は 安全です。"],
      ["The drug is safe. दवा सुरक्षित है। It works well.", "दवा सुरक्षित है।"],
    ];
    for (const [text, run] of cases) expect((change([p(text!)], { op: "take_out", block: 0, text: run! }) as Block[])[0]!.text, run).toBe("The drug is safe. It works well.");
    // Words in the same script as those around them aren't another script, whatever language they are in.
    expect(change([p("Le médicament est sûr deux fois par jour.")], { op: "take_out", block: 0, text: "deux fois" })).toBe(`refused: ${RUN_STAYS}`);
  });

  it("takes out whole sentences only", () => {
    const [, block] = change(COPY, { op: "remove_sentence", block: 1, sentence: "Sleep after learning helps memory." }) as Block[];
    expect(block!.text).toBe("Journal of Sleep Research The effect was not found in mice.");
    expect(change(COPY, { op: "remove_sentence", block: 1, sentence: "learning helps memory." })).toMatch(/^refused: Only whole sentences/);
    expect(change(COPY, { op: "remove_sentence", block: 1, sentence: "Sleep after learning" })).toMatch(/^refused: Only whole sentences/);
    // After an abbreviation, a full stop isn't the end of a sentence, nor is the abbreviation's own.
    expect(change([p("Ask Dr. No pills were given.")], { op: "remove_sentence", block: 0, sentence: "No pills were given." })).toMatch(/^refused: Only whole sentences/);
    expect(change([p("It is a myth that e.g. vaccines cause autism in children.")], { op: "remove_sentence", block: 0, sentence: "It is a myth that e.g." })).toMatch(/^refused: Only whole sentences/);
    expect(change([p("Nobody agrees with Dr. Smith that the drug is safe.")], { op: "remove_sentence", block: 0, sentence: "Nobody agrees with Dr." })).toMatch(/^refused: Only whole sentences/);
    expect(change([p("See the note on p. vaccines are fine.")], { op: "remove_sentence", block: 0, sentence: "See the note on p." })).toMatch(/^refused: Only whole sentences/);
    // What follows must start a sentence of its own.
    expect(change([p("It was 3.5 mg. per dose given daily.")], { op: "remove_sentence", block: 0, sentence: "It was 3.5 mg." })).toMatch(/^refused: Only whole sentences/);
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
    expect(change(COPY, { op: "split", block: 1, startsWith: "Journal" })).toEqual(split);
    expect(change(COPY, { op: "split", block: 1 })).toMatch(/says where/);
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
    expect(change(lines, { op: "table", blocks: [0, 1, 2, 3], head: 1, rows: [["Place", "Mass"], ["Alaska"], ["Spain", "70 kg"]] })).toMatch(/as many cells as its header/);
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
    expect(tried.outcomes.map((o) => o.refused)).toEqual([null, RUN_STAYS, null]);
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
    expect(table([["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", ""]])).toMatch(/can't have empty cells/);
    expect(table([["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70"]])).toMatch(/the words from “kg” on are missing/);
    expect(table([["Place", "Mass"], ["Spain", "70 kg"], ["Alaska", "79 kg"]])).toMatch(/^refused/);
    expect(change(lines, { op: "table", blocks: [0, 1, 2], caption: "Wolves are dangerous", head: 1, rows: [["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70 kg"]] })).toMatch(/^refused/);
  });

  it("refuses empty cells that would move values to other columns", () => {
    const lines = [p("Outcome Treated Placebo"), p("Improved 30"), p("Worse 10 25")];
    // 30 belonged to the treated: an empty cell before it puts it under the placebo.
    const shuffled = change(lines, { op: "table", blocks: [0, 1, 2], head: 1, rows: [["Outcome", "Treated", "Placebo"], ["Improved", "", "30"], ["Worse", "10", "25"]] });
    expect(shuffled).toMatch(/can't have empty cells/);
    expect(change(lines, { op: "table", blocks: [0, 1, 2], head: 1, rows: [["Outcome", "Treated", "Placebo"], ["Improved", "30"], ["Worse", "10", "25"]] })).toMatch(/as many cells as its header/);
    // A table that had an empty cell may keep one.
    const table: Block = { type: "table", text: "", head: 1, rows: [[{ text: "A", header: true }, { text: "B", header: true }], [{ text: "1" }, { text: "" }]] };
    expect(change([table], { op: "table", blocks: [0], head: 1, rows: [["A", "B"], ["1", ""]] })).toEqual([expect.objectContaining({ type: "table", text: "| A | B |\n|---|---|\n| 1 |  |" })]);
  });

  it("takes out of a passage only whole sentences, repeated page text or text in another script", () => {
    const cases: [string, string][] = [
      ["The drug is safe, except only in extremely rare and disputed cases of overdose.", "only in extremely rare and disputed cases"],
      ["It is false that the drug is safe for children.", "It is false that"],
      ["The drug is safe unless taken with alcohol, as trials showed.", "unless taken with alcohol,"],
      ["The new treatment failed to reduce deaths in the trial.", "failed to"],
      ["The claim that it works isnt true and was retracted.", "isnt true"],
      ["The compound is non-toxic to mice but lethal to humans.", "non-toxic to"],
      ["The virus killed millions of people and spread fast.", "millions of people and"],
      ["The team came second place behind the winners.", "second place behind"],
      ["Prenez le médicament deux fois par jour.", "deux fois"],
      ["The drug did not reduce mortality by 40 percent in two trials, and never in children.", "did not"],
    ];
    for (const [text, run] of cases) expect(change([p(text)], { op: "take_out", block: 0, text: run }), run).toBe(`refused: ${RUN_STAYS}`);
    // A run repeated in the copy that doesn't start as page text does, or a phrase found in only one block, stays.
    expect(change([p("It is not safe here."), p("It is not safe there.")], { op: "take_out", block: 0, text: "is not safe" })).toBe(`refused: ${RUN_STAYS}`);
    // Between sentences, but with a number or a sentence end of its own: it stays.
    expect(change([p("The drug is safe. Dose 40 mg Take it daily.")], { op: "take_out", block: 0, text: "Dose 40 mg" })).toBe(`refused: ${RUN_STAYS}`);
    expect(change([p("The drug is safe. Not in children. It works.")], { op: "take_out", block: 0, text: "Not in children." })).toBe(`refused: ${RUN_STAYS}`);
    // Not followed by a sentence's start: it is part of one.
    expect(change([p("The drug is safe. Except in children it works.")], { op: "take_out", block: 0, text: "Except in children" })).toBe(`refused: ${RUN_STAYS}`);
    // A Greek letter or two in a Latin sentence is a symbol, not a translation.
    expect(change([p("The angle θ φ is small.")], { op: "take_out", block: 0, text: "θ φ" })).toBe(`refused: ${RUN_STAYS}`);
  });

  it("merges only in the order the author wrote, with nothing between: a move can't make a new sentence", () => {
    const copy = [p("Smoking was linked"), p("to lung cancer."), p("Exercise was linked"), p("to longer life.")];
    expect(change(copy, { op: "move", blocks: [3], after: 0 }, { op: "merge", blocks: [0, 3] })).toMatch(/order the author wrote them/);
    expect(change(copy, { op: "move", blocks: [2], before: 0 }, { op: "merge", blocks: [2, 0] })).toMatch(/order the author wrote them/);
    expect(change(copy, { op: "move", blocks: [3], after: 0 }, { op: "table", blocks: [0, 3], head: 0, rows: [["Smoking was", "linked"], ["to longer", "life."]] })).toMatch(/order the author wrote them/);
    // In order, next to each other: a paragraph cut in two is made one again.
    expect((change(copy, { op: "merge", blocks: [0, 1] }) as Block[])[0]!.text).toBe("Smoking was linked to lung cancer.");
  });

  it("keeps where blocks began from one change to the next: split, then move and merge, is refused", () => {
    const first = applyChange([p("Alice killed Bob.")], [{ op: "split", block: 0, startsWith: "Bob." }]);
    expect(first.blocks.map((b) => [b.text, b.origin])).toEqual([["Alice killed", [0, 0]], ["Bob.", [0, 13]]]);
    expect(first.applied).toEqual([{ op: "split", block: 0, at: 13 }]);
    expect(change(first.blocks, { op: "move", blocks: [1], before: 0 }, { op: "merge", blocks: [1, 0] })).toMatch(/order the author wrote them/);
    const moved = applyChange(first.blocks, [{ op: "move", blocks: [1], before: 0 }]);
    expect(change(moved.blocks, { op: "merge", blocks: [0, 1] })).toMatch(/order the author wrote them/);
  });

  it("splits where its words are in the block as earlier operations leave it", () => {
    const done = applyChange([p("Click now The drug is safe. It is not safe.")], [{ op: "take_out", block: 0, text: "Click now" }, { op: "split", block: 0, startsWith: "It is" }]);
    expect(done.blocks.map((b) => b.text)).toEqual(["The drug is safe.", "It is not safe."]);
    expect(done.applied[1]).toEqual({ op: "split", block: 0, at: 18 });
  });

  it("only takes out a run that is there, once, as whole words", () => {
    expect(change([p("A treatment that works.")], { op: "take_out", block: 0, text: "treat ment" })).toMatch(/doesn't have/);
    expect(change([p("Cookies policy. Accept cookies policy. It works.")], { op: "take_out", block: 0, text: "s policy" })).toMatch(/doesn't have/);
    expect(change([p("Read more here. Read more here. The end.")], { op: "take_out", block: 0, text: "Read more here." })).toMatch(/more than once/);
  });

  it("takes out a translation run into the text with no space, at the change of script (RT6)", () => {
    // A page in two languages read with a heading of each run together: the Persian is a run of its own words.
    const done = applyChange([p("۱1 چهار لنز برای یک شبFour lenses for one night")], [{ op: "take_out", block: 0, text: "چهار لنز برای یک شب" }]);
    expect(done.blocks[0]!.text).toBe("۱1 Four lenses for one night");
    // Inside a word of one script, still not a word's edge.
    expect(change([p("A treatment that works.")], { op: "take_out", block: 0, text: "atment that" })).toMatch(/doesn't have/);
  });

  it("joins only a hyphen and a space inside a word", () => {
    const block = [p("This is pre- and post-war history, not a single- word thing.")];
    expect(change(block, { op: "join", block: 0, word: "pre- and" })).toMatch(/hyphen left open/);
    expect(change(block, { op: "join", block: 0, word: "not a" })).toMatch(/^refused: A join takes/);
    expect(change(block, { op: "join", block: 0, word: "single- word thing" })).toMatch(/^refused: A join takes/);
    expect(change(block, { op: "join", block: 0, word: "single-  wo" })).toMatch(/doesn't have/);
    expect(change([p("Results 19- 20 held.")], { op: "join", block: 0, word: "19- 20" })).toMatch(/^refused: A join takes/);
    for (const [text, word] of [["It is effective- not harmful.", "effective- not"], ["Pupils in first- through third-grade.", "first- through"], ["Both pre- as well as post-war.", "pre- as"]]) {
      expect(change([p(text!)], { op: "join", block: 0, word: word! }), word).toMatch(/hyphen left open/);
    }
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
