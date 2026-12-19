import { type Box, boxOf, headLength, labelSize, pillSize, sampleSteps, segmentHitsBox, stepsOf, TARGET_GAP } from "./geometry.ts";
import type { Item, Pt, Scene } from "./types.ts";

/**
 * Room for lines' labels (D143). Shapes placed side by side are spread far enough apart for the labels of the links
 * between them, and each label is put beside its line, never on it: where it covers no shape, no other label and no
 * arrowhead, and crosses as few lines as it can. It is drawn with a halo of the paper's colour, not on a pill.
 */

type Names = ReadonlyMap<string, Item>;

/** Clear space either side of a label along its link, before a shape or an arrowhead. */
const LABEL_SPACE = 14;
/** An arrowhead and the margin a link leaves before a shape. */
const ARROW_ROOM = 10;
/** The least gap between two linked shapes, so the arrow between them is long enough to read. */
const LINKED_GAP = 32;
/** How far a label keeps from a shape or another label. */
const CLEARANCE = 3;
/** How far a label's box keeps from its own line. */
const BESIDE = 3;
/** How far a labelled arrow's label keeps from it: past the half-width of its head. */
const BESIDE_HEADED = 5;
/** The halo drawn round a label's letters, in the paper's colour: part of its box. */
const HALO = 1.5;
/** Where along its link a label is tried, as a share of the link's length: the middle first. */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
/** Where along each of a link's stretches a label is tried, after the shares of the whole link. */
const ALONG_STRETCH = [0.5, 0.25, 0.75];

/** Whether a link name refers to a shape or to a part of it. */
function refersTo(end: string, name: string): boolean {
  return end === name || end.startsWith(`${name}.`);
}

/** Whether a link joins two shapes, either way. */
function joins(link: Item, a: string, b: string): boolean {
  if (link.shape.kind !== "link") return false;
  const { from, to } = link.shape;
  return (refersTo(from, a) && refersTo(to, b)) || (refersTo(from, b) && refersTo(to, a));
}

/**
 * The gap two neighbours need along an axis (0 across, 1 down) for the links between them: their longest label with
 * space either side and an arrowhead, at least enough for an arrow to read. None when no link joins them.
 */
export function roomBetween(a: string, b: string, axis: 0 | 1, links: Item[]): number {
  let room = 0;
  for (const link of links) {
    if (!joins(link, a, b)) continue;
    const extent = link.label ? pillSize(link)[axis] : 0;
    room = Math.max(room, LINKED_GAP, extent + 2 * LABEL_SPACE + ARROW_ROOM);
  }
  return room;
}

/** The gap two neighbours need whichever way the link between them runs: room for its label across or down. */
export function roomAnyWay(a: string, b: string, links: Item[]): number {
  return Math.max(roomBetween(a, b, 0, links), roomBetween(a, b, 1, links));
}

function grow(b: Box, by: number): Box {
  return { x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by };
}

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

/** How much wider a label may be drawn than its width is reckoned: capitals and wide letters run past it. */
const WIDTH_SLACK = 1.1;

/** A line's label's size as drawn, its halo included. */
function drawnLabelSize(item: Item): Pt {
  const [w, h] = labelSize(item);
  return [w * WIDTH_SLACK + 2 * HALO, h + 2 * HALO];
}

/** A line's label's box as drawn, its halo included, centred at `at`. */
export function labelBoxAt(item: Item, at: Pt): Box {
  const [w, h] = drawnLabelSize(item);
  return { x0: at[0] - w / 2, y0: at[1] - h / 2, x1: at[0] + w / 2, y1: at[1] + h / 2 };
}

/** The point `left` along a segment `l` long (at most its end), and the segment's direction. */
function pointOn(a: Pt, b: Pt, l: number, left: number): { at: Pt; dir: Pt } {
  if (!l) return { at: a, dir: [1, 0] };
  const t = Math.min(1, left / l);
  return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
}

