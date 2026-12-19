import SVGtoPDF from "svg-to-pdfkit";
import { BANDS, type BandId } from "../learner/band.ts";
import { DEFAULT_WORKSHEET_HEADER } from "../state/store-types.ts";
import type { Drawn } from "../draw/drawings.ts";
import { sketchOnPaper } from "../draw/sketch.ts";
import type { TextStyle } from "./fonts.ts";
import { naturalWidth, setLines, type Box, type Line, type Span } from "./lines.ts";
import { readMarkdown, type Align, type Block, type Inline } from "./markdown.ts";
import type { DrawMath, DrawnMath } from "./math.ts";
import { cm, drawRows, FOOTER_BASELINE, grey, heightOf, INK, LEFT, TEXT_WIDTH, type Page, type Row } from "./page.ts";
import type { Sheet, SheetItem } from "./sheet.ts";

/**
 * A worksheet laid out on pages (D103, WS2, SZ1): a header with the title and lines for a name and a date, the
 * problems in order with room to answer, and the answer key on a page of its own, with the sheet's code at the foot
 * of every page. What a model wrote only ever arrives here as text to set or as a formula's drawing (`math.ts`).
 */

const LETTERS = "ABCDEFGH";
/** A problem this long (its text, passage and starter code) may not fit a page, so it is allowed to break across pages. */
const LONG_PROBLEM = 1500;

export interface Look {
  size: number;
  /** Room to work in, in cm. */
  work: number;
  /** Between two lines to write on. */
  line: number;
  rounded: boolean;
  main: string;
  accent: string;
}
/** Type size, answer room and the two colours of the band's lessons: younger hands write bigger. Without a band, the app's own ink and amber. */
const PLAIN: Look = { size: 11.5, work: 2.2, line: 18, rounded: false, main: "#3a3328", accent: "#9a5200" };
const LOOK: Record<BandId, Look> = {
  k2: { size: 16, work: 3.4, line: 28, rounded: true, main: "#2a7de1", accent: "#f0780f" },
  "35": { size: 14, work: 2.8, line: 24, rounded: true, main: "#1f6fc4", accent: "#e8791a" },
  "68": { size: 12.5, work: 2.4, line: 20, rounded: false, main: "#23568f", accent: "#d9730d" },
  "912": PLAIN,
};
export const lookOfBand = (band: BandId | null): Look => (band ? LOOK[band] : PLAIN);
export const lookOf = (sheet: Sheet): Look => lookOfBand(sheet.band);

/** Between the lines of a paragraph, and between paragraphs, in em. */
const LEADING = 0.7;
export const BETWEEN = 1.2;
/** Code's size beside the text around it. */
const CODE_SIZE = 0.68;
export const HINT = grey(110);

type Element = PDFKit.PDFStructureElement;

// ── The sheet's text, read ────────────────────────────────────────────────────────────────────────────────────────

interface ReadItem {
  item: SheetItem;
  prompt: Block[];
  options: Block[][];
  events: Block[][];
  passage: Block[];
  key: Block[];
}
export interface ReadSheet {
  sheet: Sheet;
  items: ReadItem[];
}

/** The answer key's line: for multiple choice the option chosen, else the answer, not longer than a key needs. */
function readKey(item: SheetItem, draw: DrawMath): Block[] {
  const option = item.type === "choice" && /^\d+$/.test(item.key) ? Number(item.key) : null;
  if (option === null) return readMarkdown(item.key.length > 600 ? `${item.key.slice(0, 600)}…` : item.key, draw);
  const letter: Inline = { kind: "text", text: `${LETTERS[option] ?? "?"}. `, bold: true, italic: false };
  const [first, ...rest] = readMarkdown(item.options?.[option] ?? "", draw);
  if (first?.kind === "paragraph") return [{ kind: "paragraph", text: [letter, ...first.text] }, ...rest];
  return [{ kind: "paragraph", text: [letter] }, ...(first ? [first] : []), ...rest];
}

/** Read every text of the sheet; `draw` is asked for each formula. */
export function readSheet(sheet: Sheet, draw: DrawMath): ReadSheet {
  const read = (text: string) => readMarkdown(text, draw);
  const items = sheet.items.map((item) => ({
    item,
    prompt: read(item.prompt),
    options: (item.type === "choice" ? (item.options ?? []) : []).map(read),
    events: (item.type === "chronology" ? (item.events ?? []) : []).map(read),
    passage: item.type === "revise" ? read(item.passage ?? "") : [],
    key: readKey(item, draw),
  }));
  return { sheet, items };
}

