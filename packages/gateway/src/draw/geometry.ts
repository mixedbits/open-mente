import type { Drawn } from "./drawings.ts";

/**
 * Geometry figures made by code (GM1): a lesson, a problem or a tutor describes a figure in a fenced block, as a
 * textbook builds it, and the app draws it.
 *
 *     ```geometry
 *     title: A trapezoid
 *     A = (0, 0)
 *     B = (8, 0)
 *     C = (6, 4)
 *     D = (2, 4)
 *     polygon A B C D shaded
 *     side A B: 8 cm
 *     height D to A B: 4 cm
 *     ```
 *
 * From kindergarten shapes to graduate geometry: points given or constructed (midpoints, feet, intersections, a
 * triangle's centres, reflections, rotations, dilations), segments, rays, lines, polygons and regular polygons,
 * circles, arcs, sectors, tangents, bisectors, ellipses, parabolas and hyperbolas, axes and a grid when the
 * figure is on coordinates, the marks of a figure (lengths, heights, angles, right angles, equal and parallel
 * sides), hyperbolic lines in the Poincaré disk, solids in perspective with their hidden edges dashed, and the
 * nets of boxes and cubes. As with the other drawings (`drawings.ts`), what the writer gives is names, numbers and
 * short labels read by a strict grammar; the picture is built here, so nothing a model wrote is part of the SVG
 * but label text, which is limited to a few characters and escaped.
 */

type Pt = [number, number];
type Pt3 = [number, number, number];

/** For the writers' prompts: how a figure is asked for. */
export const GEOMETRY_HELP =
  'The app draws geometry figures for you, exactly, as a textbook would: put a fenced block with the language "geometry" on lines of its own where the figure should appear, one figure a block, like this:\n```geometry\ntitle: A trapezoid\nA = (0, 0)\nB = (8, 0)\nC = (6, 4)\nD = (2, 4)\npolygon A B C D shaded\nside A B: 8 cm\nheight D to A B: 4 cm\n```\n' +
  "Plane figures are drawn to scale from their points, one statement a line. Points are capital letters (with a digit or ' after: A1, A'): `A = (0, 0)`, or constructed: `M = midpoint A B` · `F = foot C on A B` · `P = intersection A B and C D` (of the lines) · `P = intersection A B and circle O` (add `2` for the other point) · `G = centroid A B C` (also `circumcenter`, `incenter`, `orthocenter`) · `P = on circle O at 30°` · `P = along A B at 0.25` · `A' = reflect A over B C` (or `over O`, a point) · `A' = rotate A about O by 90°` · `A' = translate A by (3, 1)` · `A' = dilate A from O by 2`; add `hidden` to use a point without showing it. " +
  "Then: `polygon A B C D` · `regular 6 centre O radius 3` (add `named A B C D E F` to name its vertices) · `segment A B` · `ray A B` · `line A B` (across the figure) · `circle O radius 3` · `circle O through A` · `circle through A B C` · `incircle A B C` · `arc O from A to B` (counterclockwise) · `sector O radius 3 from 0° to 90°` · `tangent to circle O at A` · `bisector A B C` (of the angle at B) · `perpendicular bisector A B` · `perpendicular to A B through C` · `parallel to A B through C` · `ellipse O radii 4 2` (add `rotated 30°`) · `hyperbola O radii 2 1` · `parabola vertex V a 0.5` (y = a·x² from V; a negative opens down). Add `shaded` to fill a polygon, circle or ellipse, `dashed` to any line or circle. " +
  "Marks: `side A B: 8 cm` (a length or name beside a side) · `height D to A B: 4 cm` (dashed perpendicular with its right angle) · `angle A B C: 60°` (an arc at B, the middle letter; the label can be a letter) · `right angle A B C` · `equal A B, C D` (tick marks; a second `equal` line gets two ticks) · `parallel A B, D C` (arrows) · `radius O: 3 cm` or `diameter O: 6 cm` (drawn in the circle at O; `radius O at 45°: 3 cm` turns it) · `text (2, 1): A = 12 cm²`. Add `axes` and, if wanted, `grid` for a figure on coordinates (points alone can then be plotted); without them there are none. `poincare disk` draws the unit disk; `geodesic A B` draws the hyperbolic segment between two points inside it, and `geodesic line A B` the whole hyperbolic line through them. " +
  "Solids, in perspective with hidden edges dashed, from dimensions that are numbers (an optional unit at the end) or single letters (then drawn in typical proportions): `box 5 by 3 by 2 cm` (length by width by height) · `cube 3 cm` · `cylinder radius 2 height 5 cm` · `cone radius 2 height 4 cm` · `frustum radii 3 2 height 4 cm` · `sphere radius 3 cm` · `hemisphere radius 3 cm` · `prism base 4 height 3 length 6 cm` (a triangular prism) · `pyramid base 4 height 5 cm` (square base) · `tetrahedron 3 cm` · `octahedron 3 cm` · `net cube 2 cm` · `net box 4 by 3 by 2 cm` (unfolded, with lengths). Up to 3 solids a block, side by side, beside any plane figure. " +
  "Labels are short (up to 24 characters: letters, numbers, units, °, ², ³, =, +, −, ×, /, π, √, ?). The figure is drawn to scale from your numbers, so make them agree with what you state; what you write about a figure must be true of it. A line the app can't read is left out, and nothing else can go in a geometry block.";

const LINES_MAX = 60;
/** The longest statement read: the longest the grammar needs is under 120 characters. */
const LINE_MAX = 200;
/** The longest block read. */
const BLOCK_MAX = 6000;
const POINTS_MAX = 40;
const SOLIDS_MAX = 3;
const COORD_MAX = 1000;
const LABEL_MAX = 24;