/** The point a share of the way along a run of points, and the direction there. */
function along(pts: Pt[], share: number): { at: Pt; dir: Pt } {
  const lengths = pts.slice(1).map((p, k) => Math.hypot(p[0] - pts[k]![0], p[1] - pts[k]![1]));
  let left = lengths.reduce((sum, l) => sum + l, 0) * share;
  for (let k = 0; k < lengths.length; k++) {
    const l = lengths[k]!;
    const a = pts[k]!;
    const b = pts[k + 1]!;
    if (left <= l || k === lengths.length - 1) return pointOn(a, b, l, left);
    left -= l;
  }
  return { at: pts[0]!, dir: [1, 0] };
}

/**
 * The side of a line its label is tried on first: in the hollow of a link that bows (outside a ring of curved links,
 * which bow in), else above a line across, right of a line down.
 */
function firstSide(dir: Pt, bow: Pt): Pt {
  const normal: Pt = [-dir[1], dir[0]];
  const flipped: Pt = [-normal[0], -normal[1]];
  const bowing = Math.hypot(bow[0], bow[1]) > 1;
  if (bowing) return normal[0] * bow[0] + normal[1] * bow[1] <= 0 ? normal : flipped;
  const upOrRight = normal[1] < -1e-6 || (Math.abs(normal[1]) <= 1e-6 && normal[0] > 0);
  return upOrRight ? normal : flipped;
}

/** How far a run of points bows out from the straight line between its ends, at its middle. */
function bowOf(pts: Pt[]): Pt {
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const { at } = along(pts, 0.5);
  return [at[0] - (first[0] + last[0]) / 2, at[1] - (first[1] + last[1]) / 2];
}

/** The centre of a label of a size beside a line at `at`, out to one side, its box `gap` clear of the line. */
function besideAt(at: Pt, side: Pt, size: Pt, gap: number): Pt {
  const away = Math.abs(side[0]) * (size[0] / 2) + Math.abs(side[1]) * (size[1] / 2) + gap;
  return [at[0] + side[0] * away, at[1] + side[1] * away];
}

/** The points a line is drawn through, its curves sampled. */
export function drawnPoints(item: Item): Pt[] {
  // A link drawn straight or square is its points (the usual case: no steps to build).
  if (item.shape.kind === "link" && item.shape.route !== "curved") return item.shape.pts;
  const steps = stepsOf(item.shape);
  if (!steps || steps.length < 2) return [];
  const curved = steps.some((s) => s.op === "Q" || s.op === "C");
  if (!curved && item.shape.kind === "link") return item.shape.pts;
  return sampleSteps(steps, 8);
}

function hasHeads(item: Item): boolean {
  return "heads" in item.shape && item.shape.heads !== "none";
}

/**
 * Where a line's label goes, around the line's own origin: where layout put a link's; for any other line (a labelled
 * arrow), beside its middle, above it or right of it, past its head.
 */
export function lineLabelAt(item: Item): Pt | undefined {
  if (item.shape.kind === "link") return item.shape.labelAt;
  const pts = drawnPoints(item);
  if (pts.length < 2) return undefined;
  const { at, dir } = along(pts, 0.5);
  const side = firstSide(dir, bowOf(pts));
  const gap = hasHeads(item) ? BESIDE_HEADED : BESIDE;
  return besideAt(at, side, drawnLabelSize(item), gap);
}