// ── Pictures and boxes that stand in text ─────────────────────────────────────────────────────────────────────────

/** The letters in each `<text>` of an SVG of the app's own making, a sketch's wrapped label (its `<tspan>` lines) too. */
export function textsOf(svg: string): string[] {
  return Array.from(svg.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g), (m) => m[1]!.replace(/<[^>]*>/g, ""));
}

/**
 * An SVG with the halos round its labels left out: a halo is a paper-coloured stroke drawn under the letters by
 * `paint-order`, which a PDF ignores, so there it would be drawn over them and hide them. Each stroke attribute of a
 * text with `paint-order="stroke"` goes, in whatever order they are written.
 */
export function withoutHalos(svg: string): string {
  return svg.replace(/<text\b[^>]*>/g, (tag) => {
    if (!/\spaint-order="stroke"/.test(tag)) return tag;
    return tag.replace(/\s(?:stroke(?:-[a-z]+)*|paint-order)="[^"]*"/g, "");
  });
}

/** A font family that ends in the generic serif (not sans-serif). */
const SERIF_FAMILY = /(^|,)\s*serif\s*$/i;

/** Draw an SVG of the app's own making (`cleanSvg`, `drawings.ts`) at a size. */
function drawSvg(page: Page, svg: string, x: number, y: number, width: number, height: number): void {
  // The size is the one given here, not the one written on it (a formula's is in units of its own font).
  // ("currentColor" is the ink; the SVG reader leaves out a stroke that is named so.)
  const sized = withoutHalos(svg).replace(/"currentColor"/g, `"${INK}"`).replace(/^<svg[^>]*>/, (tag) => tag.replace(/ (width|height)="[^"]*"/g, "").replace(/^<svg/, `<svg width="${width}" height="${height}"`));
  // The letters a drawing may hold (a number on a chart, a word in a formula) are set in one font that has them.
  const letters = textsOf(svg).join("");
  const beyondLatin = Array.from(letters).find((c) => c.codePointAt(0)! > 0x2ff) ?? "0";
  // A text the drawing sets in a serif (a geometry figure's point names) is set in the worksheet's serif; the rest plainly.
  const fontCallback = (family: string, bold: boolean, italic: boolean) => page.fonts.faceFor(beyondLatin, { size: 10, color: INK, bold, italic, sans: !SERIF_FAMILY.test(family) }).name;
  page.doc.save();
  SVGtoPDF(page.doc, sized, x, y, { width, height, assumePt: true, fontCallback });
  page.doc.restore();
}

/** A drawing's width for each unit of height, from its frame. */
function shapeOf(svg: string): number {
  const [, width, height] = /viewBox="\S+ \S+ (\S+) ([^"\s]+)"/.exec(svg) ?? [];
  return Number(width) / Number(height);
}

/** A formula's size on the page, made smaller when it is wider than the line. */
function mathSize(drawn: DrawnMath, size: number, room: number): { width: number; height: number; depth: number } {
  const height = drawn.height * size;
  const width = height * shapeOf(drawn.svg);
  const scale = Math.min(1, room / width);
  return { width: width * scale, height: height * scale, depth: drawn.depth * size * scale };
}

function mathBox(page: Page, tex: string, drawn: DrawnMath, size: number, room: number): Box {
  const { width, height, depth } = mathSize(drawn, size, room);
  return { kind: "box", width, up: height - depth, down: depth, alt: tex, tag: "Formula", draw: (x, baseline) => drawSvg(page, drawn.svg, x, baseline + depth - height, width, height) };
}

const room = (width: number): Box => ({ kind: "box", width, up: 0, down: 0, space: true, draw: () => {} });

/** A line to write on, standing in text. */
const blank = (page: Page, width: number, size: number): Box => ({
  kind: "box",
  width,
  up: size,
  down: 0,
  draw: (x, baseline) => page.doc.moveTo(x, baseline).lineTo(x + width, baseline).lineWidth(0.6).undash().stroke(INK),
});

