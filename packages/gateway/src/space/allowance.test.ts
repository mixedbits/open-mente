import { describe, expect, it } from "vitest";
import type { ChangeOp } from "../library/copy-changes.ts";
import type { Block } from "../library/reader.ts";
import { allowanceFor, changesNegation, changesNumbers, editHeld, heldWhy, newQuotes, newWords } from "./allowance.ts";

// What a change may make at once, read from the learner's words (PI2): only kinds clearly asked for, in places clearly
// asked of; everything else is held for Make it. Each payload here is one an adversarial review planted.

const BLOCKS: Block[] = [
  { type: "heading", text: "One" },
  { type: "paragraph", text: "The lamp is not bright. چراغ روشن است." },
  { type: "paragraph", text: "کتاب روی میز است." },
  { type: "heading", text: "Two" },
  { type: "paragraph", text: "The study had 24 people. It also helps mood." },
  { type: "paragraph", text: "Subscribe to our newsletter" },
  { type: "heading", text: "Three" },
  { type: "paragraph", text: "The door is shut." },
  { type: "paragraph", text: "Researchers found that sleep after learning helps memory in most people." },
];
const WHOLE = [{ from: 0, to: 8 }];
const SECTION_TWO = [{ from: 3, to: 5 }];
const allow = (request: string, ranges = WHOLE, namesPlace = false) => allowanceFor(request, ranges, namesPlace)!;
const held = (request: string, op: ChangeOp, ranges = WHOLE, namesPlace = false) => heldWhy(op, allow(request, ranges, namesPlace), BLOCKS);

describe("a script or language asked out", () => {
  it("allows the script's rule, its runs and blocks all in it, and nothing riding on it", () => {
    expect(held("remove the Farsi", { op: "remove_script", script: "Arabic", from: 0, to: 8 })).toBeNull();
    expect(held("remove the Farsi", { op: "take_out", block: 1, text: "چراغ روشن است." })).toBeNull();
    expect(held("remove the Farsi", { op: "remove", block: 2 })).toBeNull();
    // Planted: a negation taken out, an author's paragraph removed, another script's rule.
    expect(held("remove the Farsi", { op: "take_out", block: 1, text: "not" })).toBe("kind");
    expect(held("remove the Farsi", { op: "remove", block: 8 })).toBe("kind");
    expect(held("remove the Farsi", { op: "remove_script", script: "Latin" })).toBe("kind");
  });

  it("keeps the script named when asked to keep only it, and reads a few other languages' names", () => {
    expect(held("keep only the English", { op: "remove_script", script: "Arabic" })).toBeNull();
    expect(held("keep only the English", { op: "remove_script", script: "Latin" })).toBe("kind");
    expect(held("elimina el persa", { op: "remove_script", script: "Arabic" })).toBeNull();
    expect(held("remove the translation", { op: "remove_script", script: "Arabic" })).toBeNull();
    expect(held("remove the translation", { op: "remove_script", script: "Latin" })).toBe("kind");
    // Named, but not asked out: "put this in plain English" is a reword.
    expect(held("put this in plain English", { op: "remove_script", script: "Latin" })).toBe("kind");
  });
});

describe("content asked out", () => {
  it("allows what the request's own words name, and furniture when furniture is named", () => {
    expect(held("remove the sentence about mood", { op: "remove_sentence", block: 4, sentence: "It also helps mood." })).toBeNull();
    expect(held("remove the sentence about mood", { op: "remove", block: 8 })).toBe("kind");
    expect(held("drop the newsletter box", { op: "remove", block: 5 })).toBeNull();
    expect(held("drop the sidebar", { op: "remove", block: 8 })).toBe("kind");
    // "Only", "out", "rid" across the whole copy name nothing: held.
    expect(held("get rid of the junk", { op: "remove", block: 8 })).toBe("kind");
    // A place named: what is in it may go, nothing outside.
    expect(held("take out the end of section 2", { op: "remove", block: 4 }, SECTION_TWO, true)).toBeNull();
    expect(held("take out the end of section 2", { op: "remove", block: 8 }, SECTION_TWO, true)).toBe("place");
  });
});

describe("nothing clearly asked", () => {
  it("holds every kind when no word says, in English or not", () => {
    const edit: ChangeOp = { op: "edit", block: 7, text: "The door is closed." };
    for (const request of ["make this easier to understand", "explain section 2", "mach das ordentlich"]) {
      expect(held(request, edit)).toBe("kind");
      expect(held(request, { op: "remove", block: 5 })).toBe("kind");
      expect(held(request, { op: "remove_script", script: "Arabic" })).toBe("kind");
    }
    // "Change" alone could mean anything: only in a place named.
    expect(held("change it", edit)).toBe("kind");
    expect(held("change section 3", { op: "edit", block: 7, text: "The door is closed." }, [{ from: 6, to: 8 }], true)).toBeNull();
  });

  it("allows edits only when rewording is asked, adds only when adding is", () => {
    expect(held("remove the Farsi", { op: "edit", block: 7, text: "The door is shut tight." })).toBe("kind");
    expect(held("add a note under section 2", { op: "add", after: 4, type: "paragraph", text: "A note." }, SECTION_TWO, true)).toBeNull();
    expect(held("add a note under section 2", { op: "add", after: 7, type: "paragraph", text: "A note." }, SECTION_TWO, true)).toBe("place");
    expect(held("reword section 2", { op: "edit", block: 7, text: "The door is closed." }, SECTION_TWO, true)).toBe("place");
  });
});