/** The box of an arrowhead whose tip is at `tip`, arriving from `from`. */
function headBox(tip: Pt, from: Pt, width: number): Box {
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const u: Pt = [(tip[0] - from[0]) / len, (tip[1] - from[1]) / len];
  const size = headLength(width);
  const half = size * 0.42;
  const back: Pt = [tip[0] - u[0] * size, tip[1] - u[1] * size];
  const corners: Pt[] = [tip, [back[0] - u[1] * half, back[1] + u[0] * half], [back[0] + u[1] * half, back[1] - u[0] * half]];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The tip of a head at the end of a run of points, drawn short of a link's target by the target gap. */
function tipAt(end: Pt, before: Pt, gap: number): Pt {
  const len = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1;
  const cut = Math.min(gap, len / 3);
  return [end[0] - ((end[0] - before[0]) / len) * cut, end[1] - ((end[1] - before[1]) / len) * cut];
}

/** The boxes of every arrowhead drawn, on the page, with the line each belongs to. */
export function arrowheadBoxes(scene: Scene): { item: Item; box: Box }[] {
  const out: { item: Item; box: Box }[] = [];
  for (const item of scene.items) {
    if (item.hidden || !("heads" in item.shape) || item.shape.heads === "none") continue;
    const pts = drawnPoints(item).map((p): Pt => [p[0] + item.x, p[1] + item.y]);
    if (pts.length < 2) continue;
    const heads = item.shape.heads;
    const gap = item.shape.kind === "link" ? TARGET_GAP : 0;
    const width = item.style.width;
    if (heads === "end" || heads === "both") {
      const end = pts[pts.length - 1]!;
      const before = pts[pts.length - 2]!;
      out.push({ item, box: headBox(tipAt(end, before, gap), before, width) });
    }
    if (heads === "start" || heads === "both") {
      const start = pts[0]!;
      const next = pts[1]!;
      out.push({ item, box: headBox(tipAt(start, next, gap), next, width) });
    }
  }
  return out;
}

/** The points beside a link a label is tried at, with the link's direction there: from its middle out, then along each stretch. */
function anchors(pts: Pt[]): { at: Pt; dir: Pt }[] {
  const out = ALONG.map((share) => along(pts, share));
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    for (const t of ALONG_STRETCH) out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir });
  }
  return out;
}

/**
 * Where a link's label could go, best first: just beside the link, on its first side then the other, at each anchor;
 * then a label's depth further out, twice (past a link running alongside, too close to have a label between).
 */
function* spots(link: Item, pts: Pt[]): Generator<Pt> {
  const size = drawnLabelSize(link);
  const bow = bowOf(pts);
  const tried = anchors(pts);
  for (let ring = 0; ring < 3; ring++) {
    for (const { at, dir } of tried) {
      const side = firstSide(dir, bow);
      const other: Pt = [-side[0], -side[1]];
      // A label's own depth across the line, and a little more, for each ring out.
      const depth = Math.abs(side[0]) * size[0] + Math.abs(side[1]) * size[1] + CLEARANCE;
      const gap = BESIDE + ring * depth;
      yield besideAt(at, side, size, gap);
      yield besideAt(at, other, size, gap);
    }
  }
}

/**
 * The most tests of a label's spot against a thing near it, over all of a sketch's labels: a cap on the work, so a
 * dense sketch can't hold up its reader. Far above what any readable sketch needs; each label may spend its share of
 * what is left, and past that keeps the best spot it has found.
 */
export const LABEL_WORK = 20_000;
/** The least side of a cell of the grid things are found by, and the most cells across or down. */
const CELL = 48;
const MAX_CELLS = 64;

/** A coarse grid over the picture: the things in each cell, so a spot is tested only against what is near it. */
interface Grid {
  x0: number;
  y0: number;
  size: number;
  cells: Map<number, number[]>;
}

function makeGrid(extent: Box): Grid {
  const size = Math.max(CELL, (extent.x1 - extent.x0) / MAX_CELLS, (extent.y1 - extent.y0) / MAX_CELLS);
  return { x0: extent.x0, y0: extent.y0, size, cells: new Map() };
}

/** The cell a coordinate falls in, along one axis; anything past the grid's edge is in its edge cell. */
function cellAt(v: number, origin: number, size: number): number {
  return Math.min(MAX_CELLS - 1, Math.max(0, Math.floor((v - origin) / size)));
}

function addToCell(grid: Grid, cx: number, cy: number, id: number): void {
  const key = cy * MAX_CELLS + cx;
  const cell = grid.cells.get(key);
  if (cell === undefined) grid.cells.set(key, [id]);
  else if (cell[cell.length - 1] !== id) cell.push(id);
}

