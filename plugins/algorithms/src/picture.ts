import type { Lists, Mark, Row, Run } from "./runs.ts";

const LIGHT = { text: "#1c2333", quiet: "#667085", line: "#98a2b3", plain: "#ffffff", lit: ["#ffe9a8", "#a15c00"], done: ["#d3f3df", "#1f7a45"] } as const;
const DARK = { text: "#eef1f8", quiet: "#a3acbf", line: "#5d6880", plain: "#1b2130", lit: ["#574100", "#ffd166"], done: ["#12402a", "#6fdc9b"] } as const;
type Colors = typeof LIGHT | typeof DARK;

const text = (x: number, y: number, size: number, fill: string, said: string | number, more = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${said}</text>`;

function box(x: number, y: number, width: number, height: number, value: number | string | null, mark: Mark | undefined, c: Colors): string {
  const [fill, stroke] = mark === "lit" ? c.lit : mark === "done" ? c.done : [c.plain, c.line];
  const said = String(value ?? "");
  const size = Math.min(16, (width - 3) / (0.62 * Math.max(1, said.length)));
  return `<rect x="${x + 1}" y="${y}" width="${width - 2}" height="${height}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="${mark === "lit" ? 2.5 : 1.2}"${mark === "dim" ? ' stroke-dasharray="3 3"' : ""}/>` +
    (said && text(x + width / 2, y + height / 2 + size * 0.36, Math.round(size * 10) / 10, mark === "dim" ? c.quiet : c.text, said, `text-anchor="middle" font-weight="${mark === "dim" ? 400 : 600}"`));
}

/** Cells side by side, going on below where they don't fit; each with its place above it, and the code's names for places under it. */
function drawRow(row: Row, y: number, width: number, deepest: number, c: Colors): { svg: string; height: number } {
  const fit = Math.min(row.cells.length, Math.floor(width / 28));
  const cell = Math.min(46, Math.floor(width / fit));
  const high = 50 + deepest * 13;
  let svg = text(1, y + 12, 12, c.quiet, row.name, 'font-weight="600"');
  row.cells.forEach((value, i) => {
    const [x, top] = [(i % fit) * cell, y + 18 + Math.floor(i / fit) * high];
    svg += text(x + cell / 2, top + 10, 10, c.quiet, i, 'text-anchor="middle"') + box(x, top + 14, cell, 32, value, row.marks[i], c);
    Object.entries(row.at ?? {}).filter(([, at]) => at === i).forEach(([name], k) => {
      svg += text(x + cell / 2, top + 58 + k * 13, 12, c.lit[1], name, 'text-anchor="middle" font-weight="700"');
    });
  });
  return { svg, height: 18 + Math.ceil(row.cells.length / fit) * high + 6 };
}

function drawLists({ name, lists, lit }: Lists, y: number, width: number, longest: number, c: Colors): { svg: string; height: number } {
  const item = Math.min(46, Math.floor((width - 34) / Math.max(1, longest)));
  let svg = text(1, y + 12, 12, c.quiet, name, 'font-weight="600"');
  lists.forEach((list, i) => {
    const top = y + 18 + i * 28;
    const isLit = lit?.list === i;
    svg += text(20, top + 17, 12, isLit ? c.lit[1] : c.quiet, i, `text-anchor="end" font-weight="${isLit ? 700 : 400}"`) +
      `<path d="M27 ${top + 1}V${top + 25}" stroke="${isLit ? c.lit[1] : c.line}" stroke-width="${isLit ? 3 : 1.2}"/>`;
    list.forEach((value, k) => (svg += box(32 + k * item, top + 1, item, 24, value, isLit && lit.item === k ? "lit" : undefined, c)));
  });
  return { svg, height: 18 + lists.length * 28 + 4 };
}

/** A step as a picture that is as high at every step of the run, so nothing under it moves. */
export function picture({ steps }: Run, index: number, width: number, dark: boolean): string {
  const c = dark ? DARK : LIGHT;
  const step = steps[index]!;
  let y = 4;
  let svg = "";
  step.rows.forEach((row, i) => {
    const deepest = Math.max(...steps.map((each) => Object.keys(each.rows[i]?.at ?? {}).length));
    const drawn = drawRow(row, y, width, deepest, c);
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