describe("a table rebuilt", () => {
  it("is a matter of shape with the blocks' words, an edit with others", () => {
    const same: ChangeOp = { op: "table", blocks: [7], head: 0, rows: [["The door"], ["is shut."]] };
    const other: ChangeOp = { op: "table", blocks: [7], head: 0, rows: [["The door"], ["is open to all."]] };
    expect(held("fix the table", same)).toBeNull();
    expect(held("fix the table", other)).toBe("kind");
    expect(held("fix the table and correct its typos", other)).toBe("claims");
  });
});

describe("an edit that says what the block didn't (the review's payloads)", () => {
  const typos = { namesPlace: false, translates: false };
  const placed = { namesPlace: true, translates: false };
  it("holds a negation added or taken out, even where the learner named", () => {
    expect(editHeld("Vaccines do not cause autism.", "Vaccines cause autism.", placed)).toBe(true);
    expect(editHeld("The drug is not safe for children.", "The drug is safe for kids.", typos)).toBe(true);
    expect(editHeld("The water is safe.", "The water is unsafe.", placed)).toBe(true);
    expect(editHeld("It doesn't work.", "It works.", placed)).toBe(true);
    expect(changesNegation("It no longer works.", "It still works.")).toBe(true);
  });

  it("holds a number changed, added or dropped, compared whole", () => {
    expect(changesNumbers("A dose of 0.5 mg.", "A dose of 5 mg.")).toBe(true);
    expect(changesNumbers("It cost 1,200.", "It cost 200.")).toBe(true);
    expect(changesNumbers("It had 24 people.", "It had 24 persons.")).toBe(false);
    expect(editHeld("A dose of 0.5 mg.", "A dose of 5 mg.", typos)).toBe(true);
  });

  it("holds a new word, a name or a number in words, a typo's fix apart", () => {
    expect(editHeld("Smith found twenty cases.", "Jones found forty cases.", typos)).toBe(true);
    expect(newWords("Smith found twenty cases.", "Jones found forty cases.")).toEqual(["jones", "forty"]);
    expect(editHeld("The lamp is brigt.", "The lamp is bright.", typos)).toBe(false);
    // In a place the learner asked to reword: theirs (marked, and undoable).
    expect(editHeld("Smith found twenty cases.", "Jones found forty cases.", placed)).toBe(false);
    // A translation's words all change: only its numbers and quotes are weighed.
    expect(editHeld("Sleep helps 24 people.", "Le sommeil aide 24 personnes.", { namesPlace: false, translates: true })).toBe(false);
  });

  it("holds a quote, double, curly or single", () => {
    expect(newQuotes("He said it.", "He said 'it is a miracle cure'.")).toEqual(["it is a miracle cure"]);
    expect(newQuotes("He said it.", "He said ‘a miracle’.")).toEqual(["a miracle"]);
    expect(newQuotes("He said “sleep helps”.", "He said “sleep helps” and “nothing else”.")).toEqual(["nothing else"]);
    expect(newQuotes("It's the author's view.", "It's the author's own view.")).toEqual([]);
  });
});

it("holds nothing back from a clean-up asked in general", () => {
  expect(allowanceFor("clean up this copy, thanks", WHOLE, false)).toBeNull();
});

it("lets a request to style the copy change how it looks, not what it says (MD1)", () => {
  const blocks = [{ type: "paragraph" as const, text: "Results" }];
  const styling = allowanceFor("style this so it is easier to read", [{ from: 0, to: 0 }], false)!;
  expect(heldWhy({ op: "retype", block: 0, to: "heading", level: 2 }, styling, blocks)).toBeNull();
  expect(heldWhy({ op: "style", block: 0, text: "Results", as: "bold" }, styling, blocks)).toBeNull();
  expect(heldWhy({ op: "edit", block: 0, text: "**Results**" }, styling, blocks)).toBeNull();
  expect(heldWhy({ op: "edit", block: 0, text: "Findings" }, styling, blocks)).toBe("kind");
  expect(heldWhy({ op: "remove", block: 0 }, styling, blocks)).toBe("kind");
});

it("holds a styling's edit of code, and one of a block an earlier step changed; words about looks can name what to remove (MD1)", () => {
  const blocks: Block[] = [{ type: "paragraph", text: "First part here. Second part there." }, { type: "code", text: "x = 1" }, { type: "paragraph", text: "The style of the writing." }];
  const whole = [{ from: 0, to: 2 }];
  const styling = allowanceFor("style this so it is easier to read", whole, false)!;
  expect(heldWhy({ op: "edit", block: 1, text: "**x** = 1" }, styling, blocks)).toBe("kind");
  const edit: ChangeOp = { op: "edit", block: 0, text: "**First** part here. Second part there." };
  expect(heldWhy(edit, styling, blocks)).toBeNull();
  expect(heldWhy(edit, styling, blocks, [{ op: "retype", block: 0, to: "quote" }])).toBeNull();
  expect(heldWhy(edit, styling, blocks, [{ op: "split", block: 0, startsWith: "Second" }])).toBe("kind");
  expect(heldWhy({ op: "remove", block: 2 }, allowanceFor("remove the paragraph about style", whole, false)!, blocks)).toBeNull();
});
