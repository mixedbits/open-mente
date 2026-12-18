import { type Box, boxOf, pillSize, sampleSteps, stepsOf } from "./geometry.ts";
import type { Item, Pt, Scene } from "./types.ts";

/**
 * Room for links' labels (D143). Shapes placed side by side are spread far enough apart for the labels of the links
 * between them, and each link's label is put where it covers no shape and no other label: beside its line, or on it,
 * backed by a paper-coloured pill.
 */

type Names = ReadonlyMap<string, Item>;

/** Clear space either side of a label along its link, before a shape or an arrowhead. */
const LABEL_SPACE = 10;
/** An arrowhead and the margin a link leaves before a shape. */
const ARROW_ROOM = 10;
/** The least gap between two linked shapes, so the arrow between them is long enough to read. */
const LINKED_GAP = 32;
/** How far a label keeps from a shape or another label. */
const CLEARANCE = 4;
/** Where along its link a label is tried, as a share of the link's length: the middle first. */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7];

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

/** A label's box as drawn, pill and all, centred at `at`. */
export function labelBoxAt(link: Item, at: Pt): Box {
  const [w, h] = pillSize(link);
  return { x0: at[0] - w / 2, y0: at[1] - h / 2, x1: at[0] + w / 2, y1: at[1] + h / 2 };
}

/** The boxes of every drawn shape that isn't a link: what a label mustn't cover. */
function shapeBoxes(scene: Scene, byName: Names): Box[] {
  const boxes: Box[] = [];
  for (const item of scene.items) {
    if (item.hidden || item.shape.kind === "link" || item.shape.kind === "group") continue;
    const box = boxOf(item, byName);
    if (box) boxes.push(grow(box, CLEARANCE));
  }
  return boxes;
}

/** The point a share of the way along a run of points, and the direction there. */
function along(pts: Pt[], share: number): { at: Pt; dir: Pt } {
  const lengths = pts.slice(1).map((p, k) => Math.hypot(p[0] - pts[k]![0], p[1] - pts[k]![1]));
  let left = lengths.reduce((sum, l) => sum + l, 0) * share;
  for (let k = 0; k < lengths.length; k++) {
    const l = lengths[k]!;
    const a = pts[k]!;
    const b = pts[k + 1]!;
    if (left <= l || k === lengths.length - 1) {
      const t = l ? Math.min(1, left / l) : 0;
      return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: l ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [1, 0] };
    }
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

/**
 * Where a link's label could go, best first: beside the line (above it, or right of it), then the other side, then
 * on the line itself on its pill, at each share of the way from the middle out. Beside, the whole arrow stays seen.
 */
function spots(link: Item): Pt[] {
  const steps = stepsOf(link.shape);
  if (!steps || steps.length < 2) return [];
  const pts = sampleSteps(steps, 8);
  const [w, h] = pillSize(link);
  const bow = bowOf(pts);
  const out: Pt[] = [];
  for (const share of ALONG) {
    const { at, dir } = along(pts, share);
    const side = firstSide(dir, bow);
    // Out from the line by half the label's extent that way, and a little more.
    const away = Math.abs(side[0]) * (w / 2) + Math.abs(side[1]) * (h / 2) + CLEARANCE;
    out.push([at[0] + side[0] * away, at[1] + side[1] * away], [at[0] - side[0] * away, at[1] - side[1] * away], at);
  }
  return out;
}

/** How much a label at a spot covers of shapes and labels already placed. */
function covered(box: Box, blocked: Box[]): number {
  return blocked.reduce((sum, b) => sum + overlap(box, b), 0);
}

/** The best spot for a label: the first that covers nothing, else the one that covers least. */
function bestSpot(link: Item, blocked: Box[]): Pt | undefined {
  let best: Pt | undefined;
  let least = Infinity;
  for (const spot of spots(link)) {
    const cover = covered(labelBoxAt(link, spot), blocked);
    if (cover === 0) return spot;
    if (cover < least) {
      least = cover;
      best = spot;
    }
  }
  return best;
}

/**
 * Gives each labelled link that layout didn't place a label for (`layout graph` places its own) a spot that covers
 * no shape and no label placed before it, if there is one along it.
 */
export function placeLinkLabels(scene: Scene, byName: Names): void {
  const blocked = shapeBoxes(scene, byName);
  const pending: Item[] = [];
  for (const item of scene.items) {
    if (item.shape.kind !== "link" || !item.label || item.hidden) continue;
    if (item.shape.labelAt) blocked.push(grow(labelBoxAt(item, item.shape.labelAt), CLEARANCE));
    else pending.push(item);
  }
  for (const link of pending) {
    if (link.shape.kind !== "link") continue;
    const at = bestSpot(link, blocked);
    if (!at) continue;
    link.shape.labelAt = at;
    blocked.push(grow(labelBoxAt(link, at), CLEARANCE));
  }
}
