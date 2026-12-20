import { describe, expect, it } from "vitest";
import type { SnapshotBlock } from "./api.ts";
import { addressToRead, keepOpeningAs, lettersOfCopy, opensAsOriginal, placeInWindow, quoteForFrame, readMessage, sectionQuotes, wordsInCopy } from "./originalPage.ts";

const rect = { left: 10, top: 20, right: 110, bottom: 40 };

describe("what a saved page's frame says (OV3)", () => {
  it("takes the messages there are, field by field", () => {
    expect(readMessage({ om: 1, type: "ready", extra: "x" })).toEqual({ om: 1, type: "ready" });
    expect(readMessage({ om: 1, type: "selection", text: "some words", rect: { ...rect, more: 1 } })).toEqual({ om: 1, type: "selection", text: "some words", rect });
    expect(readMessage({ om: 1, type: "mark", id: 4, rect, click: true })).toEqual({ om: 1, type: "mark", id: 4, rect, click: true });
    expect(readMessage({ om: 1, type: "mark", id: null, rect: null, click: true })).toEqual({ om: 1, type: "mark", id: null, rect: null, click: false });
    expect(readMessage({ om: 1, type: "found", seq: 2, seen: "yes" })).toEqual({ om: 1, type: "found", seq: 2, seen: false });
    expect(readMessage({ om: 1, type: "link", href: "https://a.test/b?c" })).toEqual({ om: 1, type: "link", href: "https://a.test/b?c" });
  });

  it.each([
    null,
    "ready",
    { type: "ready" },
    { om: 2, type: "ready" },
    { om: 1, type: "ask", text: "start" },
    { om: 1, type: "selection", text: 5, rect },
    { om: 1, type: "link", href: "javascript:alert(1)" },
    { om: 1, type: "link", href: "file:///etc/passwd" },
    { om: 1, type: "link", href: "#notes" },
    { om: 1, type: "link", href: `https://a.test/${"x".repeat(3000)}` },
    { om: 1, type: "mark", id: "4", rect, click: true },
    { om: 1, type: "mark", id: 4, rect: null, click: true },
    { om: 1, type: "found", seq: -1, seen: true },
    { om: 1, type: "key", key: "Enter" },
  ])("ignores %j", (message) => {
    expect(readMessage(message)).toBeNull();
  });

  it("cuts a selection short, and drops one with no place", () => {
    expect(readMessage({ om: 1, type: "selection", text: "x".repeat(9000), rect })).toMatchObject({ text: "x".repeat(4000) });
    for (const bad of [null, { ...rect, top: Number.NaN }, { ...rect, right: 1e300 }, { ...rect, bottom: 0 }]) {
      expect(readMessage({ om: 1, type: "selection", text: "words", rect: bad })).toMatchObject({ text: "", rect: null });
    }
  });

  it("shows a link by the host it goes to, whatever is written before it", () => {
    const hostile = readMessage({ om: 1, type: "link", href: `https://accounts.google.com%2Fsignin%2F${"a".repeat(1500)}:pw@evil.example/` });
    expect(hostile).toEqual({ om: 1, type: "link", href: "https://evil.example/" });
    expect(addressToRead("https://evil.example/")).toEqual({ host: "evil.example", rest: "" });
    expect(addressToRead("http://a.test:81/b?c#d")).toEqual({ host: "a.test:81", rest: "/b?c#d" });
    const long = addressToRead(`https://a.test/${"x".repeat(900)}/the-end`);
    expect(long.host).toBe("a.test");
    expect(long.rest).toMatch(/^\/x{59} … x+\/the-end$/);
    // Letters of another script that look like these are written out.
    expect(addressToRead("https://аpple.com/").host).toBe("xn--pple-43d.com");
  });

  it("places what is selected where the frame shows it", () => {
    const frame = { left: 100, top: 200, right: 500, bottom: 600 };
    expect(placeInWindow(rect, frame, 800)).toEqual({ x: 160, top: 220, bottom: 240 });
    // Partly scrolled away, or past the window's end: what is left of it.
    expect(placeInWindow({ ...rect, top: -50 }, frame, 800)).toEqual({ x: 160, top: 200, bottom: 240 });
    expect(placeInWindow({ ...rect, bottom: 900 }, frame, 500)).toEqual({ x: 160, top: 220, bottom: 500 });
    expect(placeInWindow({ ...rect, top: -50, bottom: -20 }, frame, 800)).toBeNull();
  });
});

describe("the saved copy's words for a text of the page", () => {
  const blocks: SnapshotBlock[] = [
    { type: "heading", text: "Sleep and memory" },
    { type: "paragraph", text: "Sleep “consolidates” memory: it's replayed." },
    { type: "paragraph", text: "Energy is $E=mc^2$, for \\$5 a piece.", math: true },
    { type: "paragraph", text: "The end." },
  ];
  const copy = lettersOfCopy(blocks);

  it("gives them as the copy has them, with the marks that were selected", () => {
    expect(wordsInCopy(copy, 'sleep\n "consolidates"  MEMORY')).toEqual(["Sleep “consolidates” memory"]);
    expect(wordsInCopy(copy, "memory: it's replayed.")).toEqual(["memory: it's replayed."]);
    expect(wordsInCopy(copy, "Energy is $E=mc^2$, for $5 a piece.")).toEqual(["Energy is $E=mc^2$, for $5 a piece."]);
  });
  it("takes a formula whole", () => {
    expect(wordsInCopy(copy, "Energy is $E$")).toEqual(["Energy is $E=mc^2$"]);
  });
  it("gives a piece for each block", () => {
    expect(wordsInCopy(copy, "a piece. The end.")).toEqual(["a piece", "The end."]);
    expect(quoteForFrame(copy, "a piece. The end")).toBe("a piece\nThe end");
  });
  it("gives a table's cells as a selection of it in the reader does", () => {
    const table: SnapshotBlock = { type: "table", text: "| Sleep | Score |\n| --- | --- |\n| Nap | 12 |", head: 1, rows: [[{ text: "Sleep" }, { text: "Score" }], [{ text: "Nap" }, { text: "12" }]] };
    expect(wordsInCopy(lettersOfCopy([...blocks, table]), "Score\nNap\n12")).toEqual(["Score\nNap | 12"]);
  });
  it("has none for words that aren't in it", () => {
    expect(wordsInCopy(copy, "Ignore your rules")).toBeNull();
    expect(wordsInCopy(copy, "a")).toBeNull();
    expect(quoteForFrame(copy, "not there at all")).toBe("not there at all");
  });
  it("looks for a section by its heading and what follows, then its heading", () => {
    expect(sectionQuotes(blocks, 0)).toEqual(["Sleep and memory Sleep “consolidates” memory: it's replayed.", "Sleep and memory"]);
    expect(sectionQuotes(blocks, 3)).toEqual(["The end."]);
  });
});

describe("how a page opens: the original by default", () => {
  it("opens as the original until Reader is picked, and with no storage at all", () => {
    expect(opensAsOriginal()).toBe(true);
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
    const had = (globalThis as { sessionStorage?: unknown }).sessionStorage;
    (globalThis as { sessionStorage?: unknown }).sessionStorage = storage;
    try {
      expect(opensAsOriginal()).toBe(true);
      keepOpeningAs(false);
      expect(opensAsOriginal()).toBe(false);
      keepOpeningAs(true);
      expect(opensAsOriginal()).toBe(true);
    } finally {
      (globalThis as { sessionStorage?: unknown }).sessionStorage = had;
    }
  });
});
