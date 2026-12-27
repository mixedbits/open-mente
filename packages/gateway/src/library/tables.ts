import type { Style } from "./markdown.ts";
import type { Block, DomNode } from "./reader.ts";

/**
 * A saved page's tables (OV4, D135): read from its HTML as rows of cells, and written as a Markdown table wherever the
 * copy's text is used. A table that only lays the page out, or is too large, isn't one here: it is read as lines.
 */

export interface TableCell {
  /** Its text, formulas as TeX; parts that stood on lines of their own are on lines of their own. */
  text: string;
  /** Where its text is styled (MD1). */
  styles?: Style[];
  header?: true;
  /** How many columns and rows it covers, when more than one. */
  columns?: number;
  rows?: number;
}
export interface TableBlock extends Block {
  type: "table";
  rows: TableCell[][];
  head: number;
}
export const isTable = (block: Block): block is TableBlock => block.type === "table";

/** Over these, a table is read as lines. */
const MAX_ROWS = 1000;
const MAX_COLUMNS = 50;
const MAX_CELLS = 8000;
const MAX_CELL_CHARS = 2000;
/** A cell longer than this is prose. */
const PROSE_CHARS = 400;

/** In the text, a cell that one above it reaches down into. (Not a letter: quotes are compared without it.) */
const SAME_AS_ABOVE = "〃";

/** The words of a text, without the bars and rules of its tables. */
export const wordCount = (text: string): number => (text.match(/\S+/g) ?? []).filter((word) => !/^[|〃-]+$/.test(word)).length;

type Spans = Pick<TableCell, "columns" | "rows">;

/** The column each cell starts in, given the cells before it and those that reach down from above. Null when the table is too wide. */
function columnsOf(rows: readonly (readonly Spans[])[]): number[][] | null {
  /** For each column, the first row that is free again. */
  const freeFrom: number[] = [];
  const all: number[][] = [];
  for (const [r, cells] of rows.entries()) {
    const starts: number[] = [];
    let column = 0;
    for (const cell of cells) {
      while ((freeFrom[column] ?? 0) > r) column++;
      if (column >= MAX_COLUMNS) return null;
      const end = Math.min(column + (cell.columns ?? 1), MAX_COLUMNS);
      starts.push(column);
      for (; column < end; column++) freeFrom[column] = Math.max(freeFrom[column] ?? 0, r + (cell.rows ?? 1));
    }
    all.push(starts);
  }
  return all;
}

const tagOf = (node: DomNode) => (node.tagName ?? "").toLowerCase();
const childrenOf = (node: DomNode) => Array.from(node.childNodes);

/** A cell as it stands in the page. */
interface PageCell {
  node: DomNode;
  header: boolean;
  columns: number;
  rows: number;
}

/** What a span's attribute asks for, from 1 to `most`. ("0" means all the rows that are left.) */
function spanOf(cell: DomNode, name: string, most: number): number {
  const asked = Number.parseInt(cell.getAttribute?.(name) ?? "1", 10);
  if (asked === 0) return most;
  return Math.min(Math.max(asked || 1, 1), Math.max(most, 1));
}

/** The rows of a part of a table (its head, body or foot). A cell reaches no further down than its part. */
function rowsOfPart(part: DomNode, trs: DomNode[]): PageCell[][] {
  return trs.map((tr, r) =>
    childrenOf(tr)
      .filter((cell) => ["td", "th"].includes(tagOf(cell)))
      .map((node) => ({
        node,
        header: tagOf(node) === "th" || tagOf(part) === "thead",
        // A span wider than any table here is how pages say "the whole row".
        columns: spanOf(node, "colspan", MAX_COLUMNS),
        rows: spanOf(node, "rowspan", trs.length - r),
      })),
  );
}

const PARTS = ["thead", "tbody", "tfoot"];
/** What may stand in a row, a part of a table and a table. */
const IN_ROW = ["td", "th", "script", "style", "template"];
const IN_PART = ["tr", "script", "style", "template"];
const IN_TABLE = [...IN_PART, ...PARTS, "caption"];

const isStray = (node: DomNode, allowed: string[]) => !allowed.includes(tagOf(node)) && node.nodeType !== 8 && !!node.textContent?.trim();

