import { describe, expect, it } from "vitest";
import { readMessage } from "./originalPage.ts";

describe("reading bookmarks", () => {
  it("checks what the frame claims is around a selection", () => {
    const message = { om: 1, type: "place", seq: 3, words: "Clouds form.", before: "", after: "" };
    expect(readMessage(message)).toEqual({ ...message, words: "cloudsform" });
    for (const change of [{ seq: -1 }, { words: [] }, { words: "a".repeat(201) }, { before: "b".repeat(49) }, { after: {} }]) {
      expect(readMessage({ ...message, ...change })).toBeNull();
    }
  });
});
