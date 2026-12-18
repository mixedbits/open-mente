import { describe, expect, it } from "vitest";
import type { ChangeOp } from "../library/copy-changes.ts";
import type { Block } from "../library/reader.ts";
import { addsClaims, allowanceFor, heldWhy, newNumbers, newQuotes } from "./allowance.ts";

// What a change may do, read from the learner's words (PI2): kinds of operation and where, and edits that say
// something the copy didn't.

const BLOCKS: Block[] = [
  { type: "heading", text: "One" },
  { type: "paragraph", text: "The lamp is bright. چراغ روشن است." },
  { type: "heading", text: "Two" },
  { type: "paragraph", text: "The study had 24 people." },
  { type: "heading", text: "Three" },
  { type: "paragraph", text: "The door is shut." },
];
const WHOLE = [{ from: 0, to: 5 }];
const SECTION_TWO = [{ from: 2, to: 3 }];
const allow = (request: string, ranges = WHOLE, namesPlace = false) => allowanceFor(request, ranges, namesPlace)!;
const kinds = (request: string) => [...allow(request).named].sort();

const reword: ChangeOp = { op: "edit", block: 5, text: "The door is closed." };
const script: ChangeOp = { op: "remove_script", script: "Arabic", from: 0, to: 5 };

describe("the allowance a request's words give", () => {
  it("reads kinds of operation from a small table of words", () => {
    expect(kinds("remove the Farsi")).toEqual(["remove", "remove_repeated", "remove_script", "remove_sentence", "take_out"]);
    expect(kinds("keep only the English")).toContain("remove_script");
    expect(kinds("drop the sidebar")).toEqual(["remove", "remove_repeated", "remove_sentence", "take_out"]);
    expect(kinds("simplify section 2")).toEqual(["edit"]);
    expect(kinds("translate this into Spanish")).toContain("edit");
    expect(kinds("add a note")).toEqual(["add"]);
    expect(kinds("the table came out as lines")).toContain("table");
    expect(kinds("fix the formatting of the list")).toEqual(["join", "merge", "move", "repair", "retype", "split", "table"]);
  });

  it("is generous on kind when no word says: any kind may be made", () => {
    const unsure = allow("mach das ordentlich");
    expect(unsure.named.size).toBe(0);
    expect(heldWhy(reword, unsure, BLOCKS)).toBeNull();
  });

  it("holds nothing back from a clean-up asked in general", () => {
    expect(allowanceFor("clean up this copy, thanks", WHOLE, false)).toBeNull();
  });

  it("holds back a kind not asked for, and one outside the place asked of", () => {
    const farsi = allow("remove the Farsi");
    expect(heldWhy(script, farsi, BLOCKS)).toBeNull();
    expect(heldWhy(reword, farsi, BLOCKS)).toBe("kind");
    const two = allow("reword section 2", SECTION_TWO, true);
    expect(heldWhy({ op: "edit", block: 3, text: "The study had 24 people in it." }, two, BLOCKS)).toBeNull();
    expect(heldWhy(reword, two, BLOCKS)).toBe("place");
    const note = allow("add a note under section 2", SECTION_TWO, true);
    expect(heldWhy({ op: "add", after: 3, type: "paragraph", text: "A note." }, note, BLOCKS)).toBeNull();
    expect(heldWhy({ op: "add", after: 5, type: "paragraph", text: "A note." }, note, BLOCKS)).toBe("place");
  });

  it("holds back an allowed edit or block that brings in a number, a quote or more to say, unless a place was named for it", () => {
    const typos = allow("fix the typos");
    expect(heldWhy({ op: "edit", block: 5, text: "The door is shut tight." }, typos, BLOCKS)).toBeNull();
    expect(heldWhy({ op: "edit", block: 5, text: "The door was shut in 1990." }, typos, BLOCKS)).toBe("claims");
    expect(heldWhy({ op: "edit", block: 5, text: "The door is “never to be opened”." }, typos, BLOCKS)).toBe("claims");
    expect(heldWhy({ op: "edit", block: 5, text: "The door is shut. Burglars got in anyway last night." }, typos, BLOCKS)).toBe("claims");
    // A number already in the copy is fine in an added summary; a new one isn't.
    const summary = allow("add a summary");
    expect(heldWhy({ op: "add", after: 0, type: "paragraph", text: "A study of 24 people." }, summary, BLOCKS)).toBeNull();
    expect(heldWhy({ op: "add", after: 0, type: "paragraph", text: "A study of 2,000 people." }, summary, BLOCKS)).toBe("claims");
    // Reworded where the learner named: theirs to ask.
    const named = allow("reword section 3", [{ from: 4, to: 5 }], true);
    expect(heldWhy({ op: "edit", block: 5, text: "The door was shut in 1990." }, named, BLOCKS)).toBeNull();
  });
});

describe("new claims, by words and numbers", () => {
  it("finds numbers and quotes that weren't there", () => {
    expect(newNumbers("It had 24 people.", "It had 24 people, 12 of them young.")).toEqual(["12"]);
    expect(newNumbers("It cost 1,200.", "It cost 1,200 then.")).toEqual([]);
    expect(newQuotes("He said “sleep helps”.", "He said “sleep helps” and “nothing else”.")).toEqual(["nothing else"]);
  });

  it("counts a split that says less as no new claim, and an added sentence as one", () => {
    const long = "The participants who slept after learning recalled many more words than those who stayed awake.";
    expect(addsClaims(long, "Those who slept recalled more. Those awake recalled less.", true)).toBe(false);
    expect(addsClaims(long, `${long} The effect was huge and everyone should nap.`, true)).toBe(true);
    expect(addsClaims(long, `${long} The effect was huge and everyone should nap.`, false)).toBe(false);
  });
});
