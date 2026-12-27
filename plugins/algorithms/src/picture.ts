import type { Lists, Mark, Row, Run } from "./runs.ts";
import { colors, type Colors } from "./theme.ts";

const text = (x: number, y: number, size: number, fill: string, said: string | number, more = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${said}</text>`;
const BOX = 34;
const BARS = 58;

/** A place for a value, and the value on a tile of its own (`data-k`), which `motion.ts` moves from where it was. */
function place(key: string, x: number, y: number, width: number, value: number | string | null, mark: Mark | undefined, c: Colors, height = BOX, bar = 0): string {
  const [fill, edge, tall] = mark === "lit" ? [c.lit, c.litEdge, c.litBar] : mark === "done" ? [c.done, c.doneEdge, c.doneBar] : [c.tile, c.edge, c.bar];
  const slot = `<rect x="${x + 3}" y="${y + 1}" width="${width - 6}" height="${height - 2}" rx="5" fill="none" stroke="${mark === "lit" ? c.litEdge : c.edge}" stroke-dasharray="2 3"/>`;
  if (value === null) return slot;
  const said = String(value);
  const size = Math.round(Math.min(16, (width - 6) / (0.62 * said.length)) * 10) / 10;
  return `${slot}<g data-k="${key}"${mark === "dim" ? ' opacity=".42"' : ""}>` +
    (bar ? `<rect x="${x + 5}" y="${y - 4 - bar}" width="${width - 10}" height="${bar}" rx="3" fill="${tall}"/>` : "") +
    `<rect x="${x + 2}" y="${y}" width="${width - 4}" height="${height}" rx="6" fill="${fill}" stroke="${edge}" stroke-width="${mark === "lit" ? 2 : 1}"/>` +
    `${text(x + width / 2, y + height / 2 + size * 0.36, size, c.text, said, 'text-anchor="middle" font-weight="600"')}</g>`;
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

function drawLists({ name, lists, lit }: Lists, y: number, width: number, longest: number, c: Colors): { svg: string; height: number } {
  const item = Math.min(46, Math.floor((width - 34) / Math.max(1, longest)));
  const left = Math.max(0, Math.floor((width - 34 - Math.max(4, longest) * item) / 2));
  let svg = text(left + 3, y + 11, 12, c.muted, name, 'font-weight="600"');
  lists.forEach((list, i) => {
    const top = y + 18 + i * 30;
    const isLit = lit?.list === i;
    svg += text(left + 20, top + 18, 12, isLit ? c.accent : c.muted, i, `text-anchor="end" font-weight="${isLit ? 700 : 500}"`) +
      `<path d="M${left + 28} ${top + 2}V${top + 26}" stroke="${isLit ? c.litEdge : c.edge}" stroke-width="${isLit ? 3 : 1.5}" stroke-linecap="round"/>`;
    list.forEach((value, k) => (svg += place(`l${i}:${k}`, left + 32 + k * item, top + 1, item, value, isLit && lit.item === k ? "lit" : undefined, c, 26)));
  });
  return { svg, height: 18 + lists.length * 30 + 4 };
}

/** A step as a picture that is as high at every step of the run, so nothing under it moves. */
export function picture({ steps }: Run, index: number, width: number, dark: boolean): string {
  const c = colors(dark);
  const step = steps[index]!;
  const values = steps[0]!.rows.filter(({ hasBars }) => hasBars).flatMap(({ cells }) => cells as number[]);
  const [least, most] = [Math.min(...values), Math.max(...values)];
  let y = 4;
  let svg = "";
  step.rows.forEach((row, i) => {
    const deepest = Math.max(...steps.map((each) => mostAtOne(each.rows[i]!)));
    const drawn = drawRow(row, i, y, { width, deepest, least, most }, c);
    svg += drawn.svg;
    y += drawn.height;
  });
  if (step.lists) {
    const longest = Math.max(...steps.flatMap((each) => each.lists?.lists.map((list) => list.length) ?? []));
    const drawn = drawLists(step.lists, y, width, longest, c);
    svg += drawn.svg;
    y += drawn.height;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${y}" font-family="system-ui, sans-serif">${svg}</svg>`;
}
/** The most names there are for one place. */
const mostAtOne = ({ at = {} }: Row) => Math.max(0, ...Object.values(at).map((place) => Object.values(at).filter((each) => each === place).length));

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
