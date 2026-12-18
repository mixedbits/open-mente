import { type Box, boxOf, centre, edgePoint, leaves, moveBy, union } from "./geometry.ts";
import { applyRoute, arrangeGraph, prepareGraphs, type Routed } from "./graph-layout.ts";
import { placeLinkLabels, roomAnyWay, roomBetween } from "./labels.ts";
import type { Item, Placement, Pt, Scene } from "./types.ts";

/**
 * Puts things where the sketch says, relative to each other: what has no place is set in a row across the middle,
 * then each placement line is applied in order, then links are routed between the shapes they join and their labels
 * placed. A gap given is the least: linked shapes side by side are spread for the labels between them.
 */

const GAP = 12;
const MARGIN = 2;

type Names = ReadonlyMap<string, Item>;
/** The links of the scene being laid out: what the gaps between shapes make room for. */
type Links = Item[];

function size(b: Box): Pt {
  return [b.x1 - b.x0, b.y1 - b.y0];
}

function moveCentreTo(item: Item, to: Pt, byName: Names): void {
  const b = boxOf(item, byName);
  if (!b) return;
  const c = centre(b);
  moveBy(item, [to[0] - c[0], to[1] - c[1]], byName);
}

function boxes(names: string[], byName: Names): { item: Item; box: Box }[] {
  return names.flatMap((n) => {
    const item = byName.get(n);
    const box = item && boxOf(item, byName);
    return item && box ? [{ item, box }] : [];
  });
}

/** Shapes with no place given, side by side across the middle of the canvas; returns the row's box. */
function autoRow(scene: Scene, byName: Names, links: Links): Box | undefined {
  const loose = scene.items.filter((it) => !it.placed && !it.hidden && it.shape.kind !== "link");
  if (!loose.length) return undefined;
  const names = loose.map((it) => it.name);
  arrangeLine(names, byName, links, "row", GAP, [scene.width / 2, scene.height / 2]);
  return union(boxes(names, byName).map(({ box }) => box));
}

/** A row or column: centred on `at` if given, else starting where its first item is. */
function arrangeLine(names: string[], byName: Names, links: Links, kind: "row" | "column", gap: number, at?: Pt): void {
  const list = boxes(names, byName);
  const first = list[0];
  if (!first) return;
  const axis = kind === "row" ? 0 : 1;
  // The gap before each item: the one given, or more for the labels of links to the item before it.
  const gaps = list.map(({ item }, k) => (k ? Math.max(gap, roomBetween(list[k - 1]!.item.name, item.name, axis, links)) : 0));
  const total = list.reduce((sum, { box }) => sum + size(box)[axis], 0) + gaps.reduce((sum, g) => sum + g, 0);
  const firstCentre = centre(first.box);
  const cross = at ? at[1 - axis]! : firstCentre[1 - axis]!;
  let cursor = at ? at[axis]! - total / 2 : first.box[axis ? "y0" : "x0"];
  list.forEach(({ item, box }, k) => {
    cursor += gaps[k]!;
    const length = size(box)[axis]!;
    const mid = cursor + length / 2;
    moveCentreTo(item, axis === 0 ? [mid, cross] : [cross, mid], byName);
    cursor += length;
  });
}

/** The most room any two neighbours in a grid need, across (a row's) or down (a column's). */
function gridRoom(names: string[], columns: number, axis: 0 | 1, links: Links): number {
  let room = 0;
  const step = axis === 0 ? 1 : columns;
  for (let k = step; k < names.length; k++) {
    const sameRow = axis === 1 || k % columns !== 0;
    if (sameRow) room = Math.max(room, roomBetween(names[k - step]!, names[k]!, axis, links));
  }
  return room;
}