/** Multiple choice's circle to fill in. */
const bubble = (page: Page, size: number): Box => {
  const radius = size * 0.42;
  const down = size * 0.12;
  return { kind: "box", width: radius * 2, up: radius * 2 - down, down, draw: (x, baseline) => page.doc.circle(x + radius, baseline + down - radius, radius).lineWidth(0.9).undash().stroke(INK) };
};

/** A box to write a number in. */
const numberBox = (page: Page): Box => ({ kind: "box", width: 18, up: 14, down: 4, draw: (x, baseline) => page.doc.roundedRect(x, baseline - 14, 18, 18, 3).lineWidth(0.8).undash().stroke(INK) });

// ── Text into rows ────────────────────────────────────────────────────────────────────────────────────────────────

export const styled = (text: string, style: TextStyle): Span => ({ kind: "text", text, style });

export function spansOf(page: Page, text: readonly Inline[], style: TextStyle, width: number): Span[] {
  const mono: TextStyle = { ...style, size: style.size * CODE_SIZE, mono: true };
  return text.map((part): Span => {
    if (part.kind === "code") return styled(part.text, mono);
    if (part.kind === "math") return part.drawn ? mathBox(page, part.tex, part.drawn, style.size, width) : styled(part.tex, mono);
    return styled(part.text, { ...style, bold: !!style.bold || part.bold, italic: !!style.italic || part.italic });
  });
}

/** Where a line starts in its column. */
function startOf(page: Page, x: number, width: number, line: Line, align: Align): number {
  const slack = align === "center" ? (width - line.width) / 2 : align === "right" ? width - line.width : 0;
  return page.across(x + slack, line.width);
}

/** Lines as rows, one paragraph to a screen reader. */
function linesToRows(page: Page, lines: readonly Line[], width: number, options: { gap: number; leading: number; element: Element; align?: Align }): Row[] {
  return lines.map((line, i) => ({
    gap: i ? options.leading : options.gap,
    height: line.up + line.down,
    draw: (x, y) => line.draw(startOf(page, x, width, line, options.align ?? "left"), y + line.up, options.element),
  }));
}

/** A paragraph of spans as rows. */
export function paragraph(page: Page, spans: readonly Span[], width: number, size: number, parent: Element, options: { type?: string; gap?: number; align?: Align } = {}): Row[] {
  const element = page.element(options.type ?? "P", parent);
  return linesToRows(page, setLines(page, spans, width), width, { gap: options.gap ?? BETWEEN * size, leading: LEADING * size, element, align: options.align ?? "left" });
}

/** A row with nothing in it. */
const NOTHING: Row = { gap: 0, height: 0, draw: () => {} };

const movedBy = (rows: readonly Row[], dx: number): Row[] => rows.map((row) => ({ ...row, draw: (x, y, gap) => row.draw(x + dx, y, gap) }));

/** Columns beside each other, as one row; `down`: how much lower a column starts. */
function sideBySide(columns: { x: number; rows: Row[]; down?: number }[], gap: number): Row {
  return {
    gap,
    height: Math.max(0, ...columns.map((c) => (c.down ?? 0) + heightOf(c.rows))),
    draw: (x, y) => {
      for (const column of columns) drawRows(column.rows, x + column.x, y + (column.down ?? 0));
    },
  };
}

function listRows(page: Page, list: Extract<Block, { kind: "list" }>, width: number, style: TextStyle, parent: Element): Row[] {
  const { size } = style;
  const element = page.element("L", parent);
  const marks = list.items.map((_, i) => (list.ordered ? `${i + 1}.` : "•"));
  const markWidth = Math.max(...marks.map((m) => naturalWidth(page, [styled(m, style)])));
  const indent = markWidth + size * 0.5;
  return list.items.flatMap((item, i) => {
    const li = page.element("LI", element);
    const mark = paragraph(page, [styled(marks[i]!, style)], markWidth, size, li, { type: "Lbl", align: "right" });
    const lines = paragraph(page, spansOf(page, item, style, width - indent), width - indent, size, li, { type: "LBody" });
    const [first = NOTHING, ...rest] = movedBy(lines, indent);
    const height = Math.max(first.height, heightOf(mark));
    const withMark: Row = { gap: (i ? LEADING : BETWEEN) * size, height, draw: (x, y, gap) => [drawRows(mark, x, y), first.draw(x, y, gap)] };
    return [withMark, ...rest];
  });
}