/** Puts a thing in every cell its box covers. */
function addBox(grid: Grid, id: number, box: Box): void {
  const cx0 = cellAt(box.x0, grid.x0, grid.size);
  const cx1 = cellAt(box.x1, grid.x0, grid.size);
  const cy0 = cellAt(box.y0, grid.y0, grid.size);
  const cy1 = cellAt(box.y1, grid.y0, grid.size);
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) addToCell(grid, cx, cy, id);
}

/** Puts a line in the cells it passes: those of its box when it runs square, else those it is seen in, a quarter cell at a time. */
function addLine(grid: Grid, id: number, a: Pt, b: Pt): void {
  const square = a[0] === b[0] || a[1] === b[1];
  if (square) {
    addBox(grid, id, boxOfLine(a, b));
    return;
  }
  const steps = Math.ceil((4 * Math.hypot(b[0] - a[0], b[1] - a[1])) / grid.size);
  for (let k = 0; k <= steps; k++) {
    const x = a[0] + ((b[0] - a[0]) * k) / steps;
    const y = a[1] + ((b[1] - a[1]) * k) / steps;
    addToCell(grid, cellAt(x, grid.x0, grid.size), cellAt(y, grid.y0, grid.size), id);
  }
}

function boxOfLine(a: Pt, b: Pt): Box {
  return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}

/** What a label must keep off, and the lines it should keep off if it can, each found through a grid. */
class Obstacles {
  /** Shapes, labels and arrowheads: a label covering any of these is a fault. */
  solids: Box[] = [];
  /** Every link's stretches: a label crossing one hides part of it. */
  lines: [Pt, Pt][] = [];
  solidGrid: Grid;
  lineGrid: Grid;
  /** The query each thing was last tested in, so one in several cells is tested once. */
  solidSeen: number[] = [];
  lineSeen: number[] = [];
  query = 0;
  /** Tests done so far, against `LABEL_WORK`. */
  work = 0;

  constructor(extent: Box) {
    this.solidGrid = makeGrid(extent);
    this.lineGrid = makeGrid(extent);
  }

  addSolid(box: Box): void {
    addBox(this.solidGrid, this.solids.length, box);
    this.solids.push(box);
    this.solidSeen.push(-1);
  }

  addLine(a: Pt, b: Pt): void {
    addLine(this.lineGrid, this.lines.length, a, b);
    this.lines.push([a, b]);
    this.lineSeen.push(-1);
  }

  /** The ids in the cells a box covers, each once. */
  near(grid: Grid, seen: number[], box: Box): number[] {
    this.query++;
    const found: number[] = [];
    const cx0 = cellAt(box.x0, grid.x0, grid.size);
    const cx1 = cellAt(box.x1, grid.x0, grid.size);
    const cy0 = cellAt(box.y0, grid.y0, grid.size);
    const cy1 = cellAt(box.y1, grid.y0, grid.size);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const id of grid.cells.get(cy * MAX_CELLS + cx) ?? []) {
          if (seen[id] === this.query) continue;
          seen[id] = this.query;
          found.push(id);
        }
      }
    }
    return found;
  }

  /** How much of the solid things a box covers, reckoning no further than past `enough`. */
  covered(box: Box, enough: number): number {
    let sum = 0;
    for (const id of this.near(this.solidGrid, this.solidSeen, box)) {
      this.work++;
      sum += overlap(box, this.solids[id]!);
      if (sum > enough) break;
    }
    return sum;
  }

  /** How many lines a box crosses, counting no further than `enough`. */
  linesCrossed(box: Box, enough: number): number {
    let count = 0;
    for (const id of this.near(this.lineGrid, this.lineSeen, box)) {
      this.work++;
      const [a, b] = this.lines[id]!;
      if (segmentHitsBox(a, b, box, 0)) count++;
      if (count >= enough) break;
    }
    return count;
  }
}

/**
 * The best spot for a label: covering the least, then crossing the fewest lines, then the earliest tried. Once the
 * work it may spend (up to `until`) is spent, the best so far, or the first spot untested.
 */
