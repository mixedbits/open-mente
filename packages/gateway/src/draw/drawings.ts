/**
 * Drawings made by code (LR4, D101): a lesson or a problem names one in a fenced block,
 *
 *     ```draw
 *     ten-frame 7
 *     ```
 *
 * and the app draws it. What the writer gives is a name and a few numbers, read by a strict grammar; the
 * picture is built here from those numbers alone, so nothing a model wrote is ever part of the SVG.
 * A line that doesn't read as a drawing is left out.
 */

export type Drawing =
  | { kind: "ten-frame"; count: number }
  | { kind: "number-line"; from: number; to: number; marks: number[] }
  | { kind: "fraction-bars"; fractions: { n: number; d: number }[] }
  | { kind: "hundred-chart"; marked: number[] }
  | { kind: "algebra-tiles"; squares: number; xs: number; units: number };

export interface Drawn {
  svg: string;
  /** In CSS pixels (and the points it takes on paper). */
  width: number;
  height: number;
  /** What it shows, in words. */
  alt: string;
}

/** For the writers' prompts: what can be asked for, and how. */
export const DRAWINGS_HELP =
  'The app can draw these for you, exactly, from numbers: put a fenced block with the language "draw" on lines of its own, one drawing a line, where the drawing should appear (in a section\'s body, an explore step, a worked example or a problem\'s prompt): ' +
  "`ten-frame 7` (counters in a frame of ten: two rows of five, filled along the top row first and then the bottom row, so 8 shows a full top row and three in the bottom row with two empty spaces at its end; 0 to 20, where more than 10 is one full frame and a second frame beside it) · `number-line 0 10 3 7` (from, to, then up to 10 numbers to mark, each with a dot and its number above; no jumps or arrows between them; whole numbers between -999 and 999) · `fraction-bars 3/4 2/3` (one bar a fraction, each bar the same length, cut into equal parts with the first ones shaded, one bar under the other; up to 4; denominators up to 12, and no fraction above 1) · " +
  "`hundred-chart 5 10 15` (the chart from 1 to 100, ten in a row, with those numbers coloured) · `algebra-tiles 1 3 -2` (how many x² tiles, x tiles and unit tiles: the x² tiles first, then the x tiles, then the unit tiles stacked two high; up to 4, 8 and 12; a negative count is drawn in the other colour). " +
  "A line outside these limits is not drawn at all, and a text has at most 4 drawings. What you write about a drawing must be true of it as described here (which row is full, where the empty spaces are, what is marked). When something changes (counters added, a ten made, a part shaded), show it before and after: one drawing, the sentence about the change, then the second drawing. Use one where seeing it helps (counting, place value, fractions, skip counting, combining like terms), write the text around it, and never describe a picture the app can't draw as if it were shown. Nothing else can go in a draw block.";

const INT = /^-?\d{1,3}$/;
/** A text's drawings, over all its draw blocks: more are left out (each is up to 30 KB of picture). */
export const DRAWINGS_MAX = 4;
/** The longest line that can be a drawing (a hundred chart with every number named). */
const LINE_MAX = 420;
const ints = (words: string[]): number[] | null => (words.every((w) => INT.test(w)) ? words.map(Number) : null);

/** One line of a draw block, or null when it isn't a drawing the app makes. */
export function parseDrawing(line: string): Drawing | null {
  if (line.length > LINE_MAX) return null;
  const [name, ...rest] = line.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!name || rest.length > 100) return null;
  if (name === "fraction-bars") {
    if (rest.length < 1 || rest.length > 4) return null;
    const fractions = rest.map((w) => /^(\d{1,2})\/(\d{1,2})$/.exec(w)).map((m) => (m ? { n: Number(m[1]), d: Number(m[2]) } : null));
    if (fractions.some((f) => !f || f.d < 1 || f.d > 12 || f.n > f.d)) return null;
    return { kind: "fraction-bars", fractions: fractions as { n: number; d: number }[] };
  }
  const n = ints(rest);
  if (!n) return null;
  if (name === "ten-frame") return n.length === 1 && n[0]! >= 0 && n[0]! <= 20 ? { kind: "ten-frame", count: n[0]! } : null;
  if (name === "number-line") {
    const [from, to, ...marks] = n;
    if (from === undefined || to === undefined || to <= from || marks.length > 10 || marks.some((m) => m < from || m > to)) return null;
    return { kind: "number-line", from, to, marks: [...new Set(marks)] };
  }
  if (name === "hundred-chart") return n.every((x) => x >= 1 && x <= 100) ? { kind: "hundred-chart", marked: [...new Set(n)] } : null;
  if (name === "algebra-tiles") {
    const [squares, xs, units] = n;
    if (n.length !== 3 || Math.abs(squares!) > 4 || Math.abs(xs!) > 8 || Math.abs(units!) > 12 || (!squares && !xs && !units)) return null;
    return { kind: "algebra-tiles", squares: squares!, xs: xs!, units: units! };
  }
  return null;
}

