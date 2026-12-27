import type { Asked } from "./block.ts";
import { drawNet, netInWords } from "./net.ts";
import type { Grid, Lists, Row, Run } from "./record.ts";
import { NAMES_AT_ONE } from "./runs.ts";
import { colors, type Colors } from "./theme.ts";
import { BOX, place, text } from "./tiles.ts";

const BARS = 58;
interface Room { width: number; deepest: number; least: number; most: number }

/** Cells side by side, going on below where they don't fit; under each its place, and the code's names for it. */
export function drawRow(row: Row, r: number, y: number, { width, deepest, least, most }: Room, c: Colors): { svg: string; height: number } {
  const room = row.room ?? row.cells.length;
  const fit = Math.min(room, Math.floor(width / 28));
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
  return { svg, height: 18 + Math.ceil(room / fit) * high + 6 };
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

/** A table with its heads at the left and above. Every cell has its place from the start. */
export function drawGrid({ name, down, across, cells, marks }: Grid, y: number, width: number, c: Colors): { svg: string; height: number } {
  const [head, high] = [26, 30];
  const cell = Math.min(42, Math.floor((width - head) / across.length));
  const left = Math.floor((width - head - cell * across.length) / 2) + head;
  const size = Math.min(13, cell * 0.62);
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  across.forEach((each, j) => (svg += text(left + (j + 0.5) * cell, y + 32, size, c.accent, each, 'text-anchor="middle" font-weight="700"')));
  down.forEach((each, i) => {
    const top = y + 38 + i * high;
    svg += text(left - 6, top + 18, 13, c.accent, each, 'text-anchor="end" font-weight="700"');
    cells[i]!.forEach((value, j) => (svg += place(`g:${i}:${j}`, left + j * cell, top, cell, value, marks[i]![j], c, 27)));
  });
  return { svg, height: 38 + down.length * high + 6 };
}

/** A step as a picture that is as high at every step of the run, so nothing under it moves. `isAlone` is for one that is all there is to see: its size tells nothing of the other steps. */
export function picture(asked: Asked, { steps }: Run, index: number, width: number, dark: boolean, isAlone = false): string {
  const c = colors(dark);
  const step = steps[index]!;
  const values = steps[0]!.rows.filter(({ hasBars }) => hasBars).flatMap(({ cells }) => cells as number[]);
  const [least, most] = [Math.min(...values), Math.max(...values)];
  let y = 4;
  let svg = "";
  if (step.net) {
    const drawn = drawNet(step.net, isAlone ? [step.net] : steps.map(({ net }) => net!), y, width, c);
    svg += drawn.svg;
    y += drawn.height;
  }
  if (step.grid) {
    const drawn = drawGrid(step.grid, y, width, c);
    svg += drawn.svg;
    y += drawn.height;
  }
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
const listed = (cells: Row["cells"]) => cells.map((cell) => cell ?? "_").join(" ") || "empty";
/** Of a list or table that is filled in: a place not reached yet holds nothing to go by. */
const reached = (cells: Row["cells"], marks: Row["marks"]) => cells.map((cell, i) => (marks[i] === "dim" ? null : cell));
/** What a step's picture shows, for who can't see it. */
export function stateOf({ steps }: Run, index: number): string {
  const { rows, lists, net, grid } = steps[index]!;
  return [
    ...(net ? [netInWords(net)] : []),
    ...(grid ? [`${grid.name}, across ${grid.across.map((each) => (each === "" ? "nothing" : each)).join(" ")}: ${grid.down.map((each, i) => `${each === "" ? "nothing" : each}: ${listed(reached(grid.cells[i]!, grid.marks[i]!))}`).join("; ")}.`] : []),
    ...rows.map((row) => `${row.name}: ${listed(row.name === "best" ? reached(row.cells, row.marks) : row.cells)}${Object.entries(row.at ?? {}).map(([name, at]) => `, ${name} = ${at}`).join("")}.`),
    ...(lists ? [`${lists.name}: ${lists.lists.map((list, i) => `${i}: ${list.join(" ") || "empty"}`).join("; ")}.`] : []),
  ].join(" ");
}
/** A step in words: what it does, its state and its counts. */
export function wordsOf(run: Run, index: number): string {
  const { say, counts } = run.steps[index]!;
  return `${say} ${stateOf(run, index)} So far: ${Object.entries(counts).map(([name, n]) => `${name.toLowerCase()} ${n}`).join(", ")}.`;
}
