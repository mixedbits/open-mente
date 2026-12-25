import { describe, expect, it } from "vitest";
import { snapshotPassages } from "../space/passages.ts";
import { sectionsOf } from "../space/space.ts";
import { extractArticle, quoteInText, snapshotText, type Block } from "./reader.ts";
import { isTable, wordCount } from "./tables.ts";

const para = (n: number) => `Paragraph ${n}: wolves live in packs of related animals, which hunt together over a large range and raise the young of one pair.`;
const FILLER = [1, 2, 3].map((n) => `<p>${para(n)}</p>`).join("");
const copyOf = (inner: string) => extractArticle(`<html><head><title>T</title></head><body><article><h1>T</h1>${FILLER}${inner}${FILLER}</article></body></html>`, "https://x.test/a").blocks;
/** The blocks of a piece of a page, without the paragraphs put around it. */
const read = (inner: string): Block[] => copyOf(inner).slice(3, -3);
const texts = (inner: string) => read(inner).map((b) => b.text);
const row = (...cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const formula = (tex: string) => `<math alttext="${tex}"><mi>x</mi></math>`;

describe("tables in a saved copy (OV4)", () => {
  it("reads a table of data as one block: its caption, headers and cells, and Markdown for its text", () => {
    const blocks = read(`<table class="wikitable"><caption>Largest wolves</caption><tbody><tr><th>Place</th><th>Mass</th></tr><tr><th scope="row">Alaska</th><td>79 kg</td></tr><tr><th scope="row">Ukraine</th><td>86 kg</td></tr></tbody></table>`);
    expect(blocks).toEqual([
      {
        type: "table",
        text: "Largest wolves\n| Place | Mass |\n|---|---|\n| Alaska | 79 kg |\n| Ukraine | 86 kg |",
        caption: "Largest wolves",
        head: 1,
        rows: [
          [{ text: "Place", header: true }, { text: "Mass", header: true }],
          [{ text: "Alaska", header: true }, { text: "79 kg" }],
          [{ text: "Ukraine", header: true }, { text: "86 kg" }],
        ],
      },
    ]);
    // What a selection of it gives is in the text, within a row and across rows; the bars aren't words.
    expect(quoteInText(blocks[0]!.text, "Alaska 79 kg Ukraine")).toBe(true);
    expect(wordCount(blocks[0]!.text)).toBe(10);
  });

  it("reads an infobox: a title over both columns, labels beside values, lists, a picture kept after it", () => {
    const blocks = read(`<table class="infobox"><tbody>
      <tr><th colspan="2">Wolf</th></tr><tr><td colspan="2"><img src="/wolf.jpg" alt="A gray wolf"></td></tr>
      <tr><td colspan="2">A wolf in Norway</td></tr>
      <tr><th>Kingdom:</th><td>Animalia</td></tr><tr><th>Found in</th><td><ul><li>Asia</li><li>Europe</li></ul></td></tr></tbody></table>`);
    expect(blocks.map((b) => b.type)).toEqual(["table", "figure"]);
    expect(blocks[0]!.text).toBe("| Wolf |  |\n|---|---|\n| A wolf in Norway |  |\n| Kingdom: | Animalia |\n| Found in | Asia; Europe |");
    expect(blocks[0]!.rows![0]).toEqual([{ text: "Wolf", header: true, columns: 2 }]);
    expect(blocks[0]!.rows![3]![1]!.text).toBe("Asia\nEurope");
    expect(blocks[1]).toEqual({ type: "figure", text: "A gray wolf", src: "https://x.test/wolf.jpg" });
  });

  it("keeps cells that cover several columns or rows, says each one's words once, and drops padding", () => {
    const [table] = read(`<table>
      <tr><th rowspan="2">Model</th><th colspan="2">Score</th><th></th></tr><tr><th>2019</th><th>2020</th><th></th></tr>
      <tr><td colspan="4"> </td></tr>
      <tr><td rowspan="2">Base</td><td>1</td><td>2</td><td></td></tr><tr><td>3</td><td>4</td><td></td></tr></table>`);
    expect(table!.text).toBe("| Model | Score |  |\n| 〃 | 2019 | 2020 |\n|---|---|---|\n| Base | 1 | 2 |\n| 〃 | 3 | 4 |");
    expect(table!.rows!.map((cells) => cells.length)).toEqual([2, 2, 3, 2]);
    expect(table!.rows![0]).toEqual([{ text: "Model", header: true, rows: 2 }, { text: "Score", header: true, columns: 2 }]);
    // A cell reaches no further down than its part of the table.
    expect(texts(`<table><thead><tr><th rowspan="9">A</th><th>B</th></tr></thead><tbody>${row("1", "2")}</tbody></table>`)).toEqual(["| A | B |\n|---|---|\n| 1 | 2 |"]);
  });

  it("keeps formulas as TeX in cells and caption, and tells the text's own dollars and bars from them", () => {
    const [table] = read(`<figure><figcaption>Table 1: Cost in ${formula("n")}</figcaption><div><table><tr><th>Layer</th><th>Cost</th></tr>${row("Norm a|b", formula("|x|"))}${row("Price", "$5")}</table></div></figure>`);
    expect(table).toMatchObject({ math: true, caption: "Table 1: Cost in $n$", head: 1 });
    expect(table!.text).toBe("Table 1: Cost in $n$\n| Layer | Cost |\n|---|---|\n| Norm a\\|b | $|x|$ |\n| Price | \\$5 |");
    expect(read(`<table>${row("Tea", "$5")}${row("Milk", "$6")}</table>`)[0]).toEqual({ type: "table", text: "| Tea | $5 |\n| Milk | $6 |", head: 0, rows: [[{ text: "Tea" }, { text: "$5" }], [{ text: "Milk" }, { text: "$6" }]] });
  });

  it("takes a figure's caption for the one table in it, above or below, and leaves one shared by several", () => {
    const table = `<table>${row("a1", "b1")}${row("a2", "b2")}</table>`;
    expect(texts(`<figure>${table}<figcaption>Below it</figcaption></figure>`)).toEqual(["Below it\n| a1 | b1 |\n| a2 | b2 |"]);
    expect(texts(`<figure><figcaption>Both</figcaption>${table}${table}</figure>`)).toHaveLength(3);
    // A layout table's caption stays a line of its own.
    expect(texts(`<figure><table>${row("only", "a row")}</table><figcaption>Under</figcaption></figure>`)).toEqual(["only | a row", "Under"]);
  });

  it("reads a table that only lays the page out as before", () => {
    const long = `<p>${para(7)}</p>`.repeat(4);
    expect(texts(`<table>${row("one", "row")}</table>`)).toEqual(["one | row"]);
    expect(texts(`<table>${row("one")}${row("column")}</table>`)).toEqual(["one", "column"]);
    expect(texts(`<table role="presentation">${row("a", "b")}${row("c", "d")}</table>`)).toEqual(["a | b", "c | d"]);
    expect(read(`<table>${row("Menu", long)}${row("About", long)}</table>`).some(isTable)).toBe(false);
    expect(read(`<table>${row("side", "<h2>News</h2><p>Text of it.</p>")}${row("c", "d")}</table>`).map((b) => b.type)).toContain("heading");
    expect(read(`<table><caption>Gallery</caption>${row('<img src="/1.png" alt="Picture one">', "One, which is told about here at some length")}${row('<img src="/2.png" alt="Picture two">', "Two, which is told about here at some length")}</table>`).filter((b) => b.type === "figure")).toHaveLength(2);
    // Numbered equations.
    expect(texts(`<table>${row(formula("a=b"), "(1)")}${row(formula("c=d"), "(2)")}</table>`)).toEqual(["$a=b$ | (1)", "$c=d$ | (2)"]);
    // Text outside the cells isn't lost.
    expect(texts(`<table>Stray words${row("a", "b")}${row("c", "d")}</table>`).join(" ")).toContain("Stray words");
    // In a layout table, a table of data is still one.
    const nested = read(`<table>${row("Left", `<table>${row("a", "b")}${row("c", "d")}</table>`)}${row("e", "f")}</table>`);
    expect(nested.filter(isTable).map((b) => b.text)).toEqual(["| a | b |\n| c | d |"]);
    expect(snapshotText(nested)).toMatch(/Left[^]*e \| f/);
  });

  it("keeps a table whose class speaks of its header, which Readability would drop as the page's own", () => {
    for (const name of ["wikitable sortable sticky-header", "ltx_tabular ltx_guessed_headers"]) expect(read(`<table class="${name}">${row("a1", "b1")}${row("a2", "b2")}</table>`).filter(isTable)).toHaveLength(1);
  });

  it("stays cheap with hostile tables, and loses no text of one that is too large", () => {
    const started = performance.now();
    const rows = Array.from({ length: 1500 }, (_, i) => row(`name ${i}`, `${i}`)).join("");
    const large = read(`<table>${rows}</table>`);
    expect(large).toHaveLength(1500);
    expect(large[1499]!.text).toBe("name 1499 | 1499");
    expect(texts(`<table><tr><td colspan="999999999">a</td></tr><tr><td rowspan="999999999">b</td><td>c</td></tr>${row("d")}</table>`)).toEqual(["| a |  |\n| b | c |\n| 〃 | d |"]);
    expect(read(`<table>${row(...Array.from({ length: 5000 }, (_, i) => `c${i}`)).repeat(2)}</table>`).some(isTable)).toBe(false);
    const spans = `<tr>${'<td rowspan="1000">x1</td>'.repeat(40)}</tr>`.repeat(200);
    expect(snapshotText(read(`<table>${spans}</table>`))).toContain("x1");
    expect(snapshotText(read(`${"<table><tr><td>deep</td><td>b</td></tr><tr><td>c</td><td>".repeat(200)}core${"</td></tr></table>".repeat(200)}`))).toContain("core");
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 20_000);
});

describe("tables as a space reads them (OV4)", () => {
  const countries = Array.from({ length: 120 }, (_, i) => row(`Country ${i}`, `${i * 1000} people`, `Source of the number, ${i}`)).join("");
  const page = `<h2>Population</h2><p>Lead-in to it.</p><table><caption>Countries by population</caption><tr><th>Country</th><th>People</th><th>Source</th></tr>${countries}</table>`;

  it("gives the tutor a short table whole, under its heading", () => {
    const passages = snapshotPassages(copyOf(`<h2>Sizes</h2><p>${para(9).repeat(9)}</p><table><caption>Sizes of wolves</caption>${row("a1", "b1")}${row("a2", "b2")}</table>`));
    const found = passages.filter((p) => p.text.includes("a1"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ heading: "Sizes", text: expect.stringContaining("Sizes of wolves\n| a1 | b1 |\n| a2 | b2 |") });
  });

  it("cuts a long table between its rows, with its caption and header on each piece and no row lost", () => {
    const passages = snapshotPassages(copyOf(page)).filter((p) => p.text.includes("| Country "));
    expect(passages.length).toBeGreaterThan(3);
    for (const p of passages) {
      expect(p.heading).toBe("Population");
      expect(p.text.length).toBeLessThanOrEqual(1200);
      expect(p.text).toMatch(/^Countries by population\n\| Country \| People \| Source \|\n\|---\|---\|---\|\n\| Country \d/);
      expect(p.text.endsWith("|")).toBe(true);
    }
    const all = passages.map((p) => p.text).join("\n");
    for (let i = 0; i < 120; i++) expect(all.split(`| Country ${i} |`)).toHaveLength(2);
  });

  it("keeps rows under one cell together, and a first row that marks no header on each piece", () => {
    const groups = Array.from({ length: 30 }, (_, i) => `<tr><td rowspan="3">Group ${i}</td><td>first of ${i}</td></tr>${row(`second of ${i}`)}${row(`third of ${i}`)}`).join("");
    const passages = snapshotPassages(copyOf(`<h2>Groups</h2><table>${row("Name", "Members")}${groups}</table>`)).filter((p) => p.text.includes("Group "));
    expect(passages.length).toBeGreaterThan(1);
    for (const p of passages) expect(p.text).toMatch(/^\| Name \| Members \|\n\| Group \d+ \|/);
  });

  it("cuts a table with a very long caption or very long rows, and one saved as lines before, without losing words", () => {
    const wide = Array.from({ length: 3 }, (_, i) => row(`w${i}`, ...Array.from({ length: 5 }, (_, k) => `cell ${i}-${k} ${"word ".repeat(70)}`))).join("");
    const copy = copyOf(`<h2>Wide</h2><table><caption>${"Caption words. ".repeat(60)}</caption>${wide}</table>`);
    const all = snapshotPassages(copy).map((p) => p.text);
    expect(Math.max(...all.map((t) => t.length))).toBeLessThanOrEqual(1200);
    for (let i = 0; i < 3; i++) for (let k = 0; k < 5; k++) expect(all.join("\n")).toContain(`cell ${i}-${k}`);
    const before: Block[] = [{ type: "heading", text: "Sizes" }, { type: "paragraph", text: "Place | Mass" }, { type: "paragraph", text: "Alaska | 79 kg" }];
    expect(snapshotPassages(before)).toEqual([{ heading: "Sizes", text: "Place | Mass\nAlaska | 79 kg" }]);
    expect(sectionsOf(before)).toEqual([{ heading: "Sizes", text: "Place | Mass\nAlaska | 79 kg", words: 5, block: 0, blocks: [1, 2] }]);
  });

  it("names a part of a document without headings by a table's words, not its bars", () => {
    const table = copyOf(page).find(isTable)!;
    const sections = sectionsOf([{ type: "paragraph", text: para(1).repeat(40) }, table]);
    expect(sections[1]!.heading).toBe("Part 2: Countries by population Country People Source Co…");
  });
});
