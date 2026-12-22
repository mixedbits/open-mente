import { DRAWINGS_MAX, drawingsIn, type Drawn } from "../draw/drawings.ts";
import { planeWords, pluginName, readPlane, readWidget } from "@openmente/plugin-sdk";
import { textParts } from "@openmente/sketch/fences";
import { figureIn } from "../draw/figure.ts";
import { drawingWidth } from "./drawing-size.ts";
import { geometryIn } from "../draw/geometry.ts";
import { sketchIn } from "../draw/sketch.ts";
import { mathEnd, plainDollars } from "./inline-math.ts";
import type { DrawMath, DrawnMath } from "./math.ts";

/**
 * Markdown with LaTeX (as lessons and problems are written), read for a worksheet's page: paragraphs, lists, fenced
 * code, display and inline math, bold, italic, inline code, tables and the app's drawings. Anything else stays as
 * text. What comes out is data for the layout (`layout.ts`): nothing a model wrote is ever run or read as markup there.
 */

export type Inline =
  | { kind: "text"; text: string; bold: boolean; italic: boolean }
  | { kind: "code"; text: string }
  /** `drawn` is null when the formula couldn't be drawn: its LaTeX is shown as it was typed. */
  | { kind: "math"; tex: string; drawn: DrawnMath | null };

export type Align = "left" | "center" | "right";

