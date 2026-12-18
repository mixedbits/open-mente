import { describe, expect, it } from "vitest";
import { applyChange, type ChangeOp } from "./copy-changes.ts";
import type { PastChange } from "./copy-history.ts";
import { changeMarks, findAgain, highlightFinder } from "./copy-marks.ts";
import type { Block } from "./reader.ts";

// A changed copy's margin marks, and its highlights found again (RT3).

const p = (text: string): Block => ({ type: "paragraph", text });

const FIRST: Block[] = [
  { type: "heading", text: "Sleep and memory" },
  p("Sleep after learning helps memory. النوم بعد التعلم يساعد الذاكرة. It also helps mood."),
  p("النوم بعد التعلم يساعد الذاكرة على الثبات."),
  p("Participants who slept recalled more words than those who stayed awake."),
  p("The effect was strong in mice. Mice slept more than the others did."),
  p("The effect was strong in rats and the result held, in every exam- ple we tried with the ï¬rst group."),
];

/** When the change numbered `k` was made: a day apart. */
const day = (k: number) => new Date(Date.UTC(2026, 0, 1 + k)).toISOString();

/** Changes made one after the other, a day apart, as the copy keeps them: each with the copy before it. */
function changed(first: Block[], ...changes: ChangeOp[][]): { history: PastChange[]; current: Block[] } {
  const history: PastChange[] = [];
  let blocks = first;
  for (const ops of changes) {
    const result = applyChange(blocks, ops);
    history.push({ before: blocks, ops: result.applied, madeAt: day(history.length + 1) });
    blocks = result.blocks;
  }
  return { history, current: blocks };
}

const KEEP_ENGLISH: ChangeOp[] = [
  { op: "take_out", block: 1, text: "النوم بعد التعلم يساعد الذاكرة." },
  { op: "remove", block: 2 },
];

describe("the margin marks (RT3)", () => {
  it("marks each block a change touched with what it read as first read, and no other", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH);
    expect(current.map((b) => b.text)).toEqual([FIRST[0]!.text, "Sleep after learning helps memory. It also helps mood.", FIRST[3]!.text, FIRST[4]!.text, FIRST[5]!.text]);
    expect(changeMarks(history, current)).toEqual([{ block: 1, before: FIRST[1]!.text }]);
  });

  it("follows blocks through merges, splits and moves, over several changes", () => {
    const { history, current } = changed(
      FIRST,
      KEEP_ENGLISH,
      [{ op: "merge", blocks: [2, 3] }],
      [{ op: "split", block: 2, startsWith: "Mice slept" }, { op: "move", blocks: [3], before: 1 }],
    );
    expect(current.map((b) => b.text)).toEqual([
      FIRST[0]!.text,
      FIRST[5]!.text,
      "Sleep after learning helps memory. It also helps mood.",
      "Participants who slept recalled more words than those who stayed awake. The effect was strong in mice.",
      "Mice slept more than the others did.",
    ]);
    const merged = `${FIRST[3]!.text}\n\n${FIRST[4]!.text}`;
    // The block only moved isn't marked.
    expect(changeMarks(history, current)).toEqual([
      { block: 2, before: FIRST[1]!.text },
      { block: 3, before: merged },
      { block: 4, before: merged },
    ]);
  });

  it("marks nothing on a copy never changed, or one whose changes don't lead to it", () => {
    expect(changeMarks([], FIRST)).toEqual([]);
    const { history } = changed(FIRST, KEEP_ENGLISH);
    expect(changeMarks(history, FIRST)).toEqual([]);
  });
});