function bestSpot(link: Item, pts: Pt[], obstacles: Obstacles, until: number): Pt | undefined {
  let best: Pt | undefined;
  let leastCover = Infinity;
  let fewestLines = Infinity;
  const [w, h] = drawnLabelSize(link);
  for (const spot of spots(link, pts)) {
    if (obstacles.work >= until) return best ?? spot;
    const box = { x0: spot[0] - w / 2, y0: spot[1] - h / 2, x1: spot[0] + w / 2, y1: spot[1] + h / 2 };
    const cover = obstacles.covered(box, leastCover);
    if (cover > leastCover) continue;
    // A spot covering as much as the best so far is only better if it crosses fewer lines: no need to count past that.
    const enough = cover < leastCover ? Infinity : fewestLines;
    const lines = obstacles.linesCrossed(box, enough);
    const better = cover < leastCover || lines < fewestLines;
    if (!better) continue;
    best = spot;
    leastCover = cover;
    fewestLines = lines;
    if (cover === 0 && lines === 0) break;
  }
  return best;
}

/** Every drawn shape, every labelled arrow's label and every arrowhead: what a link's label must keep off. */
function solidBoxes(scene: Scene, byName: Names): Box[] {
  const boxes: Box[] = [];
  for (const item of scene.items) {
    if (item.hidden || item.shape.kind === "link" || item.shape.kind === "group") continue;
    const box = boxOf(item, byName);
    if (box) boxes.push(grow(box, CLEARANCE));
    const at = item.label && "pts" in item.shape ? lineLabelAt(item) : undefined;
    if (at) boxes.push(grow(labelBoxAt(item, [item.x + at[0], item.y + at[1]]), CLEARANCE));
  }
  for (const head of arrowheadBoxes(scene)) boxes.push(head.box);
  return boxes;
}

/** The box round every solid thing and every link's points, a margin out for labels beside them. */
function extentOf(solids: Box[], links: { pts: Pt[] }[]): Box {
  const extent = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const take = (x: number, y: number): void => {
    extent.x0 = Math.min(extent.x0, x);
    extent.y0 = Math.min(extent.y0, y);
    extent.x1 = Math.max(extent.x1, x);
    extent.y1 = Math.max(extent.y1, y);
  };
  for (const b of solids) {
    take(b.x0, b.y0);
    take(b.x1, b.y1);
  }
  for (const { pts } of links) for (const p of pts) take(p[0], p[1]);
  return grow(extent, 2 * CELL);
}

/**
 * Gives each labelled link a spot beside it that covers no shape, label or arrowhead, if there is one along it.
 * Returns the tests it took (at most `LABEL_WORK`, and one spot's worth more).
 */
export function placeLinkLabels(scene: Scene, byName: Names): number {
  if (!scene.items.some((it) => it.shape.kind === "link" && it.label && !it.hidden)) return 0;
  const links = scene.items.filter((it) => it.shape.kind === "link" && !it.hidden).map((item) => ({ item, pts: drawnPoints(item) }));
  const solids = solidBoxes(scene, byName);
  const obstacles = new Obstacles(extentOf(solids, links));
  for (const box of solids) obstacles.addSolid(box);
  for (const { pts } of links) for (let k = 1; k < pts.length; k++) obstacles.addLine(pts[k - 1]!, pts[k]!);
  const labelled = links.filter(({ item, pts }) => item.label && pts.length >= 2);
  labelled.forEach(({ item, pts }, k) => {
    if (item.shape.kind !== "link") return;
    // Each label may spend its share of what work is left, so a dense sketch's last labels still get theirs.
    const share = (LABEL_WORK - obstacles.work) / (labelled.length - k);
    const at = bestSpot(item, pts, obstacles, obstacles.work + share);
    item.shape.labelAt = at;
    if (at) obstacles.addSolid(grow(labelBoxAt(item, at), CLEARANCE));
  });
  return obstacles.work;
}