// The look (LR4b): a textbook figure on a card of its own. Each colour is written as an attribute (what paper gets:
// the PDF reader takes attributes and no style sheet), and a style block gives the screen its dark-mode colours when
// the computer is in dark mode. The reader stops at that block's first rule (a media query), so paper stays light.
const PAPER = "#ffffff";
const INK = "#1f1a12";
/** Secondary lines: a cell's edge, a chart's grid. Thinner than the ink, still plainly seen. */
const RULE = "#8f8678";
/** The frame round a ten-frame's cells. */
const TRAY = "#f3eee6";

/** A colour of the small palette: `base` fills (a counter, or a soft tint of it), `deep` draws its edges and words. */
interface Hue {
  base: string;
  deep: string;
}
const BLUE: Hue = { base: "#4a7fd6", deep: "#2c5aa8" };
const ORANGE: Hue = { base: "#ec7c34", deep: "#b85517" };
const GREEN: Hue = { base: "#3a9f63", deep: "#24774a" };
const PURPLE: Hue = { base: "#8463cc", deep: "#5f43a3" };
const RED: Hue = { base: "#d9534c", deep: "#a8312c" };
/** How strong a soft fill is: a shaded part, a coloured square, a tile. */
const SOFT = 0.2;

/** Each light colour and what it is in dark mode. */
const DARK: [string, string][] = [
  [PAPER, "#1d1a16"],
  [INK, "#eee8de"],
  [RULE, "#80786c"],
  [TRAY, "#2a2620"],
  [BLUE.base, "#77a3ec"],
  [BLUE.deep, "#a9c6f5"],
  [ORANGE.base, "#f2955a"],
  [ORANGE.deep, "#f8bb8f"],
  [GREEN.base, "#5bbf85"],
  [GREEN.deep, "#93dbb0"],
  [PURPLE.base, "#a389e3"],
  [PURPLE.deep, "#c9b7f2"],
  [RED.base, "#ec7a71"],
  [RED.deep, "#f6aca6"],
];
const FONT = "ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

const r1 = (x: number) => Math.round(x * 10) / 10;
/** A number as it is printed: a negative one with a real minus sign. */
const num = (v: number) => (v < 0 ? `−${-v}` : String(v));

function rect(x: number, y: number, w: number, h: number, look: { fill: string; stroke?: string; width?: number; rx?: number; opacity?: number }): string {
  let attrs = `x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${look.fill}"`;
  if (look.opacity !== undefined) attrs += ` fill-opacity="${look.opacity}"`;
  if (look.stroke) attrs += ` stroke="${look.stroke}" stroke-width="${look.width ?? 1.5}"`;
  if (look.rx) attrs += ` rx="${look.rx}"`;
  return `<rect ${attrs}/>`;
}
/** Words or a number, centred on x; the size, weight and colour are left to its group when not given. */
function label(x: number, y: number, text: string, look: { size?: number; weight?: number; fill?: string } = {}): string {
  let attrs = `x="${r1(x)}" y="${r1(y)}"`;
  if (look.size) attrs += ` font-size="${look.size}"`;
  if (look.weight) attrs += ` font-weight="${look.weight}"`;
  if (look.fill) attrs += ` fill="${look.fill}"`;
  return `<text ${attrs}>${text}</text>`;
}
/** Texts sharing a size and colour, centred. */
const texts = (size: number, fill: string, body: string, weight = 400) =>
  `<g font-size="${size}" fill="${fill}" text-anchor="middle"${weight === 400 ? "" : ` font-weight="${weight}"`}>${body}</g>`;
