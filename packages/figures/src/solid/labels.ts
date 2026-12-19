/**
 * Places the short labels that sit in the picture itself: the name of a vector at its side, a dimension by its
 * line, a letter at a point. Each asks for a spot beside what it names; it gets the nearest one that is clear of
 * the labels already placed and of the lines drawn through the scene.
 */
import type { Box, Pt } from "../svg.ts";
import { esc, n } from "../svg.ts";
import { measure, type Weight } from "../text.ts";

export type LabelStyle = { size: number; weight: Weight; fill: string; italic?: boolean };

export type LabelRequest = {
  text: string;
  /** The point the label belongs to. */
  anchor: Pt;
  /** The direction it would rather sit in from there (a unit vector on the page). */
  prefer: Pt;
  /** Clear space kept between the anchor and the label. */
  gap: number;
  style: LabelStyle;
};

export type PlacedLabel = { request: LabelRequest; box: Box };

/** A straight stroke of the picture that a label should stay off. */
export type Stroke = { a: Pt; b: Pt };

/** The turns tried from the preferred direction, nearest first. */
const TURNS = [0, 40, -40, 80, -80, 125, -125, 180];

function rotated(direction: Pt, degrees: number): Pt {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: direction.x * cos - direction.y * sin, y: direction.x * sin + direction.y * cos };
}

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return w * h;
}

/** Whether the stroke passes through the box: it is clipped to the box's four sides in turn. */
function strokeMeets(stroke: Stroke, box: Box): boolean {
  let from = 0;
  let to = 1;
  const dx = stroke.b.x - stroke.a.x;
  const dy = stroke.b.y - stroke.a.y;
  const clips: [number, number][] = [
    [-dx, stroke.a.x - box.x],
    [dx, box.x + box.w - stroke.a.x],
    [-dy, stroke.a.y - box.y],
    [dy, box.y + box.h - stroke.a.y],
  ];
  for (const [p, q] of clips) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) from = Math.max(from, t);
    else to = Math.min(to, t);
    if (from > to) return false;
  }
  return true;
}

export function labelSize(request: LabelRequest): { w: number; h: number } {
  return { w: measure(request.text, request.style.size, request.style.weight) + 2, h: request.style.size * 1.25 };
}

function boxAt(request: LabelRequest, direction: Pt): Box {
  const { w, h } = labelSize(request);
  // Pushed out until the whole box, not only its centre, is `gap` clear of the anchor.
  const reach = request.gap + Math.abs(direction.x) * (w / 2) + Math.abs(direction.y) * (h / 2);
  return { x: request.anchor.x + direction.x * reach - w / 2, y: request.anchor.y + direction.y * reach - h / 2, w, h };
}

/** Places `requests` in order; earlier ones keep their spot. */
export function placeLabels(requests: readonly LabelRequest[], strokes: readonly Stroke[], taken: readonly Box[] = []): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const boxes: Box[] = [...taken];
  for (const request of requests) {
    let best: Box | undefined;
    let bestCost = Infinity;
    TURNS.forEach((turn, rank) => {
      const box = boxAt(request, rotated(request.prefer, turn));
      // A little room round the text counts as part of it, so a line does not graze the letters.
      const padded = { x: box.x - 2, y: box.y - 1, w: box.w + 4, h: box.h + 2 };
      let cost = rank;
      for (const other of boxes) cost += overlap(padded, other) * 2;
      for (const stroke of strokes) if (strokeMeets(stroke, padded)) cost += 12;
      if (cost < bestCost) {
        bestCost = cost;
        best = box;
      }
    });
    if (best === undefined) continue;
    boxes.push(best);
    placed.push({ request, box: best });
  }
  return placed;
}

/** A placed label as text with a halo of the surface's colour, so it reads over a solid or a line. */
export function drawLabel(label: PlacedLabel, halo: string): string {
  const { box, request } = label;
  const { style } = request;
  const weight = style.weight === 400 ? "" : ` font-weight="${style.weight}"`;
  const italic = style.italic ? ` font-style="italic"` : "";
  const x = box.x + box.w / 2;
  const baseline = box.y + box.h / 2 + style.size * 0.35;
  return (
    `<text x="${n(x)}" y="${n(baseline)}" font-size="${n(style.size)}"${weight}${italic} text-anchor="middle" ` +
    `stroke="${halo}" stroke-width="4" stroke-linejoin="round" paint-order="stroke" fill="${style.fill}">${esc(request.text)}</text>`
  );
}