/** Code as it is written: from left to right in any language, every space kept, a line too long for the page carried on under itself. */
function codeRows(page: Page, text: string, width: number, style: TextStyle, parent: Element): Row[] {
  const mono: TextStyle = { ...style, size: style.size * CODE_SIZE, mono: true, bold: false, italic: false };
  const element = page.element("Code", parent);
  const height = page.fonts.faceFor("0", mono).capHeight * mono.size;
  // (A space is kept as one that doesn't break, so the indent stays.)
  const lines = text.replace(/\t/g, "    ").split("\n").flatMap((line) => setLines(page, [styled(line.replace(/ /g, "\u00a0") || "\u00a0", mono)], width, false));
  return lines.map((line, i) => ({
    gap: i ? LEADING * mono.size : BETWEEN * style.size,
    height: Math.max(height, line.up) + line.down,
    draw: (x, y) => line.draw(page.across(x, width), y + Math.max(height, line.up), element),
  }));
}

const CELL = 5;
const RULE = grey(150);

/** How wide each column of a table is: as its widest text, unless that is too much for the page; then the wide ones share what is left. */
function columnWidths(natural: number[], width: number): number[] {
  if (natural.reduce((a, b) => a + b, 0) <= width) return natural;
  const order = natural.map((w, i) => ({ w, i })).sort((a, b) => a.w - b.w);
  const widths = natural.map(() => 0);
  let left = width;
  for (const [k, { w, i }] of order.entries()) {
    widths[i] = Math.min(w, left / (order.length - k));
    left -= widths[i]!;
  }
  return widths;
}

/** One row of a table, as one strip for each line of text in it: between two of them the page may end. */
function tableRow(page: Page, cells: Inline[][], widths: number[], aligns: Align[], style: TextStyle, options: { gap: number; table: Element; head: boolean }): Row[] {
  const tr = page.element("TR", options.table);
  const columns = cells.map((cell, k) => {
    const inner = Math.max(1, widths[k]! - 2 * CELL);
    const element = page.element(options.head ? "TH" : "TD", tr, options.head ? ({ scope: "Column" } as PDFKit.Mixins.StructureElementOptions) : {});
    return { element, inner, lines: setLines(page, spansOf(page, cell, { ...style, bold: options.head }, inner), inner) };
  });
  const total = widths.reduce((a, b) => a + b, 0);
  const count = Math.max(1, ...columns.map((c) => c.lines.length));
  return Array.from({ length: count }, (_, n) => {
    const line = columns.map((c) => c.lines[n]);
    const text = Math.max(style.size * 0.65, ...line.map((l) => (l ? l.up + l.down : 0)));
    const above = n === 0 ? CELL : LEADING * style.size;
    const below = n === count - 1 ? CELL : 0;
    const height = above + text + below;
    return {
      gap: n === 0 ? options.gap : 0,
      height,
      draw: (x, y) => {
        page.decoration(() => {
          if (n === 0) page.line(x, y, total, 0.5, RULE);
          if (n === count - 1) page.line(x, y + height, total, 0.5, RULE);
          let edge = x;
          for (const width of [0, ...widths]) {
            edge += width;
            const at = page.across(edge, 0);
            page.doc.moveTo(at, y).lineTo(at, y + height).lineWidth(0.5).undash().stroke(RULE);
          }
        });
        let left = x;
        for (const [k, column] of columns.entries()) {
          const l = line[k];
          if (l) l.draw(startOf(page, left + CELL, column.inner, l, aligns[k]!), y + above + l.up, column.element);
          left += widths[k]!;
        }
      },
    };
  });
}

function tableRows(page: Page, table: Extract<Block, { kind: "table" }>, width: number, style: TextStyle, parent: Element): Row[] {
  const element = page.element("Table", parent);
  const bold = { ...style, bold: true };
  const natural = table.head.map((head, k) => {
    const cells = [naturalWidth(page, spansOf(page, head, bold, width)), ...table.rows.map((r) => naturalWidth(page, spansOf(page, r[k]!, style, width)))];
    // (A hair more than the text, so that it isn't broken by a rounding.)
    return Math.max(...cells) + 2 * CELL + 0.01;
  });
  const widths = columnWidths(natural, width);
  const head = tableRow(page, table.head, widths, table.aligns, style, { gap: BETWEEN * style.size, table: element, head: true });
  return [...head, ...table.rows.flatMap((cells) => tableRow(page, cells, widths, table.aligns, style, { gap: 0, table: element, head: false }))];
}

