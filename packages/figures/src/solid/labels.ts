/**
 * Places the short labels that sit in the picture itself: the name of a vector at its side, a dimension by its
 * line, a letter at a point. Each asks for a spot beside what it names; it gets the nearest one that is clear of
 * the labels already placed and of the lines drawn through the scene.
 */
import type { Box, Pt } from "../svg.ts";
import { esc, n } from "../svg.ts";
import { measure, type Weight } from "../text.ts";
import { outlined } from "../print.ts";

/**
 * `plain` text is in the theme's own ink, and may change to stay readable over a dark or a pale solid; coloured text
 * keeps its colour, in the brighter `onDark` over a dark solid.
 */
export type LabelStyle = { size: number; weight: Weight; fill: string; italic?: boolean; plain?: boolean; onDark?: string };

export type LabelRequest = {
  text: string;
  /** The point the label belongs to. */
  anchor: Pt;
  /** The direction it would rather sit in from there (a unit vector on the page). */
  prefer: Pt;
  /** Clear space kept between the anchor and the label. */
  gap: number;
  style: LabelStyle;
  /** What it names, the same from every camera: `v2/0` is the first label of the third vector. */
  id?: string;
  /** The step key of what it names, when a step can name that: the label then comes and goes with it. */
  key?: string;
};

/**
 * Where labels were put the last time the scene was drawn, by their ids. While a figure is being turned by hand
 * (`hold`) each label keeps the side it had, so none hops from one frame to the next; let go, they are placed afresh.
 */
export type Kept = { hold: boolean; turns: Map<string, number>; sides: Map<string, "left" | "right"> };

/** A placed label; `under` is the colour of the solid it lies over, when it lies over one. */
export type PlacedLabel = { request: LabelRequest; box: Box; under?: string };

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

/** Places `requests` in order; earlier ones keep their spot. `under` gives the colour of the solid at a point of the page, or nothing where the page is bare. */
export function placeLabels(requests: readonly LabelRequest[], strokes: readonly Stroke[], under: (p: Pt) => string | undefined, kept?: Kept): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const boxes: Box[] = [];
  for (const request of requests) {
    let best: Box | undefined;
    let bestCost = Infinity;
    let bestRank = 0;
    const held = kept?.hold === true && request.id !== undefined ? kept.turns.get(request.id) : undefined;
    TURNS.forEach((turn, rank) => {
      if (held !== undefined && rank !== held) return;
      const box = boxAt(request, rotated(request.prefer, turn));
      // A little room round the text counts as part of it, so a line does not graze the letters.
      const padded = { x: box.x - 2, y: box.y - 1, w: box.w + 4, h: box.h + 2 };
      let cost = rank;
      for (const other of boxes) cost += overlap(padded, other) * 2;
      for (const stroke of strokes) if (strokeMeets(stroke, padded)) cost += 12;
      // Over a solid it needs a halo to be read, and looks stuck on: worth a turn or two to avoid.
      if (under({ x: box.x + box.w / 2, y: box.y + box.h / 2 }) !== undefined) cost += 2.5;
      if (cost < bestCost) {
        bestCost = cost;
        best = box;
        bestRank = rank;
      }
    });
    if (best === undefined) continue;
    if (kept !== undefined && request.id !== undefined) kept.turns.set(request.id, bestRank);
    boxes.push(best);
    const label: PlacedLabel = { request, box: best };
    const beneath = under({ x: best.x + best.w / 2, y: best.y + best.h / 2 });
    if (beneath !== undefined) label.under = beneath;
    placed.push(label);
  }
  return placed;
}

/**
 * The placed labels that a stroke of the picture runs through all the same: no spot tried was clear of them. Only
 * a stroke through the letters themselves counts; one that grazes the box's edge does not spoil the reading.
 */
export function crossedLabels(placed: readonly PlacedLabel[], strokes: readonly Stroke[]): PlacedLabel[] {
  return placed.filter((label) => {
    const { x, y, w, h } = label.box;
    const letters = { x: x + 2.5, y: y + h * 0.28, w: Math.max(1, w - 5), h: h * 0.44 };
    return strokes.some((stroke) => strokeMeets(stroke, letters));
  });
}

function luminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  return (0.2126 * ((value >> 16) & 255) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255)) / 255;
}

/**
 * A placed label as text. On the bare page it has a halo of the page's colour, so it reads over a line. On a solid
 * it has none, so the letters sit on the face instead of on a sticker, and plain text turns pale on a dark solid
 * or dark on a pale one.
 */
export function drawLabel(label: PlacedLabel, page: string, ink: { dark: string; pale: string }): string {
  const { box, request } = label;
  const { style } = request;
  const weight = style.weight === 400 ? "" : ` font-weight="${style.weight}"`;
  const italic = style.italic ? ` font-style="italic"` : "";
  const x = box.x + box.w / 2;
  const baseline = box.y + box.h / 2 + style.size * 0.35;
  let fill = style.fill;
  const open = `<text x="${n(x)}" y="${n(baseline)}" font-size="${n(style.size)}"${weight}${italic} text-anchor="middle"`;
  const close = `>${esc(request.text)}</text>`;
  if (label.under === undefined) return outlined(open, ` stroke="${page}" stroke-width="3" stroke-opacity="0.8" stroke-linejoin="round"`, fill, close);
  // Set straight on the face, as a textbook prints a letter on a solid.
  const dark = luminance(label.under) < 0.42;
  if (style.plain) fill = dark ? ink.pale : ink.dark;
  else if (dark && style.onDark !== undefined) fill = style.onDark;
  return `${open} fill="${fill}"${close}`;
}