function grid(p: Extract<Placement, { kind: "grid" }>, byName: Names, links: Links): void {
  const list = boxes(p.names, byName);
  const first = list[0];
  if (!first) return;
  const cellW = Math.max(...list.map(({ box }) => size(box)[0]));
  const cellH = Math.max(...list.map(({ box }) => size(box)[1]));
  const columns = Math.min(p.columns, list.length);
  const rows = Math.ceil(list.length / columns);
  const names = list.map(({ item }) => item.name);
  const gapX = Math.max(p.gap, gridRoom(names, columns, 0, links));
  const gapY = Math.max(p.gap, gridRoom(names, columns, 1, links));
  const width = columns * cellW + (columns - 1) * gapX;
  const height = rows * cellH + (rows - 1) * gapY;
  const left = p.at ? p.at[0] - width / 2 : first.box.x0;
  const top = p.at ? p.at[1] - height / 2 : first.box.y0;
  list.forEach(({ item }, k) => {
    const col = k % columns;
    const row = Math.floor(k / columns);
    moveCentreTo(item, [left + col * (cellW + gapX) + cellW / 2, top + row * (cellH + gapY) + cellH / 2], byName);
  });
}

/** The radius at which a ring's neighbours are `apart` from edge to edge (the chord between their centres). */
function radiusFor(count: number, apart: number): number {
  if (count < 2) return 0;
  return apart / (2 * Math.sin(Math.PI / count));
}

function ring(p: Extract<Placement, { kind: "ring" }>, byName: Names, scene: Scene, links: Links): void {
  const list = boxes(p.names, byName);
  if (!list.length) return;
  const biggest = Math.max(...list.map(({ box }) => Math.max(...size(box))));
  // Neighbours linked round the ring are spread for their labels; a radius given is the least.
  const names = list.map(({ item }) => item.name);
  const room = Math.max(0, ...names.map((name, k) => roomAnyWay(name, names[(k + 1) % names.length]!, links)));
  const forLabels = room ? radiusFor(list.length, biggest + room) : 0;
  const r = Math.max(p.r ?? Math.max(30, (list.length * (biggest + GAP)) / (2 * Math.PI)), forLabels);
  const at = p.at ?? [scene.width / 2, scene.height / 2];
  list.forEach(({ item }, k) => {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / list.length;
    moveCentreTo(item, [at[0] + r * Math.cos(a), at[1] + r * Math.sin(a)], byName);
  });
}

function beside(p: Extract<Placement, { kind: "beside" }>, byName: Names, links: Links): void {
  const [subject, anchor] = boxes([p.subject, p.anchor], byName);
  if (!subject || !anchor || subject.item === anchor.item) return;
  const [w, h] = size(subject.box);
  const [ax, ay] = centre(anchor.box);
  const a = anchor.box;
  const axis = p.side === "right" || p.side === "left" ? 0 : 1;
  const gap = Math.max(p.gap, roomBetween(subject.item.name, anchor.item.name, axis, links));
  const to: Record<typeof p.side, Pt> = {
    right: [a.x1 + gap + w / 2, ay],
    left: [a.x0 - gap - w / 2, ay],
    above: [ax, a.y0 - gap - h / 2],
    below: [ax, a.y1 + gap + h / 2],
  };
  moveCentreTo(subject.item, to[p.side], byName);
}

function align(p: Extract<Placement, { kind: "align" }>, byName: Names): void {
  const [ref, ...rest] = boxes(p.names, byName);
  if (!ref) return;
  const [rx, ry] = centre(ref.box);
  for (const { item, box } of rest) {
    const [cx, cy] = centre(box);
    const delta: Record<typeof p.edge, Pt> = {
      top: [0, ref.box.y0 - box.y0],
      bottom: [0, ref.box.y1 - box.y1],
      middle: [0, ry - cy],
      left: [ref.box.x0 - box.x0, 0],
      right: [ref.box.x1 - box.x1, 0],
      center: [rx - cx, 0],
    };
    moveBy(item, delta[p.edge], byName);
  }
}

function place(p: Placement, byName: Names, scene: Scene, links: Links): void {
  switch (p.kind) {
    case "beside":
      return beside(p, byName, links);
    case "inside": {
      const [subject, anchor] = boxes([p.subject, p.anchor], byName);
      if (subject && anchor) moveCentreTo(subject.item, centre(anchor.box), byName);
      return;
    }
    case "between": {
      const [subject, a, b] = boxes([p.subject, p.a, p.b], byName);
      if (!subject || !a || !b) return;
      const [ax, ay] = centre(a.box);
      const [bx, by] = centre(b.box);
      return moveCentreTo(subject.item, [(ax + bx) / 2, (ay + by) / 2], byName);
    }
    case "align":
      return align(p, byName);
    case "row":
    case "column":
      return arrangeLine(p.names, byName, links, p.kind, p.gap, p.at);
    case "grid":
      return grid(p, byName, links);
    case "ring":
      return ring(p, byName, scene, links);
    case "graph":
      return;
  }
}

