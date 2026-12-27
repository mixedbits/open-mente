import { describe, expect, it } from "vitest";
import { movedStyles, readMarkdown, toMarkdown } from "./markdown.ts";
import type { Block } from "./reader.ts";

const DOC = `# Sleep and *memory*

Sleep helps **memory** settle, as \`REM\` and [a review](https://example.org/a_b) say.
It goes on ~~all day~~ all night.

## Stages

1. Light sleep
2. Deep sleep
    - slow waves
    - **growth**
3. REM

> Sleep is the price we pay.

\`\`\`python
def nap(n):
    return n * 2
\`\`\`

| Stage | Share |
| --- | --- |
| **REM** | 20 \\| 25% |`;

describe("Markdown and a copy's blocks (MD1)", () => {
  it("reads headings, lists, quotes, code, tables and styled words, the text itself plain", () => {
    expect(readMarkdown(DOC)).toEqual([
      { type: "heading", level: 1, text: "Sleep and memory", styles: [{ from: 10, to: 16, as: "italic" }] },
      {
        type: "paragraph",
        text: "Sleep helps memory settle, as REM and a review say. It goes on all day all night.",
        styles: [
          { from: 12, to: 18, as: "bold" },
          { from: 30, to: 33, as: "code" },
          { from: 38, to: 46, as: "link", href: "https://example.org/a_b" },
          { from: 63, to: 70, as: "strike" },
        ],
      },
      { type: "heading", level: 2, text: "Stages" },
      { type: "item", number: 1, text: "Light sleep" },
      { type: "item", number: 2, text: "Deep sleep" },
      { type: "item", depth: 1, text: "slow waves" },
      { type: "item", depth: 1, text: "growth", styles: [{ from: 0, to: 6, as: "bold" }] },
      { type: "item", number: 3, text: "REM" },
      { type: "quote", text: "Sleep is the price we pay." },
      { type: "code", lang: "python", text: "def nap(n):\n    return n * 2" },
      {
        type: "table",
        head: 1,
        text: "| Stage | Share |\n|---|---|\n| REM | 20 \\| 25% |",
        rows: [
          [{ text: "Stage", header: true }, { text: "Share", header: true }],
          [{ text: "REM", styles: [{ from: 0, to: 3, as: "bold" }] }, { text: "20 | 25%" }],
        ],
      },
    ]);
  });

  it("writes Markdown that reads back as the same blocks", () => {
    const blocks = readMarkdown(DOC);
    expect(toMarkdown(blocks)).toContain("1. Light sleep\n2. Deep sleep\n    - slow waves\n    - **growth**\n3. REM");
    expect(readMarkdown(toMarkdown(blocks))).toEqual(blocks);
    const lists: Block[] = [{ type: "item", text: "a" }, { type: "item", number: 4, text: "b" }, { type: "item", number: 7, depth: 1, text: "c" }, { type: "item", text: "d" }];
    expect(readMarkdown(toMarkdown(lists))).toEqual(lists);
    // Words that look like marks stay words.
    for (const text of ["# not a heading", "- not an item", "2 * 3 * 4", "a *b* c", "1. one", "<b>x</b>", "back\\slash \\*", "snake_case and __init__", "[x](https://a.b)", "https://a.b/c", "> q", "me@example.org", "`tick`", "| a | b |", "+ a", "www.a.org", "&amp;", "---", "~~a~~", "![x](https://a.b)"]) {
      const kept: Block[] = [{ type: "heading", level: 1, text: "T" }, { type: "paragraph", text }, { type: "item", text }, { type: "quote", text }, { type: "table", head: 1, text: "-", rows: [[{ text: "h", header: true }], [{ text }]] }];
      const back = readMarkdown(toMarkdown(kept)).map((b) => (b.type === "table" ? { ...b, text: "-" } : b));
      expect(back, text).toEqual(kept);
    }
    expect(toMarkdown([{ type: "heading", level: 1, text: "T" }, { type: "paragraph", text: "2 * 3, snake_case (fine)." }])).toBe("# T\n\n2 * 3, snake_case (fine).");
  });

  it("leaves the marks of a copy pasted before Markdown was read to be read", () => {
    expect(toMarkdown([{ type: "heading", text: "T" }, { type: "paragraph", text: "**Sleep** helps." }])).toBe("## T\n\n**Sleep** helps.");
  });

  it("keeps plain text as it was read: lines without blank ones are paragraphs, a first line set in is no code", () => {
    expect(readMarkdown("One line.\nAnother line.").map((b) => b.text)).toEqual(["One line.", "Another line."]);
    expect(readMarkdown("    Set in from\nthe margin.\n\nNext.")).toEqual([{ type: "paragraph", text: "Set in from the margin." }, { type: "paragraph", text: "Next." }]);
    expect(readMarkdown("A [bad](javascript:alert(1)) link.\n\n![Cells](https://a.b/c.png)")).toEqual([
      { type: "paragraph", text: "A bad link." },
      { type: "paragraph", text: "Cells", styles: [{ from: 0, to: 5, as: "link", href: "https://a.b/c.png" }] },
    ]);
  });

  it("moves styles with the words they are on", () => {
    const text = "Sleep helps memory settle.";
    const styles = [{ from: 0, to: 5, as: "bold" as const }, { from: 12, to: 25, as: "italic" as const }];
    expect(movedStyles({ text, styles }, "Sleep memory settle.")).toEqual([{ from: 0, to: 5, as: "bold" }, { from: 6, to: 19, as: "italic" }]);
    expect(movedStyles({ text, styles }, "Sleep helps memory to settle.")).toEqual([{ from: 0, to: 5, as: "bold" }, { from: 12, to: 28, as: "italic" }]);
  });

  it("reads a long text in good time", () => {
    const long = "Some *words* here, and **more** of them. ".repeat(14_000);
    const start = Date.now();
    readMarkdown(long);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
