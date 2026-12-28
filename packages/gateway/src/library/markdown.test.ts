import { describe, expect, it } from "vitest";
import { editedStyles, movedStyles, readInline, readMarkdown, toMarkdown } from "./markdown.ts";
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
    expect(toMarkdown([{ type: "heading", text: "T" }, { type: "paragraph", text: "**Sleep** helps." }], true)).toBe("## T\n\n**Sleep** helps.");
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

  const same = (markdown: string) => {
    const blocks = readMarkdown(markdown);
    expect(readMarkdown(toMarkdown(blocks)), markdown).toEqual(blocks);
    return blocks;
  };
  const texts = (markdown: string) => same(markdown).map((b) => b.text);

  it("leaves formulas, products and names as they are written", () => {
    expect(texts("Let $\\{x\\}$, \\(x^2\\) and $a*b*c$ be *so*, at 2*3*4.\n\n\\[a \\\\ b\\]")).toEqual(["Let $\\{x\\}$, \\(x^2\\) and $a*b*c$ be so, at 2*3*4.", "\\[a \\\\ b\\]"]);
    // Two prices are no formula.
    expect(same("From $5 for *one* to US$ six.\n\nx")[0]).toMatchObject({ text: "From $5 for one to US$ six.", styles: [{ as: "italic" }] });
    // A change to a block that has formulas, and to one whose marks are words.
    expect(readInline("Now $\\{x\\}$ is $a^*b^*$, \\$5.", { had: "", math: true })).toEqual({ text: "Now $\\{x\\}$ is $a^*b^*$, \\$5." });
    expect(readInline("Call __init__ with *args and **kw** now.", { had: "Use **kw** here." })).toEqual({ text: "Call __init__ with *args and **kw** now." });
  });

  it("loses no number, line, address or cell", () => {
    expect(same("2019. We began.\n2021. We ended.\n2024. Done.").map((b) => b.number)).toEqual([2019, 2021, 2024]);
    expect(texts("Chapter\n\n1.\n\nIntro text")).toEqual(["Chapter", "1.", "Intro text"]);
    expect(texts("Refs.\n\n[1]: https://example.com/a\n\n[Note]: important")).toEqual(["Refs.", "[1]: https://example.com/a", "[Note]: important"]);
    expect(same("See [1].\n\n[1]: https://example.com/a")).toEqual([{ type: "paragraph", text: "See 1.", styles: [{ from: 4, to: 5, as: "link", href: "https://example.com/a" }] }]);
    expect(same("| a | b |\n|---|---|\n| 1 | 2 | 3 |")[0]!.rows!.map((r) => r.map((c) => c.text))).toEqual([["a", "b", ""], ["1", "2", "3"]]);
    expect(texts("    Para one.\n\n    Para two.")).toEqual(["Para one.", "Para two."]);
    expect(texts("- [ ] a\n\n- [x] b")).toEqual(["☐ a", "☑ b"]);
    expect(texts("a\\*b\\* c\n\n2019\\. A year.\n\n\\# not head\n\none<br>two")).toEqual(["a*b* c", "2019. A year.", "# not head", "one\ntwo"]);
  });

  it("writes styles that hold or cross each other, and leaves out only one it can't write", () => {
    const [block] = same("Call **`open`** first, *wait*, read [`docs`](https://a.b).\n\nx");
    expect(block!.styles).toHaveLength(5);
    const crossing: Block[] = [{ type: "paragraph", text: "one two three four", styles: [{ from: 0, to: 13, as: "bold" }, { from: 8, to: 18, as: "italic" }] }];
    expect(readMarkdown(toMarkdown(crossing))[0]!.styles).toEqual([{ from: 0, to: 13, as: "bold" }, { from: 8, to: 13, as: "italic" }, { from: 14, to: 18, as: "italic" }]);
    const inCode: Block[] = [{ type: "paragraph", text: "one two three four", styles: [{ from: 0, to: 13, as: "code" }, { from: 4, to: 7, as: "bold" }, { from: 14, to: 18, as: "italic" }] }];
    expect(toMarkdown(inCode)).toBe("`one two three` *four*");
  });

  it("moves styles past changes at known places", () => {
    const styles = [{ from: 0, to: 5, as: "bold" as const }, { from: 40, to: 45, as: "italic" as const }];
    // "Sleep is good for memory. Sleep is bad for work.": the first sentence, bold word and all, taken out.
    expect(editedStyles(styles, [{ from: 0, to: 26, length: 0, cut: true }])).toEqual([{ from: 14, to: 19, as: "italic" }]);
    expect(editedStyles(styles, [{ from: 2, to: 4, length: 1 }, { from: 10, to: 20, length: 4 }])).toEqual([{ from: 0, to: 4, as: "bold" }, { from: 33, to: 38, as: "italic" }]);
  });

  it("reads what is nested too deep as plain text, and writes thousands of styles", () => {
    expect(readMarkdown(`${">".repeat(20_000)} a`)).toHaveLength(1);
    const many = readMarkdown(`${"**a** b ".repeat(12_000)}\n\nx`);
    const start = Date.now();
    expect(readMarkdown(toMarkdown(many))).toEqual(many);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it("reads a long text in good time", () => {
    const long = "Some *words* here, and **more** of them. ".repeat(14_000);
    const start = Date.now();
    readMarkdown(long);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

it("keeps a FigureFactory figure fence as a figure block through reading and writing Markdown", () => {
  const spec = JSON.stringify({ type: "sequence", title: "A flow", steps: [] });
  const blocks = readMarkdown(`# Notes\n\n\`\`\`figure\n${spec}\n\`\`\`\n`);
  expect(blocks).toContainEqual({ type: "code", lang: "figure", text: spec });
  const written = toMarkdown(blocks);
  expect(written).toContain("```figure\n" + spec + "\n```");
  expect(readMarkdown(written)).toEqual(blocks);
});