/** A picture on a line of its own. */
function pictureRow(page: Page, svg: string, size: { width: number; height: number }, options: { x: number; gap: number; element: Element }): Row {
  const { width, height } = size;
  return { gap: options.gap, height, draw: (x, y) => page.tagged(options.element, "Figure", () => drawSvg(page, svg, page.across(x + options.x, width), y, width, height)) };
}

function drawingRow(page: Page, drawing: Drawn, width: number, size: number, parent: Element): Row {
  const wide = Math.min(460, Math.round(drawing.width * 0.75), width);
  return pictureRow(page, drawing.svg, { width: wide, height: (wide * drawing.height) / drawing.width }, { x: 0, gap: BETWEEN * size, element: page.element("Figure", parent, { alt: drawing.alt }) });
}

/** A sketch on a line of its own, fitted to the column (DW2): as wide as it, or as tall as a picture is made. */
function sketchRow(page: Page, block: string, drawing: Drawn, width: number, size: number, parent: Element): Row {
  const fitted = sketchOnPaper(block, Math.min(460, width));
  if (!fitted) return drawingRow(page, drawing, width, size, parent);
  return pictureRow(page, fitted.svg, { width: fitted.width, height: fitted.height }, { x: 0, gap: BETWEEN * size, element: page.element("Figure", parent, { alt: drawing.alt }) });
}

function displayMath(page: Page, block: Extract<Block, { kind: "math" }>, width: number, style: TextStyle, parent: Element): Row[] {
  if (!block.drawn) return paragraph(page, [styled(block.tex, { ...style, size: style.size * CODE_SIZE, mono: true })], width, style.size, parent);
  const size = mathSize(block.drawn, style.size, width);
  return [pictureRow(page, block.drawn.svg, size, { x: (width - size.width) / 2, gap: BETWEEN * style.size, element: page.element("Formula", parent, { alt: block.tex }) })];
}

/** Markdown as rows. `lead`: what stands before its first line (a letter and its circle, a box to number). */
export function blocksToRows(page: Page, blocks: readonly Block[], width: number, style: TextStyle, parent: Element, lead: Span[] = []): Row[] {
  const { size } = style;
  const rows: Row[] = [];
  const [first, ...others] = blocks;
  const leadsText = lead.length > 0 && first?.kind === "paragraph";
  if (leadsText) rows.push(...paragraph(page, [...lead, ...spansOf(page, first.text, style, width)], width, size, parent));
  else if (lead.length) rows.push(...paragraph(page, lead, width, size, parent));
  for (const block of leadsText ? others : blocks) {
    if (block.kind === "paragraph") rows.push(...paragraph(page, spansOf(page, block.text, style, width), width, size, parent));
    else if (block.kind === "list") rows.push(...listRows(page, block, width, style, parent));
    else if (block.kind === "code") rows.push(...codeRows(page, block.text, width, style, parent));
    else if (block.kind === "table") rows.push(...tableRows(page, block, width, style, parent));
    else if (block.kind === "drawing" && block.sketch) rows.push(sketchRow(page, block.sketch, block.drawing, width, size, parent));
    else if (block.kind === "drawing") rows.push(drawingRow(page, block.drawing, width, size, parent));
    else rows.push(...displayMath(page, block, width, style, parent));
  }
  return rows;
}

// ── Where the answer goes ─────────────────────────────────────────────────────────────────────────────────────────

interface Space {
  page: Page;
  look: Look;
  style: TextStyle;
  width: number;
  parent: Element;
}

const hint = (space: Space, text: string, gap?: number): Row[] => {
  const size = space.look.size * 0.75;
  return paragraph(space.page, [styled(text, { size, color: HINT })], space.width, size, space.parent, { gap: gap ?? BETWEEN * space.look.size });
};

