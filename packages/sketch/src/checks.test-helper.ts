import { type Box, boxOf, labelSize, segmentHitsBox } from "./geometry.ts";
import { arrowheadBoxes, drawnPoints, labelBoxAt, lineLabelAt } from "./labels.ts";
import type { Item, Pt, Scene } from "./types.ts";

/**
 * Checks of a drawn sketch's layout, for the tests and the gallery's numbers: links crossing each other or a shape,
 * labels on something, and anything outside the picture. Plain functions, no test runner, so a script can use them.
 */

type Names = ReadonlyMap<string, Item>;

function byNameOf(scene: Scene): Names {
  return new Map(scene.items.map((it) => [it.name, it]));
}

function linksOf(scene: Scene): Item[] {
  return scene.items.filter((it) => it.shape.kind === "link" && !it.hidden);
}

/** Where two segments cross, as shares along each; undefined when they are parallel. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | undefined {
  const r: Pt = [b[0] - a[0], b[1] - a[1]];
  const s: Pt = [d[0] - c[0], d[1] - c[1]];
  const cross = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(cross) < 1e-9) return undefined;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / cross;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / cross;
  return [t, u];
}

/** Whether two parallel segments lie along one line and share a stretch of it: one drawn over the other. */
function runTogether(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-9) return false;
  const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  // How far `c` is off the line through `a` and `b`: apart by under half a pixel is drawn over.
  const off = Math.abs((c[0] - a[0]) * dir[1] - (c[1] - a[1]) * dir[0]);
  if (off > 0.5) return false;
  const alongOf = (p: Pt) => (p[0] - a[0]) * dir[0] + (p[1] - a[1]) * dir[1];
  const lo = Math.max(0, Math.min(alongOf(c), alongOf(d)));
  const hi = Math.min(len, Math.max(alongOf(c), alongOf(d)));
  return hi - lo > 1e-6;
}

/** Whether two segments cross inside both (touching at an end doesn't count), or run one over the other. */
function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const at = meet(a, b, c, d);
  if (!at) return runTogether(a, b, c, d);
  const inside = (v: number) => v > 1e-6 && v < 1 - 1e-6;
  return inside(at[0]) && inside(at[1]);
}

/** How many times links cross each other. */
export function linkCrossings(scene: Scene): number {
  const lines = linksOf(scene).map(drawnPoints);
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      for (let p = 1; p < a.length; p++) {
        for (let q = 1; q < b.length; q++) if (segmentsCross(a[p - 1]!, a[p]!, b[q - 1]!, b[q]!)) count++;
      }
    }
  }
  return count;
}

/** The instance a name belongs to: `l1` for `l1.a`. */
function rootOf(name: string): string {
  return name.split(".")[0]!;
}

/** Every drawn item that isn't a link or a group: what a link or a label must keep off. */
function drawnShapes(scene: Scene): Item[] {
  return scene.items.filter((it) => !it.hidden && it.shape.kind !== "link" && it.shape.kind !== "group");
}

/** Every link that passes through a shape that isn't part of either of its ends. */
export function linksThroughShapes(scene: Scene): string[] {
  const byName = byNameOf(scene);
  const found = new Set<string>();
  for (const link of linksOf(scene)) {
    if (link.shape.kind !== "link") continue;
    const ends = [rootOf(link.shape.from), rootOf(link.shape.to)];
    const pts = drawnPoints(link);
    for (const it of drawnShapes(scene)) {
      if (ends.includes(rootOf(it.name))) continue;
      const box = boxOf(it, byName)!;
      for (let k = 1; k < pts.length; k++) {
        if (segmentHitsBox(pts[k - 1]!, pts[k]!, box, 0.5)) found.add(`${link.name} through ${it.name}`);
      }
    }
  }
  return [...found];
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Every line's label (a link's, or a labelled arrow's), with its box as drawn. */
export function lineLabels(scene: Scene): { item: Item; box: Box }[] {
  return scene.items.flatMap((item) => {
    if (!item.label || item.hidden || !("pts" in item.shape)) return [];
    const at = lineLabelAt(item);
    if (!at) return [];
    return [{ item, box: labelBoxAt(item, [item.x + at[0], item.y + at[1]]) }];
  });
}

/** Every line label that a line (its own or another's) runs through. */
export function labelsOnLines(scene: Scene): string[] {
  const labels = lineLabels(scene);
  const found: string[] = [];
  for (const line of scene.items) {
    if (line.hidden || !("pts" in line.shape)) continue;
    const pts = drawnPoints(line).map((p): Pt => [p[0] + line.x, p[1] + line.y]);
    for (const { item, box } of labels) {
      for (let k = 1; k < pts.length; k++) {
        if (!segmentHitsBox(pts[k - 1]!, pts[k]!, box, 0)) continue;
        found.push(`"${item.label}" on ${line.name}`);
        break;
      }
    }
  }
  return found;
}

/** Every line label that covers another label, a shape (its outline or its own label) or an arrowhead. */
export function labelsOnThings(scene: Scene): string[] {
  const byName = byNameOf(scene);
  const labels = lineLabels(scene);
  const found: string[] = [];
  labels.forEach((a, i) => {
    for (const b of labels.slice(i + 1)) if (overlaps(a.box, b.box)) found.push(`"${a.item.label}" on "${b.item.label}"`);
    for (const it of drawnShapes(scene)) {
      if (it === a.item) continue;
      // A text's box is its letters; any other shape's, its outline.
      if (overlaps(a.box, boxOf(it, byName)!)) found.push(`"${a.item.label}" on ${it.name}`);
    }
    for (const head of arrowheadBoxes(scene)) if (overlaps(a.box, head.box)) found.push(`"${a.item.label}" on the head of ${head.item.name}`);
  });
  return found;
}

/** The picture's own box (its viewBox moved back by the translation of its contents) from a still's SVG. */
function pictureBox(svg: string): Box {
  const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!.map(Number);
  const shift = /<g transform="translate\((-?[\d.]+) (-?[\d.]+)\)">/.exec(svg);
  const dx = shift ? Number(shift[1]) : 0;
  const dy = shift ? Number(shift[2]) : 0;
  return { x0: -dx, y0: -dy, x1: w! - dx, y1: h! - dy };
}

function within(inner: Box, outer: Box): boolean {
  const slack = 0.01;
  return inner.x0 >= outer.x0 - slack && inner.y0 >= outer.y0 - slack && inner.x1 <= outer.x1 + slack && inner.y1 <= outer.y1 + slack;
}

/** Everything drawn, shapes, their labels and lines' labels, that falls outside a still's picture. */
export function outsidePicture(scene: Scene, svg: string): string[] {
  const byName = byNameOf(scene);
  const picture = pictureBox(svg);
  const found: string[] = [];
  for (const it of scene.items) {
    if (it.hidden || it.shape.kind === "group") continue;
    const box = boxOf(it, byName);
    if (box && !within(box, picture)) found.push(it.name);
    if (it.label && !("pts" in it.shape)) {
      const [w, h] = labelSize(it);
      const label = { x0: it.x - w / 2, y0: it.y - h / 2, x1: it.x + w / 2, y1: it.y + h / 2 };
      if (!within(label, picture)) found.push(`the label of ${it.name}`);
    }
  }
  for (const { item, box } of lineLabels(scene)) if (!within(box, picture)) found.push(`"${item.label}"`);
  return found;
}