const stroked = (d: string, stroke: string, width: number) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"/>`;

/** The dark-mode colours, for the screen (a picture in an image can't see the page's). */
const DARK_STYLE = `<style>@media (prefers-color-scheme:dark){${DARK.map(([light, dark]) => `[fill="${light}"]{fill:${dark}}[stroke="${light}"]{stroke:${dark}}`).join("")}}</style>`;
function wrap(width: number, height: number, content: string, alt: string): Drawn {
  const body = rect(0, 0, width, height, { fill: PAPER, rx: 10 }) + content;
  return {
    width,
    height,
    alt,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" stroke-linecap="round" stroke-linejoin="round">${DARK_STYLE}${body}</svg>`,
  };
}

function tenFrame(count: number): Drawn {
  const cell = 38;
  const gap = 5;
  const inset = 7;
  const pad = 16;
  const frames = count > 10 ? 2 : 1;
  const frameW = 5 * cell + 4 * gap + 2 * inset;
  const frameH = 2 * cell + gap + 2 * inset;
  const between = 24;
  const width = pad * 2 + frames * frameW + (frames - 1) * between;
  const height = pad * 2 + frameH;
  let body = "";
  for (let f = 0; f < frames; f++) {
    const x0 = pad + f * (frameW + between);
    const hue = f === 0 ? ORANGE : BLUE;
    body += rect(x0, pad, frameW, frameH, { fill: TRAY, stroke: INK, width: 2, rx: 10 });
    let cells = "";
    let counters = "";
    for (let i = 0; i < 10; i++) {
      const x = x0 + inset + (i % 5) * (cell + gap);
      const y = pad + inset + Math.floor(i / 5) * (cell + gap);
      cells += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="6"/>`;
      if (f * 10 + i < count) counters += `<circle cx="${x + cell / 2}" cy="${y + cell / 2}" r="13.5"/>`;
    }
    body += `<g fill="${PAPER}" stroke="${RULE}" stroke-width="1.25">${cells}</g>`;
    if (counters) body += `<g fill="${hue.base}" stroke="${hue.deep}" stroke-width="1.5">${counters}</g>`;
  }
  return wrap(width, height, body, `A ten-frame with ${count} counter${count === 1 ? "" : "s"}${count > 10 ? ": one full frame of ten and " + (count - 10) + " more" : ""}.`);
}

/** A filled arrowhead, a little hollowed at the back, its tip at (x, y); `dir` 1 points right, -1 left. */
function arrowhead(x: number, y: number, dir: 1 | -1): string {
  const back = x - dir * 12;
  const notch = x - dir * 8.5;
  return `M${r1(x)} ${y}L${r1(back)} ${y - 6}Q${r1(notch)} ${y} ${r1(back)} ${y + 6}Z`;
}

/** The ticks of a number line, `every` apart from the first multiple of it, as one path; none where `skip` has one. */
function ticks(from: number, to: number, every: number, at: (v: number) => number, y: number, half: number, skip = 0): string {
  let d = "";
  for (let v = Math.ceil(from / every) * every; v <= to; v += every) if (!skip || v % skip !== 0) d += `M${r1(at(v))} ${y - half}v${half * 2}`;
  return d;
}

function numberLine(from: number, to: number, marks: number[]): Drawn {
  const span = to - from;
  const width = 560;
  // Numbered ticks 1, 2, 5, 10, … apart: at most about 20, and far enough apart that their numbers don't touch.
  const widest = Math.max(String(from).length, String(to).length) * 8 + 8;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => span / s <= 20 && ((width - 68) * s) / span >= widest) ?? 1000;
  const height = marks.length ? 110 : 76;
  const x0 = 40;
  const x1 = width - 40;
  const y = marks.length ? 62 : 28;
  const at = (v: number) => x0 + ((v - from) / span) * (x1 - x0);
  // Smaller ticks between the numbered ones, whole numbers apart and not crowded.
  const pxPerUnit = (x1 - x0) / span;
  const minor = [step / 10, step / 5, step / 2].find((m) => Number.isInteger(m) && m * pxPerUnit >= 10);
  let body = stroked(`M${x0 - 20} ${y}H${x1 + 20}`, INK, 2);
  body += `<path d="${arrowhead(x0 - 26, y, -1)}${arrowhead(x1 + 26, y, 1)}" fill="${INK}"/>`;
  if (minor) body += stroked(ticks(from, to, minor, at, y, 4.5, step), INK, 1.25);
  body += stroked(ticks(from, to, step, at, y, 8), INK, 1.75);
  let numbers = "";
  for (let v = Math.ceil(from / step) * step; v <= to; v += step) numbers += label(at(v), y + 28, num(v));
  body += texts(14, INK, numbers);
  const sorted = [...marks].sort((a, b) => a - b);
  // A mark's number sits above it; one too close to the mark before it sits a line higher.
  let last = -Infinity;
  let raised = false;
  let dots = "";
  let said = "";
  for (const m of sorted) {
    raised = at(m) - last < String(m).length * 9 + 6 && !raised;
    last = at(m);
    dots += `<circle cx="${r1(at(m))}" cy="${y}" r="6.5"/>`;
    said += label(at(m), y - (raised ? 35 : 17), num(m));
  }
  if (dots) body += `<g fill="${ORANGE.base}" stroke="${ORANGE.deep}" stroke-width="1.5">${dots}</g>` + texts(15, ORANGE.deep, said, 700);
  return wrap(width, height, body, `A number line from ${from} to ${to}${sorted.length ? `, with ${sorted.join(", ")} marked` : ""}.`);
}

/** A bar's shaded run from its left end: its left corners rounded, its right ones too when it fills the bar. */
function shadedRun(x: number, y: number, w: number, h: number, r: number, whole: boolean): string {
  if (whole) return `M${x + r} ${y}H${r1(x + w - r)}A${r} ${r} 0 0 1 ${r1(x + w)} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${r1(x + w - r)} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  return `M${r1(x + w)} ${y}H${x + r}A${r} ${r} 0 0 0 ${x} ${y + r}V${y + h - r}A${r} ${r} 0 0 0 ${x + r} ${y + h}H${r1(x + w)}Z`;
}

function fractionBars(fractions: { n: number; d: number }[]): Drawn {
  const width = 480;
  const pad = 18;
  const barW = 370;
  const barH = 40;
  const gap = 16;
  const r = 5;
  const height = pad * 2 + fractions.length * barH + (fractions.length - 1) * gap;
  const hues = [BLUE, ORANGE, GREEN, PURPLE];
  const labelX = pad + barW + (width - pad - barW) / 2;
  let body = "";
  fractions.forEach((f, row) => {
    const y = pad + row * (barH + gap);
    const w = barW / f.d;
    const hue = hues[row]!;
    body += rect(pad, y, barW, barH, { fill: PAPER, rx: r });
    if (f.n) body += `<path d="${shadedRun(pad, y, w * f.n, barH, r, f.n === f.d)}" fill="${hue.base}" fill-opacity="${SOFT + 0.1}"/>`;
    let dividers = "";
    for (let i = 1; i < f.d; i++) dividers += `M${r1(pad + i * w)} ${y}v${barH}`;
    if (dividers) body += stroked(dividers, INK, 1.5);
    body += rect(pad, y, barW, barH, { fill: "none", stroke: INK, width: 2, rx: r });
    // The fraction, its numerator over its denominator.
    const mid = y + barH / 2;
    body += texts(16, INK, label(labelX, mid - 4, String(f.n)) + label(labelX, mid + 16, String(f.d)), 600);
    body += stroked(`M${r1(labelX - 11)} ${mid}h22`, INK, 1.5);
  });
  return wrap(width, height, body, `Fraction bars: ${fractions.map((f) => `${f.n} of ${f.d} equal parts shaded`).join("; ")}.`);
}

function hundredChart(marked: number[]): Drawn {
  const cell = 30;
  const pad = 14;
  const side = 10 * cell;
  const size = pad * 2 + side;
  const on = new Set(marked);
  let body = rect(pad, pad, side, side, { fill: PAPER, rx: 6 });
  let squares = "";
  let numbers = "";
  let markedNumbers = "";
  for (let v = 1; v <= 100; v++) {
    const x = pad + ((v - 1) % 10) * cell;
    const y = pad + Math.floor((v - 1) / 10) * cell;
    const text = `<text x="${x + cell / 2}" y="${y + cell / 2 + 4}">${v}</text>`;
    if (on.has(v)) {
      squares += rect(x + 2.5, y + 2.5, cell - 5, cell - 5, { fill: ORANGE.base, rx: 4 });
      markedNumbers += text;
    } else numbers += text;
  }
  if (squares) body += `<g fill-opacity="${SOFT + 0.08}">${squares}</g>`;
  let grid = "";
  for (let i = 1; i < 10; i++) grid += `M${pad + i * cell} ${pad}v${side}M${pad} ${pad + i * cell}h${side}`;
  body += stroked(grid, RULE, 1);
  body += rect(pad, pad, side, side, { fill: "none", stroke: INK, width: 1.75, rx: 6 });
  body += texts(12, INK, numbers);
  if (markedNumbers) body += texts(12.5, ORANGE.deep, markedNumbers, 700);
  const sorted = [...marked].sort((a, b) => a - b);
  const said = sorted.length > 12 ? `${sorted.slice(0, 12).join(", ")} and ${sorted.length - 12} more` : sorted.join(", ");
  return wrap(size, size, body, `A hundred chart${sorted.length ? ` with ${said} coloured` : ""}.`);
}

function algebraTiles(squares: number, xs: number, units: number): Drawn {
  const big = 64;
  const small = 22;
  const gap = 8;
  const pad = 16;
  let x = pad;
  let body = "";
  let words = "";
  const hueOf = (count: number, positive: Hue) => (count < 0 ? RED : positive);
  const tile = (tx: number, ty: number, w: number, h: number, hue: Hue, text: string, size: number) => {
    body += rect(tx, ty, w, h, { fill: hue.base, opacity: SOFT, stroke: hue.deep, rx: 4 });
    words += label(tx + w / 2, ty + h / 2 + size * 0.36, text, { size, fill: hue.deep });
  };
  for (let i = 0; i < Math.abs(squares); i++) {
    tile(x, pad, big, big, hueOf(squares, BLUE), squares < 0 ? "−x²" : "x²", 15);
    x += big + gap;
  }
  if (squares && (xs || units)) x += gap;
  for (let i = 0; i < Math.abs(xs); i++) {
    tile(x, pad, small, big, hueOf(xs, GREEN), xs < 0 ? "−x" : "x", 14);
    x += small + gap;
  }
  if (xs && units) x += gap;
  // Unit tiles in columns of up to two.
  const count = Math.abs(units);
  const x0 = x;
  for (let i = 0; i < count; i++) {
    const cx = x0 + Math.floor(i / 2) * (small + gap);
    const cy = pad + big - small - (i % 2) * (small + gap);
    tile(cx, cy, small, small, hueOf(units, ORANGE), units < 0 ? "−1" : "1", 11);
  }
  if (count) x = x0 + Math.ceil(count / 2) * (small + gap);
  body += `<g text-anchor="middle" font-weight="600">${words}</g>`;
  const said = (k: number, name: string) => (k ? `${Math.abs(k)} ${k < 0 ? "negative " : ""}${name} tile${Math.abs(k) === 1 ? "" : "s"}` : null);
  return wrap(x - gap + pad, pad * 2 + big, body, `Algebra tiles: ${[said(squares, "x-squared"), said(xs, "x"), said(units, "unit")].filter(Boolean).join(", ")}.`);
}

export function drawingSvg(d: Drawing): Drawn {
  if (d.kind === "ten-frame") return tenFrame(d.count);
  if (d.kind === "number-line") return numberLine(d.from, d.to, d.marks);
  if (d.kind === "fraction-bars") return fractionBars(d.fractions);
  if (d.kind === "hundred-chart") return hundredChart(d.marked);
  return algebraTiles(d.squares, d.xs, d.units);
}

/** The drawings of a draw block's text, in order; lines that aren't drawings are left out. At most `max` (4 a text). */
export function drawingsIn(block: string, max = DRAWINGS_MAX): Drawn[] {
  const out: Drawn[] = [];
  for (const line of block.split("\n")) {
    if (out.length >= max) break;
    const d = parseDrawing(line);
    if (d) out.push(drawingSvg(d));
  }
  return out;
}
