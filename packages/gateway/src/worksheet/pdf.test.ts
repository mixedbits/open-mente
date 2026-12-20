import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PrintDocument } from "./document.ts";
import { sketchIn } from "../draw/sketch.ts";
import { textsOf, withoutHalos } from "./layout.ts";
import { documentPdf, worksheetPdf } from "./pdf.ts";
import type { Sheet, SheetItem } from "./sheet.ts";

const SHEET: Sheet = {
  title: 'Fractions: "Friday" review',
  code: "K7M2Q",
  gradeLabel: "grade 4",
  band: "35",
  language: "en",
  items: [
    { type: "choice", prompt: "Which fraction is equivalent to $\\frac{3}{5}$?", options: ["$\\frac{6}{10}$", "$\\frac{3}{10}$", "$\\frac{5}{3}$", "$\\frac{4}{6}$"], key: "0" },
    { type: "numeric", prompt: "Write $\\frac{2}{3}$ with a denominator of 12.", key: "$\\frac{8}{12}$" },
    { type: "short", prompt: "Who ate more? **Explain** how you know.", key: "The same." },
    { type: "chronology", prompt: "Put these in order, earliest first.", events: ["Napoleon crowned emperor", "Storming of the Bastille"], key: "Bastille → Napoleon" },
    { type: "equation", prompt: "Balance the combustion of propane.", reactants: ["C3H8", "O2"], products: ["CO2", "H2O"], key: "1, 5, 3, 4" },
    { type: "code", prompt: "Write `double(n)`.\n\n```python\nprint(double(2))\n```", starter: "def double(n):\n    pass", key: "(see tests)" },
    { type: "essay", prompt: "Argue for a longer recess.", minWords: 80, maxWords: 120, key: "A model answer." },
    { type: "identify", prompt: "Name the artist and the year.", key: "Vermeer" },
    { type: "revise", prompt: "Cut this by a third.", passage: "A passage that goes on and on.", key: "A shorter passage." },
  ],
};
const numeric = (prompt: string, key = "1"): SheetItem => ({ type: "numeric", prompt, key });
/** Other scripts and emoji are set in macOS's own fonts. */
const onMac = existsSync("/System/Library/Fonts/Supplemental/Arial.ttf");
const PAGE = { width: 612, height: 792, side: 53 };
const cmToPt = (cm: number) => (cm * 72) / 2.54;

interface Piece {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}
interface Read {
  /** Each page's text, and its pieces with where they stand. */
  pages: { text: string; pieces: Piece[] }[];
  /** What a screen reader is told: every element's role, and the words given for pictures. */
  roles: string[];
  alts: string[];
  lang: string | null;
  title: string;
}

/** A PDF read back, as a reader would. */
async function readPdf(pdf: Buffer): Promise<Read> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const read: Read = { pages: [], roles: [], alts: [], lang: null, title: "" };
  interface Node { role?: string; alt?: string; children?: Node[] }
  const walk = (node: Node) => {
    if (node.role) read.roles.push(node.role);
    if (node.alt) read.alts.push(node.alt);
    for (const child of node.children ?? []) walk(child);
  };
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const pieces = items.flatMap((i) => ("str" in i && i.str.trim() ? [{ text: i.str, x: i.transform[4] as number, y: i.transform[5] as number, width: i.width, size: i.height }] : []));
    const text = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
    read.pages.push({ text: text.replace(/[^\S\u00a0]+/g, " "), pieces });
    walk((await page.getStructTree()) as Node);
  }
  const { info } = await doc.getMetadata();
  read.title = (info as { Title: string }).Title;
  read.lang = (info as { Language: string | null }).Language;
  return read;
}
const made = async (sheet: Partial<Sheet>) => {
  const { pdf, plainMath } = await worksheetPdf({ ...SHEET, ...sheet });
  expect(plainMath).toBe(false);
  return readPdf(pdf);
};
/** The pages before the answer key, and the key, as text. */
const split = ({ pages }: Read) => {
  const at = pages.findIndex((p) => p.text.includes("Answer key"));
  const join = (some: Read["pages"]) => some.map((p) => p.text).join(" ");
  return { questions: join(pages.slice(0, at)), key: join(pages.slice(at)) };
};