function pull(from: Pt, toward: Pt, by: number): Pt {
  const d = Math.hypot(toward[0] - from[0], toward[1] - from[1]) || 1;
  return [from[0] + ((toward[0] - from[0]) / d) * by, from[1] + ((toward[1] - from[1]) / d) * by];
}

/**
 * How far short of a shape a link ends: a little, so an arrowhead doesn't touch its outline; none at a dot, or a def
 * that is only a dot (a wire's end, corner or junction), so lines joined through it meet.
 */
function marginAt(item: Item, byName: Names): number {
  const parts = [...leaves(item, byName)];
  const onlyDot = parts.length === 1 && parts[0]!.shape.kind === "dot";
  return onlyDot ? 0 : MARGIN;
}

/** A link's points, from the edge of one shape to the edge of the other. */
function route(link: Item, byName: Names): Pt[] {
  if (link.shape.kind !== "link") return [];
  const a = byName.get(link.shape.from);
  const b = byName.get(link.shape.to);
  const boxA = a && boxOf(a, byName);
  const boxB = b && boxOf(b, byName);
  if (!a || !b || !boxA || !boxB) return [];
  const ca = centre(boxA);
  const cb = centre(boxB);
  const marginA = marginAt(a, byName);
  const marginB = marginAt(b, byName);
  if (link.shape.route === "square") return square(boxA, boxB, marginA, marginB);
  const p0 = pull(edgePoint(a, boxA, cb), cb, marginA);
  const p1 = pull(edgePoint(b, boxB, ca), ca, marginB);
  if (link.shape.route === "straight") return [p0, p1];
  const mid: Pt = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
  const bend = 0.2;
  return [p0, [mid[0] - (p1[1] - p0[1]) * bend, mid[1] + (p1[0] - p0[0]) * bend], p1];
}

/** Out of the side that faces the other shape, across, and in. */
function square(a: Box, b: Box, marginA: number, marginB: number): Pt[] {
  const [ax, ay] = centre(a);
  const [bx, by] = centre(b);
  if (Math.abs(bx - ax) >= Math.abs(by - ay)) {
    const out = bx > ax ? a.x1 + marginA : a.x0 - marginA;
    const into = bx > ax ? b.x0 - marginB : b.x1 + marginB;
    const mid = (out + into) / 2;
    return [[out, ay], [mid, ay], [mid, by], [into, by]];
  }
  const out = by > ay ? a.y1 + marginA : a.y0 - marginA;
  const into = by > ay ? b.y0 - marginB : b.y1 + marginB;
  const mid = (out + into) / 2;
  return [[ax, out], [ax, mid], [bx, mid], [bx, into]];
}

/**
 * Whether a motion moves something to a point written in the sketch: its shapes are kept where the writer worked them
 * out (the gaps given, not spread for labels), so it still arrives where it was meant to.
 */
function movesToPoints(scene: Scene): boolean {
  return scene.motions.some((line) => line.motions.some((m) => m.verb === "move" && m.to !== undefined));
}

/** Fills in every position of a parsed scene. */
export function layout(scene: Scene): Scene {
  const byName: Names = new Map(scene.items.map((it) => [it.name, it]));
  const links = movesToPoints(scene) ? [] : scene.items.filter((it) => it.shape.kind === "link");
  prepareGraphs(scene, byName);
  // Each layout with no `at` goes under the row of loose shapes and the layouts before it.
  let above = autoRow(scene, byName, links);
  const routes = new Map<string, Routed>();
  for (const p of scene.placements) {
    if (p.kind !== "graph") place(p, byName, scene, links);
    else {
      const covered = arrangeGraph(p, scene, byName, above, routes);
      if (covered) above = union(above ? [above, covered] : [covered]);
    }
  }
  for (const it of scene.items) {
    if (it.shape.kind !== "link") continue;
    if (!applyRoute(it, byName, routes)) it.shape.pts = route(it, byName);
    it.x = 0;
    it.y = 0;
  }
  placeLinkLabels(scene, byName);
  return scene;
}