/** A table's rows, part by part; null when it has text outside its cells, which would be lost, or is too large. */
function rowsIn(table: DomNode): PageCell[][] | null {
  const children = childrenOf(table);
  if (children.some((child) => isStray(child, IN_TABLE))) return null;
  // Rows straight in the table are a part of their own.
  const parts = [table, ...children.filter((child) => PARTS.includes(tagOf(child)))];
  const withRows = parts.map((part) => ({ part, trs: childrenOf(part).filter((child) => tagOf(child) === "tr") }));
  const trs = withRows.flatMap((p) => p.trs);
  if (trs.length > MAX_ROWS || trs.reduce((n, tr) => n + tr.childNodes.length, 0) > MAX_CELLS * 3) return null;
  if (parts.slice(1).some((part) => childrenOf(part).some((child) => isStray(child, IN_PART)))) return null;
  if (trs.some((tr) => childrenOf(tr).some((child) => isStray(child, IN_ROW)))) return null;
  const rows = withRows.flatMap(({ part, trs }) => rowsOfPart(part, trs));
  return rows.reduce((n, cells) => n + cells.length, 0) > MAX_CELLS ? null : rows;
}

/** A cell with what it holds, and its place among the page's rows and columns. */
interface ReadCell extends PageCell {
  row: number;
  column: number;
  blocks: Block[];
  length: number;
}

const textsOf = (blocks: Block[]) => blocks.filter((b) => b.type !== "figure" && b.text);

/** A heading with text under it, or several lines of code: a piece of a page, not a value. */
function isPieceOfPage(cell: ReadCell): boolean {
  const texts = textsOf(cell.blocks);
  return texts.some((b) => (b.type === "heading" && texts.length > 1) || (b.type === "code" && b.text.includes("\n")));
}

const isEquationPart = (cell: ReadCell) => textsOf(cell.blocks).every((b) => (b.math ? /^\$.*\$[.,;]?$/s.test(b.text) : /^\([\w.]+\)$/.test(b.text)));

/** Does a table only lay out what it holds: prose, pictures, or equations with their numbers? */
function isLayout(cells: ReadCell[]): boolean {
  if (cells.some((cell) => cell.length > MAX_CELL_CHARS || isPieceOfPage(cell))) return true;
  const full = cells.filter((cell) => cell.blocks.length);
  const total = full.reduce((n, cell) => n + cell.length, 0);
  const prose = full.filter((cell) => cell.length > PROSE_CHARS).reduce((n, cell) => n + cell.length, 0);
  if (prose > total / 2) return true;
  const pictures = full.filter((cell) => cell.blocks.some((b) => b.type === "figure"));
  if (pictures.length >= full.length / 2) return true;
  return full.every((cell) => !cell.header && isEquationPart(cell));
}

/** The rows, or columns, where a text starts: the others are padding. */
const used = (cells: ReadCell[], place: "row" | "column") => [...new Set(cells.filter((cell) => cell.length).map((cell) => cell[place]))].sort((a, b) => a - b);

/** The rows of a table without its padding: each cell covers what is left of what it covered. */
function withoutPadding(cells: ReadCell[], rows: number[], columns: number[], textOf: (blocks: Block[]) => string): TableCell[][] {
  const out: TableCell[][] = rows.map(() => []);
  for (const cell of cells) {
    const down = rows.filter((r) => r >= cell.row && r < cell.row + cell.rows);
    const across = columns.filter((c) => c >= cell.column && c < cell.column + cell.columns);
    if (!down.length || !across.length) continue;
    out[rows.indexOf(down[0]!)]!.push({
      text: textOf(cell.blocks),
      ...(cell.header ? { header: true as const } : {}),
      ...(across.length > 1 ? { columns: across.length } : {}),
      ...(down.length > 1 ? { rows: down.length } : {}),
    });
  }
  return out;
}

/** How many rows at the top are all headers. */
function headRows(rows: TableCell[][]): number {
  const first = rows.findIndex((cells) => cells.some((cell) => !cell.header && cell.text) || !cells.some((cell) => cell.header));
  // Headers all the way down: the first row is the head.
  return first < 0 ? 1 : first;
}

/**
 * A page's table as a block, with the pictures that were in it; null when it is to be read as lines. `figcaption`: the
 * caption of the figure it stands in. `read`: a piece of the page as blocks.
 */