describe("highlights found again (RT3)", () => {
  it("leaves alone a highlight whose words are still there, even across blocks a split made", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "split", block: 3, startsWith: "Mice slept" }]);
    expect(findAgain(history, current, { quote: "Participants who slept recalled more words" })).toBeUndefined();
    expect(findAgain(history, current, { quote: "strong in mice. Mice slept more" })).toBeUndefined();
  });

  it("finds a highlight again by the words a change left of it", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "join", block: 4, word: "exam- ple" }, { op: "repair", block: 4, from: "ï¬" }]);
    expect(findAgain(history, current, { quote: "Sleep after learning helps memory. النوم بعد التعلم يساعد الذاكرة. It also helps" })).toEqual({ quote: "Sleep after learning helps memory. It also helps" });
    // A join changes no letter: the highlight is found as it is.
    expect(findAgain(history, current, { quote: "in every exam- ple we tried" })).toBeUndefined();
    expect(findAgain(history, current, { quote: "exam- ple we tried with the ï¬rst group" })).toEqual({ quote: "example we tried with the first group" });
  });

  it("keeps a highlight whose passage was taken out as taken out, and doesn't move it onto the same words elsewhere", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "remove_sentence", block: 3, sentence: "The effect was strong in mice." }]);
    expect(findAgain(history, current, { quote: "النوم بعد التعلم يساعد الذاكرة على الثبات." })).toEqual({ quote: null });
    // "The effect was strong in" is in the next block too, and "mice" in what is left of this one: neither is this passage.
    expect(findAgain(history, current, { quote: "The effect was strong in mice." })).toEqual({ quote: null });
    expect(findAgain(history, current, { quote: "mice. Mice slept more than" })).toEqual({ quote: "Mice slept more than" });
  });

  it("finds a highlight in what a merged or split block became, and back where it was after Undo", () => {
    const { history, current } = changed(
      FIRST,
      [{ op: "take_out", block: 1, text: "النوم بعد التعلم يساعد الذاكرة." }, { op: "merge", blocks: [3, 4] }],
      [{ op: "split", block: 1, startsWith: "It also" }, { op: "move", blocks: [3], after: 4 }],
    );
    // Block 1 is in two now: the half with most of the passage holds it.
    expect(current.at(-1)!.text).toBe("Participants who slept recalled more words than those who stayed awake. The effect was strong in mice. Mice slept more than the others did.");
    expect(findAgain(history, current, { quote: "Sleep after learning helps memory. النوم بعد التعلم" })).toEqual({ quote: "Sleep after learning helps memory" });
    // Undo: the change is gone from the history, and the copy is as it was before it.
    const undone = history.slice(0, 1);
    const back = applyChange(FIRST, history[0]!.ops).blocks;
    expect(findAgain(undone, back, { quote: "Sleep after learning helps memory. النوم بعد التعلم" })).toEqual({ quote: "Sleep after learning helps memory" });
    // Undo all: the copy as first read, with no changes.
    expect(findAgain([], FIRST, { quote: "Sleep after learning helps memory. النوم بعد التعلم" })).toBeUndefined();
  });

  it("keeps as taken out a highlight inside a sentence taken out, though its first words are in the next", () => {
    const results = [p("The results of the study were mixed. The results of the survey were clear.")];
    const { history, current } = changed(results, [{ op: "remove_sentence", block: 0, sentence: "The results of the study were mixed." }]);
    expect(findAgain(history, current, { quote: "The results of the study" })).toEqual({ quote: null });
  });

  it("keeps as taken out a highlight whose block was taken out, though an ad elsewhere has its words", () => {
    const page = [p("Sleep helps memory a lot."), p("Our research says it: Sleep helps memory a lot. Buy the pillow now."), p("More text follows here.")];
    const { history, current } = changed(page, [{ op: "remove", block: 0 }]);
    // Highlighted in the first block: its anchor says so (nothing before it, the ad after it).
    const first = { quote: "Sleep helps memory a lot", anchor: { before: "", after: "ourresearchsaysit" } };
    expect(findAgain(history, current, first)).toEqual({ quote: null });
    // Without an anchor, the first place it was is the one: still taken out.
    expect(findAgain(history, current, { quote: "Sleep helps memory a lot" })).toEqual({ quote: null });
    // Highlighted in the ad: still there.
    expect(findAgain(history, current, { quote: "Sleep helps memory a lot", anchor: { before: "ourresearchsaysit", after: "buythepillow" } })).toBeUndefined();
  });

  it("doesn't take a run in the middle of a highlight's words for it", () => {
    const page = [p("النوم مفيد Sleep helps memory very well. يساعد كثيرا")];
    const { history, current } = changed(page, [{ op: "take_out", block: 0, text: "النوم مفيد" }, { op: "take_out", block: 0, text: "يساعد كثيرا" }]);
    expect(current[0]!.text).toBe("Sleep helps memory very well.");
    // Five of its nine words, but neither its first nor its last.
    expect(findAgain(history, current, { quote: "النوم مفيد Sleep helps memory very well. يساعد كثيرا" })).toEqual({ quote: null });
    // With its first word kept, the same run is its place.
    expect(findAgain(history, current, { quote: "Sleep helps memory very well. يساعد كثيرا" })).toEqual({ quote: "Sleep helps memory very well" });
  });

  it("follows a highlight from the reading it was made on", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "remove_sentence", block: 3, sentence: "The effect was strong in mice." }]);
    // Made after the first change, on its copy: found from there.
    expect(findAgain(history, current, { quote: "in mice. Mice slept more than", madeAt: day(1) + "x" })).toEqual({ quote: "Mice slept more than" });
    // Made on the copy as it is: nothing to find.
    expect(findAgain(history, current, { quote: "Mice slept more than", madeAt: day(3) })).toBeUndefined();
  });

  it("finds a hundred highlights on a long copy quickly", () => {
    const long = Array.from({ length: 1000 }, (_, i) => p(`Paragraph ${i} says that sleep helps memory in its own way. النوم يساعد الذاكرة ${i}. And then it ends.`));
    const ops: ChangeOp[] = Array.from({ length: 200 }, (_, i) => ({ op: "take_out", block: i * 5, text: `النوم يساعد الذاكرة ${i * 5}.` }));
    const { history, current } = changed(long, ops, [{ op: "remove", block: 1 }]);
    const started = performance.now();
    const find = highlightFinder(history, current);
    for (let i = 0; i < 100; i++) expect(find({ quote: `says that sleep helps memory in its own way. النوم يساعد الذاكرة ${i * 5}. And then` })).not.toBeUndefined();
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("can't follow a highlight that no reading of the copy had", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH);
    expect(findAgain(history, current, { quote: "words that were never in this copy" })).toBeUndefined();
  });
});
