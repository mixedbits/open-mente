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
/** A hundred chart's marked square, the same in light and dark, and the white of the number on it. */
const MARKED = "#d4581c";
const ON_MARKED = "#fffefa";

/** A colour of the small palette: `base` fills (a counter, a shaded part, or a tile's soft tint), `deep` draws its edges and words. */
interface Hue {
  base: string;
  deep: string;
}
const BLUE: Hue = { base: "#4a7fd6", deep: "#2c5aa8" };
const ORANGE: Hue = { base: "#ec7c34", deep: "#b85517" };
const GREEN: Hue = { base: "#3a9f63", deep: "#24774a" };
const PURPLE: Hue = { base: "#8463cc", deep: "#5f43a3" };
const RED: Hue = { base: "#d9534c", deep: "#a8312c" };
/** How strong a tile's soft fill is. */
const SOFT = 0.2;

/** Each light colour, what it is in dark mode, and what it colours (a hue's base only fills, a rule only strokes). */
const DARK: [string, string, "fill" | "stroke" | "both"][] = [
  [PAPER, "#1d1a16", "both"],
  [INK, "#eee8de", "both"],
  [RULE, "#a39b8e", "stroke"],
  [TRAY, "#2a2620", "fill"],
  [BLUE.base, "#7fadf5", "fill"],
  [BLUE.deep, "#a9c6f5", "both"],
  [ORANGE.base, "#f89b5c", "fill"],
  [ORANGE.deep, "#f8bb8f", "both"],
  [GREEN.base, "#5bbf85", "fill"],
  [GREEN.deep, "#93dbb0", "both"],
  [PURPLE.base, "#a389e3", "fill"],
  [PURPLE.deep, "#c9b7f2", "both"],
  [RED.base, "#ec7a71", "fill"],
  [RED.deep, "#f6aca6", "both"],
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
/** Words or a number, centred on x by its group; the size and colour are the group's when not given. */
function label(x: number, y: number, text: string, look: { size?: number; fill?: string } = {}): string {
  let attrs = `x="${r1(x)}" y="${r1(y)}"`;
  if (look.size) attrs += ` font-size="${look.size}"`;
  if (look.fill) attrs += ` fill="${look.fill}"`;
  return `<text ${attrs}>${text}</text>`;
}
/** Texts sharing a size and colour, centred. */
const texts = (size: number, fill: string, body: string, weight = 400) =>
  `<g font-size="${size}" fill="${fill}" text-anchor="middle"${weight === 400 ? "" : ` font-weight="${weight}"`}>${body}</g>`;
const stroked = (d: string, stroke: string, width: number) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"/>`;

/** The dark-mode colours, for the screen (a picture in an image can't see the page's). */
function darkRule([light, dark, what]: (typeof DARK)[number]): string {
  const fill = `[fill="${light}"]{fill:${dark}}`;
  const stroke = `[stroke="${light}"]{stroke:${dark}}`;
  if (what === "fill") return fill;
  if (what === "stroke") return stroke;
  return fill + stroke;
}
const DARK_RULES = `@media (prefers-color-scheme:dark){${DARK.map(darkRule).join("")}}`;

/**
 * Larger words where the picture is shown much smaller than its size (a phone): below 80% of its width, each of these
 * font sizes is made `by` times larger, so a number line's numbers stay about 11px on a phone. (A media query in a
 * picture shown as an image asks about the picture's own shown size.)
 */
interface Grow {
  /** The rules for the sizes, made once. */
  rules: string;
}
function grow(sizes: number[], by: number): Grow {
  return { rules: sizes.map((size) => `[font-size="${size}"]{font-size:${r1(size * by)}px}`).join("") };
}
function growRules(width: number, { rules }: Grow): string {
  return rules ? `@media (max-width:${Math.round(width * 0.8)}px){${rules}}` : "";
}

/** The kinds' larger words on a phone; a ten-frame has none, and fraction bars' are large enough. */
const NO_GROW = grow([], 1);
const LINE_GROW = grow([14, 15], 1.5);
/** A number line's, with some numbers left out on a phone (`class="k"`). */
const LINE_GROW_SPARSER: Grow = { rules: LINE_GROW.rules + ".k{display:none}" };
const CHART_GROW = grow([12, 13], 1.2);
const TILES_GROW = grow([17, 14, 12], 1.3);

/** The picture: on screen with its style sheet (dark mode, a phone's larger words); for paper (`print`) without, in its light colours. */
function wrap(width: number, height: number, content: string, alt: string, grow: Grow, print: boolean): Drawn {
  const body = rect(0, 0, width, height, { fill: PAPER, rx: 10 }) + content;
  const style = print ? "" : `<style>${DARK_RULES}${growRules(width, grow)}</style>`;
  return {
    width,
    height,
    alt,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" stroke-linecap="round" stroke-linejoin="round">${style}${body}</svg>`,
  };
}

function tenFrame(count: number, print: boolean): Drawn {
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
  return wrap(width, height, body, `A ten-frame with ${count} counter${count === 1 ? "" : "s"}${count > 10 ? ": one full frame of ten and " + (count - 10) + " more" : ""}.`, NO_GROW, print);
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

/** The number lines' numbered ticks: 1, 2, 5, 10, … apart. */
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

function numberLine(from: number, to: number, marks: number[], print: boolean): Drawn {
  const span = to - from;
  const width = 560;
  const x0 = 40;
  const x1 = width - 40;
  const pxPerUnit = (x1 - x0) / span;
  // Numbered ticks at most about 20, and far enough apart that their numbers don't touch. On a phone, where the numbers
  // are larger, every other one or more is left unnumbered when they would (`class="k"`, hidden by its style sheet).
  const chars = Math.max(String(from).length, String(to).length);
  const step = STEPS.find((s) => span / s <= 20 && s * pxPerUnit >= chars * 8 + 8) ?? 1000;
  const phoneStep = [1, 2, 5, 10].map((k) => k * step).find((s) => s * pxPerUnit >= chars * 13 + 6) ?? step * 10;
  const sorted = [...marks].sort((a, b) => a - b);
  const marked = sorted.length ? markings(sorted.map((m) => x0 + (m - from) * pxPerUnit), sorted.map(num), width) : null;
  const y = marked ? marked.lineY : 28;
  const at = (v: number) => x0 + (v - from) * pxPerUnit;
  // Smaller ticks between the numbered ones, whole numbers apart and not crowded.
  const minor = [step / 10, step / 5, step / 2].find((m) => Number.isInteger(m) && m * pxPerUnit >= 10);
  let body = stroked(`M${x0 - 20} ${y}H${x1 + 20}`, INK, 2);
  body += `<path d="${arrowhead(x0 - 26, y, -1)}${arrowhead(x1 + 26, y, 1)}" fill="${INK}"/>`;
  if (minor) body += stroked(ticks(from, to, minor, at, y, 4.5, step), INK, 1.25);
  body += stroked(ticks(from, to, step, at, y, 8), INK, 1.75);
  let numbers = "";
  for (let v = Math.ceil(from / step) * step; v <= to; v += step) {
    const phoneHides = v % phoneStep !== 0;
    numbers += `<text x="${r1(at(v))}" y="${y + 28}"${phoneHides ? ' class="k"' : ""}>${num(v)}</text>`;
  }
  body += texts(14, INK, numbers);
  if (marked) body += marked.svg(y);
  const height = y + 48;
  return wrap(width, height, body, `A number line from ${from} to ${to}${sorted.length ? `, with ${sorted.join(", ")} marked` : ""}.`, phoneStep === step ? LINE_GROW : LINE_GROW_SPARSER, print);
}

/** A mark's dot. */
const DOT_R = 6.5;
/** Room at a number's sides where no other dot may be. */
const CLEAR = 11;
/** How much higher each raised level of dots sits. */
const LEVEL = 20;
/** Closer than this, two dots on the line would touch: such marks are drawn together, as a tower of raised dots. */
const DOT_ROOM = 2 * DOT_R + 2;
/** From one row of numbers above the line to the next. */
const ROW = 20;
/**
 * A mark's number as large as it is drawn (on a phone: bold, 22.5 high): the width of a character and its height
 * above the line it sits on. Numbers are kept apart at this size, so they are apart at every size.
 */
const MARK_CHAR = 14;
const MARK_HIGH = 17;
/** From a raised dot's centre to its number beside it, and from the centre down to the number's baseline. */
const BESIDE = 9.5;
const BESIDE_DROP = 6;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** Whether a mark's dot's centre is in a box. */
const holds = (b: Box, m: { x: number; level: number }) => m.x > b.left && m.x < b.right && -LEVEL * m.level > b.top && -LEVEL * m.level < b.bottom;

/** A mark as drawn: its dot (`level` 0 on the line, above it on a stem otherwise) and its number. Heights are from the line, upwards negative. */
interface Mark {
  x: number;
  level: number;
  /** Where its number is written, and how: centred above the dot, or beside it (ending left of it, starting right of it). */
  textX: number;
  textY: number;
  anchor: "middle" | "end" | "start";
  /** Its number's box, at a phone's size. */
  box: Box;
  /** Where no other dot's centre may be: none beside its number, nor nearer it than its own (it would read as that dot's number). */
  keep: Box;
}

/** A mark on the line, its number centred above its dot (`row` 1: a row higher, clear of a neighbour's number). */
function onLine(x: number, w: number, row: number): Mark {
  const textY = -17 - row * ROW;
  const box = { left: x - w / 2, right: x + w / 2, top: textY - MARK_HIGH, bottom: textY };
  // Its own dot is on the line, as far below the number's middle as this reaches above it.
  const keep = { left: box.left - CLEAR, right: box.right + CLEAR, top: 2 * textY - MARK_HIGH, bottom: 0 };
  return { x, level: 0, textX: x, textY, anchor: "middle", box, keep };
}

/** A raised mark at `level`, its number beside its dot at the dot's height, to the left or right. */
function raised(x: number, w: number, level: number, side: "end" | "start"): Mark {
  const textY = -LEVEL * level + BESIDE_DROP;
  const textX = side === "end" ? x - BESIDE : x + BESIDE;
  const left = side === "end" ? textX - w : textX;
  const box = { left, right: left + w, top: textY - MARK_HIGH, bottom: textY };
  return { x, level, textX, textY, anchor: side, box, keep: { left: left - CLEAR, right: left + w + CLEAR, top: box.top, bottom: box.bottom } };
}

/**
 * A group of close marks as a tower, its lowest dot at `base` + 1: each dot a level above the one before, its number
 * beside it on the side the lower dots are on (so no stem passes behind a number). Rising to the right with the
 * numbers on the left, or (where the left has no room) rising to the left with the numbers on the right.
 */
function tower(xs: number[], widths: number[], base: number, width: number): Mark[] {
  const leftFits = xs.every((x, i) => x - BESIDE - widths[i]! >= 4);
  if (leftFits) return xs.map((x, i) => raised(x, widths[i]!, base + 1 + i, "end"));
  const n = xs.length;
  const marks = xs.map((x, i) => raised(x, widths[i]!, base + n - i, "start"));
  // (Not reached with at most 10 marks in practice: it needs a group with no room on either side, from end to end.)
  return marks.every((m) => m.box.right <= width - 4) ? marks : xs.map((x, i) => raised(x, widths[i]!, base + 1 + i, "end"));
}


/** Whether marks clash with ones already placed: numbers over numbers, stems or near dots, or dots that touch. */
function clashes(marks: Mark[], placed: Mark[]): boolean {
  const dot = (m: Mark): Box => ({ left: m.x - DOT_R, right: m.x + DOT_R, top: -LEVEL * m.level - DOT_R, bottom: -LEVEL * m.level + DOT_R });
  const stem = (m: Mark): Box => ({ left: m.x - 1, right: m.x + 1, top: -LEVEL * m.level, bottom: 0 });
  return marks.some((a) =>
    placed.some((b) => {
      if (overlaps(a.box, b.box) || holds(a.keep, b) || holds(b.keep, a)) return true;
      if ((b.level && overlaps(a.box, stem(b))) || (a.level && overlaps(b.box, stem(a)))) return true;
      return a.level === b.level && Math.abs(a.x - b.x) < DOT_ROOM;
    }),
  );
}

/** Tries a group of marks this many times, each a level higher (a mark on its own: on the line first, its number then a row higher). */
const TRIES = 9;

/** A group of marks, from `start` to before `end`, where it first fits among `placed`; null where it doesn't. */
function placeGroup(xs: number[], words: string[], start: number, end: number, placed: Mark[], width: number): Mark[] | null {
  const group = xs.slice(start, end);
  const widths = words.slice(start, end).map((w) => w.length * MARK_CHAR);
  for (let attempt = 0; attempt < TRIES; attempt++) {
    let marks: Mark[];
    if (group.length > 1) marks = tower(group, widths, attempt, width);
    else if (attempt < 2) marks = [onLine(group[0]!, widths[0]!, attempt)];
    else marks = tower(group, widths, attempt - 2, width);
    if (!clashes(marks, placed)) return marks;
  }
  return null;
}

/**
 * Where each mark of a number line goes, at `xs` (left to right): a mark whose dot touches no other is a dot on the
 * line with its number centred above (a row higher where its neighbour's number is in the way); marks whose dots would
 * touch rise as a tower, each number beside its own dot. A group whose place is taken
 * rises a level and is tried again (a dot and its number always move together); one that finds no place joins the
 * group before it, in one tower (whose marks never clash with one another).
 */
function placeMarks(xs: number[], words: string[], width: number): Mark[] {
  const placed: { start: number; marks: Mark[] }[] = [];
  let start = 0;
  while (start < xs.length) {
    let end = start + 1;
    while (end < xs.length && xs[end]! - xs[end - 1]! < DOT_ROOM) end++;
    for (;;) {
      const marks = placeGroup(xs, words, start, end, placed.flatMap((g) => g.marks), width);
      if (marks) {
        placed.push({ start, marks });
        break;
      }
      start = placed.pop()!.start;
    }
    start = end;
  }
  return placed.flatMap((g) => g.marks);
}

/**
 * The marks of a number line at `xs`, left to right: each a dot with its number. `lineY`: how far down the line must
 * be for the dots and numbers above it to fit.
 */
function markings(xs: number[], words: string[], width: number): { lineY: number; svg: (y: number) => string } {
  const marks = placeMarks(xs, words, width);
  const top = Math.min(...marks.map((m) => Math.min(m.box.top, -LEVEL * m.level - DOT_R)));
  const lineY = Math.max(62, 6 - top);
  const svg = (y: number) => {
    let stems = "";
    let dots = "";
    let said = "";
    marks.forEach((m, i) => {
      const dotY = y - m.level * LEVEL;
      if (m.level) stems += `M${r1(m.x)} ${y}V${dotY + DOT_R}`;
      dots += `<circle cx="${r1(m.x)}" cy="${dotY}" r="${DOT_R}"/>`;
      const where = `x="${r1(m.textX)}" y="${y + m.textY}"`;
      said += m.anchor === "middle" ? `<text ${where}>${words[i]}</text>` : `<text ${where} text-anchor="${m.anchor}">${words[i]}</text>`;
    });
    const stemPath = stems ? stroked(stems, ORANGE.deep, 1.5) : "";
    return stemPath + `<g fill="${ORANGE.base}" stroke="${ORANGE.deep}" stroke-width="1.5">${dots}</g>` + texts(15, ORANGE.deep, said, 700);
  };
  return { lineY, svg };
}

/** A bar's shaded run from its left end: its left corners rounded, its right ones too when it fills the bar. */
function shadedRun(x: number, y: number, w: number, h: number, r: number, whole: boolean): string {
  if (whole) return `M${x + r} ${y}H${r1(x + w - r)}A${r} ${r} 0 0 1 ${r1(x + w)} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${r1(x + w - r)} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  return `M${r1(x + w)} ${y}H${x + r}A${r} ${r} 0 0 0 ${x} ${y + r}V${y + h - r}A${r} ${r} 0 0 0 ${x + r} ${y + h}H${r1(x + w)}Z`;
}

function fractionBars(fractions: { n: number; d: number }[], print: boolean): Drawn {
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
    // On paper one colour with ink lines between all the parts, so the shading reads in grey too.
    const hue = print ? ORANGE : hues[row]!;
    body += rect(pad, y, barW, barH, { fill: PAPER, rx: r });
    if (f.n) body += `<path d="${shadedRun(pad, y, w * f.n, barH, r, f.n === f.d)}" fill="${hue.base}"/>`;
    // Light lines between the shaded parts, ink ones from the end of the shading on.
    let shadedDividers = "";
    let dividers = "";
    for (let i = 1; i < f.d; i++) {
      const line = `M${r1(pad + i * w)} ${y}v${barH}`;
      if (i < f.n && !print) shadedDividers += line;
      else dividers += line;
    }
    if (shadedDividers) body += stroked(shadedDividers, PAPER, 1.5);
    if (dividers) body += stroked(dividers, INK, 1.5);
    body += rect(pad, y, barW, barH, { fill: "none", stroke: INK, width: 2, rx: r });
    // The fraction, its numerator over its denominator.
    const mid = y + barH / 2;
    body += texts(18, INK, label(labelX, mid - 5, String(f.n)) + label(labelX, mid + 19, String(f.d)), 600);
    body += stroked(`M${r1(labelX - 12)} ${mid}h24`, INK, 1.75);
  });
  return wrap(width, height, body, `Fraction bars: ${fractions.map((f) => `${f.n} of ${f.d} equal parts shaded`).join("; ")}.`, NO_GROW, print);
}

function hundredChart(marked: number[], print: boolean): Drawn {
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
      squares += `<rect x="${x + 2}" y="${y + 2}" width="${cell - 4}" height="${cell - 4}" rx="4"/>`;
      markedNumbers += text;
    } else numbers += text;
  }
  if (squares) body += `<g fill="${MARKED}">${squares}</g>`;
  let grid = "";
  for (let i = 1; i < 10; i++) grid += `M${pad + i * cell} ${pad}v${side}M${pad} ${pad + i * cell}h${side}`;
  body += stroked(grid, RULE, 1);
  body += rect(pad, pad, side, side, { fill: "none", stroke: INK, width: 1.75, rx: 6 });
  body += texts(12, INK, numbers);
  if (markedNumbers) body += texts(13, ON_MARKED, markedNumbers, 700);
  const sorted = [...marked].sort((a, b) => a - b);
  const said = sorted.length > 12 ? `${sorted.slice(0, 12).join(", ")} and ${sorted.length - 12} more` : sorted.join(", ");
  return wrap(size, size, body, `A hundred chart${sorted.length ? ` with ${said} coloured` : ""}.`, CHART_GROW, print);
}

function algebraTiles(squares: number, xs: number, units: number, print: boolean): Drawn {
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
    tile(x, pad, big, big, hueOf(squares, BLUE), squares < 0 ? "−x²" : "x²", 17);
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
    tile(cx, cy, small, small, hueOf(units, ORANGE), units < 0 ? "−1" : "1", 12);
  }
  if (count) x = x0 + Math.ceil(count / 2) * (small + gap);
  body += `<g text-anchor="middle" font-weight="600">${words}</g>`;
  const said = (k: number, name: string) => (k ? `${Math.abs(k)} ${k < 0 ? "negative " : ""}${name} tile${Math.abs(k) === 1 ? "" : "s"}` : null);
  return wrap(x - gap + pad, pad * 2 + big, body, `Algebra tiles: ${[said(squares, "x-squared"), said(xs, "x"), said(units, "unit")].filter(Boolean).join(", ")}.`, TILES_GROW, print);
}

/** A drawing's picture: for the screen, or (`print`) for paper, in its light colours with no style sheet. */
export function drawingSvg(d: Drawing, print = false): Drawn {
  if (d.kind === "ten-frame") return tenFrame(d.count, print);
  if (d.kind === "number-line") return numberLine(d.from, d.to, d.marks, print);
  if (d.kind === "fraction-bars") return fractionBars(d.fractions, print);
  if (d.kind === "hundred-chart") return hundredChart(d.marked, print);
  return algebraTiles(d.squares, d.xs, d.units, print);
}

/** The drawings of a draw block's text, in order; lines that aren't drawings are left out. At most `max` (4 a text). `print`: for paper. */
export function drawingsIn(block: string, max = DRAWINGS_MAX, print = false): Drawn[] {
  const out: Drawn[] = [];
  for (const line of block.split("\n")) {
    if (out.length >= max) break;
    const d = parseDrawing(line);
    if (d) out.push(drawingSvg(d, print));
  }
  return out;
}