export function readTable(table: DomNode, figcaption: DomNode | undefined, read: (node: DomNode) => Block[]): { block: TableBlock; figures: Block[] } | null {
  if (/^(presentation|none)$/i.test(table.getAttribute?.("role") ?? "") || table.querySelector?.("table")) return null;
  const pageRows = rowsIn(table);
  const columns = pageRows && columnsOf(pageRows);
  if (!pageRows || !columns) return null;
  const cells = pageRows.flatMap((row, r) =>
    row.map((cell, i): ReadCell => {
      const blocks = read(cell.node);
      return { ...cell, row: r, column: columns[r]![i]!, blocks, length: textsOf(blocks).reduce((n, b) => n + b.text.length, 0) };
    }),
  );
  const keptRows = used(cells, "row");
  const keptColumns = used(cells, "column");
  if (keptRows.length < 2 || keptColumns.length < 2 || isLayout(cells)) return null;

  const captions = [...(figcaption ? [figcaption] : []), ...childrenOf(table).filter((child) => tagOf(child) === "caption")].flatMap(read);
  const all = [...captions, ...cells.flatMap((cell) => cell.blocks)];
  const math = all.some((b) => b.math);
  // Beside formulas a plain dollar sign is written "\$", in every cell of the table.
  const written = (b: Block) => (math && !b.math ? b.text.replaceAll("$", "\\$") : b.text);
  const rows = withoutPadding(cells, keptRows, keptColumns, (blocks) => textsOf(blocks).map(written).join("\n"));
  const caption = textsOf(captions).map(written).join(" ");
  const block: TableBlock = { type: "table", text: "", ...(math ? { math: true } : {}), ...(caption ? { caption } : {}), head: headRows(rows), rows };
  return { block: { ...block, text: tableText(block) }, figures: all.filter((b) => b.type === "figure") };
}

/** A cell's text on one line, its own bars told from the table's. A formula's bars stay: "\|" means another thing there. */
const inLine = (text: string) => text.replace(/\n/g, "; ").replace(/(\\\$|\$(?:\\.|[^$\\])+\$)|\|/g, (_bar, formula?: string) => formula ?? "\\|");

const line = (cells: string[]) => `| ${cells.join(" | ")} |`;

/**
 * A table as lines of Markdown: its caption and header rows, then its other rows, those that a cell runs down through
 * together. Every cell's words are there once, in the page's order.
 */
export function tableLines(table: TableBlock): { caption: string[]; head: string[]; groups: string[][] } {
  const columns = columnsOf(table.rows) ?? [];
  const width = Math.max(...table.rows.flatMap((cells, r) => cells.map((cell, i) => (columns[r]?.[i] ?? 0) + (cell.columns ?? 1))));
  const grid = table.rows.map(() => Array.from({ length: width }, () => ""));
  table.rows.forEach((cells, r) =>
    cells.forEach((cell, i) => {
      const column = columns[r]?.[i] ?? 0;
      grid[r]![column] = inLine(cell.text);
      if (cell.text) for (let below = r + 1; below < r + (cell.rows ?? 1); below++) if (grid[below]) grid[below]![column] = SAME_AS_ABOVE;
    }),
  );
  const head = grid.slice(0, table.head).map(line);
  if (head.length) head.push(`|${"---|".repeat(width)}`);
  const groups: string[][] = [];
  for (const cells of grid.slice(table.head)) {
    if (cells.includes(SAME_AS_ABOVE) && groups.length) groups[groups.length - 1]!.push(line(cells));
    else groups.push([line(cells)]);
  }
  return { caption: table.caption ? [table.caption] : [], head, groups };
}

export function tableText(table: TableBlock): string {
  const { caption, head, groups } = tableLines(table);
  return [...caption, ...head, ...groups.flat()].join("\n");
}

/** The tables that stand alone in a figure, each with the figure's caption. */
export function captionedTables(root: DomNode): Map<DomNode, DomNode> {
  type Figure = { tables: DomNode[]; captions: DomNode[] };
  const figures: Figure[] = [];
  const look = (node: DomNode, figure: Figure | null) => {
    for (const child of childrenOf(node)) {
      if (child.nodeType !== 1) continue;
      let inside = figure;
      if (tagOf(child) === "figure") figures.push((inside = { tables: [], captions: [] }));
      else if (tagOf(child) === "table") figure?.tables.push(child);
      else if (tagOf(child) === "figcaption") figure?.captions.push(child);
      look(child, inside);
    }
  };
  look(root, null);
  return new Map(figures.filter((f) => f.tables.length === 1 && f.captions.length === 1).map((f) => [f.tables[0]!, f.captions[0]!]));
}
