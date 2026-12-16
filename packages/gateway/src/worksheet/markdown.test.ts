import { describe, expect, it } from "vitest";
import type { DrawMath } from "./math.ts";
import { readInline, readMarkdown, tableCells, type Inline } from "./markdown.ts";

/** A stand-in for the renderer: every formula is "drawn". */
const fake: DrawMath = (tex) => ({ svg: tex, height: 1.2, depth: 0.3 });
const none: DrawMath = () => null;

/** Inline text written shortly: *italic*, **bold**, `code` and $math$ as tags, so a whole line can be read at once. */
const short = (text: readonly Inline[]): string =>
  text
    .map((t) => {
      if (t.kind === "code") return `<code>${t.text}</code>`;
      if (t.kind === "math") return `<math>${t.drawn ? t.drawn.svg : `typed ${t.tex}`}</math>`;
      const italic = t.italic ? `<i>${t.text}</i>` : t.text;
      return t.bold ? `<b>${italic}</b>` : italic;
    })
    .join("");
const line = (text: string, draw = fake) => short(readInline(text, draw));

describe("Markdown for a worksheet's page (D103, WS2)", () => {
  it("reads bold, italic, inline code and formulas", () => {
    expect(line("A **new term** and *stress* and `code`.")).toBe("A <b>new term</b> and <i>stress</i> and <code>code</code>.");
    // Bold may hold italics: a single star inside it is not its end.
    expect(line("**Step 3 (to see *why*):**")).toBe("<b>Step 3 (to see </b><b><i>why</i></b><b>):</b>");
    expect(line("**Step *one***")).toBe("<b>Step </b><b><i>one</i></b>");
    expect(line("a**2 + 2*a*b + b**2")).toBe("a**2 + 2*a*b + b**2");
    // Prices are text, not a formula between two dollar signs; "\$" is a dollar sign.
    expect(line("Grapes cost $2.40 per pound and you pay with a \\$20 bill. Solve $x$.")).toBe("Grapes cost $2.40 per pound and you pay with a $20 bill. Solve <math>x</math>.");
    // A fraction in a line is drawn at full size; one that isn't drawn is kept as it was typed.
    expect(line("Half is $\\frac{1}{2}$.")).toBe("Half is <math>\\displaystyle \\frac{1}{2}</math>.");
    expect(line("Half is $\\frac{1}{2}$.", none)).toBe("Half is <math>typed \\frac{1}{2}</math>.");
  });

  it("reads underscores and stars as the app does: identifiers keep theirs, a product is not italics", () => {
    for (const text of ["snake_case_name and other_name", "a_1 and b_2", "5 * x_1 + 3 * x_2", "a*b*c", "2 * 3 * 4", "__init__"]) expect(line(text)).toBe(text);
  });

  it("reads paragraphs, lists, fenced code and display math", () => {
    expect(readMarkdown("- one\n- two")).toMatchObject([{ kind: "list", ordered: false, items: [[{ text: "one" }], [{ text: "two" }]] }]);
    expect(readMarkdown("1. first\n2. second")).toMatchObject([{ kind: "list", ordered: true, items: [[{ text: "first" }], [{ text: "second" }]] }]);
    expect(readMarkdown("Run it:\n\n```python\ndef f():\n    pass\n```")).toMatchObject([{ kind: "paragraph" }, { kind: "code", text: "def f():\n    pass" }]);
    expect(readMarkdown("So $$x^2 + 1$$ holds", fake)).toMatchObject([{ kind: "paragraph" }, { kind: "math", tex: "x^2 + 1" }, { kind: "paragraph" }]);
    // The lines of a paragraph run on; a heading's marks are dropped.
    const [paragraph] = readMarkdown("## Part A\nRead it.");
    expect(paragraph?.kind === "paragraph" && short(paragraph.text)).toBe("Part A Read it.");
  });

  it("reads a table: its first row as the header, a formula with bars kept whole (T32)", () => {
    const blocks = readMarkdown("Her table:\n\n| $x$ | 1.9 | 2.1 |\n|---|:-:|--:|\n| $|x - 2|$ | 0.1 | 0.1 |\n| a \\| b | 4.9 |", fake);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "table"]);
    const table = blocks[1]!;
    if (table.kind !== "table") throw new Error("not a table");
    expect(table.aligns).toEqual(["left", "center", "right"]);
    expect(table.head.map(short)).toEqual(["<math>x</math>", "1.9", "2.1"]);
    // The bars of |x − 2| are the formula's; a bar written as \| is text; a short row is filled out.
    expect(table.rows.map((r) => r.map(short))).toEqual([["<math>|x - 2|</math>", "0.1", "0.1"], ["a | b", "4.9", ""]]);
    // Right after a line of text, in the same paragraph, it is still a table; bars with no rule line are text.
    expect(readMarkdown("Values:\n| x | y |\n|---|---|\n| 1 | 2 |").map((b) => b.kind)).toEqual(["paragraph", "table"]);
    expect(readMarkdown("| a | b |\n| c | d |").map((b) => b.kind)).toEqual(["paragraph"]);
    // A price is not a formula: its bar still splits the cells (and an escaped dollar too).
    expect(tableCells("| Pen | $3 | 2 |")).toEqual(["Pen", "$3", "2"]);
    expect(tableCells("| \\$5 | x |")).toEqual(["\\$5", "x"]);
    expect(tableCells("| $|x|$ | $3 |")).toEqual(["$|x|$", "$3"]);
  });
});