/** A dashed box to work in. */
const workBox = ({ page, look, width }: Space, height: number): Row => ({
  gap: BETWEEN * look.size,
  height,
  draw: (x, y) => page.decoration(() => page.doc.roundedRect(page.across(x, width), y, width, height, 4).lineWidth(0.6).dash(2.4, { space: 2.4 }).stroke(grey(185)).undash()),
});

/** Lines to write on. */
const writingLines = ({ page, look, width }: Space, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ gap: i ? look.line : BETWEEN * look.size, height: 0.5, draw: (x: number, y: number) => page.decoration(() => page.line(x, y, width, 0.5, grey(150))) }));

function choiceSpace(space: Space, read: ReadItem): Row[] {
  const { page, look, style, width, parent } = space;
  const gutter = 12;
  // Short options sit two to a row; long ones get a row each.
  const perRow = (read.item.options ?? []).every((o) => o.length <= 28 && !o.includes("\n")) ? 2 : 1;
  const column = (width - gutter * (perRow - 1)) / perRow;
  const cells = read.options.map((option, k) => {
    const lead: Span[] = [bubble(page, look.size), room(5 + look.size * 0.27), styled(`${LETTERS[k] ?? "?"}.`, { ...style, bold: true }), room(3 + look.size * 0.3)];
    return blocksToRows(page, option, column, style, parent, lead);
  });
  const gapAt = (k: number) => (k ? 0.9 : BETWEEN) * look.size;
  // One to a row, an option may be longer than a page: its lines stay rows of their own.
  if (perRow === 1) return cells.flatMap((cell, k) => cell.map((row, i) => (i ? row : { ...row, gap: gapAt(k) })));
  const rows: Row[] = [];
  for (let k = 0; k < cells.length; k += perRow) {
    const beside = cells.slice(k, k + perRow).map((cell, i) => ({ x: i * (column + gutter), rows: cell }));
    rows.push(sideBySide(beside, gapAt(k)));
  }
  return rows;
}

function chronologySpace(space: Space, read: ReadItem): Row[] {
  const { page, look, style, width, parent } = space;
  const events = read.events.map((event, k) => {
    const [first, ...rest] = blocksToRows(page, event, width, style, parent, [numberBox(page), room(6 + look.size * 0.3)]);
    return [{ ...first!, gap: (k ? 0.7 : BETWEEN) * look.size }, ...rest];
  });
  return [...events.flat(), ...hint(space, "Number the boxes in order: 1 for the earliest.", BETWEEN * look.size + 2)];
}

/** A blank before each formula, for its number: "__ C3H8 + __ O2 → __ CO2 + __ H2O". */
function equationSpace({ page, look, style, width, parent }: Space, item: SheetItem): Row[] {
  const wide = room(6 + look.size * 0.25);
  const side = (formulas: string[] = []): Span[] => formulas.flatMap((f, i) => [...(i ? [wide, styled("+", style), wide] : []), blank(page, 22, look.size), room(2 + look.size * 0.25), styled(f, style)]);
  const spans = [...side(item.reactants), wide, styled("→", style), wide, ...side(item.products)];
  return paragraph(page, spans, width, look.size, parent, { gap: BETWEEN * look.size + 6 });
}

/** "Answer ____", at the end of the line. */
function answerLine({ page, look, style, width, parent }: Space): Row[] {
  const spans = [styled("Answer", style), room(look.size * 0.3), blank(page, width * 0.4, look.size)];
  return paragraph(page, spans, width, look.size, parent, { gap: BETWEEN * look.size + 3, align: "right" });
}

/** "Artist" and "Year", each with a line to write on under it. */
function identifySpace({ page, look, style, width, parent }: Space): Row[] {
  const column = (width - 16) / 2;
  const field = (label: string): Row[] => [...paragraph(page, [styled(label, style)], column, look.size, parent), ...paragraph(page, [blank(page, column, look.size)], column, look.size, parent, { gap: LEADING * look.size })];
  return [sideBySide([{ x: 0, rows: field("Artist") }, { x: column + 16, rows: field("Year") }], BETWEEN * look.size)];
}

