import { describe, expect, it } from "vitest";
import { fromOriginal, matchBookmark } from "./bookmark.ts";
import { lettersOfCopy, readMessage } from "./originalPage.ts";

const copy = lettersOfCopy(["The water cycle", "Vapour rises.", "Elsewhere", "Vapour rises!", "Clouds form."].map(text => ({ type: "paragraph", text })));
const mark = { words: "vapourrises", before: "", after: "", block: 3, fraction: 0, page: null };

describe("reading bookmarks", () => {
  it("uses the nearest block on a changed page, or the words around an Original passage", () => {
    expect(matchBookmark(copy, { ...mark, block: 4 })?.block).toBe(3);
    expect(fromOriginal(copy, { words: mark.words, before: "elsewhere", after: "cloudsform" })?.block).toBe(3);
    expect(matchBookmark(copy, { ...mark, words: "evaporation" })).toBeNull();
    expect(fromOriginal(copy, { words: "menuonly", before: "", after: "" })?.block).toBeNull();
  });

  it("checks frame claims before indexing them", () => {
    const message = { om: 1, type: "place", seq: 3, words: "Clouds form.", before: "", after: "" };
    expect(readMessage(message)).toEqual({ ...message, words: "cloudsform" });
    for (const change of [{ seq: -1 }, { words: [] }, { words: "a".repeat(201) }, { before: "b".repeat(49) }, { after: {} }]) {
      expect(readMessage({ ...message, ...change })).toBeNull();
    }
  });
});
