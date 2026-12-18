import { describe, expect, it } from "vitest";
import { applyChange, type ChangeOp } from "./copy-changes.ts";
import type { PastChange } from "./copy-history.ts";
import { changeMarks, findAgain } from "./copy-marks.ts";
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

/** Changes made one after the other, as the copy keeps them: each with the copy before it. */
function changed(first: Block[], ...changes: ChangeOp[][]): { history: PastChange[]; current: Block[] } {
  const history: PastChange[] = [];
  let blocks = first;
  for (const ops of changes) {
    const result = applyChange(blocks, ops);
    history.push({ before: blocks, ops: result.applied });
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
    expect(findAgain(history, current, "Participants who slept recalled more words")).toBeUndefined();
    expect(findAgain(history, current, "strong in mice. Mice slept more")).toBeUndefined();
  });

  it("finds a highlight again by the words a change left of it", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "join", block: 4, word: "exam- ple" }, { op: "repair", block: 4, from: "ï¬" }]);
    expect(findAgain(history, current, "Sleep after learning helps memory. النوم بعد التعلم يساعد الذاكرة. It also helps")).toEqual({ quote: "Sleep after learning helps memory. It also helps" });
    // A join changes no letter: the highlight is found as it is.
    expect(findAgain(history, current, "in every exam- ple we tried")).toBeUndefined();
    expect(findAgain(history, current, "exam- ple we tried with the ï¬rst group")).toEqual({ quote: "example we tried with the first group" });
  });

  it("keeps a highlight whose passage was taken out as taken out, and doesn't move it onto the same words elsewhere", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH, [{ op: "remove_sentence", block: 3, sentence: "The effect was strong in mice." }]);
    expect(findAgain(history, current, "النوم بعد التعلم يساعد الذاكرة على الثبات.")).toEqual({ quote: null });
    // "The effect was strong in" is in the next block too, and "mice" in what is left of this one: neither is this passage.
    expect(findAgain(history, current, "The effect was strong in mice.")).toEqual({ quote: null });
    expect(findAgain(history, current, "mice. Mice slept more than")).toEqual({ quote: "Mice slept more than" });
  });

  it("finds a highlight in what a merged or split block became, and back where it was after Undo", () => {
    const { history, current } = changed(
      FIRST,
      [{ op: "take_out", block: 1, text: "النوم بعد التعلم يساعد الذاكرة." }, { op: "merge", blocks: [3, 4] }],
      [{ op: "split", block: 1, startsWith: "It also" }, { op: "move", blocks: [3], after: 4 }],
    );
    // Block 1 is in two now: the half with most of the passage holds it.
    expect(current.at(-1)!.text).toBe("Participants who slept recalled more words than those who stayed awake. The effect was strong in mice. Mice slept more than the others did.");
    expect(findAgain(history, current, "Sleep after learning helps memory. النوم بعد التعلم")).toEqual({ quote: "Sleep after learning helps memory" });
    // Undo: the change is gone from the history, and the copy is as it was before it.
    const undone = history.slice(0, 1);
    const back = applyChange(FIRST, history[0]!.ops).blocks;
    expect(findAgain(undone, back, "Sleep after learning helps memory. النوم بعد التعلم")).toEqual({ quote: "Sleep after learning helps memory" });
    // Undo all: the copy as first read, with no changes.
    expect(findAgain([], FIRST, "Sleep after learning helps memory. النوم بعد التعلم")).toBeUndefined();
  });

  it("can't follow a highlight that no reading of the copy had", () => {
    const { history, current } = changed(FIRST, KEEP_ENGLISH);
    expect(findAgain(history, current, "words that were never in this copy")).toBeUndefined();
  });
});
