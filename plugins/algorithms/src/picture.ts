import type { Asked } from "./block.ts";
import { NAMES_AT_ONE, type Lists, type Mark, type Row, type Run } from "./runs.ts";
import { colors, type Colors } from "./theme.ts";

const text = (x: number, y: number, size: number, fill: string, said: string | number, more = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${said}</text>`;
const BOX = 34;
const BARS = 58;

/** A place for a value, and the value on a tile of its own (`data-k`), which `motion.ts` moves from where it was. */
function place(key: string, x: number, y: number, width: number, value: number | string | null, mark: Mark | undefined, c: Colors, height = BOX, bar = 0): string {
  const [fill, edge, tall] = mark === "lit" ? [c.lit, c.litEdge, c.litBar] : mark === "done" ? [c.done, c.doneEdge, c.doneBar] : [c.tile, c.edge, c.bar];
  const isDim = mark === "dim";
  const slot = `<rect data-s="${key}" x="${x + 3}" y="${y + 1}" width="${width - 6}" height="${height - 2}" rx="5" fill="none" stroke="${mark === "lit" ? c.litEdge : c.edge}" stroke-dasharray="2 3"/>`;
  if (value === null) return slot;
  const said = String(value);
  const size = Math.round(Math.min(16, (width - 6) / (0.62 * said.length)) * 10) / 10;
  return `${slot}<g data-k="${key}">` +
    (bar ? `<rect x="${x + 5}" y="${y - 4 - bar}" width="${width - 10}" height="${bar}" rx="3" fill="${tall}"${isDim ? ' opacity=".45"' : ""}/>` : "") +
    `<rect x="${x + 2}" y="${y}" width="${width - 4}" height="${height}" rx="6" fill="${isDim ? c.stage : fill}" stroke="${edge}" stroke-width="${mark === "lit" ? 2 : 1}"${isDim ? ' stroke-dasharray="2 3"' : ""}/>` +
    `${text(x + width / 2, y + height / 2 + size * 0.36, size, isDim ? c.muted : c.text, said, `text-anchor="middle" font-weight="${isDim ? 400 : 600}"`)}</g>`;
}

interface Room { width: number; deepest: number; least: number; most: number }

/** Cells side by side, going on below where they don't fit; under each its place, and the code's names for it. */
function drawRow(row: Row, r: number, y: number, { width, deepest, least, most }: Room, c: Colors): { svg: string; height: number } {
  const fit = Math.min(row.cells.length, Math.floor(width / 28));
  const cell = Math.min(50, Math.floor(width / fit));
  const left = Math.floor((width - fit * cell) / 2);
  const above = row.hasBars ? BARS : 0;
  if (row.isOne) return { svg: text(left - 6, y + 22, 13, c.accent, row.name, 'text-anchor="end" font-weight="700"') + place(`r${r}:0`, left, y, cell, row.cells[0]!, row.marks[0], c), height: BOX + 8 };
  const high = above + BOX + 18 + (deepest ? 8 + deepest * 14 : 0);
  let svg = text(left + 3, y + 11, 12, c.muted, row.name, 'font-weight="600"');
  row.cells.forEach((value, i) => {
    const [x, top] = [left + (i % fit) * cell, y + 18 + Math.floor(i / fit) * high + above];
    const bar = above && typeof value === "number" ? 6 + (most > least ? ((value - least) / (most - least)) * (BARS - 12) : BARS / 2) : 0;
    svg += place(`r${r}:${i}`, x, top, cell, value, row.marks[i], c, BOX, Math.round(bar));
    svg += text(x + cell / 2, top + BOX + 12, 10, c.muted, i, 'text-anchor="middle"');
    const names = Object.entries(row.at ?? {}).filter(([, at]) => at === i);
    names.forEach(([name], k) => {
      svg += `<g data-k="p${r}:${name}">${k ? "" : `<path d="M${x + cell / 2} ${top + BOX + 16}l4 6h-8z" fill="${c.accent}"/>`}${text(x + cell / 2, top + BOX + 33 + k * 14, 12, c.accent, name, 'text-anchor="middle" font-weight="700"')}</g>`;
    });
  });
  return { svg, height: 18 + Math.ceil(row.cells.length / fit) * high + 6 };
}

/** Lists of `most` items at most in all, going on below where they don't fit. The room is that for the worst case: how full each will be isn't told. */
function drawLists({ name, lists, lit }: Lists, y: number, width: number, most: number, c: Colors): { svg: string; height: number } {
  const item = Math.max(27, Math.min(46, Math.floor((width - 34) / Math.max(4, most))));
  const fit = Math.floor((width - 34) / item);
  const left = Math.max(0, Math.floor((width - 34 - Math.min(fit, Math.max(4, most)) * item) / 2));
  let svg = text(left + 3, y + 11, 12, c.muted, name, 'font-weight="600"');
  let top = y + 18;
  lists.forEach((list, i) => {
    const lines = Math.max(1, Math.ceil(list.length / fit));
    const isLit = lit?.list === i;
    svg += text(left + 20, top + 18, 12, isLit ? c.accent : c.muted, i, `text-anchor="end" font-weight="${isLit ? 700 : 500}"`) +
      `<path d="M${left + 28} ${top + 2}V${top + lines * 30 - 4}" stroke="${isLit ? c.litEdge : c.edge}" stroke-width="${isLit ? 3 : 1.5}" stroke-linecap="round"/>`;
    svg += `<rect data-s="l${i}" x="${left + 6}" y="${top}" width="${Math.min(width - left - 6, 34 + Math.min(fit, Math.max(4, most)) * item)}" height="${lines * 30 - 2}" fill="none"/>`;
    list.forEach((value, k) => (svg += place(`l${i}:${k}`, left + 32 + (k % fit) * item, top + 1 + Math.floor(k / fit) * 30, item, value, isLit && lit.item === k ? "lit" : undefined, c, 26)));
    top += lines * 30;
  });
  return { svg, height: 18 + (lists.length + Math.floor(Math.max(0, most - 1) / fit)) * 30 + 4 };
}

/** A step as a picture that is as high at every step of the run, so nothing under it moves. */
export function picture(asked: Asked, { steps }: Run, index: number, width: number, dark: boolean): string {
  const c = colors(dark);
  const step = steps[index]!;
  const values = steps[0]!.rows.filter(({ hasBars }) => hasBars).flatMap(({ cells }) => cells as number[]);
  const [least, most] = [Math.min(...values), Math.max(...values)];
  let y = 4;
  let svg = "";
  step.rows.forEach((row, i) => {
    const drawn = drawRow(row, i, y, { width, deepest: i ? 0 : NAMES_AT_ONE[asked.run], least, most }, c);
    svg += drawn.svg;
    y += drawn.height;
  });
  if (step.lists) {
    const drawn = drawLists(step.lists, y, width, "operations" in asked ? asked.operations.filter(({ does }) => does === "put").length : step.rows[0]!.cells.length, c);
    svg += drawn.svg;
    y += drawn.height;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${y}" font-family="system-ui, sans-serif">${svg}</svg>`;
}
const listed = (cells: Row["cells"]) => cells.map((cell) => cell ?? "_").join(" ");
/** What a step's picture shows, for who can't see it. */
export function stateOf({ steps }: Run, index: number): string {
  const { rows, lists } = steps[index]!;
  return [
    ...rows.map((row) => `${row.name}: ${listed(row.cells)}${Object.entries(row.at ?? {}).map(([name, at]) => `, ${name} = ${at}`).join("")}.`),
    ...(lists ? [`${lists.name}: ${lists.lists.map((list, i) => `${i}: ${list.join(" ") || "empty"}`).join("; ")}.`] : []),
  ].join(" ");
}
/** A step in words: what it does, its state and its counts. */
export function wordsOf(run: Run, index: number): string {
  const { say, counts } = run.steps[index]!;
  return `${say} ${stateOf(run, index)} So far: ${Object.entries(counts).map(([name, n]) => `${name.toLowerCase()} ${n}`).join(", ")}.`;
}