/** The text rendering modes a PDF's pages set (`n Tr`; 2 is fill and stroke). */
async function textModes(pdf: Buffer): Promise<number[]> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const modes: number[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const ops = await (await doc.getPage(n)).getOperatorList();
    ops.fnArray.forEach((fn, i) => {
      if (fn === OPS.setTextRenderingMode) modes.push(ops.argsArray[i][0] as number);
    });
  }
  return modes;
}

/** The fill and stroke colours a PDF's pages set, as "#rrggbb". */
async function colours(pdf: Buffer): Promise<Set<string>> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const found = new Set<string>();
  for (let n = 1; n <= doc.numPages; n++) {
    const ops = await (await doc.getPage(n)).getOperatorList();
    ops.fnArray.forEach((fn, i) => {
      if (fn === OPS.setFillRGBColor || fn === OPS.setStrokeRGBColor) found.add(String(ops.argsArray[i][0]));
    });
  }
  return found;
}

describe("the worksheet's PDF (D103, WS2, SZ1)", () => {
  it("leaves out a label's halo whatever order its attributes are in, and keeps a text with no halo as it is", () => {
    const haloed = '<text x="1" stroke-width="3" fill="#000" paint-order="stroke" stroke="#fff" stroke-linejoin="round">A</text>';
    expect(withoutHalos(haloed)).toBe('<text x="1" fill="#000">A</text>');
    const plain = '<text x="1" fill="#000" stroke="#000">B</text>';
    expect(withoutHalos(plain)).toBe(plain);
  });

  it("prints a drawing made by code in its light colours (LR4b)", async () => {
    const { pdf } = await worksheetPdf({ ...SHEET, items: [numeric("Look:\n\n```draw\nfraction-bars 3/4\nhundred-chart 5\nten-frame 14\n```")] });
    const used = await colours(pdf);
    // The light ink, a bar's blue, the marked square's orange; none of the dark-mode colours (paper, ink, blue).
    for (const light of ["#1f1a12", "#4a7fd6", "#d4581c"]) expect(used).toContain(light);
    for (const dark of ["#1d1a16", "#eee8de", "#7fadf5"]) expect(used).not.toContain(dark);
  });

  it("lays out each kind of problem, and never puts an answer on the question pages", async () => {
    const read = await made({});
    const { questions, key } = split(read);
    for (const shown of ['Fractions: "Friday" review', "Written for grade 4 (ages 8–11)", "Name", "Date", "A.", "D.", "Number the boxes in order: 1 for the earliest.", "Storming of the Bastille", "C3H8", "80–120 words", "Artist", "Year", "A passage that goes on and on.", "def double(n):", "print(double(2))", "Who ate more? Explain how you know."]) expect(questions).toContain(shown);
    for (const answer of ["The same.", "1, 5, 3, 4", "A model answer.", "A shorter passage.", "Vermeer"]) {
      expect(questions).not.toContain(answer);
      expect(key).toContain(answer);
    }
    // The key names the right option by its letter.
    expect(key).toMatch(/1\. A\./);
    // The code and the page's number at the foot of every page.
    read.pages.forEach((p, i) => {
      const foot = p.pieces.filter((x) => x.y < 50).map((x) => x.text.trim());
      expect(foot).toEqual(["Worksheet K7M2Q", String(i + 1)]);
    });
    expect(read.title).toBe(SHEET.title);
    expect(read.lang).toBe("en");
  });

  it("is written for the band: bigger type for the young, and no grade note without a grade", async () => {
    const sizeOf = async (band: Sheet["band"]) => {
      const { pages } = await made({ band, items: [numeric("Add them up.")] });
      return pages[0]!.pieces.find((p) => p.text.includes("Add them"))!.size;
    };
    const sizes = [await sizeOf("k2"), await sizeOf("35"), await sizeOf("68"), await sizeOf(null)];
    expect(sizes.map((s) => Math.round(s * 10) / 10)).toEqual([16, 14, 12.5, 11.5]);
    expect(split(await made({ band: null, gradeLabel: null })).questions).not.toContain("Written for");
  });

  it("prints the header as it was set (WH1)", async () => {
    const { questions } = split(await made({ header: { instructions: 'Show your "work".', byline: "Ms. Rivera · Period 3", fields: ["Class", "Score: ___"], showGrade: false } }));
    for (const shown of ["Ms. Rivera · Period 3", "Class", "Score: ___", 'Show your "work".']) expect(questions).toContain(shown);
    expect(questions).not.toContain("Written for");
    expect(questions.slice(0, questions.indexOf("Show your"))).not.toMatch(/Name|Date/);
  });

  it("keeps a code line's indent", async () => {
    const { pages } = await made({ items: [{ type: "code", prompt: "Finish it.", starter: "def f():\n    return 1", key: "x" }] });
    const at = (word: string) => pages[0]!.pieces.find((p) => p.text === word)!;
    // Four characters in, each as wide as "def" is by three.
    expect(at("return").x - at("def").x).toBeCloseTo((at("def").width / 3) * 4, 1);
    // Plain spaces, so that the code runs when it is copied out.
    expect(pages[0]!.text).toContain("def f():");
    expect(pages[0]!.text).not.toContain("\u00a0");
  });

  it("sets a table's columns under their headers (T32)", async () => {
    const { pages, roles } = await made({ items: [numeric("Read it.\n\n| Item | Price |\n|---|---|\n| Pen | $3 |\n| Notebook with lines | $12 |")] });
    const at = (word: string) => pages[0]!.pieces.find((p) => p.text.trim() === word)!;
    expect(at("$3").x).toBeCloseTo(at("Price").x, 0);
    expect(at("$12").x).toBeCloseTo(at("Price").x, 0);
    expect(at("Pen").y).toBeLessThan(at("Item").y);
    expect(pages[0]!.text).not.toContain("|");
    expect(roles.filter((r) => r === "TR")).toHaveLength(3);
    expect(roles.filter((r) => r === "TH")).toHaveLength(2);
  });

  it("keeps a problem whole, and lets a very long one run on to the next page", async () => {
    const question = "Work this one out on paper.";
    const { pages } = await made({ band: null, items: Array.from({ length: 12 }, () => numeric(question)) });
    for (const page of pages.filter((p) => p.text.includes(question))) {
      expect(page.text.split(question).length).toBe(page.text.split("Answer ").length);
    }
    const passage = Array.from({ length: 900 }, (_, i) => `word${i}`).join(" ");
    const long = await made({ band: null, items: [{ type: "revise", prompt: "Shorten it.", passage, key: "x" }] });
    expect(long.pages[0]!.text).toContain("word0 ");
    const { questions } = split(long);
    // Every word is there, once.
    expect(questions.match(/word\d+/g)).toEqual(passage.split(" "));
  });

  it("nothing runs off the page: a long word, a wide formula, a wide table, many blanks, long code", async () => {
    const wide = Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join(" + ");
    const { pages } = await made({
      title: "T".repeat(150),
      header: { instructions: "i".repeat(200), byline: "b".repeat(100), fields: ["A rather long name for a blank to fill in, longer than there is room for"], showGrade: true },
      items: [
        numeric(`Read ${"x".repeat(400)} and $${wide}$ and\n\n$$${wide}$$`, "y".repeat(300)),
        numeric(`| a | b | c |\n|---|---|---|\n| ${"long words here ".repeat(20)} | ${"z".repeat(90)} | 3 |`),
        { type: "code", prompt: "Run `" + "c".repeat(200) + "`", starter: `print("${"s".repeat(300)}")`, key: "1" },
        { type: "choice", prompt: "Pick.", options: ["o".repeat(120), "b"], key: "0" },
      ],
    });
    for (const page of pages) {
      for (const p of page.pieces) {
        expect(p.x, p.text).toBeGreaterThan(PAGE.side);
        expect(p.x + p.width, p.text).toBeLessThan(PAGE.width - PAGE.side + 1);
        expect(p.y, p.text).toBeGreaterThan(30);
        expect(p.y, p.text).toBeLessThan(PAGE.height - 45);
      }
    }
  });

  it("says to a screen reader what everything is: formulas and drawings in words, lists, headings", async () => {
    const { roles, alts } = await made({ items: [numeric("Look:\n\n- one\n- two\n\n```draw\nten-frame 7\n```\n\nIs $\\frac{1}{2}$ more?\n\n$$x^2$$", "Yes")] });
    expect(alts).toEqual(expect.arrayContaining(["\\frac{1}{2}", "x^2", "A ten-frame with 7 counters."]));
    // A geometry figure (GM1): drawn with its labels, and said in words.
    const figure = await made({ items: [numeric("Find the area.\n\n```geometry\nA = (0, 0)\nB = (8, 0)\nC = (0, 6)\npolygon A B C shaded\nside A B: 8 cm\nside A C: 6 cm\n```", "24")] });
    expect(split(figure).questions).toContain("8 cm");
    expect(figure.alts.some((a) => a.includes("AB = 8 cm"))).toBe(true);
    // A practice problem's figure (GM2): drawn with the question, not written out; the key is the answer alone.
    expect(split(figure).questions).not.toContain("polygon");
    expect(split(figure).key).toContain("24");
    expect(split(figure).key).not.toContain("8 cm");
    // A sketch (SK2): drawn as it ends, and said in words; its lines aren't written out.
    const sketch = await made({ items: [numeric('What does the API call?\n\n```sketch\napi = rect "Orders API"\ndb = rect "Ledger"\nrow api db\napi -> db\n```', "The ledger")] });
    expect(split(sketch).questions).toContain("Orders API");
    expect(split(sketch).questions).not.toContain("row api db");
    expect(sketch.alts.some((a) => a.includes("Orders API to Ledger"))).toBe(true);
    // A line's label's halo is left out: a PDF ignores paint-order, so its white stroke would hide the letters.
    const labelled = await worksheetPdf({ ...SHEET, items: [numeric('Which way?\n\n```sketch\na = rect "A"\nb = rect "B"\nrow a b gap 60\na -> b "HTTPS"\n```')] });
    expect(split(await readPdf(labelled.pdf)).questions).toContain("HTTPS");
    expect(await textModes(labelled.pdf)).not.toContain(2);
    for (const role of ["H1", "H2", "P", "L", "LI", "Formula", "Figure"]) expect(roles).toContain(role);
  });

  it("draws a figure block (FE4) as it ends, for paper, said in words; one the engine refuses is shown as written", async () => {
    const spec = { type: "architecture", title: "Orders system", nodes: [{ id: "web", label: "Storefront" }, { id: "api", label: "Orders API" }, { id: "db", label: "Ledger \u0060\u0060\u0060 db" }], edges: [{ from: "web", to: "api" }, { from: "api", to: "db" }], steps: [{ caption: "First", show: ["web"] }, { caption: "Then", show: ["api", "db", "web>api", "api>db"] }] };
    const read = await made({ items: [numeric("What stores the orders?\n\n```figure\n" + JSON.stringify(spec) + "\n```", "The ledger")] });
    // The last step: every part, the backticks in a label included; the spec isn't written out.
    expect(split(read).questions).toContain("Orders API");
    expect(split(read).questions).toContain("Storefront");
    expect(split(read).questions).toContain("Ledger");
    expect(split(read).questions).not.toContain('"type"');
    expect(read.alts).toContain("Orders system");
    expect(read.roles).toContain("Figure");
    // A tall one (a long chain, laid out top-down) is set no taller than a page holds, its text at 6 points at least:
    // none of it runs past the foot.
    for (const length of [10, 12]) {
      const chain = { type: "flow", nodes: Array.from({ length }, (_, k) => ({ id: `n${k}`, label: `Stage ${k + 1}` })), edges: Array.from({ length: length - 1 }, (_, k) => ({ from: `n${k}`, to: `n${k + 1}` })) };
      const tall = await made({ items: [numeric("Which stage is last?\n\n```figure\n" + JSON.stringify(chain) + "\n```")] });
      const stages = tall.pages.flatMap((p) => p.pieces).filter((p) => p.text.startsWith("Stage"));
      expect(stages.length).toBeGreaterThanOrEqual(length);
      expect(Math.min(...stages.map((p) => p.y))).toBeGreaterThan(cmToPt(2));
      expect(Math.min(...stages.map((p) => p.size))).toBeGreaterThanOrEqual(5.9);
    }
    const refused = await made({ items: [numeric("```figure\n<svg onload=alert(1)></svg>\n```")] });
    expect(split(refused).questions).toContain("<svg onload=alert(1)></svg>");
  });

  it("prints at most four figures a text, none too large for paper and none too tall to read: a note for the rest (FE4)", async () => {
    const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
    const flow = (k: number) => "```figure\n" + JSON.stringify({ type: "flow", title: `Flow ${k}`, nodes: [{ id: "a", label: `Start ${k}` }, { id: "b", label: "End" }], edges: [{ from: "a", to: "b" }] }) + "\n```";
    const five = await made({ items: [numeric(R(5, flow).join("\n\n"))] });
    const text = split(five).questions;
    expect(text).toContain("Start 3");
    expect(text).not.toContain("Start 4");
    expect(text).toContain("isn't printed here");
    // Very large (a forest of trees, about 1.8 MB of SVG): not drawn on paper.
    const forest = JSON.stringify({ type: "illustration", title: "Forest", parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i, material: "wood" })) });
    const started = Date.now();
    const large = await made({ items: [numeric("```figure\n" + forest + "\n```")] });
    expect(Date.now() - started).toBeLessThan(800);
    expect(split(large).questions).toContain("too large to print");
    // A 60-node chain: printed so small its text would be under 6 points: a note instead.
    const chain = { type: "flow", nodes: R(60, (k) => ({ id: `n${k}`, label: `Stage ${k + 1}` })), edges: R(59, (k) => ({ from: `n${k}`, to: `n${k + 1}` })) };
    const tall = await made({ items: [numeric("```figure\n" + JSON.stringify(chain) + "\n```")] });
    expect(split(tall).questions).not.toContain("Stage 30");
    expect(split(tall).questions).toContain("too tall to print");
  });

  it("draws at most eight figures a sheet, each once however often the sheet is read: twenty large ones don't hold it up (FE4)", async () => {
    const R = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
    const forest = (seed: number) => JSON.stringify({ type: "illustration", title: `Forest ${seed}`, parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i + seed * 100, material: "wood" })) });
    const started = Date.now();
    await made({ items: R(20, (i) => numeric(`Q${i}\n\n\`\`\`figure\n${forest(i)}\n\`\`\``)) });
    // Drawing one takes about a tenth of a second: eight, once each.
    expect(Date.now() - started).toBeLessThan(2500);
    const flows = R(10, (i) => numeric("```figure\n" + JSON.stringify({ type: "flow", title: `F${i}`, nodes: [{ id: "a", label: `Node ${i}` }] }) + "\n```"));
    const sheet = split(await made({ items: flows })).questions;
    expect(sheet).toContain("Node 7");
    expect(sheet).not.toContain("Node 8");
    expect(sheet).toContain("isn't printed here");
  });

  it("counts every print of a figure, the same one printed many times too, and how much a sheet prints in all (FE4)", async () => {
    const R = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
    // About 370,000 characters of SVG: under the limit for one figure.
    const forest = JSON.stringify({ type: "illustration", parts: R(16, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i, material: "wood" })) });
    const four = R(4, () => "```figure\n" + forest + "\n```").join("\n\n");
    const items: SheetItem[] = R(20, (i) => ({ type: "choice", prompt: `Q${i}\n\n${four}`, options: R(4, () => `opt\n\n${four}`), key: "0" }));
    const started = Date.now();
    const { pdf } = await worksheetPdf({ ...SHEET, items });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(pdf.length).toBeLessThan(3_000_000);
    // Four a text counts the item's prompt, options and key together.
    const flow = (k: number) => "```figure\n" + JSON.stringify({ type: "flow", title: `F${k}`, nodes: [{ id: "a", label: `Node ${k}` }] }) + "\n```";
    const item: SheetItem = { type: "choice", prompt: `${flow(1)}\n\n${flow(2)}`, options: [flow(3), flow(4), flow(5)], key: "0" };
    const read = split(await made({ items: [item] }));
    expect(read.questions).toContain("Node 4");
    expect(read.questions).not.toContain("Node 5");
  });

  it("comes out whatever the text holds: other scripts, emoji, markup characters, formulas that can't be read", async () => {
    const read = await made({
      language: "es",
      items: [
        numeric("¿Cuánto es? Привет, Ελληνικά ≤ → √ 日本語 한국어 हिन्दी العربية ไทย 🍎 👨‍👩‍👧 #let x = 1 [a] @b <c> \\ $", "$"),
        numeric("Unbalanced: $\\frac{1}{$ and unknown: $\\notacommand{3}$ and empty: $$ $$ and text in a formula: $\\text{日本語 x}$.", "$\\sqrt{$"),
        numeric("", ""),
        { type: "choice", prompt: "Pick.", options: ["#strong", "`", "**"], key: "9" },
        { type: "choice", prompt: "No options.", key: "0" },
        { type: "chronology", prompt: "No events.", key: "" },
        { type: "unheard-of", prompt: "\u0000\u0007 odd \ud800 half", key: "x" },
      ],
    });
    const { questions, key } = split(read);
    // The letters of the app's own fonts are there on any computer.
    expect(questions).toContain("¿Cuánto es? Привет, Ελληνικά ≤ → √");
    expect(questions).toContain("#let x = 1 [a] @b <c> \\ $");
    expect(questions).toContain("\\frac{1}{");
    expect(key).toContain("\\sqrt{");
    expect(read.lang).toBe("es");
  });

  it("sets a right-to-left language from the right", async () => {
    const { pages, lang } = await made({ language: "he", band: null, gradeLabel: null, title: "Title", items: [numeric("Question")] });
    const right = (word: string) => {
      const p = pages[0]!.pieces.find((x) => x.text.includes(word))!;
      return p.x + p.width;
    };
    expect(lang).toBe("he");
    expect(right("Title")).toBeGreaterThan(500);
    expect(right("Question")).toBeGreaterThan(500);
    // A language that isn't a code is said to be English, not refused.
    expect((await made({ language: "english", items: [numeric("x")] })).lang).toBe("en");
  });

  it("what a model wrote is only ever text: code for the layout engine of before prints as it is", async () => {
    const t = Date.now();
    const texts = ['#read("/etc/hosts")', '#import "@preview/example:0.1.0"', "<script>alert(1)</script>", "(/JavaScript) >> endobj stream"];
    const { pdf } = await worksheetPdf({ ...SHEET, title: texts[3]!, items: texts.map((x) => numeric(x, x)) });
    const { questions, key } = split(await readPdf(pdf));
    for (const x of texts) {
      expect(questions).toContain(x);
      expect(key).toContain(x);
    }
    // Nothing that acts: no script, no link, no file inside.
    expect(pdf.toString("latin1")).not.toMatch(/\/(JS|JavaScript|OpenAction|Launch|URI|EmbeddedFile|AA)\b\s*[<(/\d]/);
    expect(Date.now() - t).toBeLessThan(10_000);
  });

  it("finds a sketch's wrapped label's letters, so it is set in a font that has them (SK12)", () => {
    const drawn = sketchIn('a = rect "데이터베이스 서버와 복제본 그리고 백업 저장소"')!;
    expect(drawn.svg).toContain("<tspan");
    expect(textsOf(drawn.svg).join("")).toContain("데이터베이스");
  });

  it.runIf(onMac)("prints a sketch's wrapped label in another script (SK12)", async () => {
    const read = await made({ language: "ko", band: null, items: [numeric('어느 쪽?\n\n```sketch\na = rect "데이터베이스 서버와 복제본 그리고 백업 저장소"\n```')] });
    expect(split(read).questions).toContain("데이터베이스");
  });

  it.runIf(onMac)("prints a number in Arabic digits the way it reads, in the question and in the key", async () => {
    const { pages } = await made({ language: "ar", band: null, items: [numeric("ما ناتج ١٢٣ + ٤٥؟", "١٢٣")] });
    /** A page's pieces in the digits' own order on paper, from left to right. */
    const seen = (page: Read["pages"][number]) => page.pieces.filter((p) => /[٠-٩]/.test(p.text)).sort((a, b) => b.x - a.x).map((p) => p.text.trim());
    expect(seen(pages[0]!)).toEqual(["١٢٣", "٤٥"]);
    expect(seen(pages[1]!)).toEqual(["١٢٣"]);
  });

  it("sets code from left to right on a right-to-left sheet, its indent kept", async () => {
    const { pages } = await made({ language: "ar", band: null, items: [{ type: "code", prompt: "x", starter: "def f(n):\n    return n", key: "x" }] });
    const at = (word: string) => pages[0]!.pieces.find((p) => p.text === word)!;
    expect(pages[0]!.text).toContain("def f(n):");
    expect(at("def").x).toBeCloseTo(PAGE.side + 0.86, 0);
    expect(at("return").x).toBeGreaterThan(at("def").x + 10);
  });

  it("keeps all of an option longer than a page", async () => {
    const lines = Array.from({ length: 90 }, (_, i) => `L${i}.`);
    const { pages } = await made({ band: null, items: [{ type: "choice", prompt: "Pick.", options: [lines.join("\n\n"), "b"], key: "1" }] });
    expect(pages.flatMap((p) => p.text.match(/L\d+\./g) ?? [])).toEqual(lines);
    for (const p of pages.flatMap((x) => x.pieces)) expect(p.y).toBeGreaterThan(30);
  });

  it("makes a sheet of anything in a few seconds, and a small file of many emoji (review of SZ1)", async () => {
    const times = (n: number, text: string) => Array.from({ length: n }, () => numeric(text));
    const table = `${"|".repeat(1001)}\n|${"-|".repeat(1000)}\n${"||\n".repeat(300)}`;
    const heavy: SheetItem[][] = [
      times(20, `$\\wp ${"8".repeat(40)}$ `.repeat(85)), // one formula, drawn over and over
      times(20, "- a\n".repeat(1000)),
      times(1, table),
      times(1, "x".repeat(200) + "\u200b".repeat(4000)), // what has no width never fills a line
      times(20, "x".repeat(4000)),
    ];
    for (const items of heavy) {
      const t = Date.now();
      await worksheetPdf({ ...SHEET, items });
      expect(Date.now() - t).toBeLessThan(15_000);
    }
    // An emoji is in the file once, however often it is drawn.
    const { pdf } = await worksheetPdf({ ...SHEET, band: "k2", items: times(20, `Count: ${"🍎".repeat(20)}`) });
    expect(pdf.length).toBeLessThan(1_000_000);
    // Nothing to ask and nowhere to answer is still a sheet.
    expect((await made({ items: [{ type: "choice", prompt: "", key: "" }] })).pages).toHaveLength(2);
  }, 90_000);
});