/** The passage to revise, with a bar down its side. */
function passageRows({ page, look, style, width, parent }: Space, passage: Block[]): Row[] {
  const rows = movedBy(blocksToRows(page, passage, width - 10, style, page.element("BlockQuote", parent)), 10);
  return rows.map((row, i) => {
    const above = i === 0 ? 4 : 0;
    const below = i === rows.length - 1 ? 4 : 0;
    const height = above + row.height + below;
    return {
      gap: i ? row.gap : BETWEEN * look.size,
      height,
      draw: (x, y, gap) => {
        const top = i ? y - gap : y;
        const bar = page.across(x, 0);
        page.decoration(() => page.doc.moveTo(bar, top).lineTo(bar, y + height).lineWidth(2).undash().stroke(grey(180)));
        row.draw(x, y + above, gap);
      },
    };
  });
}

/** Where the answer goes, by what kind of problem it is. */
function answerSpace(space: Space, read: ReadItem): Row[] {
  const { page, look, style, width, parent } = space;
  const { item } = read;
  switch (item.type) {
    case "choice":
      return choiceSpace(space, read);
    case "chronology":
      return chronologySpace(space, read);
    case "equation":
      return equationSpace(space, item);
    case "code":
      return [...(item.starter ? codeRows(page, item.starter, width, style, parent) : []), workBox(space, cm(look.work * 2))];
    case "identify":
      return identifySpace(space);
    case "essay":
      return [...(item.minWords && item.maxWords ? hint(space, `${item.minWords}–${item.maxWords} words`) : []), ...writingLines(space, 12)];
    case "revise":
      return [...passageRows(space, read.passage), ...writingLines(space, 10)];
    case "short":
    case "analysis":
    case "task":
      return writingLines(space, 5);
    // A number, a quantity, a formula: room to work it out, and a place for the answer.
    default:
      return [workBox(space, cm(look.work)), ...answerLine(space)];
  }
}

// ── The sheet ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The sheet's header (WH1): the title, who it is from and the grade note; the blanks to fill in across from them; a rule, and the instructions under it. */
function headerRows(page: Page, sheet: Sheet, look: Look): Row[] {
  const header = sheet.header ?? DEFAULT_WORKSHEET_HEADER;
  const { size } = look;
  const style: TextStyle = { size, color: INK };
  const ages = sheet.band ? ` (ages ${BANDS[sheet.band].ages})` : "";
  const fields = header.fields.map((f) => [styled(f, style), room(size * 0.3), blank(page, cm(5), size)]);
  const right = Math.min(TEXT_WIDTH / 2, Math.max(0, ...fields.map((f) => naturalWidth(page, f) + 0.01)));
  const left = TEXT_WIDTH - (right ? right + 14 : 0);
  const under = (text: string, s: TextStyle) => paragraph(page, [styled(text, s)], left, s.size, page.root, { gap: LEADING * size });
  const title = paragraph(page, [styled(sheet.title, { size: size * 1.6, color: look.accent, bold: true })], left, size * 1.6, page.root, { type: "H1" });
  const columns = [
    { x: 0, rows: [...title, ...(header.byline ? under(header.byline, { ...style, size: size * 0.9 }) : []), ...(header.showGrade && sheet.gradeLabel ? under(`Written for ${sheet.gradeLabel}${ages}`, { size: size * 0.75, color: HINT }) : [])] },
    { x: left + 14, rows: fields.flatMap((f) => paragraph(page, f, right, size, page.root, { gap: size * 1.5, align: "right" })) },
  ];
  const rule: Row = { gap: BETWEEN * size, height: 1.5, draw: (x, y) => page.decoration(() => page.line(x, y + 0.75, TEXT_WIDTH, 1.5, look.accent)) };
  const instructions = header.instructions ? paragraph(page, [styled(header.instructions, { ...style, italic: true })], TEXT_WIDTH, size, page.root, { gap: BETWEEN * size + 4 }) : [];
  return [sideBySide(columns, 0), rule, ...instructions];
}