export type Block =
  | { kind: "paragraph"; text: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "math"; tex: string; drawn: DrawnMath | null }
  | { kind: "code"; text: string }
  | { kind: "table"; aligns: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { kind: "drawing"; drawing: Drawn; /** May take a page's height: a tall figure, too small to read at the usual height (FE4). */ wholePage?: boolean };

/** Formulas that are hard to read squeezed into a line of text: on paper they are drawn at full size where they stand. */
const FULL_SIZE = /\\(d?frac|begin|sum|int|lim|binom|prod)\b/;

const inlineMath = (tex: string, draw: DrawMath): Inline[] => {
  const source = tex.trim();
  if (!source) return [];
  return [{ kind: "math", tex: source, drawn: draw(FULL_SIZE.test(source) ? `\\displaystyle ${source}` : source, false) }];
};

/** One line of Markdown: **bold**, *italic*, `code`, $math$; everything else is plain text. */
export function readInline(text: string, draw: DrawMath, style: { bold: boolean; italic: boolean } = { bold: false, italic: false }): Inline[] {
  const out: Inline[] = [];
  const plain = (s: string) => {
    if (s) out.push({ kind: "text", text: plainDollars(s), ...style });
  };
  // As the app's own renderer reads it: no `_italic_` (identifiers have underscores), and a star touching a letter or digit is a product.
  // Which "$" opens a formula and which is a price is `mathEnd`'s to say.
  const pattern = /(\$)|(`[^`\n]+`)|(\*\*(?:\*(?!\*)|[^*\n])+?\*\*)|((?<![\p{L}\p{N}*])\*[^*\s][^*\n]*\*(?![\p{L}\p{N}*]))/gu;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text))) {
    const end = m[1] ? mathEnd(text, m.index) : -1;
    if (m[1] && end < 0) continue;
    // As on the page: "x**2" is a power, not the start of bold; bold that ends in italics ends in three stars.
    if (m[3] && /[\p{L}\p{N})\]]/u.test(text[m.index - 1] ?? "") && /\S/.test(text[m.index + 2] ?? "")) {
      pattern.lastIndex = m.index + 2;
      continue;
    }
    const more = m[3] && (m[3].slice(2, -2).match(/\*/g) ?? []).length % 2 === 1 && text[m.index + m[0].length] === "*" ? "*" : "";
    plain(text.slice(at, m.index));
    const token = m[1] ? text.slice(m.index, end + 1) : m[0];
    if (m[1]) out.push(...inlineMath(token.slice(1, -1), draw));
    else if (m[2]) out.push({ kind: "code", text: token.slice(1, -1) });
    else if (m[3]) out.push(...readInline(token.slice(2, -2) + more, draw, { ...style, bold: true }));
    else out.push(...readInline(token.slice(1, -1), draw, { ...style, italic: true }));
    at = pattern.lastIndex = m.index + token.length + more.length;
  }
  plain(text.slice(at));
  return out;
}

/** A paragraph's lines as the sheet sets them: a bulleted or numbered list, or running text (a heading's marks dropped). */
function readParagraph(lines: string[], draw: DrawMath): Block {
  const bullet = /^[-*+]\s+/;
  const numbered = /^\d+[.)]\s+/;
  if (lines.every((l) => bullet.test(l))) return { kind: "list", ordered: false, items: lines.map((l) => readInline(l.replace(bullet, ""), draw)) };
  if (lines.every((l) => numbered.test(l))) return { kind: "list", ordered: true, items: lines.map((l) => readInline(l.replace(numbered, ""), draw)) };
  const space: Inline = { kind: "text", text: " ", bold: false, italic: false };
  return { kind: "paragraph", text: lines.flatMap((l, i) => [...(i ? [space] : []), ...readInline(l.replace(/^#{1,6}\s+/, ""), draw)]) };
}

/** A line of a Markdown table: it starts and ends with a bar. */
const isTableLine = (line: string): boolean => line.startsWith("|") && line.endsWith("|") && line.length > 1;
/** The line under a table's first row: only bars, dashes, colons and spaces, with a dash in each cell. */
const isTableRule = (line: string): boolean => isTableLine(line) && /^\|(\s*:?-+:?\s*\|)+$/.test(line);

/**
 * A paragraph's lines in runs: a table where a row is followed by its rule line and more rows, the other lines as
 * they are. (A run of bars with no rule line is text.)
 */
function tableRuns(lines: string[]): { table: boolean; lines: string[] }[] {
  const runs: { table: boolean; lines: string[] }[] = [];
  let text: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const startsTable = isTableLine(lines[i]!) && i + 1 < lines.length && isTableRule(lines[i + 1]!);
    if (!startsTable) {
      text.push(lines[i]!);
      i++;
      continue;
    }
    if (text.length) runs.push({ table: false, lines: text });
    text = [];
    const rows = [lines[i]!, lines[i + 1]!];
    i += 2;
    while (i < lines.length && isTableLine(lines[i]!)) rows.push(lines[i++]!);
    runs.push({ table: true, lines: rows });
  }
  if (text.length) runs.push({ table: false, lines: text });
  return runs;
}

/**
 * A table row's cells: split at its bars, but not at a bar inside a formula ($|x|$) or one written as \|. Which "$"
 * opens a formula and which is a price ($3) is `mathEnd`'s to say, as for the rest of the text.
 */
export function tableCells(row: string): string[] {
  const inner = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cell = "";
  let i = 0;
  while (i < inner.length) {
    const c = inner[i]!;
    if (c === "\\" && inner[i + 1] === "|") {
      cell += "|";
      i += 2;
      continue;
    }
    // A formula is taken whole, bars and all.
    const end = c === "$" ? mathEnd(inner, i) : -1;
    if (end > i) {
      cell += inner.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === "|") {
      cells.push(cell.trim());
      cell = "";
      i++;
      continue;
    }
    cell += c;
    i++;
  }
  cells.push(cell.trim());
  return cells;
}

/** How each column is aligned, from the rule line (":--" left, ":-:" centre, "--:" right; left otherwise). */
function columnAligns(rule: string): Align[] {
  return tableCells(rule).map((c) => {
    if (c.startsWith(":") && c.endsWith(":")) return "center";
    if (c.endsWith(":")) return "right";
    return "left";
  });
}

/** A table of more cells than this is no table a worksheet has: it is shown as the text it is. */
const TABLE_CELLS = 600;
const isSmallTable = (rows: string[]): boolean => tableCells(rows[0]!).length * rows.length <= TABLE_CELLS;

/** A Markdown table (T32): the first row as its header; a short row is filled out with empty cells, a long one cut to the header's width. */
function readTable(rows: string[], draw: DrawMath): Block {
  const head = tableCells(rows[0]!);
  const aligns = columnAligns(rows[1]!);
  const fit = (cells: string[]) => head.map((_, k) => readInline(cells[k] ?? "", draw));
  return { kind: "table", aligns: head.map((_, k) => aligns[k] ?? "left"), head: fit(head), rows: rows.slice(2).map((r) => fit(tableCells(r))) };
}

/** Text between fenced blocks: display math on its own, and paragraphs, lists and tables. */
function readProse(prose: string, draw: DrawMath): Block[] {
  const blocks: Block[] = [];
  for (const [k, piece] of prose.split(/\$\$([\s\S]+?)\$\$/g).entries()) {
    if (k % 2 === 1) {
      const tex = piece.trim();
      if (tex) blocks.push({ kind: "math", tex, drawn: draw(tex, true) });
      continue;
    }
    for (const para of piece.split(/\n\s*\n/)) {
      const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);
      // A table (T32) is laid out as one, and the lines around it as the paragraph they are.
      for (const run of tableRuns(lines)) blocks.push(run.table && isSmallTable(run.lines) ? readTable(run.lines, draw) : readParagraph(run.lines, draw));
    }
  }
  return blocks;
}

/**
 * The width a figure (FE4) is laid out to for paper: a drawing is set at three quarters of its size, at most 460 points
 * wide (`layout.ts`), so one laid out to 600 keeps its text at about the size it has on screen.
 */
const PAPER_FIGURE_WIDTH = 600;

/**
 * The most figures a text prints (as `DRAWINGS_MAX` for drawings): turning a large figure into PDF takes about a second,
 * so a text with many can't hold up the worksheet. The rest are a note.
 */
export const PAPER_FIGURES_MAX = 4;

/** The largest figure printed, in characters of SVG: a typical one is under 60,000; one of 2,000,000 takes seconds to print. */
export const PAPER_FIGURE_CHARS = 400_000;

/** The least a figure is scaled to on paper: its smallest text (11 px) stays at 6 points at least. */
const LEAST_FIGURE_SCALE = 6 / 11;

/** What stands in a figure's place on paper when it isn't printed. */
const FIGURE_NOT_PRINTED = {
  many: "(A figure isn't printed here: see it in the lesson.)",
  large: "(This figure is too large to print: see it in the lesson.)",
  tall: "(This figure is too tall to print: see it in the lesson.)",
} as const;

/** Whether a drawing set on paper (a page's height at most, with `wholePage`) keeps its text readable. */
const readableOnPaper = (still: Drawn, wholePage: boolean) => drawingWidth(still, Number.POSITIVE_INFINITY, wholePage) / still.width >= LEAST_FIGURE_SCALE;

/** The most figures a sheet prints, all its texts together, the same figure printed again included. */
export const SHEET_FIGURES_MAX = 8;

/**
 * The most SVG a sheet prints in figures, in characters: turning a figure into PDF takes time and room in proportion
 * to its SVG, so a sheet of many large figures prints the first and notes the rest.
 */
export const SHEET_FIGURE_CHARS = 1_000_000;

type PaperFigure = Extract<Block, { kind: "drawing" }> | keyof typeof FIGURE_NOT_PRINTED | null;

/**
 * A sheet's figures for paper (FE4): each block drawn once however often the sheet is read (its formulas are read in
 * two passes) or the figure is printed; and, in each reading, at most four printed in an item (its prompt, options and
 * key together), `SHEET_FIGURES_MAX` in the sheet, and `SHEET_FIGURE_CHARS` of SVG in all. Past those, a note.
 */
export class PaperFigures {
  readonly #drawn = new Map<string, PaperFigure>();
  #prints = 0;
  #chars = 0;
  #inItem = 0;

  /** A new reading of the sheet: what it prints is counted again. */
  startReading(): void {
    this.#prints = 0;
    this.#chars = 0;
    this.#inItem = 0;
  }

  /** A new item: its prompt, options and key count together. */
  startItem(): void {
    this.#inItem = 0;
  }

  /** A figure to print here: its drawing, or the note that stands in for it; null when the engine refuses it. */
  print(block: string): PaperFigure {
    if (this.#inItem >= PAPER_FIGURES_MAX || this.#prints >= SHEET_FIGURES_MAX) return "many";
    const figure = this.#draw(block);
    if (figure === null || typeof figure === "string") return figure;
    if (this.#chars + figure.drawing.svg.length > SHEET_FIGURE_CHARS) return "many";
    this.#inItem++;
    this.#prints++;
    this.#chars += figure.drawing.svg.length;
    return figure;
  }

  #draw(block: string): PaperFigure {
    const kept = this.#drawn.get(block);
    if (kept !== undefined) return kept;
    const figure = paperFigure(block);
    this.#drawn.set(block, figure);
    return figure;
  }
}

/**
 * A figure block for paper: its drawing block (taking a page's height when it must, to stay readable), or why it isn't
 * printed; null when the engine refuses it.
 */
function paperFigure(block: string): PaperFigure {
  const still = figureIn(block, { print: true, maxWidth: PAPER_FIGURE_WIDTH });
  if (!still) return null;
  if (still.svg.length > PAPER_FIGURE_CHARS) return "large";
  // (The room is never narrower than the widest a drawing is set on a worksheet's page.)
  if (readableOnPaper(still, false)) return { kind: "drawing", drawing: still };
  if (readableOnPaper(still, true)) return { kind: "drawing", drawing: still, wholePage: true };
  return "tall";
}

export function readMarkdown(text: string, draw: DrawMath = () => null, figures: PaperFigures = new PaperFigures()): Block[] {
  const blocks: Block[] = [];
  // Fenced code first: nothing inside it is Markdown. Fences are read as the page reads them (`@openmente/sketch/fences`):
  // a figure block's JSON ends at a fence on a line of its own, and display math or a fence left open is prose.
  let drawings = 0;
  let prose = "";
  for (const part of textParts(text)) {
    // A fence whose language doesn't stand on its own line ("```x```") was never a block here: it stays prose.
    if (part.kind !== "fence" || !part.line) {
      prose += part.text;
      continue;
    }
    blocks.push(...readProse(prose, draw));
    prose = "";
    const fenced = part.body;
    const language = part.lang;
    if (language === "geometry") {
      // A geometry figure (GM1), drawn by code; one that can't be drawn is shown as written.
      const figure = geometryIn(fenced, { print: true });
      blocks.push(figure ? { kind: "drawing", drawing: figure } : { kind: "code", text: fenced });
      continue;
    }
    if (language === "sketch") {
      // A sketch (SK2), drawn as it ends: paper doesn't move. One with nothing to draw is shown as written.
      const still = sketchIn(fenced);
      blocks.push(still ? { kind: "drawing", drawing: still } : { kind: "code", text: fenced });
      continue;
    }
    if (language === "figure") {
      // A figure (FE4), drawn by FigureFactory as it ends, light, for paper (nothing a PDF converter drops). One the
      // engine refuses is shown as written; past four, or too large or too tall to read on paper, a note.
      const still = figures.print(fenced);
      if (still === null) blocks.push({ kind: "code", text: fenced });
      else if (typeof still === "string") blocks.push(...readProse(FIGURE_NOT_PRINTED[still], draw));
      else blocks.push(still);
      continue;
    }
    if (language === "interactive") {
      // A figure to work with: paper has its words, and never the block's own text.
      const widget = readWidget(fenced);
      const plane = widget ? null : readPlane(fenced);
      const words = widget ? `${widget.title || "A figure"} (an interactive figure, made with the ${pluginName(widget.plugin)} plugin: open it in OpenMente)` : plane ? planeWords(plane) : "";
      if (words) blocks.push({ kind: "paragraph", text: [{ kind: "text", text: words, bold: false, italic: false }] });
      continue;
    }
    if (language !== "draw") {
      blocks.push({ kind: "code", text: fenced });
      continue;
    }
    // A drawing made by code (LR4), from a name and numbers, drawn for paper; a block with none is left out. (At most 4
    // a text, as on screen.)
    const more = drawingsIn(fenced, DRAWINGS_MAX - drawings, true);
    drawings += more.length;
    for (const drawing of more) blocks.push({ kind: "drawing", drawing });
  }
  blocks.push(...readProse(prose, draw));
  return blocks;
}