describe("a document of the app's own on paper (a report card, GI6b)", () => {
  const CARD: PrintDocument = {
    title: "Report card: Foundations",
    byline: "Maya · Calculus",
    footer: "Report card · Foundations",
    band: "68",
    language: "en",
    blocks: [
      { kind: "paragraph", text: "Passed on 7 Dec 2026 with its checkpoint at 83%." },
      { kind: "paragraph", text: "From before the roadmap changed.", muted: true },
      { kind: "table", head: ["Concept", "Level", "Score"], rows: [["Limits", "Mastered", "92%"], ["Continuity", "Proficient", "81%"]] },
      { kind: "heading", text: "Missed on the checkpoint" },
      { kind: "list", items: ["Evaluate $\\frac{1}{2} + \\frac{1}{3}$ (Limits)", "**not bold** # not a heading <b>x</b>"] },
    ],
  };

  it("sets its title, the line under it, its headings, table and list, with a line at the foot of every page", async () => {
    const { pdf, plainMath } = await documentPdf(CARD);
    expect(plainMath).toBe(false);
    const read = await readPdf(pdf);
    const all = read.pages.map((p) => p.text).join(" ");
    for (const shown of ["Report card: Foundations", "Maya · Calculus", "Passed on 7 Dec 2026", "From before the roadmap changed.", "Concept", "Continuity", "81%", "Missed on the checkpoint", "(Limits)"]) expect(all).toContain(shown);
    // What it holds is set as text: bold and italic as they read on screen, anything else never read as markup.
    expect(all).toContain("not bold # not a heading <b>x</b>");
    // The formula is drawn (a picture, named by its LaTeX), not typed out.
    expect(read.alts.some((a) => a.includes("frac{1}{2}"))).toBe(true);
    for (const role of ["H1", "H2", "Table", "L"]) expect(read.roles).toContain(role);
    read.pages.forEach((p, i) => {
      const foot = p.pieces.filter((x) => x.y < 50).map((x) => x.text.trim());
      expect(foot).toEqual(["Report card · Foundations", String(i + 1)]);
    });
    expect([read.title, read.lang]).toEqual(["Report card: Foundations", "en"]);
  });

  it("keeps a heading on the page with what follows it", async () => {
    const filler = Array.from({ length: 34 }, (_, i) => ({ kind: "paragraph" as const, text: `Line ${i + 1} of what came before.` }));
    const { pdf } = await documentPdf({ ...CARD, blocks: [...filler, { kind: "heading", text: "Keep practising" }, { kind: "list", items: ["Continuity: practise it."] }] });
    const { pages } = await readPdf(pdf);
    const at = (text: string) => pages.findIndex((p) => p.text.includes(text));
    expect(pages.length).toBeGreaterThan(1);
    expect(at("Keep practising")).toBe(at("Continuity: practise it."));
  });
});