const NUM = /^-?\d{1,4}(?:\.\d{1,4})?$/;
const NAME = /^[A-Z][0-9']{0,2}$/;
const DEG = /^(-?\d{1,3}(?:\.\d{1,2})?)°?$/;

// ——— Reading ———————————————————————————————————————————————————————————————————————————————

type Style = { dashed: boolean; shaded: boolean };

type Item =
  | { kind: "polygon"; points: string[]; style: Style }
  | { kind: "segment"; a: string; b: string; style: Style }
  | { kind: "ray"; a: string; b: string; style: Style }
  /** A whole line, through two points or a point along a direction. */
  | { kind: "line"; through: Pt; dir: Pt; style: Style; about: string }
  | { kind: "circle"; centre: Pt; r: number; style: Style; about: string }
  | { kind: "arc"; centre: string; from: string; to: string; label: string }
  | { kind: "sector"; centre: string; r: number; from: number; to: number; label: string }
  | { kind: "conic"; shape: "ellipse" | "hyperbola"; centre: string; a: number; b: number; turn: number; style: Style }
  | { kind: "parabola"; vertex: string; a: number; style: Style }
  | { kind: "side"; a: string; b: string; label: string }
  | { kind: "height"; from: string; a: string; b: string; label: string }
  | { kind: "angle"; a: string; at: string; c: string; label: string }
  | { kind: "right"; a: string; at: string; c: string }
  | { kind: "marks"; mark: "equal" | "parallel"; pairs: [string, string][]; group: number }
  | { kind: "radius"; centre: string; deg: number; label: string; diameter: boolean }
  | { kind: "text"; at: Pt; label: string }
  | { kind: "geodesic"; a: string; b: string; whole: boolean; style: Style };

/** A solid's dimension: a number (drawn to scale, labelled with it and the unit) or a letter (labelled with it). */
interface Dim {
  value: number | null;
  label: string;
}

type Solid =
  | { kind: "box"; l: Dim; w: Dim; h: Dim; cube: boolean }
  | { kind: "cylinder"; r: Dim; h: Dim }
  | { kind: "cone"; r: Dim; h: Dim }
  | { kind: "frustum"; r1: Dim; r2: Dim; h: Dim }
  | { kind: "sphere"; r: Dim; half: boolean }
  | { kind: "prism"; b: Dim; h: Dim; l: Dim }
  | { kind: "pyramid"; b: Dim; h: Dim }
  | { kind: "tetrahedron" | "octahedron"; a: Dim }
  | { kind: "net"; l: Dim; w: Dim; h: Dim; cube: boolean };

export interface Figure {
  title: string;
  points: Map<string, Pt>;
  /** Points used to build others, not shown. */
  hidden: Set<string>;
  /** Points given by their coordinates (`A = (x, y)`), not built from others: the ones a learner can move (GM4). */
  given: Set<string>;
  items: Item[];
  solids: Solid[];
  axes: boolean;
  grid: boolean;
  disk: boolean;
}

/** Label text: short, and only characters a label needs. Anything else and the label is dropped. */
function cleanLabel(raw: string | undefined): string {
  const t = (raw ?? "").trim();
  if (!t || t.length > LABEL_MAX) return "";
  return /^[\p{L}\p{N} .,°′″'²³=+\-−×·/()π√≈%:?]+$/u.test(t) ? t : "";
}

function num(word: string | undefined): number | null {
  if (!word || !NUM.test(word)) return null;
  const n = Number(word);
  return Math.abs(n) <= COORD_MAX ? n : null;
}

function deg(word: string | undefined): number | null {
  const m = DEG.exec(word ?? "");
  return m ? Number(m[1]) : null;
}

/** "(x, y)" read as a point. (Split, not matched by a pattern: a pattern here can take seconds on a line of spaces.) */
function pair(textIn: string): Pt | null {
  const t = textIn.trim();
  if (!t.startsWith("(") || !t.endsWith(")")) return null;
  const parts = t.slice(1, -1).split(",");
  if (parts.length !== 2) return null;
  const [x, y] = parts.map((p) => num(p.trim()));
  return x !== null && x !== undefined && y !== null && y !== undefined ? [x, y] : null;
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.sqrt(a[0] * a[0] + a[1] * a[1]);
const unit = (a: Pt): Pt => {
  const l = len(a);
  return l ? [a[0] / l, a[1] / l] : [1, 0];
};
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const perp = (a: Pt): Pt => [-a[1], a[0]];
const rad = (d: number) => (d * Math.PI) / 180;
const rotate = (p: Pt, o: Pt, d: number): Pt => {
  const v = sub(p, o);
  const [c, s] = [Math.cos(rad(d)), Math.sin(rad(d))];
  return add(o, [v[0] * c - v[1] * s, v[0] * s + v[1] * c]);
};
const finite = (p: Pt | null): Pt | null => (p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 10 * COORD_MAX && Math.abs(p[1]) <= 10 * COORD_MAX ? p : null);

/** Where two lines (each through two points) meet; null when they are parallel. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  return add(a, mul(r, cross(sub(c, a), s) / den));
}

/** Where a line (through two points) meets a circle: the points in the line's direction, first then second. */
function meetCircle(a: Pt, b: Pt, o: Pt, r: number): Pt[] {
  const d = unit(sub(b, a));
  const f = sub(a, o);
  const p = dot(f, d);
  const disc = p * p - (dot(f, f) - r * r);
  if (disc < 0) return [];
  const s = Math.sqrt(disc);
  return [add(a, mul(d, -p - s)), add(a, mul(d, -p + s))];
}

function foot(p: Pt, a: Pt, b: Pt): Pt {
  const ab = sub(b, a);
  return add(a, mul(ab, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
}

function circumcentre(a: Pt, b: Pt, c: Pt): Pt | null {
  return meet(mid(a, b), add(mid(a, b), perp(sub(b, a))), mid(b, c), add(mid(b, c), perp(sub(c, b))));
}

function incentre(a: Pt, b: Pt, c: Pt): Pt {
  const [la, lb, lc] = [len(sub(b, c)), len(sub(c, a)), len(sub(a, b))];
  const s = la + lb + lc || 1;
  return [(la * a[0] + lb * b[0] + lc * c[0]) / s, (la * a[1] + lb * b[1] + lc * c[1]) / s];
}

/** The figure being read: its points and circles by name, to build on. */
interface Reading {
  fig: Figure;
  circles: Map<string, number>;
  groups: { equal: number; parallel: number };
  /** Given points a learner has moved (GM4): read at their new places instead of where the block puts them. */
  moves: Map<string, Pt>;
}

/** A constructed point's definition, worked out; null when it can't be (a name not given yet, lines that don't meet). */
function construct(def: string, r: Reading): Pt | null {
  const P = (n: string | undefined) => (n && NAME.test(n) ? (r.fig.points.get(n) ?? null) : null);
  const given = pair(def);
  if (given) return given;
  const w = def.split(/\s+/);
  const key = w[0]!.toLowerCase();
  if (key === "midpoint" && w.length === 3) {
    const [a, b] = [P(w[1]), P(w[2])];
    return a && b ? mid(a, b) : null;
  }
  if (key === "foot" && w.length === 5 && w[2] === "on") {
    const [p, a, b] = [P(w[1]), P(w[3]), P(w[4])];
    return p && a && b ? foot(p, a, b) : null;
  }
  if (key === "intersection" && w[3] === "and") {
    const [a, b] = [P(w[1]), P(w[2])];
    if (!a || !b) return null;
    if (w[4] === "circle" && (w.length === 6 || w.length === 7)) {
      const o = P(w[5]);
      const radius = w[5] ? r.circles.get(w[5]) : undefined;
      if (!o || radius === undefined) return null;
      return meetCircle(a, b, o, radius)[w[6] === "2" ? 1 : 0] ?? null;
    }
    const [c, d] = [P(w[4]), P(w[5])];
    return w.length === 6 && c && d ? meet(a, b, c, d) : null;
  }
  if (["centroid", "circumcenter", "circumcentre", "incenter", "incentre", "orthocenter", "orthocentre"].includes(key) && w.length === 4) {
    const [a, b, c] = [P(w[1]), P(w[2]), P(w[3])];
    if (!a || !b || !c) return null;
    if (key === "centroid") return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
    if (key.startsWith("circum")) return circumcentre(a, b, c);
    if (key.startsWith("in")) return incentre(a, b, c);
    return meet(a, foot(a, b, c), b, foot(b, a, c));
  }
  if (key === "on" && w[1] === "circle" && w.length === 5 && w[3] === "at") {
    const o = P(w[2]);
    const radius = w[2] ? r.circles.get(w[2]) : undefined;
    const d = deg(w[4]);
    return o && radius !== undefined && d !== null ? add(o, [radius * Math.cos(rad(d)), radius * Math.sin(rad(d))]) : null;
  }
  if (key === "along" && w.length === 5 && w[3] === "at") {
    const [a, b] = [P(w[1]), P(w[2])];
    const t = num(w[4]);
    return a && b && t !== null ? add(a, mul(sub(b, a), t)) : null;
  }
  if (key === "reflect" && w[2] === "over") {
    const p = P(w[1]);
    if (!p) return null;
    if (w.length === 4) {
      const o = P(w[3]);
      return o ? sub(mul(o, 2), p) : null;
    }
    const [a, b] = [P(w[3]), P(w[4])];
    return w.length === 5 && a && b ? sub(mul(foot(p, a, b), 2), p) : null;
  }
  if (key === "rotate" && w.length === 6 && w[2] === "about" && w[4] === "by") {
    const [p, o] = [P(w[1]), P(w[3])];
    const d = deg(w[5]);
    return p && o && d !== null ? rotate(p, o, d) : null;
  }
  if (key === "translate" && w[2] === "by") {
    const p = P(w[1]);
    const by = pair(w.slice(3).join(" "));
    return p && by ? add(p, by) : null;
  }
  if (key === "dilate" && w.length === 6 && w[2] === "from" && w[4] === "by") {
    const [p, o] = [P(w[1]), P(w[3])];
    const k = num(w[5]);
    return p && o && k !== null ? add(o, mul(sub(p, o), k)) : null;
  }
  return null;
}

/** A solid's dimension: a positive number, or one letter (with a digit or prime after it). */
function dim(word: string | undefined, unitWord: string): Dim | null {
  if (!word) return null;
  const n = num(word);
  if (n !== null) return n > 0 ? { value: n, label: unitWord ? `${word} ${unitWord}` : word } : null;
  return /^\p{L}[0-9']?$/u.test(word) ? { value: null, label: word } : null;
}

const SOLID_WORDS = new Set(["by", "x", "×", "radius", "radii", "height", "base", "length"]);

function parseSolid(line: string): Solid | null {
  const m = /^(net\s+(?:cube|box|cuboid)|box|cuboid|cube|cylinder|cone|frustum|sphere|hemisphere|prism|pyramid|tetrahedron|octahedron)\s+(.+)$/i.exec(line);
  if (!m) return null;
  const kind = m[1]!.toLowerCase().replace(/\s+/g, " ");
  const words = m[2]!.split(/\s+/).filter(Boolean);
  // A unit is a word at the end, after a number (after a keyword, a letter is a dimension: "height h").
  const last = words.at(-1) ?? "";
  const unitWord = words.length > 1 && /^[a-zµ]{1,5}$/i.test(last) && !SOLID_WORDS.has(last.toLowerCase()) && num(words.at(-2)) !== null ? (words.pop() ?? "") : "";
  const named = (key: string, offset = 1) => {
    const i = words.findIndex((x) => x.toLowerCase() === key);
    return i >= 0 ? dim(words[i + offset], unitWord) : null;
  };
  const three = () => {
    const parts = words.join(" ").split(/\s+(?:by|x|×)\s+/i);
    return parts.length === 3 ? parts.map((p) => dim(p.trim(), unitWord)) : [];
  };
  if (kind === "box" || kind === "cuboid" || kind === "net box" || kind === "net cuboid") {
    const [l, w, h] = three();
    if (!l || !w || !h) return null;
    return kind.startsWith("net") ? { kind: "net", l, w, h, cube: false } : { kind: "box", l, w, h, cube: false };
  }
  if (kind === "cube" || kind === "net cube" || kind === "tetrahedron" || kind === "octahedron") {
    const a = words.length === 1 ? dim(words[0], unitWord) : null;
    if (!a) return null;
    if (kind === "cube") return { kind: "box", l: a, w: a, h: a, cube: true };
    if (kind === "net cube") return { kind: "net", l: a, w: a, h: a, cube: true };
    return { kind, a };
  }
  if (kind === "sphere" || kind === "hemisphere") {
    const r = named("radius");
    return r ? { kind: "sphere", r, half: kind === "hemisphere" } : null;
  }
  if (kind === "cylinder" || kind === "cone") {
    const [r, h] = [named("radius"), named("height")];
    return r && h ? { kind, r, h } : null;
  }
  if (kind === "frustum") {
    const [r1, r2, h] = [named("radii"), named("radii", 2), named("height")];
    return r1 && r2 && h ? { kind: "frustum", r1, r2, h } : null;
  }
  if (kind === "prism") {
    const [b, h, l] = [named("base"), named("height"), named("length")];
    return b && h && l ? { kind: "prism", b, h, l } : null;
  }
  const [b, h] = [named("base"), named("height")];
  return b && h ? { kind: "pyramid", b, h } : null;
}

/** The style words at the end of a statement, taken off it. */
function styleOf(words: string[]): Style {
  const style: Style = { dashed: false, shaded: false };
  while (words.length) {
    const w = words.at(-1)!.toLowerCase();
    if (w === "dashed") style.dashed = true;
    else if (w === "shaded") style.shaded = true;
    else break;
    words.pop();
  }
  return style;
}

/** "A B, C D" as pairs of named points. */
function pairsOf(textIn: string): [string, string][] | null {
  const pairs = textIn.split(",").map((p) => p.trim().split(/\s+/));
  if (pairs.length < 2 || pairs.length > 6 || pairs.some((p) => p.length !== 2 || !p.every((n) => NAME.test(n)))) return null;
  return pairs as [string, string][];
}

/** One line of a figure, read into it; a line that doesn't read is left out. */
function readLine(raw: string, r: Reading): void {
  const fig = r.fig;
  const lineText = raw.trim();
  if (!lineText || lineText.length > LINE_MAX) return;
  const title = /^title:\s*(.+)$/i.exec(lineText);
  if (title) {
    fig.title = cleanTitle(title[1]!);
    return;
  }
  const lower = lineText.toLowerCase();
  if (lower === "axes" || lower === "grid" || lower === "axes and grid" || lower === "grid and axes") {
    if (lower.includes("axes")) fig.axes = true;
    if (lower.includes("grid")) fig.grid = true;
    return;
  }
  if (lower === "poincare disk" || lower === "poincaré disk") {
    fig.disk = true;
    return;
  }
  // A point: given, or built from others.
  const named = /^([A-Z][0-9']{0,2})\s*=\s*(.+?)(\s+hidden)?$/.exec(lineText);
  if (named) {
    // (Read once: a point given by coordinates is most of a figure's lines.)
    const coordinates = pair(named[2]!);
    const given = coordinates !== null;
    const moved = given ? r.moves.get(named[1]!) : undefined;
    const p = moved ?? finite(coordinates ?? construct(named[2]!, r));
    if (p && (fig.points.size < POINTS_MAX || fig.points.has(named[1]!))) {
      fig.points.set(named[1]!, p);
      if (named[3]) fig.hidden.add(named[1]!);
      else fig.hidden.delete(named[1]!);
      if (given) fig.given.add(named[1]!);
      else fig.given.delete(named[1]!);
    }
    return;
  }
  const solid = parseSolid(lineText);
  if (solid) {
    if (fig.solids.length < SOLIDS_MAX) fig.solids.push(solid);
    return;
  }
  // What comes after the first ":" is the label.
  const colon = lineText.indexOf(":");
  const head = (colon >= 0 ? lineText.slice(0, colon) : lineText).trim();
  const label = colon >= 0 ? cleanLabel(lineText.slice(colon + 1)) : "";
  const words = head.split(/\s+/);
  const style = styleOf(words);
  const key = words[0]!.toLowerCase();
  const P = (n: string | undefined) => (n && NAME.test(n) ? (fig.points.get(n) ?? null) : null);
  const allNamed = (ws: string[]) => ws.length > 0 && ws.every((x) => fig.points.has(x));
  const circleAt = (name: string, radius: number, about: string) => {
    const c = P(name);
    if (!c || !(radius > 0)) return;
    r.circles.set(name, radius);
    fig.items.push({ kind: "circle", centre: c, r: radius, style, about });
  };

  if (key === "polygon") {
    const pts = words.slice(1);
    if (pts.length >= 3 && pts.length <= 12 && allNamed(pts)) fig.items.push({ kind: "polygon", points: pts, style });
  } else if (key === "regular" && words[2] === "centre" || key === "regular" && words[2] === "center") {
    // regular 6 centre O radius 3 [named A B C D E F]
    const n = num(words[1]);
    const o = P(words[3]);
    const radius = num(words[5]);
    if (n === null || !Number.isInteger(n) || n < 3 || n > 12 || !o || words[4] !== "radius" || radius === null || radius <= 0) return;
    const names = words[6] === "named" ? words.slice(7) : [];
    if (names.length && (names.length !== n || !names.every((x) => NAME.test(x)))) return;
    const vertices: string[] = [];
    for (let i = 0; i < n; i++) {
      // A side at the bottom: the first vertex below and to the left of the centre.
      const a = -90 - 180 / n + (360 * i) / n;
      const name = names[i] ?? `_${fig.items.length}_${i}`;
      fig.points.set(name, add(o, [radius * Math.cos(rad(a)), radius * Math.sin(rad(a))]));
      if (!names.length) fig.hidden.add(name);
      vertices.push(name);
    }
    fig.items.push({ kind: "polygon", points: vertices, style });
  } else if ((key === "segment" || key === "chord" || key === "ray") && words.length === 3 && allNamed(words.slice(1))) {
    fig.items.push({ kind: key === "ray" ? "ray" : "segment", a: words[1]!, b: words[2]!, style });
  } else if (key === "line" && words.length === 3) {
    const [a, b] = [P(words[1]), P(words[2])];
    if (a && b && len(sub(b, a)) > 0) fig.items.push({ kind: "line", through: a, dir: sub(b, a), style, about: `the line ${words[1]}${words[2]}` });
  } else if (key === "circle") {
    // circle O radius 3 · circle O through A · circle through A B C
    if (words[2] === "radius" && words.length === 4) circleAt(words[1]!, num(words[3]) ?? 0, `a circle centred at ${words[1]}`);
    else if (words[2] === "through" && words.length === 4) {
      const [o, a] = [P(words[1]), P(words[3])];
      if (o && a) circleAt(words[1]!, len(sub(a, o)), `a circle centred at ${words[1]} through ${words[3]}`);
    } else if (words[1] === "through" && words.length === 5) {
      const [a, b, c] = [P(words[2]), P(words[3]), P(words[4])];
      const o = a && b && c ? circumcentre(a, b, c) : null;
      if (o && a) fig.items.push({ kind: "circle", centre: o, r: len(sub(a, o)), style, about: `the circle through ${words[2]}, ${words[3]} and ${words[4]}` });
    }
  } else if ((key === "incircle" || key === "circumcircle") && words.length === 4) {
    const [a, b, c] = [P(words[1]), P(words[2]), P(words[3])];
    if (!a || !b || !c) return;
    if (key === "incircle") {
      const i = incentre(a, b, c);
      fig.items.push({ kind: "circle", centre: i, r: len(sub(foot(i, a, b), i)), style, about: `the incircle of ${words.slice(1).join("")}` });
    } else {
      const o = circumcentre(a, b, c);
      if (o) fig.items.push({ kind: "circle", centre: o, r: len(sub(a, o)), style, about: `the circumcircle of ${words.slice(1).join("")}` });
    }
  } else if (key === "arc" && words.length === 6 && words[2] === "from" && words[4] === "to" && allNamed([words[1]!, words[3]!, words[5]!])) {
    fig.items.push({ kind: "arc", centre: words[1]!, from: words[3]!, to: words[5]!, label });
  } else if (key === "sector" && words.length === 8 && words[2] === "radius" && words[4] === "from" && words[6] === "to" && P(words[1])) {
    const [radius, from, to] = [num(words[3]), deg(words[5]), deg(words[7])];
    if (radius !== null && radius > 0 && from !== null && to !== null) fig.items.push({ kind: "sector", centre: words[1]!, r: radius, from, to, label });
  } else if (key === "tangent" && words.length === 6 && words[1] === "to" && words[2] === "circle" && words[4] === "at") {
    const [o, a] = [P(words[3]), P(words[5])];
    if (o && a && len(sub(a, o)) > 0) fig.items.push({ kind: "line", through: a, dir: perp(sub(a, o)), style, about: `the tangent at ${words[5]}` });
  } else if (key === "bisector" && words.length === 4) {
    const [a, o, c] = [P(words[1]), P(words[2]), P(words[3])];
    if (a && o && c) {
      const sum = add(unit(sub(a, o)), unit(sub(c, o)));
      // A straight angle's arms cancel: its bisector is perpendicular to them.
      const d = len(sum) > 1e-9 ? unit(sum) : unit(perp(sub(a, o)));
      const arm = Math.min(len(sub(a, o)), len(sub(c, o)));
      const name = `_bis${fig.items.length}`;
      fig.points.set(name, add(o, mul(d, arm || 1)));
      fig.hidden.add(name);
      fig.items.push({ kind: "ray", a: words[2]!, b: name, style });
    }
  } else if (key === "perpendicular" && words[1] === "bisector" && words.length === 4) {
    const [a, b] = [P(words[2]), P(words[3])];
    if (a && b && len(sub(b, a)) > 0) fig.items.push({ kind: "line", through: mid(a, b), dir: perp(sub(b, a)), style, about: `the perpendicular bisector of ${words[2]}${words[3]}` });
  } else if ((key === "perpendicular" || key === "parallel") && words.length === 6 && words[1] === "to" && words[4] === "through") {
    const [a, b, c] = [P(words[2]), P(words[3]), P(words[5])];
    if (a && b && c && len(sub(b, a)) > 0) fig.items.push({ kind: "line", through: c, dir: key === "perpendicular" ? perp(sub(b, a)) : sub(b, a), style, about: `the ${key} to ${words[2]}${words[3]} through ${words[5]}` });
  } else if ((key === "ellipse" || key === "hyperbola") && words[2] === "radii" && P(words[1])) {
    const [a, b] = [num(words[3]), num(words[4])];
    const turn = words[5] === "rotated" ? deg(words[6]) : 0;
    if (a !== null && b !== null && a > 0 && b > 0 && turn !== null && (words.length === 5 || words.length === 7)) fig.items.push({ kind: "conic", shape: key, centre: words[1]!, a, b, turn, style });
  } else if (key === "parabola" && words.length === 5 && words[1] === "vertex" && words[3] === "a" && P(words[2])) {
    const a = num(words[4]);
    if (a !== null && a !== 0) fig.items.push({ kind: "parabola", vertex: words[2]!, a, style });
  } else if (key === "geodesic" && (words.length === 3 || (words.length === 4 && words[1] === "line"))) {
    const pts = words.slice(-2);
    if (!allNamed(pts) || !pts.every((n) => len(fig.points.get(n)!) < 1)) return;
    fig.disk = true;
    fig.items.push({ kind: "geodesic", a: pts[0]!, b: pts[1]!, whole: words.length === 4, style });
  } else if (key === "side" && words.length === 3 && allNamed(words.slice(1)) && label) {
    fig.items.push({ kind: "side", a: words[1]!, b: words[2]!, label });
  } else if (key === "height" && words.length === 5 && words[2] === "to" && allNamed([words[1]!, words[3]!, words[4]!])) {
    fig.items.push({ kind: "height", from: words[1]!, a: words[3]!, b: words[4]!, label });
  } else if (key === "angle" && words.length === 4 && allNamed(words.slice(1))) {
    fig.items.push({ kind: "angle", a: words[1]!, at: words[2]!, c: words[3]!, label });
  } else if (key === "right" && words[1] === "angle" && words.length === 5 && allNamed(words.slice(2))) {
    fig.items.push({ kind: "right", a: words[2]!, at: words[3]!, c: words[4]! });
  } else if (key === "equal" || key === "parallel") {
    const pairs = pairsOf(head.slice(key.length));
    if (pairs && pairs.every((p) => allNamed(p)) && r.groups[key] < 3) fig.items.push({ kind: "marks", mark: key, pairs, group: ++r.groups[key] });
  } else if ((key === "radius" || key === "diameter") && r.circles.has(words[1] ?? "")) {
    const at = words[2] === "at" ? deg(words[3]) : 0;
    if (at !== null && (words.length === 2 || words.length === 4)) fig.items.push({ kind: "radius", centre: words[1]!, deg: at, label, diameter: key === "diameter" });
  } else if (key === "text") {
    const at = pair(head.slice(4));
    if (at && label) fig.items.push({ kind: "text", at, label });
  }
}

function cleanTitle(raw: string): string {
  const t = raw.trim().slice(0, 80);
  return /^[\p{L}\p{N} .,°′″'²³=+\-−×·/()π√≈%:?!–—]+$/u.test(t) ? t : "";
}

/** Whether there is a plane figure to draw: something drawn, the disk, or points on axes or a grid. */
function hasPlane(fig: Figure): boolean {
  const pointsShown = [...fig.points.keys()].some((n) => !fig.hidden.has(n) && !n.startsWith("_"));
  return fig.items.length > 0 || fig.disk || ((fig.axes || fig.grid) && pointsShown);
}

/** A geometry block read into a figure, or null when there is nothing in it to draw. `moves`: given points a learner has moved (GM4). */
export function parseGeometry(block: string, moves: Map<string, Pt> = new Map()): Figure | null {
  const fig: Figure = { title: "", points: new Map(), hidden: new Set(), given: new Set(), items: [], solids: [], axes: false, grid: false, disk: false };
  const reading: Reading = { fig, circles: new Map(), groups: { equal: 0, parallel: 0 }, moves };
  const lines = block.slice(0, BLOCK_MAX).split("\n");
  // A block cut short ends in a partial line, which could read as a different statement ("radius 30" as "radius 3").
  if (block.length > BLOCK_MAX) lines.pop();
  for (const l of lines.slice(0, LINES_MAX)) readLine(l, reading);
  if (!hasPlane(fig) && !fig.solids.length) return null;
  return fig;
}

// ——— Checking (GM3) ————————————————————————————————————————————————————————————————————————

/** How far drawn lengths may be from the labels' proportions, equal marks from equal, and angles from their labels. */
const LENGTH_TOLERANCE = 0.15;
const EQUAL_TOLERANCE = 0.03;
const RIGHT_ANGLE_TOLERANCE = 2;
const ANGLE_TOLERANCE = 3;
const PARALLEL_TOLERANCE = 2;
/** Enough for a writer to fix a figure: one wrong label can disagree with every other one. */
const DISAGREEMENTS_MAX = 8;

/** A length the figure labels with a number: what it is, how long it is drawn, and what it is labelled. */
interface LabelledLength {
  name: string;
  drawn: number;
  value: number;
  unit: string;
  label: string;
}

/**
 * A label that is a measurement: a number with a unit ("8 cm"), or a number named first ("AB = 8", "r = 3 cm"). A bare
 * number is a name ("side 1"), and a number times one letter is an expression ("2a", "3x"): neither is compared.
 */
function measurement(label: string): { value: number; unit: string } | null {
  const m = /^(\p{L}{1,3}\d?\s*=\s*)?(\d{1,6}(?:\.\d{1,4})?)\s*(\p{L}{0,5})$/u.exec(label.trim());
  if (!m) return null;
  const named = m[1] !== undefined;
  const value = Number(m[2]);
  const unit = m[3]!.toLowerCase();
  if (!(value > 0)) return null;
  if (!unit && !named) return null;
  // One letter is a unit only for metres.
  if (unit.length === 1 && unit !== "m") return null;
  return { value, unit };
}

/** A label that is an angle in degrees ("60°", "x = 60°"). */
function degreesOf(label: string): number | null {
  const m = /^(?:\p{L}{1,3}\d?\s*=\s*)?(\d{1,3}(?:\.\d{1,2})?)\s*°$/u.exec(label.trim());
  return m ? Number(m[1]) : null;
}

/** The angle at `o` between the arms to `a` and `c`, in degrees (0 to 180); null when an arm has no length. */
function angleAt(a: Pt, o: Pt, c: Pt): number | null {
  const [u, v] = [sub(a, o), sub(c, o)];
  if (len(u) < 1e-9 || len(v) < 1e-9) return null;
  const cos = dot(u, v) / (len(u) * len(v));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** The circle a radius or diameter mark is drawn in: the last one centred at its point, as it is drawn. */
function circleOf(fig: Figure, centre: string): Extract<Item, { kind: "circle" }> | undefined {
  const at = fig.points.get(centre);
  return [...fig.items].reverse().find((x): x is Extract<Item, { kind: "circle" }> => x.kind === "circle" && x.centre === at);
}

const times = (x: number) => `${Number(x.toFixed(2))}×`;
const degrees = (x: number) => `${Math.round(x)}°`;

/** The figure's lengths labelled with numbers: sides, heights, radii and diameters. */
function labelledLengths(fig: Figure): LabelledLength[] {
  const P = (n: string) => fig.points.get(n)!;
  const out: LabelledLength[] = [];
  const keep = (name: string, drawn: number, label: string) => {
    const m = measurement(label);
    if (m && drawn > 1e-9) out.push({ name, drawn, value: m.value, unit: m.unit, label });
  };
  for (const it of fig.items) {
    if (it.kind === "side") keep(`side ${it.a}${it.b}`, len(sub(P(it.b), P(it.a))), it.label);
    if (it.kind === "height") {
      const d = P(it.from);
      keep(`the height from ${it.from} to ${it.a}${it.b}`, len(sub(d, foot(d, P(it.a), P(it.b)))), it.label);
    }
    if (it.kind === "radius") {
      const circle = circleOf(fig, it.centre);
      if (!circle) continue;
      if (it.diameter) keep(`the diameter of the circle at ${it.centre}`, 2 * circle.r, it.label);
      else keep(`the radius of the circle at ${it.centre}`, circle.r, it.label);
    }
  }
  return out;
}

/** Labelled lengths in the same unit, compared two by two: drawn in the proportions of their labels. */
function lengthDisagreements(fig: Figure): string[] {
  const lengths = labelledLengths(fig);
  const found: string[] = [];
  for (let i = 0; i < lengths.length; i++) {
    for (let j = i + 1; j < lengths.length; j++) {
      if (lengths[i]!.unit !== lengths[j]!.unit) continue;
      // The longer label first: "drawn 1× as long as …, labelled 4 cm" reads more plainly than "0.5×".
      const [a, b] = lengths[i]!.value >= lengths[j]!.value ? [lengths[i]!, lengths[j]!] : [lengths[j]!, lengths[i]!];
      const labelled = a.value / b.value;
      const drawn = a.drawn / b.drawn;
      const off = drawn / labelled;
      if (off <= 1 + LENGTH_TOLERANCE && off >= 1 / (1 + LENGTH_TOLERANCE)) continue;
      found.push(`${a.name} is labelled ${a.label} and drawn ${times(drawn)} as long as ${b.name}, labelled ${b.label} (it should be ${times(labelled)})`);
    }
  }
  return found;
}

function angleDisagreements(fig: Figure): string[] {
  const P = (n: string) => fig.points.get(n)!;
  const found: string[] = [];
  for (const it of fig.items) {
    if (it.kind !== "angle" && it.kind !== "right") continue;
    const measured = angleAt(P(it.a), P(it.at), P(it.c));
    if (measured === null) continue;
    const name = `${it.a}${it.at}${it.c}`;
    if (it.kind === "right") {
      if (Math.abs(measured - 90) > RIGHT_ANGLE_TOLERANCE) found.push(`the right angle ${name} is drawn ${degrees(measured)}`);
      continue;
    }
    const labelled = degreesOf(it.label);
    if (labelled === null) continue;
    // The arc is drawn on the inner side; a label for the reflex angle on the other side says the same angle.
    const inner = Math.abs(measured - labelled) <= ANGLE_TOLERANCE;
    const reflex = Math.abs(360 - measured - labelled) <= ANGLE_TOLERANCE;
    if (!inner && !reflex) found.push(`angle ${name} is labelled ${it.label} and drawn ${degrees(measured)}`);
  }
  return found;
}

/** Sides marked equal are drawn equal; sides marked parallel are drawn parallel. */
function markDisagreements(fig: Figure): string[] {
  const P = (n: string) => fig.points.get(n)!;
  const found: string[] = [];
  for (const it of fig.items) {
    if (it.kind !== "marks") continue;
    const sides = it.pairs.map(([a, b]) => ({ name: `${a}${b}`, v: sub(P(b), P(a)) })).filter((s) => len(s.v) > 1e-9);
    if (sides.length < 2) continue;
    if (it.mark === "equal") {
      const sorted = [...sides].sort((x, y) => len(x.v) - len(y.v));
      const [shortest, longest] = [sorted[0]!, sorted.at(-1)!];
      const ratio = len(longest.v) / len(shortest.v);
      if (ratio > 1 + EQUAL_TOLERANCE) found.push(`${sides.map((s) => s.name).join(", ")} are marked equal, but ${longest.name} is drawn ${times(ratio)} as long as ${shortest.name}`);
      continue;
    }
    const first = sides[0]!;
    for (const other of sides.slice(1)) {
      const cos = Math.abs(dot(first.v, other.v)) / (len(first.v) * len(other.v));
      const between = (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
      if (between > PARALLEL_TOLERANCE) found.push(`${first.name} and ${other.name} are marked parallel, but are drawn ${degrees(between)} apart`);
    }
  }
  return found;
}

/**
 * Where a figure's drawing disagrees with what it states (GM3), in plain words: lengths labelled with numbers not drawn
 * in their proportions, a right angle that isn't one, an angle not drawn as labelled, equal marks on sides that aren't,
 * parallel marks on sides that aren't. Labels that aren't measurements ("x", "2a", "?", a bare "1") say nothing to check. A solid's
 * dimensions are drawn from its own numbers, so it always agrees with them.
 */
export function figureDisagreements(fig: Figure): string[] {
  return [...lengthDisagreements(fig), ...angleDisagreements(fig), ...markDisagreements(fig)].slice(0, DISAGREEMENTS_MAX);
}

// ——— Drawing ———————————————————————————————————————————————————————————————————————————————

/**
 * The look, shared with the app's other drawings: the theme's ink and surface, six hues (blue, orange, green, purple,
 * red, teal) with fills of the same hue, lines of even widths with round ends, points as small dots with a ring,
 * labels with a halo. The colours are classes of a small style sheet, so a figure on a dark page gets the dark look:
 * a picture in an <img> can't read the page's CSS variables, but the browser may tell it the colour scheme (one that
 * doesn't shows the light look). On paper (`print`) the light look, in plain colours a PDF reads, and labels on a
 * box (a PDF ignores `paint-order`, and a halo drawn as a second text would put each label twice in the PDF's text).
 */
const LIGHT = {
  surface: "#fff",
  ink: "#1f1a12",
  muted: "#6d6558",
  faint: "#efe9df",
  disk: "#f6f3ee",
  blue: "#2f6ccf",
  orange: "#cf6519",
  orangeText: "#a9520f",
  green: "#2c8545",
  purple: "#8448bd",
  red: "#c93c3c",
  teal: "#12808a",
};
type Palette = typeof LIGHT;
const DARK: Palette = {
  surface: "#1b1814",
  ink: "#f1ece4",
  muted: "#a39b8e",
  faint: "#27231d",
  disk: "#24201a",
  blue: "#78a8f5",
  orange: "#f0a062",
  orangeText: "#f0a062",
  green: "#6cc285",
  purple: "#b993f0",
  red: "#f08484",
  teal: "#5bc3ca",
};
type Role = keyof Palette;

const UI_FONT = "system-ui,sans-serif";
/** Points are named in italic serif letters, as in a textbook. (On paper, the worksheet's own serif.) */
const MATH_FONT = "'Times New Roman',serif";

/** The kinds of text, by class: its size, and how wide a letter of it is, for its place and its box. */
const TEXT = {
  /** A point's name. */
  n: { size: 17, em: 0.62 },
  /** A length, a side's name, a solid's dimension, a text. */
  l: { size: 13, em: 0.56 },
  /** An angle's measure. */
  la: { size: 13, em: 0.56 },
  /** A radius's or diameter's label. */
  lr: { size: 13, em: 0.56 },
  /** An arc's label. */
  lp: { size: 13, em: 0.56 },
  /** A number on an axis, and its name. */
  ax: { size: 13, em: 0.56 },
  /** The title. */
  tt: { size: 15, em: 0.56 },
};
type TextKind = keyof typeof TEXT;

/** The rules of the style sheet, each colour given by `colour` (a CSS variable on screen, the light colour on paper). */
function rules(colour: (r: Role) => string): string {
  return (
    `.s,.c,.t,.a,.r,.pa,.h{fill:none;stroke-linecap:round;stroke-linejoin:round}` +
    `.bg{fill:${colour("surface")}}` +
    `.s{stroke:${colour("ink")};stroke-width:2}` +
    `.c{stroke:${colour("muted")};stroke-width:1.25;stroke-dasharray:5 4}` +
    `.k{stroke-dasharray:5 4}` +
    `.t{stroke:${colour("ink")};stroke-width:1.5}` +
    `.g{stroke:${colour("faint")};stroke-width:1}` +
    `.x{stroke:${colour("muted")};stroke-width:1.25}` +
    `.xh{fill:${colour("muted")}}` +
    `.ah{fill:${colour("ink")}}` +
    `.f{fill:${colour("blue")};fill-opacity:.13}` +
    `.fg{fill:${colour("green")};fill-opacity:.16;stroke:${colour("green")}}` +
    `.dk{fill:${colour("disk")}}` +
    `.a{stroke:${colour("orange")};stroke-width:1.5}` +
    `.af{fill:${colour("orange")};fill-opacity:.2}` +
    `.r{stroke:${colour("teal")};stroke-width:1.75}` +
    `.pa{stroke:${colour("purple")};stroke-width:2}` +
    `.h{stroke:${colour("red")};stroke-width:1.75}` +
    `.p{fill:${colour("ink")};stroke:${colour("surface")};stroke-width:1.75}` +
    `text{font-family:${UI_FONT};font-size:13px;fill:${colour("ink")};text-anchor:middle}` +
    `.n{font-family:${MATH_FONT};font-style:italic;font-size:17px}` +
    `.la{fill:${colour("orangeText")}}` +
    `.lr{fill:${colour("teal")}}` +
    `.lp{fill:${colour("purple")}}` +
    `.ax{fill:${colour("muted")}}` +
    `.tt{font-size:15px;font-weight:650;text-anchor:start}`
  );
}

const ROLES = Object.keys(LIGHT) as Role[];
/** A colour's variable: `--a`, `--b`, … in the order of the palette. */
const varName = (r: Role) => `--${String.fromCharCode(97 + ROLES.indexOf(r))}`;
const variables = (p: Palette) => ROLES.map((r) => `${varName(r)}:${p[r]}`).join(";");
/** On screen: the colours as variables, the dark ones when the page is dark, and labels with a halo. */
const SCREEN_STYLE =
  `<style>svg{${variables(LIGHT)}}${rules((r) => `var(${varName(r)})`)}` +
  `text{paint-order:stroke;stroke:var(${varName("surface")});stroke-width:4px;stroke-linejoin:round}` +
  `@media (prefers-color-scheme:dark){svg{${variables(DARK)}}.f,.fg{fill-opacity:.16}.af{fill-opacity:.3}}</style>`;
/** On paper: the light colours, plainly (the PDF's SVG reader knows no variables). */
const PRINT_STYLE = `<style>${rules((r) => LIGHT[r])}.hb{fill:${LIGHT.surface};fill-opacity:.85}</style>`;

const r1 = (x: number) => Math.round(x * 10) / 10;
const xy = (p: Pt) => `${r1(p[0])} ${r1(p[1])}`;
const MARKUP = /[&<>"']/;
const esc = (s: string) => (MARKUP.test(s) ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;") : s);

const segmentSvg = (a: Pt, b: Pt, cls = "s") => `<line x1="${r1(a[0])}" y1="${r1(a[1])}" x2="${r1(b[0])}" y2="${r1(b[1])}" class="${cls}"/>`;
const pathSvg = (d: string, cls = "s") => `<path d="${d}" class="${cls}"/>`;
const circleSvg = (c: Pt, r: number, cls = "s") => `<circle cx="${r1(c[0])}" cy="${r1(c[1])}" r="${r1(r)}" class="${cls}"/>`;
/** A point: a small dot with a ring of the paper's colour, so it reads over lines. */
const dotSvg = (p: Pt) => `<circle cx="${r1(p[0])}" cy="${r1(p[1])}" r="3.6" class="p"/>`;
/** The class of a line the writer drew plain or dashed. */
const lineClass = (st: Style) => (st.dashed ? "c" : "s");

/** How far a text's box reaches from its middle, on the page: half its width and half the height of its capitals. */
function reachOf(s: string, kind: TextKind): Pt {
  const t = TEXT[kind];
  return [(s.length * t.size * t.em) / 2, t.size * 0.36];
}

/** A text centred at a place. On paper, on a box of the paper's colour so it reads across lines and fills. */
function textSvg(centre: Pt, s: string, kind: TextKind, print: boolean): string {
  const size = TEXT[kind].size;
  // A plain label is the style sheet's default text: it needs no class.
  const cls = kind === "l" ? "" : ` class="${kind}"`;
  const text = `<text x="${r1(centre[0])}" y="${r1(centre[1] + size * 0.36)}"${cls}>${esc(s)}</text>`;
  if (!print) return text;
  const [halfW, halfH] = reachOf(s, kind);
  return `<rect x="${r1(centre[0] - halfW - 2)}" y="${r1(centre[1] - halfH - 2.5)}" width="${r1(2 * halfW + 4)}" height="${r1(2 * halfH + 5)}" rx="3" class="hb"/>${text}`;
}

/** Where a text beside a place goes, `gap` from it in a direction (on the page, y down): its box clears the place by the gap. */
function besideAt(at: Pt, dir: Pt, s: string, gap: number, kind: TextKind): Pt {
  const d = unit(dir);
  const [halfW, halfH] = reachOf(s, kind);
  return add(at, mul(d, gap + Math.abs(d[0]) * halfW + Math.abs(d[1]) * halfH));
}

/** A text beside a place (`besideAt`). */
function labelAt(at: Pt, dir: Pt, s: string, gap: number, kind: TextKind, print: boolean): string {
  return textSvg(besideAt(at, dir, s, gap, kind), s, kind, print);
}

/** The small square of a right angle at `o`, between two directions on the page, lightly filled as an angle is. */
function rightMark(o: Pt, d1: Pt, d2: Pt, s = 11): string {
  const a = add(o, mul(unit(d1), s));
  const c = add(o, mul(unit(d2), s));
  const corner = add(a, mul(unit(d2), s));
  return pathSvg(`M${xy(o)} L${xy(a)} L${xy(corner)} L${xy(c)} Z`, "af") + pathSvg(`M${xy(a)} L${xy(corner)} L${xy(c)}`, "a");
}

/** `count` tick marks across a side's middle: sides of the same length. */
function ticks(a: Pt, b: Pt, count: number): string {
  const d = unit(sub(b, a));
  const n = perp(d);
  let out = "";
  for (let i = 0; i < count; i++) {
    const c = add(mid(a, b), mul(d, (i - (count - 1) / 2) * 4.5));
    out += segmentSvg(add(c, mul(n, 5.5)), sub(c, mul(n, 5.5)), "t");
  }
  return out;
}

/** `count` arrowheads along a side's middle: sides that are parallel. */
function chevrons(a: Pt, b: Pt, count: number): string {
  const d = unit(sub(b, a));
  const n = perp(d);
  let out = "";
  for (let i = 0; i < count; i++) {
    const tip = add(mid(a, b), mul(d, (i - (count - 1) / 2) * 6 + 3.5));
    const back = sub(tip, mul(d, 6));
    out += pathSvg(`M${xy(add(back, mul(n, 4.5)))} L${xy(tip)} L${xy(sub(back, mul(n, 4.5)))}`, "t");
  }
  return out;
}

/** How far back from its tip an arrowhead's shaft ends: inside the head, so the line's round end doesn't show past it. */
const HEAD = 10;
const shaftEnd = (tip: Pt, d: Pt): Pt => sub(tip, mul(d, HEAD * 0.6));

/** A filled arrowhead, slightly hollowed at the back, its tip at `tip`, pointing along `d` (a unit direction). */
function arrowHead(tip: Pt, d: Pt, cls: string): string {
  const n = perp(d);
  const back = sub(tip, mul(d, HEAD));
  return pathSvg(`M${xy(tip)} L${xy(add(back, mul(n, HEAD * 0.42)))} L${xy(sub(tip, mul(d, HEAD * 0.72)))} L${xy(sub(back, mul(n, HEAD * 0.42)))} Z`, cls);
}

/** Points along a conic, in the figure's units, as runs (a hyperbola has two branches). */
function conicRuns(it: Extract<Item, { kind: "conic" | "parabola" }>, fig: Figure, reach: number): Pt[][] {
  if (it.kind === "parabola") {
    const v = fig.points.get(it.vertex)!;
    // Out to where it leaves the figure's reach, or a few units.
    const half = Math.max(1, Math.min(Math.sqrt(reach / Math.abs(it.a)), reach));
    const run: Pt[] = [];
    for (let i = 0; i <= 80; i++) {
      const x = -half + (2 * half * i) / 80;
      run.push([v[0] + x, v[1] + it.a * x * x]);
    }
    return [run];
  }
  const c = fig.points.get(it.centre)!;
  const turn = (p: Pt): Pt => add(c, rotate(p, [0, 0], it.turn));
  if (it.shape === "ellipse") {
    const run: Pt[] = [];
    for (let i = 0; i <= 96; i++) run.push(turn([it.a * Math.cos((2 * Math.PI * i) / 96), it.b * Math.sin((2 * Math.PI * i) / 96)]));
    return [run];
  }
  // A hyperbola, out to where it is `reach` from its centre.
  const top = Math.max(1, Math.min(Math.acosh(Math.max(1.5, reach / it.a)), Math.asinh(reach / it.b)));
  const branch = (sign: number) => {
    const run: Pt[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = -top + (2 * top * i) / 60;
      run.push(turn([sign * it.a * Math.cosh(t), it.b * Math.sinh(t)]));
    }
    return run;
  };
  return [branch(1), branch(-1)];
}

/** A hyperbolic line through two points of the unit disk: an arc of the circle meeting the disk's edge at right angles, or a diameter. */
function geodesic(a: Pt, b: Pt): { kind: "segment" } | { kind: "arc"; centre: Pt; r: number } {
  if (Math.abs(cross(a, b)) < 1e-9) return { kind: "segment" };
  // The circle through a, b and a's inverse in the unit circle.
  const inv = mul(a, 1 / (dot(a, a) || 1e-9));
  const centre = circumcentre(a, b, inv);
  return centre ? { kind: "arc", centre, r: len(sub(a, centre)) } : { kind: "segment" };
}

/** The arc of a circle (in the figure's units) between two of its points that stays inside the unit disk, as a path on the page. */
function arcBetween(c: Pt, r: number, a: Pt, b: Pt, at: (p: Pt) => Pt, scale: number): string {
  const ta = Math.atan2(a[1] - c[1], a[0] - c[0]);
  const span = (Math.atan2(b[1] - c[1], b[0] - c[0]) - ta + 4 * Math.PI) % (2 * Math.PI);
  // Counterclockwise from a to b, or the other way: whichever passes inside the disk.
  const half = ta + span / 2;
  const ccw = len(add(c, [r * Math.cos(half), r * Math.sin(half)])) < 1;
  const turn = ccw ? span : 2 * Math.PI - span;
  // Counterclockwise in the figure is counterclockwise on the page too, which SVG calls sweep 0 (y runs down).
  return `M${xy(at(a))} A${r1(r * scale)} ${r1(r * scale)} 0 ${turn > Math.PI ? 1 : 0} ${ccw ? 0 : 1} ${xy(at(b))}`;
}

/** What a figure covers, in its own units: the least and greatest x and y (left, bottom, right, top). */
export type Frame = [number, number, number, number];

/**
 * How a figure being moved is drawn (GM4): in the frame it was first drawn in, so it doesn't jump, and, once moved,
 * with its lengths and angles measured. `print`: drawn for paper.
 */
interface PlaneView {
  frame?: Frame | null;
  /** The figure as written, when this one is moved: what its labels are measured against. */
  asWritten?: Figure | null;
  print?: boolean;
  /** The page puts a handle over each point given by its coordinates: their names are set a little further off. */
  handles?: boolean;
}

/** Where the plane figure is on its page: its frame, and a point (x, y) of it at (x0 + x·scale, y0 − y·scale). */
interface Place {
  frame: Frame;
  x0: number;
  y0: number;
  scale: number;
}

/** A number on an axis, a negative one with a true minus sign. */
const axisNumber = (v: number) => String(+v.toFixed(4)).replace("-", "−");

/** The lines and circles drawn on the page, so a point's name can be set where none of them runs. */
interface Guides {
  segments: [Pt, Pt][];
  circles: { c: Pt; r: number }[];
  /** Places already taken, as discs: labels, and the wedges of angles. */
  discs: { c: Pt; r: number }[];
}

/** Whether a point is further than `d` outside a segment's box: then it is further than `d` from the segment. */
function outsideBox(p: Pt, a: Pt, b: Pt, d: number): boolean {
  return p[0] < Math.min(a[0], b[0]) - d || p[0] > Math.max(a[0], b[0]) + d || p[1] < Math.min(a[1], b[1]) - d || p[1] > Math.max(a[1], b[1]) + d;
}

/** The length of (x, y) on the page. (Math.hypot is slower, and the page needs no care for huge numbers.) */
const norm = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** Distance from a point to a segment, on the page. (Plain numbers: it is asked often.) */
function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const [abx, aby] = [b[0] - a[0], b[1] - a[1]];
  const [apx, apy] = [p[0] - a[0], p[1] - a[1]];
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / (abx * abx + aby * aby || 1)));
  return norm(apx - abx * t, apy - aby * t);
}

/** The directions (as angles on the page) in which lines leave a point. */
function linesFrom(p: Pt, guides: Guides): number[] {
  const out: number[] = [];
  const toward = (q: Pt) => {
    if (len(sub(q, p)) > 2) out.push(Math.atan2(q[1] - p[1], q[0] - p[0]));
  };
  for (const [a, b] of guides.segments) {
    if (outsideBox(p, a, b, 1.5) || distanceToSegment(p, a, b) > 1.5) continue;
    toward(a);
    toward(b);
  }
  for (const { c, r } of guides.circles) {
    const away = sub(p, c);
    if (Math.abs(len(away) - r) > 1.5) continue;
    // Along the circle both ways, and into it: the name goes outside.
    const t = perp(unit(away));
    toward(add(p, t));
    toward(sub(p, t));
    toward(c);
  }
  return out;
}

/** The widest opening between the lines at a point, as a direction; null when no line runs from it. */
function widestOpening(p: Pt, guides: Guides): Pt | null {
  const angles = linesFrom(p, guides).sort((a, b) => a - b);
  if (!angles.length) return null;
  let best = { gap: -1, middle: 0 };
  angles.forEach((a, i) => {
    const next = i + 1 < angles.length ? angles[i + 1]! : angles[0]! + 2 * Math.PI;
    if (next - a > best.gap) best = { gap: next - a, middle: (a + next) / 2 };
  });
  return [Math.cos(best.middle), Math.sin(best.middle)];
}

/** Clear of every line by this much, a name's place is as good as any other. */
const CLEAR_ENOUGH = 12;

/** How far a place is from the nearest line or circle drawn (exact up to CLEAR_ENOUGH: lines further off aren't measured). */
function clearance(q: Pt, guides: Guides): number {
  let least = Infinity;
  for (const [a, b] of guides.segments) if (!outsideBox(q, a, b, Math.min(least, CLEAR_ENOUGH))) least = Math.min(least, distanceToSegment(q, a, b));
  for (const { c, r } of guides.circles) least = Math.min(least, Math.abs(norm(q[0] - c[0], q[1] - c[1]) - r));
  for (const { c, r } of guides.discs) least = Math.min(least, norm(q[0] - c[0], q[1] - c[1]) - r);
  return least;
}

/** The turns a point's name is tried at, from where it is preferred, nearest first: 0°, ±45°, ±90°, ±135°, 180°. */
const TURNS = [0, 45, -45, 90, -90, 135, -135, 180].map((d) => [Math.cos(rad(d)), Math.sin(rad(d))] as Pt);
/**
 * Where a point's name goes, as a direction: preferably in the widest opening between the lines at the point (outside
 * the figure, along its bisector), or away from the figure's middle; turned from there as little as keeps it clear
 * of the lines drawn.
 */
function nameDirection(p: Pt, name: string, gap: number, centre: Pt, guides: Guides): Pt {
  const away = sub(p, centre);
  const preferred = widestOpening(p, guides) ?? (len(away) > 1 ? unit(away) : ([0.6, -0.8] as Pt));
  const [halfW, halfH] = reachOf(name, "n");
  const clearIn = (d: Pt) => clearance(add(p, mul(d, gap + Math.abs(d[0]) * halfW + Math.abs(d[1]) * halfH)), guides);
  // The first direction clear of the lines, nearest the preferred one; when none is, the best trade of the two.
  let best = { score: -Infinity, d: preferred };
  for (const [c, sn] of TURNS) {
    const d: Pt = [preferred[0] * c - preferred[1] * sn, preferred[0] * sn + preferred[1] * c];
    const clear = clearIn(d);
    if (clear >= CLEAR_ENOUGH) return d;
    const score = clear + 2 * c;
    if (score > best.score) best = { score, d };
  }
  return best.d;
}

/** Whether a point is inside a polygon (on the page), by the crossings of a ray to its right. */
function insidePolygon(q: Pt, corners: Pt[]): boolean {
  let inside = false;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const crosses = a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0];
    if (crosses) inside = !inside;
  });
  return inside;
}

/** Whether a point is inside a sector on the page: within its radius, and turned from its start by no more than its sweep. */
function insideSector(q: Pt, c: Pt, r: number, from: number, sweep: number): boolean {
  if (len(sub(q, c)) >= r) return false;
  // Counterclockwise in degrees, as the figure turns (y up), from the sector's start.
  const turn = (Math.atan2(c[1] - q[1], q[0] - c[0]) * 180) / Math.PI - from;
  return ((turn % 360) + 360) % 360 <= sweep;
}

/** An angle's arc radius on the page: larger for a small angle, so it reads; within the shorter side. */
const ANGLE_RADIUS = 26;
function angleRadius(ua: Pt, uc: Pt, shorter: number): number {
  const degrees = (Math.acos(Math.max(-1, Math.min(1, dot(ua, uc)))) * 180) / Math.PI;
  const wanted = ANGLE_RADIUS * Math.min(1.8, Math.max(1, Math.sqrt(45 / Math.max(degrees, 1))));
  return Math.max(12, Math.min(wanted, 0.45 * shorter));
}

/** The plane figure, at most `room` wide and high. */
function drawPlane(fig: Figure, room: Pt, view: PlaneView = {}): { body: string; size: Pt; words: string[]; place?: Place } {
  const print = !!view.print;
  // What the figure covers, in its own units.
  const xs: number[] = [];
  const ys: number[] = [];
  const cover = (p: Pt) => {
    xs.push(p[0]);
    ys.push(p[1]);
  };
  const shown = (n: string) => !fig.hidden.has(n);
  for (const it of fig.items) {
    if (it.kind === "circle") {
      cover(sub(it.centre, [it.r, it.r]));
      cover(add(it.centre, [it.r, it.r]));
    } else if (it.kind === "sector") {
      const c = fig.points.get(it.centre)!;
      cover(sub(c, [it.r, it.r]));
      cover(add(c, [it.r, it.r]));
    } else if (it.kind === "text") cover(it.at);
    else if (it.kind === "line") cover(it.through);
    else if (it.kind === "conic" && it.shape === "ellipse") for (const p of conicRuns(it, fig, 0)[0]!) cover(p);
    else if (it.kind === "conic" || it.kind === "parabola") {
      const c = fig.points.get(it.kind === "conic" ? it.centre : it.vertex)!;
      cover(c);
      const reach = it.kind === "conic" ? Math.max(it.a, it.b) * 2.2 : Math.max(2, 3 / Math.sqrt(Math.abs(it.a)));
      for (const run of conicRuns(it, fig, reach)) for (const p of run) cover(p);
    }
    for (const n of namesIn(it)) cover(fig.points.get(n)!);
  }
  for (const [n, p] of fig.points) if (shown(n) && !n.startsWith("_")) cover(p);
  if (fig.disk) {
    cover([-1, -1]);
    cover([1, 1]);
  }
  if (fig.axes) cover([0, 0]);
  if (!xs.length) return { body: "", size: [0, 0], words: [] };
  let [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // A little room around a figure on axes, and some extent for a figure that is only a line.
  if (fig.axes || fig.grid) [minX, maxX, minY, maxY] = [Math.floor(minX - 0.5), Math.ceil(maxX + 0.5), Math.floor(minY - 0.5), Math.ceil(maxY + 0.5)];
  let spanX = Math.max(maxX - minX, (maxY - minY) * 0.25, 1e-3);
  let spanY = Math.max(maxY - minY, spanX * 0.25, 1e-3);
  [maxX, maxY] = [minX + spanX, minY + spanY];
  // A figure being moved keeps the frame it was first drawn in: the same scale and size, so it doesn't jump.
  if (view.frame) {
    [minX, minY, maxX, maxY] = view.frame;
    [spanX, spanY] = [maxX - minX, maxY - minY];
  }
  const pad = 44;
  const scale = Math.min((room[0] - 2 * pad) / spanX, (room[1] - 2 * pad) / spanY);
  const at = (p: Pt): Pt => [pad + (p[0] - minX) * scale, pad + (maxY - p[1]) * scale];
  const P = (n: string) => at(fig.points.get(n)!);
  const centre = at([(minX + maxX) / 2, (minY + maxY) / 2]);
  const size: Pt = [pad * 2 + spanX * scale, pad * 2 + spanY * scale];
  // A whole line runs across the page, to its frame.
  const frame = { x0: pad * 0.4, y0: pad * 0.4, x1: size[0] - pad * 0.4, y1: size[1] - pad * 0.4 };
  const across = (p: Pt, d: Pt): [Pt, Pt] | null => {
    const ts: number[] = [];
    if (Math.abs(d[0]) > 1e-9) ts.push((frame.x0 - p[0]) / d[0], (frame.x1 - p[0]) / d[0]);
    if (Math.abs(d[1]) > 1e-9) ts.push((frame.y0 - p[1]) / d[1], (frame.y1 - p[1]) / d[1]);
    const inside = ts.map((t) => add(p, mul(d, t))).filter((q) => q[0] >= frame.x0 - 0.5 && q[0] <= frame.x1 + 0.5 && q[1] >= frame.y0 - 0.5 && q[1] <= frame.y1 + 0.5);
    if (inside.length < 2) return null;
    inside.sort((u, v) => dot(sub(u, p), d) - dot(sub(v, p), d));
    return [inside[0]!, inside.at(-1)!];
  };
  const toPage = (d: Pt): Pt => [d[0], -d[1]];

  const back: string[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const marks: string[] = [];
  const labels: string[] = [];
  const words: string[] = [];
  const guides: Guides = { segments: [], circles: [], discs: [] };
  // Labels are placed once everything is drawn, so each can keep clear of all the lines; points' names last.
  const later: (() => void)[] = [];
  const wedges: Guides["discs"] = [];
  const line = (a: Pt, b: Pt, cls: string) => {
    guides.segments.push([a, b]);
    return segmentSvg(a, b, cls);
  };
  /** A text at a place, which later labels keep clear of. */
  const placed = (centre: Pt, s: string, kind: TextKind) => {
    const [halfW, halfH] = reachOf(s, kind);
    guides.discs.push({ c: centre, r: Math.max(halfW, halfH) });
    return textSvg(centre, s, kind, print);
  };
  const label = (p: Pt, dir: Pt, s: string, gap: number, kind: TextKind = "l") => placed(besideAt(p, dir, s, gap, kind), s, kind);
  /** An angle's measure: outside its arc, on the bisector, or as near it within the angle as keeps clear of the lines. */
  const angleLabel = (o: Pt, ua: Pt, uc: Pt, r: number, s: string) => {
    const needed = reachOf(s, "la")[0] + 2;
    let best = { clear: -Infinity, at: o };
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const along = add(mul(ua, 1 - t), mul(uc, t));
      const d = len(along) > 1e-6 ? along : perp(ua);
      for (const extra of [5, 13]) {
        const at = besideAt(o, d, s, r + extra, "la");
        const clear = clearance(at, guides);
        if (clear >= needed) return placed(at, s, "la");
        if (clear > best.clear) best = { clear, at };
      }
    }
    return placed(best.at, s, "la");
  };
  /** Whether a place is on a filled shape, where a label's halo would show as a patch. */
  const filled: ((q: Pt) => boolean)[] = [];
  const onFill = (q: Pt) => filled.some((inside) => inside(q));
  /**
   * A text beside a line, on whichever side of it is clearer: bare paper over a fill, then away from other lines,
   * then above (the normal pointing up on the page).
   */
  const besideLine = (p: Pt, normal: Pt, s: string, gap: number, kind: TextKind) => {
    const up = normal[1] <= 0 ? normal : mul(normal, -1);
    const score = (at: Pt) => Math.min(clearance(at, guides), CLEAR_ENOUGH) - (onFill(at) ? CLEAR_ENOUGH : 0);
    const [above, below] = [besideAt(p, up, s, gap, kind), besideAt(p, mul(up, -1), s, gap, kind)];
    return placed(score(below) > score(above) ? below : above, s, kind);
  };
  /** A curve drawn as points on the page: some of its chords, for labels to keep clear of. */
  const guideAlong = (pts: Pt[]) => {
    const every = Math.max(1, Math.floor(pts.length / 16));
    for (let i = every; i < pts.length; i += every) guides.segments.push([pts[i - every]!, pts[i]!]);
  };

  if (fig.grid || fig.axes) {
    const step = [1, 2, 5, 10, 20, 50, 100, 200].find((s) => (spanX / s <= 14 && spanY / s <= 14)) ?? 500;
    for (let x = Math.ceil(minX / step) * step; x <= maxX + 1e-9; x += step) {
      if (fig.grid) back.push(segmentSvg(at([x, minY]), at([x, maxY]), "g"));
      if (fig.axes && Math.abs(x) > 1e-9) labels.push(placed(add(at([x, 0]), [0, 13]), axisNumber(x), "ax"));
    }
    for (let y = Math.ceil(minY / step) * step; y <= maxY + 1e-9; y += step) {
      if (fig.grid) back.push(segmentSvg(at([minX, y]), at([maxX, y]), "g"));
      if (fig.axes && Math.abs(y) > 1e-9) later.push(() => labels.push(label(at([0, y]), [-1, 0], axisNumber(y), 6, "ax")));
    }
    if (fig.axes) {
      const arrow = (from: Pt, tip: Pt) => {
        const d = unit(sub(tip, from));
        guides.segments.push([from, tip]);
        return segmentSvg(from, shaftEnd(tip, d), "x") + arrowHead(tip, d, "xh");
      };
      if (minY <= 0 && maxY >= 0) {
        back.push(arrow(at([minX, 0]), add(at([maxX, 0]), [12, 0])));
        later.push(() => labels.push(label(add(at([maxX, 0]), [12, 0]), [1, 0], "x", 5, "ax")));
      }
      if (minX <= 0 && maxX >= 0) {
        back.push(arrow(at([0, minY]), add(at([0, maxY]), [0, -12])));
        later.push(() => labels.push(label(add(at([0, maxY]), [0, -12]), [0, -1], "y", 4, "ax")));
      }
    }
    words.push(fig.grid ? "on a coordinate grid" : "on coordinate axes");
  }
  if (fig.disk) {
    guides.circles.push({ c: at([0, 0]), r: scale });
    back.push(circleSvg(at([0, 0]), scale, "s dk"));
    words.push("the Poincaré disk");
  }

  const items = view.asWritten ? measuredItems(fig, view.asWritten) : fig.items;
  for (const it of items) {
    const st = "style" in it ? it.style : { dashed: false, shaded: false };
    if (it.kind === "polygon") {
      const corners = it.points.map(P);
      corners.forEach((p, i) => guides.segments.push([p, corners[(i + 1) % corners.length]!]));
      const d = `M${corners.map(xy).join(" L")} Z`;
      if (st.shaded) {
        fills.push(pathSvg(d, `${lineClass(st)} f`));
        filled.push((q) => insidePolygon(q, corners));
      } else strokes.push(pathSvg(d, lineClass(st)));
      const named = it.points.every(shown) ? ` ${it.points.join("")}` : "";
      words.push(`${polygonName(it.points.length, !named)}${named}${st.shaded ? ", shaded" : ""}`);
    } else if (it.kind === "segment") {
      strokes.push(line(P(it.a), P(it.b), lineClass(st)));
      words.push(`${st.dashed ? "a dashed segment" : "a segment"} ${it.a}${it.b}`);
    } else if (it.kind === "ray") {
      const a = P(it.a);
      const ends = across(a, sub(P(it.b), a));
      const end = ends ? ends[1] : P(it.b);
      const d = unit(sub(end, a));
      strokes.push(line(a, shaftEnd(end, d), lineClass(st)) + arrowHead(end, d, "ah"));
      words.push(it.b.startsWith("_") ? `the bisector of the angle at ${it.a}` : `the ray ${it.a}${it.b}`);
    } else if (it.kind === "line") {
      const ends = across(at(it.through), toPage(it.dir));
      if (ends) strokes.push(line(ends[0], ends[1], lineClass(st)));
      words.push(it.about);
    } else if (it.kind === "circle") {
      const c = at(it.centre);
      guides.circles.push({ c, r: it.r * scale });
      if (st.shaded) {
        fills.push(circleSvg(c, it.r * scale, `${lineClass(st)} f`));
        filled.push((q) => len(sub(q, c)) < it.r * scale);
      }
      else strokes.push(circleSvg(c, it.r * scale, lineClass(st)));
      words.push(`${it.about}${st.shaded ? ", shaded" : ""}`);
    } else if (it.kind === "arc") {
      const [c, a, b] = [P(it.centre), P(it.from), P(it.to)];
      const r = len(sub(a, c));
      const end = add(c, mul(unit(sub(b, c)), r));
      // Counterclockwise in the figure is the other way round on the page (y down).
      const turn = (Math.atan2(-(b[1] - c[1]), b[0] - c[0]) - Math.atan2(-(a[1] - c[1]), a[0] - c[0]) + 4 * Math.PI) % (2 * Math.PI);
      strokes.push(pathSvg(`M${xy(a)} A${r1(r)} ${r1(r)} 0 ${turn > Math.PI ? 1 : 0} 0 ${xy(end)}`, "pa"));
      const from = Math.atan2(-(a[1] - c[1]), a[0] - c[0]);
      guideAlong(Array.from({ length: 9 }, (_, i): Pt => add(c, [r * Math.cos(from + (turn * i) / 8), -r * Math.sin(from + (turn * i) / 8)])));
      if (it.label) {
        const half = Math.atan2(-(a[1] - c[1]), a[0] - c[0]) + turn / 2;
        later.push(() => labels.push(label(add(c, [r * Math.cos(half), -r * Math.sin(half)]), [Math.cos(half), -Math.sin(half)], it.label, 6, "lp")));
      }
      words.push(`the arc from ${it.from} to ${it.to}${it.label ? `: ${it.label}` : ""}`);
    } else if (it.kind === "sector") {
      const c = P(it.centre);
      const r = it.r * scale;
      const s = add(c, [r * Math.cos(rad(it.from)), -r * Math.sin(rad(it.from))]);
      const e = add(c, [r * Math.cos(rad(it.to)), -r * Math.sin(rad(it.to))]);
      const sweep = (((it.to - it.from) % 360) + 360) % 360 || 360;
      filled.push((q) => insideSector(q, c, r, it.from, sweep));
      // A whole turn (or near enough that its ends meet once rounded) is a disk: an arc that ends where it starts draws nothing.
      if (sweep > 359.5) fills.push(circleSvg(c, r, "s fg"));
      else {
        guides.segments.push([c, s], [c, e]);
        fills.push(pathSvg(`M${xy(c)} L${xy(s)} A${r1(r)} ${r1(r)} 0 ${sweep > 180 ? 1 : 0} 0 ${xy(e)} Z`, "s fg"));
      }
      if (it.label) {
        const half = rad(it.from + sweep / 2);
        labels.push(placed([c[0] + r * 0.55 * Math.cos(half), c[1] - r * 0.55 * Math.sin(half)], it.label, "l"));
      }
      words.push(`a sector of ${r1(sweep)}° centred at ${it.centre}${it.label ? `: ${it.label}` : ""}`);
    } else if (it.kind === "conic" || it.kind === "parabola") {
      const reach = Math.max(maxX - minX, maxY - minY);
      const filled = st.shaded && it.kind === "conic" && it.shape === "ellipse";
      for (const run of conicRuns(it, fig, reach)) {
        const pts = run.map(at).filter((p) => p[0] >= frame.x0 - 1 && p[0] <= frame.x1 + 1 && p[1] >= frame.y0 - 1 && p[1] <= frame.y1 + 1);
        if (pts.length < 2) continue;
        guideAlong(pts);
        const d = `M${pts.map(xy).join(" L")}`;
        if (filled) fills.push(pathSvg(d, `${lineClass(st)} f`));
        else strokes.push(pathSvg(d, lineClass(st)));
      }
      words.push(it.kind === "parabola" ? `a parabola with vertex ${it.vertex}` : `${it.shape === "ellipse" ? "an ellipse" : "a hyperbola"} centred at ${it.centre}`);
    } else if (it.kind === "geodesic") {
      const [a, b] = [fig.points.get(it.a)!, fig.points.get(it.b)!];
      // A point moved out of the disk after the line was read has no hyperbolic line.
      if (len(a) >= 1 || len(b) >= 1) continue;
      const g = geodesic(a, b);
      const cls = st.dashed ? "h k" : "h";
      if (g.kind === "segment") {
        // Through the centre: a diameter, or the part of it between the points.
        const d = unit(len(sub(b, a)) > 1e-9 ? sub(b, a) : a);
        strokes.push(it.whole ? line(at(mul(d, -1)), at(d), cls) : line(at(a), at(b), cls));
      } else if (it.whole) {
        // Its circle meets the disk's edge at two points: the arc between them is the line.
        const d = len(g.centre);
        const along = unit(g.centre);
        const x = (1 + d * d - g.r * g.r) / (2 * d);
        const y = Math.sqrt(Math.max(0, 1 - x * x));
        strokes.push(pathSvg(arcBetween(g.centre, g.r, add(mul(along, x), mul(perp(along), y)), sub(mul(along, x), mul(perp(along), y)), at, scale), cls));
      } else strokes.push(pathSvg(arcBetween(g.centre, g.r, a, b, at, scale), cls));
      words.push(`the hyperbolic ${it.whole ? "line" : "segment"} through ${it.a} and ${it.b}`);
    } else if (it.kind === "side") {
      const [a, b] = [P(it.a), P(it.b)];
      const n = perp(unit(sub(b, a)));
      const m = mid(a, b);
      later.push(() => labels.push(label(m, len(sub(add(m, n), centre)) >= len(sub(sub(m, n), centre)) ? n : mul(n, -1), it.label, 8)));
      words.push(`${it.a}${it.b} = ${it.label}`);
    } else if (it.kind === "height") {
      const [d, a, b] = [P(it.from), P(it.a), P(it.b)];
      const ab = sub(b, a);
      const t = dot(sub(d, a), ab) / (dot(ab, ab) || 1);
      const f = add(a, mul(ab, t));
      if (t < 0) strokes.push(line(a, f, "c"));
      if (t > 1) strokes.push(line(b, f, "c"));
      if (len(sub(d, f)) > 2) {
        strokes.push(line(d, f, "c"));
        marks.push(rightMark(f, sub(d, f), t > 0.5 ? sub(a, f) : sub(b, f)));
        const n = perp(unit(sub(d, f)));
        if (it.label) later.push(() => labels.push(label(mid(d, f), n[0] >= 0 ? n : mul(n, -1), it.label, 5)));
      }
      words.push(`the height from ${it.from} to ${it.a}${it.b}${it.label ? ` = ${it.label}` : ""}`);
    } else if (it.kind === "angle") {
      const [a, o, c] = [P(it.a), P(it.at), P(it.c)];
      const [ua, uc] = [unit(sub(a, o)), unit(sub(c, o))];
      const r = angleRadius(ua, uc, Math.min(len(sub(a, o)), len(sub(c, o))));
      const [from, to] = [add(o, mul(ua, r)), add(o, mul(uc, r))];
      const arc = `A${r1(r)} ${r1(r)} 0 0 ${cross(ua, uc) > 0 ? 1 : 0} ${xy(to)}`;
      marks.push(pathSvg(`M${xy(o)} L${xy(from)} ${arc} Z`, "af") + pathSvg(`M${xy(from)} ${arc}`, "a"));
      const bisector = len(add(ua, uc)) > 1e-6 ? unit(add(ua, uc)) : perp(ua);
      wedges.push({ c: add(o, mul(bisector, r * 0.55)), r: r * 0.45 });
      const text = it.label;
      if (text) later.push(() => labels.push(angleLabel(o, ua, uc, r, text)));
      words.push(`angle ${it.a}${it.at}${it.c}${it.label ? ` = ${it.label}` : ""}`);
    } else if (it.kind === "right") {
      const o = P(it.at);
      marks.push(rightMark(o, sub(P(it.a), o), sub(P(it.c), o)));
      words.push(`a right angle at ${it.at}`);
    } else if (it.kind === "marks") {
      for (const [n1, n2] of it.pairs) marks.push(it.mark === "equal" ? ticks(P(n1), P(n2), it.group) : chevrons(P(n1), P(n2), it.group));
      words.push(`${it.pairs.map((p) => p.join("")).join(" and ")} ${it.mark === "equal" ? "are equal" : "are parallel"}`);
    } else if (it.kind === "radius") {
      const circle = [...fig.items].reverse().find((x): x is Extract<Item, { kind: "circle" }> => x.kind === "circle" && fig.points.get(it.centre) === x.centre);
      if (!circle) continue;
      const c = at(circle.centre);
      const r = circle.r * scale;
      const d: Pt = [Math.cos(rad(it.deg)), -Math.sin(rad(it.deg))];
      const start = it.diameter ? sub(c, mul(d, r)) : c;
      const end = add(c, mul(d, r));
      strokes.push(line(start, end, "r"));
      marks.push(dotSvg(c));
      const n = perp(d);
      const text = it.label;
      if (text) later.push(() => labels.push(besideLine(mid(it.diameter ? c : start, end), n, text, 5, "lr")));
      words.push(`${it.diameter ? "a diameter" : "a radius"}${it.label ? ` = ${it.label}` : ""}`);
    } else if (it.kind === "text") {
      labels.push(placed(at(it.at), it.label, "l"));
      words.push(it.label);
    }
  }
  for (const place of later) place();
  // Each point shown: a dot, and its name where no line, wedge or label is, outside the figure.
  guides.discs.push(...wedges);
  for (const [n, p0] of fig.points) {
    if (!shown(n) || n.startsWith("_")) continue;
    const p = at(p0);
    marks.push(dotSvg(p));
    const gap = view.handles && fig.given.has(n) ? 11 : 7;
    labels.push(placed(besideAt(p, nameDirection(p, n, gap, centre, guides), n, gap, "n"), n, "n"));
  }
  const place: Place = { frame: [minX, minY, maxX, maxY], x0: pad - minX * scale, y0: pad + maxY * scale, scale };
  return { body: [...back, ...fills, ...strokes, ...marks, ...labels].join(""), size, words, place };
}

/** The named points an item draws on. */
function namesIn(it: Item): string[] {
  switch (it.kind) {
    case "polygon":
      return it.points;
    case "segment":
    case "ray":
    case "side":
    case "geodesic":
      return [it.a, it.b];
    case "height":
      return [it.from, it.a, it.b];
    case "angle":
    case "right":
      return [it.a, it.at, it.c];
    case "marks":
      return it.pairs.flat();
    case "arc":
      return [it.centre, it.from, it.to];
    case "sector":
    case "radius":
      return [it.centre];
    case "conic":
      return [it.centre];
    case "parabola":
      return [it.vertex];
    case "line":
    case "circle":
    case "text":
      return [];
  }
}

function polygonName(n: number, regular: boolean): string {
  const name = ["", "", "", "triangle", "quadrilateral", "pentagon", "hexagon", "heptagon", "octagon", "nonagon", "decagon"][n] ?? `${n}-sided polygon`;
  return regular ? `a regular ${n === 4 ? "square" : name}` : `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

// ——— Solids ————————————————————————————————————————————————————————————————————————————————

// Drawn as a textbook draws them: the front face as it is, depth going back up and to the right.
const DEPTH = 0.5;
const SLANT = rad(35);
/** Out from an edge going back in depth, on its lower right: where its length is written. */
const DEPTH_OUT: Pt = [Math.sin(SLANT), -Math.cos(SLANT)];
/** A point in space on the page, before scaling: x right, y up, z away from the reader. */
const project = (p: Pt3): Pt => [p[0] + DEPTH * p[2] * Math.cos(SLANT), p[1] + DEPTH * p[2] * Math.sin(SLANT)];
/** The direction the reader looks along, for which faces are seen. */
const VIEW: Pt3 = [-DEPTH * Math.cos(SLANT), -DEPTH * Math.sin(SLANT), 1];

/** A solid's numbers to draw with: a letter is given a typical size; no side is drawn less than a sixth of the largest. */
function sizes(dims: Dim[], typical: number[]): number[] {
  const raw = dims.map((d, i) => d.value ?? typical[i]!);
  const largest = Math.max(...raw);
  return raw.map((v) => Math.max(v, largest / 6));
}

interface Polyhedron {
  vertices: Pt3[];
  faces: number[][];
}

/** Each edge of a convex solid, and whether it is seen: hidden when every face beside it faces away. */
function edgesOf(solid: Polyhedron): { a: number; b: number; seen: boolean }[] {
  const n = solid.vertices.length;
  const centre = solid.vertices.reduce<Pt3>((s, v) => [s[0] + v[0] / n, s[1] + v[1] / n, s[2] + v[2] / n], [0, 0, 0]);
  const facing = solid.faces.map((f) => {
    const [p, q, r] = f.map((i) => solid.vertices[i]!) as [Pt3, Pt3, Pt3];
    const u: Pt3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const v: Pt3 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    let normal: Pt3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const fc = f.reduce<Pt3>((s, i) => [s[0] + solid.vertices[i]![0] / f.length, s[1] + solid.vertices[i]![1] / f.length, s[2] + solid.vertices[i]![2] / f.length], [0, 0, 0]);
    if (normal[0] * (fc[0] - centre[0]) + normal[1] * (fc[1] - centre[1]) + normal[2] * (fc[2] - centre[2]) < 0) normal = [-normal[0], -normal[1], -normal[2]];
    return normal[0] * VIEW[0] + normal[1] * VIEW[1] + normal[2] * VIEW[2] < 0;
  });
  const edges = new Map<string, { a: number; b: number; seen: boolean }>();
  solid.faces.forEach((f, fi) => {
    f.forEach((a, k) => {
      const b = f[(k + 1) % f.length]!;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      const e = edges.get(key) ?? { a, b, seen: false };
      e.seen ||= facing[fi]!;
      edges.set(key, e);
    });
  });
  return [...edges.values()];
}

interface SolidDrawing {
  /** In the solid's own units, y up. */
  lines: { a: Pt; b: Pt; dashed: boolean }[];
  /** Ellipses: whole, or the front half (the lower one on the page) or the back half (dashed). */
  ellipses: { c: Pt; rx: number; ry: number; part: "whole" | "front" | "back" }[];
  /** Circles; one of radius 0 is a dot. */
  circles: { c: Pt; r: number }[];
  /** A half-circle outline (a hemisphere's dome). */
  domes: { c: Pt; r: number }[];
  labels: { at: Pt; dir: Pt; text: string; gap?: number }[];
  rights: { at: Pt; d1: Pt; d2: Pt }[];
  alt: string;
}

/** Points in space turned about the upright axis through their middle, by degrees. */
function turned(points: Pt3[], degrees: number): Pt3[] {
  const [cx, cz] = [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[2], 0) / points.length];
  const [c, sn] = [Math.cos(rad(degrees)), Math.sin(rad(degrees))];
  return points.map((p) => [cx + (p[0] - cx) * c - (p[2] - cz) * sn, p[1], cz + (p[0] - cx) * sn + (p[2] - cz) * c]);
}

function polyLines(p: Polyhedron): SolidDrawing["lines"] {
  return edgesOf(p).map((e) => ({ a: project(p.vertices[e.a]!), b: project(p.vertices[e.b]!), dashed: !e.seen }));
}

function drawSolid(s: Solid): SolidDrawing {
  const out: SolidDrawing = { lines: [], ellipses: [], circles: [], domes: [], labels: [], rights: [], alt: "" };
  if (s.kind === "box") {
    const [l, w, h] = sizes([s.l, s.w, s.h], [5, 3, 2.5]) as [number, number, number];
    const v: Pt3[] = [[0, 0, 0], [l, 0, 0], [l, h, 0], [0, h, 0], [0, 0, w], [l, 0, w], [l, h, w], [0, h, w]];
    out.lines = polyLines({ vertices: v, faces: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]] });
    out.labels.push({ at: mid(project(v[0]!), project(v[1]!)), dir: [0, -1], text: s.l.label });
    if (!s.cube) {
      out.labels.push({ at: mid(project(v[0]!), project(v[3]!)), dir: [-1, 0], text: s.h.label });
      out.labels.push({ at: mid(project(v[1]!), project(v[5]!)), dir: DEPTH_OUT, text: s.w.label, gap: 4 });
    }
    out.alt = s.cube ? `A cube with edges of ${s.l.label}` : `A box ${s.l.label} long, ${s.w.label} wide and ${s.h.label} high`;
  } else if (s.kind === "prism") {
    const [b, h, l] = sizes([s.b, s.h, s.l], [4, 3, 6]) as [number, number, number];
    const v: Pt3[] = [[0, 0, 0], [b, 0, 0], [b / 2, h, 0], [0, 0, l], [b, 0, l], [b / 2, h, l]];
    out.lines = polyLines({ vertices: v, faces: [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [0, 2, 5, 3]] });
    out.lines.push({ a: project(v[2]!), b: [b / 2, 0], dashed: true });
    out.rights.push({ at: [b / 2, 0], d1: [0, 1], d2: [1, 0] });
    out.labels.push({ at: mid(project(v[0]!), project(v[1]!)), dir: [0, -1], text: s.b.label });
    out.labels.push({ at: [b / 2, h * 0.35], dir: [1, 0], text: s.h.label, gap: 5 });
    out.labels.push({ at: mid(project(v[1]!), project(v[4]!)), dir: DEPTH_OUT, text: s.l.label, gap: 4 });
    out.alt = `A triangular prism: a triangle with base ${s.b.label} and height ${s.h.label}, ${s.l.label} long`;
  } else if (s.kind === "pyramid") {
    const [b, h] = sizes([s.b, s.h], [4, 5]) as [number, number];
    const v: Pt3[] = [[0, 0, 0], [b, 0, 0], [b, 0, b], [0, 0, b], [b / 2, h, b / 2]];
    out.lines = polyLines({ vertices: v, faces: [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]] });
    const foot = project([b / 2, 0, b / 2]);
    out.lines.push({ a: project(v[4]!), b: foot, dashed: true });
    out.labels.push({ at: mid(project(v[0]!), project(v[1]!)), dir: [0, -1], text: s.b.label });
    out.labels.push({ at: add(foot, mul(sub(project(v[4]!), foot), 0.3)), dir: [1, 0], text: s.h.label, gap: 5 });
    out.alt = `A square pyramid with a base of side ${s.b.label} and a height of ${s.h.label}`;
  } else if (s.kind === "tetrahedron" || s.kind === "octahedron") {
    const [a] = sizes([s.a], [3]) as [number];
    const poly: Polyhedron =
      s.kind === "tetrahedron"
        ? { vertices: turned([[0, 0, 0], [a, 0, 0], [a / 2, 0, (a * Math.sqrt(3)) / 2], [a / 2, a * Math.sqrt(2 / 3), (a * Math.sqrt(3)) / 6]], -20), faces: [[0, 1, 2], [0, 1, 3], [1, 2, 3], [2, 0, 3]] }
        : (() => {
            const k = a / Math.SQRT2;
            const c: Pt3 = [k, 0, k];
            return {
              vertices: [[c[0] - k, 0, c[2]], [c[0], 0, c[2] - k], [c[0] + k, 0, c[2]], [c[0], 0, c[2] + k], [c[0], k, c[2]], [c[0], -k, c[2]]],
              faces: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [0, 1, 5], [1, 2, 5], [2, 3, 5], [3, 0, 5]],
            };
          })();
    out.lines = polyLines(poly);
    const [p, q] = s.kind === "tetrahedron" ? [poly.vertices[0]!, poly.vertices[1]!] : [poly.vertices[0]!, poly.vertices[5]!];
    out.labels.push({ at: mid(project(p), project(q)), dir: [0, -1], text: s.a.label });
    out.alt = `A regular ${s.kind} with edges of ${s.a.label}`;
  } else if (s.kind === "cylinder" || s.kind === "cone" || s.kind === "frustum") {
    const [rBottom, h, rTop] = s.kind === "frustum" ? (sizes([s.r1, s.h, s.r2], [3, 4, 2]) as [number, number, number]) : ([...sizes([s.r, s.h], [2, s.kind === "cone" ? 4 : 5]), 0] as [number, number, number]);
    const top = s.kind === "cylinder" ? rBottom : rTop;
    const flat = 0.32;
    out.ellipses.push({ c: [0, 0], rx: rBottom, ry: rBottom * flat, part: "front" }, { c: [0, 0], rx: rBottom, ry: rBottom * flat, part: "back" });
    out.circles.push({ c: [0, 0], r: 0 });
    if (top > 0) out.ellipses.push({ c: [0, h], rx: top, ry: top * flat, part: "whole" });
    out.lines.push({ a: [-rBottom, 0], b: [-top, h], dashed: false }, { a: [rBottom, 0], b: [top, h], dashed: false });
    if (s.kind === "cylinder") {
      out.lines.push({ a: [0, h], b: [rBottom, h], dashed: false });
      out.circles.push({ c: [0, h], r: 0 });
      // The radius above the top's rim, outside it: inside, the rim would cross it.
      out.labels.push({ at: [rBottom / 2, h + top * flat], dir: [0, 1], text: s.r.label, gap: 3 }, { at: [rBottom, h / 2], dir: [1, 0], text: s.h.label });
      out.alt = `A cylinder with radius ${s.r.label} and height ${s.h.label}`;
    } else {
      out.lines.push({ a: [0, 0], b: [rBottom, 0], dashed: false }, { a: [0, 0], b: [0, h], dashed: true });
      out.rights.push({ at: [0, 0], d1: [0, 1], d2: [-1, 0] });
      const rLabel = s.kind === "cone" ? s.r.label : s.r1.label;
      // The radius below the base's front rim, outside it: above its line are the height and its right angle.
      out.labels.push({ at: [rBottom / 2, -rBottom * flat], dir: [0, -1], text: rLabel, gap: 3 }, { at: [0, h * 0.3], dir: [1, 0], text: s.h.label, gap: 5 });
      if (s.kind === "frustum") {
        out.lines.push({ a: [0, h], b: [top, h], dashed: false });
        out.labels.push({ at: [top / 2, h], dir: [0, 1], text: s.r2.label, gap: 2 });
        out.alt = `A frustum of a cone with radii ${s.r1.label} and ${s.r2.label} and height ${s.h.label}`;
      } else out.alt = `A cone with radius ${s.r.label} and height ${s.h.label}`;
    }
  } else if (s.kind === "sphere") {
    const [r] = sizes([s.r], [3]) as [number];
    if (s.half) out.domes.push({ c: [0, 0], r });
    else out.circles.push({ c: [0, 0], r });
    out.ellipses.push({ c: [0, 0], rx: r, ry: r * 0.28, part: s.half ? "whole" : "front" });
    if (!s.half) out.ellipses.push({ c: [0, 0], rx: r, ry: r * 0.28, part: "back" });
    out.lines.push({ a: [0, 0], b: [r, 0], dashed: false });
    out.circles.push({ c: [0, 0], r: 0 });
    out.labels.push({ at: [r / 2, 0], dir: [0, 1], text: s.r.label, gap: 2 });
    out.alt = `A ${s.half ? "hemisphere" : "sphere"} with radius ${s.r.label}`;
  } else if (s.kind === "net") {
    // A net: the box unfolded in a cross, its faces laid flat.
    const [l, w, h] = sizes([s.l, s.w, s.h], [4, 3, 2]) as [number, number, number];
    const rect = (x: number, y: number, rw: number, rh: number) => {
      const c: Pt[] = [[x, y], [x + rw, y], [x + rw, y + rh], [x, y + rh]];
      c.forEach((p, i) => out.lines.push({ a: p, b: c[(i + 1) % 4]!, dashed: false }));
    };
    // Middle column: back (h), bottom (w), front (h), top (w); the sides beside the bottom.
    rect(h, 0, l, h);
    rect(h, h, l, w);
    rect(h, h + w, l, h);
    rect(h, 2 * h + w, l, w);
    rect(0, h, h, w);
    rect(h + l, h, h, w);
    out.labels.push({ at: [h + l / 2, 0], dir: [0, -1], text: s.l.label });
    if (!s.cube) out.labels.push({ at: [2 * h + l, h + w / 2], dir: [1, 0], text: s.w.label, gap: 6 }, { at: [h / 2, h], dir: [0, -1], text: s.h.label });
    out.alt = s.cube ? `The net of a cube with edges of ${s.l.label}: six squares in a cross` : `The net of a box ${s.l.label} by ${s.w.label} by ${s.h.label}: six rectangles in a cross`;
  }
  return out;
}

/** A solid on the page, fitted into `room`. */
function placeSolid(s: Solid, room: Pt, print: boolean): { body: string; size: Pt; alt: string } {
  const d = drawSolid(s);
  const xs = [...d.lines.flatMap((l) => [l.a[0], l.b[0]]), ...d.ellipses.flatMap((e) => [e.c[0] - e.rx, e.c[0] + e.rx]), ...[...d.circles, ...d.domes].flatMap((c) => [c.c[0] - c.r, c.c[0] + c.r])];
  const ys = [...d.lines.flatMap((l) => [l.a[1], l.b[1]]), ...d.ellipses.flatMap((e) => [e.c[1] - e.ry, e.c[1] + e.ry]), ...d.circles.flatMap((c) => [c.c[1] - c.r, c.c[1] + c.r]), ...d.domes.flatMap((c) => [c.c[1], c.c[1] + c.r])];
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 46;
  const scale = Math.min((room[0] - 2 * pad) / (maxX - minX || 1), (room[1] - 2 * pad) / (maxY - minY || 1));
  const at = (p: Pt): Pt => [pad + (p[0] - minX) * scale, pad + (maxY - p[1]) * scale];
  let body = "";
  for (const c of d.circles) body += c.r === 0 ? dotSvg(at(c.c)) : circleSvg(at(c.c), c.r * scale);
  for (const c of d.domes) {
    const p = at(c.c);
    const r = c.r * scale;
    body += pathSvg(`M${xy([p[0] - r, p[1]])} A${r1(r)} ${r1(r)} 0 0 1 ${xy([p[0] + r, p[1]])}`);
  }
  for (const e of d.ellipses) {
    const c = at(e.c);
    const [rx, ry] = [e.rx * scale, e.ry * scale];
    if (e.part === "whole") body += `<ellipse cx="${r1(c[0])}" cy="${r1(c[1])}" rx="${r1(rx)}" ry="${r1(ry)}" class="s"/>`;
    // On the page y is down: the front half is the lower one.
    else body += pathSvg(`M${xy([c[0] - rx, c[1]])} A${r1(rx)} ${r1(ry)} 0 0 ${e.part === "front" ? 0 : 1} ${xy([c[0] + rx, c[1]])}`, e.part === "back" ? "c" : "s");
  }
  for (const l of d.lines) body += segmentSvg(at(l.a), at(l.b), l.dashed ? "c" : "s");
  for (const r of d.rights) body += rightMark(at(r.at), [r.d1[0], -r.d1[1]], [r.d2[0], -r.d2[1]], 9);
  for (const l of d.labels) body += labelAt(at(l.at), [l.dir[0], -l.dir[1]], l.text, l.gap ?? 6, "l", print);
  return { body, size: [pad * 2 + (maxX - minX) * scale, pad * 2 + (maxY - minY) * scale], alt: d.alt };
}

/** How a figure is drawn: for the page (the default), or for paper. */
export interface GeometryLook {
  print?: boolean;
}

/** A figure drawn: its plane figure, then its solids, side by side, under its title. */
export function geometrySvg(fig: Figure, look: GeometryLook = {}): Drawn {
  return drawFigure(fig, { print: look.print }).drawn;
}

/** How wide a letter of the title is, in em (15 px semibold, its widest letters counted generously). */
const TITLE_EM = 0.62;

/** A figure drawn, and where its plane figure is on the page (null when it has none). */
function drawFigure(fig: Figure, view: PlaneView = {}): { drawn: Drawn; place: Place | null } {
  const print = !!view.print;
  const parts: { body: string; size: Pt }[] = [];
  const alts: string[] = [];
  let place: Place | null = null;
  if (hasPlane(fig)) {
    const plane = drawPlane(fig, fig.solids.length ? [380, 320] : [460, 360], view);
    if (plane.body) {
      place = plane.place ?? null;
      parts.push(plane);
      alts.push(plane.words.join("; "));
    }
  }
  const each: Pt = fig.solids.length > 1 ? [240, 240] : [320, 280];
  for (const s of fig.solids) {
    const solid = placeSolid(s, each, print);
    parts.push(solid);
    alts.push(solid.alt);
  }
  const top = fig.title ? 36 : 0;
  let x = 0;
  let body = fig.title ? `<text x="24" y="28" class="tt">${esc(fig.title)}</text>` : "";
  for (const p of parts) {
    body += `<g transform="translate(${r1(x)} ${top})">${p.body}</g>`;
    x += p.size[0];
  }
  const width = Math.round(Math.max(x, fig.title ? fig.title.length * TITLE_EM * 15 + 48 : 0, 120));
  const height = Math.round(top + Math.max(...parts.map((p) => p.size[1]), 60));
  const alt = `${fig.title ? `${fig.title}: ` : "A figure: "}${alts.filter(Boolean).join(". ")}.`;
  // The plane figure is the first part, under the title.
  if (place) place = { ...place, y0: place.y0 + top };
  const style = print ? PRINT_STYLE : SCREEN_STYLE;
  const drawn = {
    width,
    height,
    alt,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${style}<rect width="${width}" height="${height}" rx="10" class="bg"/>${body}</svg>`,
  };
  return { drawn, place };
}

/** A geometry block drawn, or null when nothing in it can be. */
export function geometryIn(block: string, look: GeometryLook = {}): Drawn | null {
  const fig = parseGeometry(block);
  return fig ? geometrySvg(fig, look) : null;
}

// ——— Moving (GM4) ——————————————————————————————————————————————————————————————————————————

/** A length as a label writes it: a number, with a unit after it or not ("8 cm", "4", "2.5 m"). */
const LENGTH_LABEL = /^(\d{1,4}(?:[.,]\d{1,4})?)\s*(\p{L}{1,6}[²³]?)?$/u;
/** An angle as a label writes it: a number of degrees ("60°", "60"). */
const ANGLE_LABEL = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*°?$/;

const measured = (v: number) => String(Math.round(v * 10) / 10);
const written = (n: string) => Number(n.replace(",", "."));

/** A label with a number in it, other than a plain measure, is wrong once what it labels changes: left out. A name stays. */
const withoutNumbers = (label: string) => (/\d/.test(label) ? "" : label);

/** Whether a measure is the same as on the figure as written (null: it wasn't there to measure). */
function unchanged(before: number | null, now: number): boolean {
  return before !== null && Math.abs(now - before) <= 1e-9 * Math.max(1, Math.abs(before));
}

/** A length's label once moved: as written while the length is; else the number written, scaled as the length was. */
function relabelLength(label: string, before: number | null, now: number): string {
  if (unchanged(before, now)) return label;
  const m = LENGTH_LABEL.exec(label);
  if (!m || !before) return withoutNumbers(label);
  const value = (written(m[1]!) * now) / before;
  return m[2] ? `${measured(value)} ${m[2]}` : measured(value);
}

/** An angle's label once moved: as written while the angle is; else the degrees written, turned as the angle turned. */
function relabelAngle(label: string, before: number | null, now: number): string {
  if (unchanged(before, now)) return label;
  const m = ANGLE_LABEL.exec(label);
  if (!m || before === null) return withoutNumbers(label);
  return `${measured(written(m[1]!) + now - before)}°`;
}

/** The angle at `o` between its arms to `a` and `c`, in degrees (0 to 180). */
function angleBetween(a: Pt, o: Pt, c: Pt): number {
  const [u, v] = [sub(a, o), sub(c, o)];
  return (Math.abs(Math.atan2(cross(u, v), dot(u, v))) * 180) / Math.PI;
}

/** Whether sides marked equal are equal, or sides marked parallel parallel. */
function marksHold(it: Extract<Item, { kind: "marks" }>, fig: Figure): boolean {
  const sides = it.pairs.map(([a, b]) => sub(fig.points.get(b)!, fig.points.get(a)!));
  const first = sides[0]!;
  if (it.mark === "equal") return sides.every((s) => Math.abs(len(s) - len(first)) <= 0.01 * len(first));
  return sides.every((s) => Math.abs(cross(unit(s), unit(first))) < 0.01);
}

/** What a mark or label is of, the same on the figure as written and as moved: "side A B". */
function itemKey(it: Item): string {
  const extra = it.kind === "radius" && it.diameter ? " diameter" : "";
  return `${it.kind} ${namesIn(it).join(" ")}${extra}`;
}

/** What a labelled item measures in a figure: a length, an angle in degrees, or whether a mark holds (1 or 0). Null for anything else. */
function measureOf(it: Item, fig: Figure): number | null {
  const at = (n: string) => fig.points.get(n)!;
  if (it.kind === "side") return len(sub(at(it.b), at(it.a)));
  if (it.kind === "height") return len(sub(at(it.from), foot(at(it.from), at(it.a), at(it.b))));
  if (it.kind === "angle" || it.kind === "right") return angleBetween(at(it.a), at(it.at), at(it.c));
  if (it.kind === "arc") return angleBetween(at(it.from), at(it.centre), at(it.to));
  if (it.kind === "marks") return marksHold(it, fig) ? 1 : 0;
  if (it.kind === "radius") {
    const circle = [...fig.items].reverse().find((x): x is Extract<Item, { kind: "circle" }> => x.kind === "circle" && at(it.centre) === x.centre);
    if (!circle) return null;
    return it.diameter ? 2 * circle.r : circle.r;
  }
  return null;
}

/**
 * A moved figure's marks and labels. What the writer wrote was true of the figure as written, and stays as written
 * where the move changed nothing. Where it did, a length's number is scaled as the length was, an angle's turned as
 * the angle was, another number (an arc's too) is left out, and a mark that held and no longer does (a right angle, equal or
 * parallel sides) isn't drawn. A text with a number in it may be about any part (an area): it is left out.
 */
function measuredItems(fig: Figure, asWritten: Figure): Item[] {
  const before = new Map<string, number | null>();
  for (const it of asWritten.items) before.set(itemKey(it), measureOf(it, asWritten));
  const out: Item[] = [];
  for (const it of fig.items) {
    const then = before.get(itemKey(it)) ?? null;
    const now = measureOf(it, fig);
    if (it.kind === "side" || it.kind === "height" || it.kind === "radius") {
      const label = now === null ? it.label : relabelLength(it.label, then, now);
      // A side's mark is its label: one with nothing left to say isn't drawn.
      if (label || it.kind !== "side") out.push({ ...it, label });
    } else if (it.kind === "angle") {
      out.push({ ...it, label: relabelAngle(it.label, then, now!) });
    } else if (it.kind === "arc") {
      // (An arc may turn more than half way round: its number is left out rather than measured.)
      out.push({ ...it, label: unchanged(then, now!) ? it.label : withoutNumbers(it.label) });
    } else if (it.kind === "right") {
      const heldBefore = then !== null && Math.abs(then - 90) < 0.5;
      if (!heldBefore || Math.abs(now! - 90) < 0.5) out.push(it);
    } else if (it.kind === "marks") {
      if (then !== 1 || now === 1) out.push(it);
    } else if (it.kind === "text") {
      if (withoutNumbers(it.label)) out.push(it);
    } else out.push(it);
  }
  return out;
}

/** A point a learner can drag: its name, where it is in the figure, and where on the page. */
export interface FreePoint {
  name: string;
  at: Pt;
  page: Pt;
}

/**
 * What the page needs to let a learner move a figure's points (GM4): the points given by their coordinates, the
 * frame to send back while moving them, the step they move by, and where the figure is on the page: a point (x, y)
 * at (x0 + x·scale, y0 − y·scale).
 */
export interface Movable extends Place {
  step: number;
  points: FreePoint[];
}

const STEPS = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100];

/** The step a point moves by: the largest round number with the figure about 50 steps across (the smallest for a tiny one). */
function stepFor(frame: Frame): number {
  const span = Math.max(frame[2] - frame[0], frame[3] - frame[1]);
  const fits = STEPS.filter((s) => span / s >= 50);
  return fits.at(-1) ?? STEPS[0]!;
}

function movableOf(fig: Figure, place: Place): Movable | null {
  const points: FreePoint[] = [];
  for (const name of fig.given) {
    if (fig.hidden.has(name)) continue;
    const at = fig.points.get(name)!;
    points.push({ name, at, page: [r1(place.x0 + at[0] * place.scale), r1(place.y0 - at[1] * place.scale)] });
  }
  if (!points.length) return null;
  return { ...place, step: stepFor(place.frame), points };
}

/**
 * A geometry block drawn for moving (GM4): with the points a learner has moved at their new places, the points
 * built from them following, in the frame it was first drawn in when one is given; and its free points, to drag.
 * Solids have none: only a plane figure's points given by coordinates can be moved.
 */
export function geometryToMove(block: string, moves: Map<string, Pt> = new Map(), frame: Frame | null = null): { drawing: Drawn | null; movable: Movable | null } {
  const fig = parseGeometry(block, moves);
  if (!fig) return { drawing: null, movable: null };
  const asWritten = writtenFigure(block);
  // Moved only when a point is somewhere else than written: one moved back shows the figure as written.
  const moved = asWritten !== null && [...moves.keys()].some((n) => fig.given.has(n) && !samePoint(fig.points.get(n), asWritten.points.get(n)));
  const { drawn, place } = drawFigure(fig, { frame, asWritten: moved ? asWritten : null, handles: true });
  return { drawing: drawn, movable: place ? movableOf(fig, place) : null };
}

/** Figures as written, by block, the latest few: a figure being dragged is asked for again and again. (Only read.) */
const writtenFigures = new Map<string, Figure | null>();
const WRITTEN_MAX = 16;
function writtenFigure(block: string): Figure | null {
  if (writtenFigures.has(block)) return writtenFigures.get(block)!;
  const fig = parseGeometry(block);
  if (writtenFigures.size >= WRITTEN_MAX) writtenFigures.delete(writtenFigures.keys().next().value!);
  writtenFigures.set(block, fig);
  return fig;
}

const samePoint = (p: Pt | undefined, q: Pt | undefined) => !!p && !!q && p[0] === q[0] && p[1] === q[1];

/** Moved points as the page sends them, "A:2,3;B:-1.5,0": only names and numbers a block could hold are read. */
export function readMoves(text: string): Map<string, Pt> {
  const moves = new Map<string, Pt>();
  for (const part of text.slice(0, 2000).split(";").slice(0, POINTS_MAX)) {
    const [name, coords, extra] = part.split(":");
    const p = coords === undefined || extra !== undefined ? null : pair(`(${coords})`);
    if (name && NAME.test(name) && p) moves.set(name, p);
  }
  return moves;
}

/** The frame a figure being moved keeps, as the page sends it back: "left,bottom,right,top". */
export function readFrame(text: string): Frame | null {
  const parts = text.split(",");
  if (parts.length !== 4 || !parts.every((p) => /^[-+0-9.e]{1,32}$/i.test(p))) return null;
  const [left, bottom, right, top] = parts.map(Number) as Frame;
  const inRange = (v: number) => Number.isFinite(v) && Math.abs(v) <= 10 * COORD_MAX;
  if (![left, bottom, right, top].every(inRange)) return null;
  // No narrower than a figure is ever drawn.
  if (right - left < 1e-3 || top - bottom < 1e-3) return null;
  return [left, bottom, right, top];
}
