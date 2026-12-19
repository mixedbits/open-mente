/**
 * The net of a solid: its faces laid flat as they would be cut from card, joined along the edges they fold on.
 * Fold lines are dashed, the cut outline is firm.
 */
import type { Tones } from "../figure/materials.ts";
import { type Box, n1, type Pt } from "../svg.ts";
import { anticlockwise } from "./build.ts";
import { litColour } from "./shade.ts";
import type { NetSource } from "./types.ts";

/** A net in its own units, y up: flat faces, and round ones as circles and a sector. */
type Flat = {
  faces: Pt[][];
  circles: { centre: Pt; r: number }[];
  /** A cone's side: a slice of a disc about `centre` between two angles. */
  sector?: { centre: Pt; r: number; from: number; to: number };
};

function edgeLength(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** `outline` laid against the line y = `level` from x = `start`, on its edge `edge`, above the line or below it. */
function laidOn(outline: readonly Pt[], edge: number, start: number, level: number, above: boolean): Pt[] {
  const a = outline[edge]!;
  const b = outline[(edge + 1) % outline.length]!;
  const length = edgeLength(a, b);
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  return outline.map((p) => {
    const alongEdge = (p.x - a.x) * ux + (p.y - a.y) * uy;
    // How far into the outline the point lies from that edge (the outline runs anticlockwise).
    const into = -(p.x - a.x) * uy + (p.y - a.y) * ux;
    if (above) return { x: start + length - alongEdge, y: level + into };
    return { x: start + alongEdge, y: level - into };
  });
}

function prismNet(base: readonly Pt[], height: number): Flat {
  const outline = anticlockwise(base);
  const faces: Pt[][] = [];
  const starts: number[] = [];
  let x = 0;
  outline.forEach((p, i) => {
    const length = edgeLength(p, outline[(i + 1) % outline.length]!);
    starts.push(x);
    faces.push([{ x, y: 0 }, { x: x + length, y: 0 }, { x: x + length, y: height }, { x, y: height }]);
    x += length;
  });
  // The two ends hang from the second side, which puts a box's net in the familiar cross.
  const hinge = outline.length >= 4 ? 1 : 0;
  faces.push(laidOn(outline, hinge, starts[hinge]!, 0, false));
  faces.push(laidOn(outline, hinge, starts[hinge]!, height, true));
  return { faces, circles: [] };
}

function pyramidNet(base: readonly Pt[], height: number): Flat {
  const outline = anticlockwise(base);
  const faces: Pt[][] = [[...outline]];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const length = edgeLength(a, b);
    // Outward from the edge, as far as the face is tall: the slant from the edge up to the apex.
    const outX = (b.y - a.y) / length;
    const outY = -(b.x - a.x) / length;
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const inset = Math.abs(middle.x * outX + middle.y * outY);
    const slant = Math.hypot(height, inset);
    faces.push([a, b, { x: middle.x + outX * slant, y: middle.y + outY * slant }]);
  });
  return { faces, circles: [] };
}

function cylinderNet(r: number, height: number): Flat {
  const width = 2 * Math.PI * r;
  const face = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  return { faces: [face], circles: [{ centre: { x: width / 2, y: -r }, r }, { centre: { x: width / 2, y: height + r }, r }] };
}

function coneNet(r: number, height: number): Flat {
  const slant = Math.hypot(r, height);
  const spread = (2 * Math.PI * r) / slant;
  const from = -Math.PI / 2 - spread / 2;
  return { faces: [], circles: [{ centre: { x: 0, y: -slant - r }, r }], sector: { centre: { x: 0, y: 0 }, r: slant, from, to: from + spread } };
}

function flatOf(source: NetSource): Flat {
  switch (source.kind) {
    case "prism":
      return prismNet(source.base, source.height);
    case "pyramid":
      return pyramidNet(source.base, source.height);
    case "cylinder":
      return cylinderNet(source.r, source.height);
    case "cone":
      return coneNet(source.r, source.height);
  }
}

function sectorPoints(sector: NonNullable<Flat["sector"]>): Pt[] {
  const points: Pt[] = [sector.centre];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const angle = sector.from + ((sector.to - sector.from) * i) / steps;
    points.push({ x: sector.centre.x + sector.r * Math.cos(angle), y: sector.centre.y + sector.r * Math.sin(angle) });
  }
  return points;
}

/** The size of a net in its own units. */
export function netBox(source: NetSource): Box {
  const flat = flatOf(source);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const reach = (p: Pt, margin: number): void => {
    minX = Math.min(minX, p.x - margin);
    minY = Math.min(minY, p.y - margin);
    maxX = Math.max(maxX, p.x + margin);
    maxY = Math.max(maxY, p.y + margin);
  };
  for (const face of flat.faces) for (const p of face) reach(p, 0);
  for (const circle of flat.circles) reach(circle.centre, circle.r);
  if (flat.sector) for (const p of sectorPoints(flat.sector)) reach(p, 0);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** The net drawn `scale` pixels to the unit with the top-left of its box at `(x, y)`. */
export function drawNet(source: NetSource, tones: Tones, scale: number, x: number, y: number): string {
  const flat = flatOf(source);
  const box = netBox(source);
  const place = (p: Pt): Pt => ({ x: x + (p.x - box.x) * scale, y: y + (box.y + box.h - p.y) * scale });
  const key = (p: Pt): string => `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`;
  const fill = litColour(tones, 0.78);
  let fills = "";
  // An edge two faces share is a fold; an edge only one has is where the card is cut.
  const seen = new Map<string, { a: Pt; b: Pt; count: number }>();
  for (const face of flat.faces) {
    const points = face.map(place);
    let d = "";
    points.forEach((p, i) => {
      d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
      const next = points[(i + 1) % points.length]!;
      const [first, second] = [key(p), key(next)].sort();
      const id = `${first}|${second}`;
      const known = seen.get(id);
      if (known) known.count++;
      else seen.set(id, { a: p, b: next, count: 1 });
    });
    fills += `<path d="${d}Z" fill="${fill}"/>`;
  }
  let cuts = "";
  let folds = "";
  for (const edge of seen.values()) {
    const piece = `M${n1(edge.a.x)} ${n1(edge.a.y)}L${n1(edge.b.x)} ${n1(edge.b.y)}`;
    if (edge.count > 1) folds += piece;
    else cuts += piece;
  }
  let round = "";
  if (flat.sector) {
    const points = sectorPoints(flat.sector).map(place);
    let d = "";
    points.forEach((p, i) => {
      d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
    });
    round += `<path d="${d}Z" fill="${fill}" stroke="${tones.outline}" stroke-width="1.3"/>`;
  }
  for (const circle of flat.circles) {
    const centre = place(circle.centre);
    round += `<circle cx="${n1(centre.x)}" cy="${n1(centre.y)}" r="${n1(circle.r * scale)}" fill="${litColour(tones, 0.86)}" stroke="${tones.outline}" stroke-width="1.3"/>`;
  }
  return (
    `<g stroke-linejoin="round" stroke-linecap="round">${fills}${round}` +
    `<path d="${folds}" fill="none" stroke="${tones.outline}" stroke-width="1" stroke-dasharray="5 4" opacity="0.7"/>` +
    `<path d="${cuts}" fill="none" stroke="${tones.outline}" stroke-width="1.3"/></g>`
  );
}
