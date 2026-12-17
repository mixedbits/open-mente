import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SnapshotBlock } from "./api.ts";
import { bare } from "./marks.ts";
import { blockHolds, blockOfHighlight, ReaderTable, spanInTable } from "./ReaderTable.tsx";

const table: SnapshotBlock = {
  type: "table",
  text: "Largest wolves\n| Place | Mass |\n|---|---|\n| Alaska | 79 kg |\n| 〃 | 86 kg |\n| Spain | 79 kg |",
  caption: "Largest wolves",
  head: 1,
  rows: [
    [{ text: "Place", header: true }, { text: "Mass", header: true }],
    [{ text: "Alaska", header: true, rows: 2 }, { text: "79 kg" }],
    [{ text: "86 kg" }],
    [{ text: "Spain", header: true }, { text: "79 kg" }],
  ],
};
/** The table with the marked parts of its texts between square brackets. */
const drawn = (quote: string, anchor: { before: string; after: string } | null = null) => {
  const span = spanInTable(table, quote, anchor);
  return renderToStaticMarkup(
    <ReaderTable
      block={table}
      spans={span ? [span] : []}
      render={(text, spans) => spans.reduce((t, [from, to]) => `${t.slice(0, Math.max(0, from))}[${t.slice(Math.max(0, from), to)}]${t.slice(to)}`, text)}
    />,
  );
};

describe("a table in the reader (OV4)", () => {
  it("is a table with its caption, headers and cells over several rows", () => {
    const html = drawn("nothing of it");
    expect(html).toContain("<caption>Largest wolves</caption>");
    expect(html).toContain('<th scope="col">Place</th>');
    expect(html).toContain('<th rowSpan="2" scope="row">Alaska</th><td>79 kg</td>');
    expect(html).not.toContain("[");
  });

  it("marks a passage in the cells it covers, and no others", () => {
    expect(drawn("Alaska")).toContain(">[Alaska]</th><td>79 kg</td>");
    const across = drawn("Alaska | 79 kg 86");
    expect(across).toContain(">[Alaska]</th><td>[79 kg]</td>");
    expect(across).toContain("<td>[86] kg</td>");
    expect(across.match(/\[/g)).toHaveLength(3);
    expect(drawn("largest wolves")).toContain("<caption>[Largest wolves]</caption>");
  });

  it("marks the cell that was highlighted, not the first with the same words", () => {
    expect(drawn("79 kg", { before: "kgspain", after: "" })).toContain(">Spain</th><td>[79 kg]</td>");
    const blocks: SnapshotBlock[] = [{ type: "paragraph", text: "Wolves of Alaska are large." }, table, { type: "paragraph", text: "Alaska again." }];
    const around = { before: bare("Place Mass"), after: bare("79 kg 86 kg") };
    expect(blockOfHighlight(blocks, "Alaska", around)).toBe(1);
    expect(blockOfHighlight(blocks, "Alaska", { before: "79kg", after: "again" })).toBe(2);
    expect(blockOfHighlight(blocks, "Alaska", null)).toBeNull();
    expect(blockOfHighlight(blocks, "Texas", around)).toBeNull();
  });

  it("finds a passage by its letters and digits, and prose as it is written", () => {
    expect(blockHolds(table, "| Alaska | 79 kg |")).toBe(true);
    expect(blockHolds(table, "Spain 79 kg")).toBe(true);
    expect(blockHolds(table, "Spain 86 kg")).toBe(false);
    expect(blockHolds({ type: "paragraph", text: "One, two" }, "One two")).toBe(false);
  });
});