/** A problem: its number in a badge, what it asks, and where the answer goes. */
function problemRows(page: Page, read: ReadItem, index: number, look: Look, gap: number): Row[] {
  const { size } = look;
  const style: TextStyle = { size, color: INK };
  const parent = page.element("Sect");
  const number: TextStyle = { size: size * 0.8, color: "#ffffff", bold: true };
  const [label] = setLines(page, [styled(String(index + 1), number)], Infinity);
  const badge = { width: label!.width + 10, height: label!.up + 6, element: page.element("P", parent) };
  const indent = Math.max(size * 2, badge.width + 6);
  const width = TEXT_WIDTH - indent;
  const prompt = blocksToRows(page, read.prompt, width, style, parent);
  const [space, ...more] = answerSpace({ page, look, style, width, parent }, read);
  const rows = movedBy([...prompt, ...(space ? [{ ...space, gap: space.gap + size * 0.5 }] : []), ...more], indent);
  const [first = NOTHING, ...rest] = rows;
  const withBadge: Row = {
    gap,
    // (A badge is taller than a line of text: what comes under it doesn't wait for it.)
    height: rest.length ? first.height : Math.max(first.height, badge.height),
    draw: (x, y, above) => {
      const left = page.across(x, badge.width);
      page.decoration(() => page.doc.roundedRect(left, y, badge.width, badge.height, 4).fill(look.main));
      label!.draw(left + 5, y + 3 + label!.up, badge.element);
      first.draw(x, y, above);
    },
  };
  return [withBadge, ...rest];
}

/** The answer key's heading: what it is on one side, whose it is on the other. */
function keyHeading(page: Page, sheet: Sheet, look: Look): Row[] {
  const { size } = look;
  const heading: TextStyle = { size: size * 1.3, color: INK, bold: true };
  const left = naturalWidth(page, [styled("Answer key", heading)]) + 0.01;
  const right = TEXT_WIDTH - left - 14;
  const title = paragraph(page, [styled("Answer key", heading)], left, heading.size, page.root, { type: "H2" });
  const whose = paragraph(page, [styled(`${sheet.title} · worksheet ${sheet.code}`, { size: size * 0.75, color: HINT })], right, size * 0.75, page.root, { align: "right" });
  // Their first lines stand on one baseline.
  const columns = [
    { x: 0, rows: title },
    { x: left + 14, rows: whose, down: Math.max(0, title[0]!.height - whose[0]!.height) },
  ];
  return [sideBySide(columns, 0), { gap: BETWEEN * size, height: 0.6, draw: (x, y) => page.decoration(() => page.line(x, y, TEXT_WIDTH, 0.6, INK)) }];
}

function keyRows(page: Page, read: ReadItem, index: number, look: Look): Row[] {
  const size = Math.min(look.size, 12);
  const parent = page.element("Sect");
  const number = paragraph(page, [styled(`${index + 1}.`, { size, color: look.main, bold: true })], 24, size, parent);
  const [first = NOTHING, ...rest] = movedBy(blocksToRows(page, read.key, TEXT_WIDTH - 24, { size, color: INK }, parent), 24);
  const numbered: Row = { gap: BETWEEN * size, height: Math.max(first.height, heightOf(number)), draw: (x, y, gap) => [drawRows(number, x, y), first.draw(x, y, gap)] };
  return [numbered, ...rest];
}

/** What is said at the foot of every page (a worksheet's code), with the page's number. */
export function footers(page: Page, label: string): void {
  const style: TextStyle = { size: 8, color: HINT };
  const { start, count } = page.doc.bufferedPageRange();
  const set = (text: string) => setLines(page, [styled(text, style)], Infinity)[0]!;
  for (let i = 0; i < count; i++) {
    page.doc.switchToPage(start + i);
    const [code, number] = [set(label), set(String(i + 1))];
    const element = page.element("P");
    code.draw(page.across(LEFT, code.width), FOOTER_BASELINE, element);
    number.draw(page.across(LEFT + TEXT_WIDTH - number.width, number.width), FOOTER_BASELINE, element);
  }
}

/** Lay the whole sheet out on the document. */
export function layOut(page: Page, { sheet, items }: ReadSheet): void {
  const look = lookOf(sheet);
  page.place(headerRows(page, sheet, look), true);
  for (const [i, read] of items.entries()) {
    const { prompt, passage, starter } = read.item;
    const long = [prompt, passage ?? "", starter ?? ""].join("").length > LONG_PROBLEM;
    page.place(problemRows(page, read, i, look, i ? look.size * 1.3 : look.size * BETWEEN + 4), !long);
  }
  page.newPage();
  page.place(keyHeading(page, sheet, look), true);
  for (const [i, read] of items.entries()) page.place(keyRows(page, read, i, look), false);
  footers(page, `Worksheet ${sheet.code}`);
  page.root.end();
}
