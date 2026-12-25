import type { Item, PathStep, Pt, Shape } from "./types.ts";

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const PATH_MAX = 2000;
const STEPS_MAX = 400;
const NUMBER_MAX = 10_000;

/** Path data in the usual letters (M L H V Q C Z, capital absolute, small relative), made absolute. */
export function parsePath(text: string): PathStep[] | string {
  if (text.length > PATH_MAX) return `a path is at most ${PATH_MAX} characters`;
  const parts = text.match(/[MLHVQCZmlhvqcz]|-?(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?/g) ?? [];
  if (parts.join("").length !== text.replace(/[\s,]/g, "").length) return "a path has letters or signs it can't use";
  const steps: PathStep[] = [];
  let at = 0;
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  let op = "";

  const num = (): number => {
    const t = parts[at++];
    if (t === undefined || !/\d/.test(t)) throw new Error("a path is missing a number");
    const v = Number(t);
    if (!(Math.abs(v) <= NUMBER_MAX)) throw new Error(`a path's numbers are at most ${NUMBER_MAX}`);
    return v;
  };
  const pt = (relative: boolean): Pt => {
    const x = num();
    const y = num();
    return relative ? [cur[0] + x, cur[1] + y] : [x, y];
  };

  try {
    while (at < parts.length) {
      if (/[A-Za-z]/.test(parts[at]!)) op = parts[at++]!;
      else if (!op || op === "Z" || op === "z") return "a path must start with M";
      const rel = op === op.toLowerCase();
      switch (op.toUpperCase()) {
        case "M":
          cur = pt(rel);
          start = cur;
          steps.push({ op: "M", to: cur });
          op = rel ? "l" : "L";
          break;
        case "L":
          cur = pt(rel);
          steps.push({ op: "L", to: cur });
          break;
        case "H":
          cur = [rel ? cur[0] + num() : num(), cur[1]];
          steps.push({ op: "L", to: cur });
          break;
        case "V":
          cur = [cur[0], rel ? cur[1] + num() : num()];
          steps.push({ op: "L", to: cur });
          break;
        case "Q": {
          const c = pt(rel);
          cur = pt(rel);
          steps.push({ op: "Q", c, to: cur });
          break;
        }
        case "C": {
          const c1 = pt(rel);
          const c2 = pt(rel);
          cur = pt(rel);
          steps.push({ op: "C", c1, c2, to: cur });
          break;
        }
        case "Z":
          steps.push({ op: "Z" });
          cur = start;
          break;
      }
      if (steps.length > STEPS_MAX) return `a path has at most ${STEPS_MAX} steps`;
    }
  } catch (e) {
    return (e as Error).message;
  }
  if (steps[0]?.op !== "M") return "a path must start with M";
  return steps;
}

/** A rough width for text, enough to size a box around a label: a wide letter (Chinese, Japanese, Korean) counts as a whole em. */
export function textWidth(text: string, size: number): number {
  let ems = 0;
  for (const ch of text) ems += isWide(ch) ? 1 : 0.56;
  return ems * size;
}

/** Whether a letter is drawn about a whole em wide: CJK ideographs and symbols, kana, Hangul, full-width forms. */
function isWide(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x20000;
}

/** The distance between the lines of a wrapped label, as a share of its text size. */
export const LINE_HEIGHT = 1.25;
/** Where a shape's label and a link's label wrap, in characters: past it a label takes another line. */
const SHAPE_WRAP = 24;
const LINK_WRAP = 20;

/** Words in lines of at most `max` characters; a longer word has a line of its own. */
export function wrapWords(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (line && joined.length > max) {
      lines.push(line);
      line = word;
    } else line = joined;
  }
  lines.push(line);
  return lines;
}

function wrapAt(shape: Shape): number | undefined {
  if (shape.kind === "rect" || shape.kind === "circle" || shape.kind === "ellipse") return SHAPE_WRAP;
  if (shape.kind === "link") return LINK_WRAP;
  return undefined;
}

/** The lines an item's label is drawn on: a shape's or a link's long label wrapped at its words, any other as written. */
export function labelLines(item: Item): string[] {
  const label = item.label ?? "";
  const max = wrapAt(item.shape);
  if (max === undefined || label.length <= max) return [label];
  return wrapWords(label, max);
}

/** How wide and tall an item's label is drawn. */
export function labelSize(item: Item): Pt {
  const lines = labelLines(item);
  const w = Math.max(...lines.map((line) => textWidth(line, item.style.textSize)));
  return [w, lines.length * item.style.textSize * LINE_HEIGHT];
}

/** The room kept round a line's label when shapes are spread for it, across and down. */
const PILL: Pt = [6, 2];

/** How much room a line's label takes when shapes are spread for it: its letters and a little round them. */
export function pillSize(item: Item): Pt {
  const [w, h] = labelSize(item);
  return [w + 2 * PILL[0], h + 2 * PILL[1]];
}

/** How long an arrowhead is for a line's width: larger for a thicker line. */
export function headLength(width: number): number {
  return 6.5 + width * 2.4;
}

/** How far a link's arrowhead stops short of the shape it points at, so the tip never touches its outline. */
export const TARGET_GAP = 2.5;

/** Whether a segment passes through the inside of a box shrunk by `by` (clipped, Liang–Barsky). */
export function segmentHitsBox(a: Pt, b: Pt, box: Box, by: number): boolean {
  // Wholly to one side of the box: no need to clip. A square segment that isn't goes through.
  const leftOrRight = Math.max(a[0], b[0]) <= box.x0 + by || Math.min(a[0], b[0]) >= box.x1 - by;
  const aboveOrBelow = Math.max(a[1], b[1]) <= box.y0 + by || Math.min(a[1], b[1]) >= box.y1 - by;
  if (leftOrRight || aboveOrBelow) return false;
  if (a[0] === b[0] || a[1] === b[1]) return true;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const sides: [number, number][] = [
    [-dx, a[0] - (box.x0 + by)],
    [dx, box.x1 - by - a[0]],
    [-dy, a[1] - (box.y0 + by)],
    [dy, box.y1 - by - a[1]],
  ];
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1;
}

function boxOfPoints(pts: Pt[]): Box {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function pathPoints(steps: PathStep[]): Pt[] {
  const pts: Pt[] = [];
  for (const s of steps) {
    if (s.op === "Q") pts.push(s.c, s.to);
    else if (s.op === "C") pts.push(s.c1, s.c2, s.to);
    else if (s.op !== "Z") pts.push(s.to);
  }
  return pts;
}

/** The box of a shape around its own origin (before the item's position is added). */
function localBox(shape: Shape, item: Item): Box | undefined {
  switch (shape.kind) {
    case "rect":
      return { x0: -shape.w / 2, y0: -shape.h / 2, x1: shape.w / 2, y1: shape.h / 2 };
    case "circle":
    case "dot":
    case "arc":
      return { x0: -shape.r, y0: -shape.r, x1: shape.r, y1: shape.r };
    case "ellipse":
      return { x0: -shape.rx, y0: -shape.ry, x1: shape.rx, y1: shape.ry };
    case "text": {
      const w = textWidth(item.label ?? "", item.style.textSize) / 2;
      const h = item.style.textSize * 0.6;
      return { x0: -w, y0: -h, x1: w, y1: h };
    }
    case "line":
    case "curve":
    case "poly":
    case "link":
      return shape.pts.length ? boxOfPoints(shape.pts) : undefined;
    case "path":
      return boxOfPoints(pathPoints(shape.steps));
    case "group":
      return undefined;
  }
}

/** The box an item covers on the page; a group's is its members'. */
export function boxOf(item: Item, byName: ReadonlyMap<string, Item>): Box | undefined {
  // A shape on its own is its own box: no group to open (the usual case, and a hot one).
  if (item.shape.kind !== "group") return pageBox(item);
  const boxes: Box[] = [];
  for (const leaf of leaves(item, byName)) {
    const b = localBox(leaf.shape, leaf);
    if (b) boxes.push({ x0: b.x0 + leaf.x, y0: b.y0 + leaf.y, x1: b.x1 + leaf.x, y1: b.y1 + leaf.y });
  }
  return union(boxes);
}

/** A shape's box on the page: its own box moved to where it is. */
function pageBox(item: Item): Box | undefined {
  const b = localBox(item.shape, item);
  if (!b) return undefined;
  return { x0: b.x0 + item.x, y0: b.y0 + item.y, x1: b.x1 + item.x, y1: b.y1 + item.y };
}

export function union(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

export function centre(b: Box): Pt {
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}

/** Smooth curve through points (Catmull-Rom), as cubic steps. */
export function curveSteps(pts: Pt[]): PathStep[] {
  const steps: PathStep[] = [{ op: "M", to: pts[0]! }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    steps.push({
      op: "C",
      c1: [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      c2: [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
      to: p2,
    });
  }
  return steps;
}

/** A polyline with its corners rounded, staying inside the corners it rounds (a laid-out link drawn `curved`). */
export function roundedSteps(pts: Pt[], radius = 8): PathStep[] {
  const steps: PathStep[] = [{ op: "M", to: pts[0]! }];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1]!, pts[i]!, pts[i + 1]!];
    const r = Math.min(radius, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    steps.push({ op: "L", to: lerp(b, a, r / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1)) });
    steps.push({ op: "Q", c: b, to: lerp(b, c, r / (Math.hypot(c[0] - b[0], c[1] - b[1]) || 1)) });
  }
  steps.push({ op: "L", to: pts[pts.length - 1]! });
  return steps;
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Points along path steps, for something to travel along. */
export function sampleSteps(steps: PathStep[], perStep = 12): Pt[] {
  const out: Pt[] = [];
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  for (const s of steps) {
    if (s.op === "M") {
      cur = s.to;
      start = cur;
      out.push(cur);
      continue;
    }
    const to = s.op === "Z" ? start : s.to;
    for (let k = 1; k <= perStep; k++) {
      const t = k / perStep;
      if (s.op === "Q") out.push(lerp(lerp(cur, s.c, t), lerp(s.c, to, t), t));
      else if (s.op === "C") {
        const a = lerp(cur, s.c1, t);
        const b = lerp(s.c1, s.c2, t);
        const c = lerp(s.c2, to, t);
        out.push(lerp(lerp(a, b, t), lerp(b, c, t), t));
      } else out.push(lerp(cur, to, t));
    }
    cur = to;
  }
  return out;
}

/** The steps that draw a shape given by points, or a path; undefined for other shapes. */
export function stepsOf(shape: Shape): PathStep[] | undefined {
  switch (shape.kind) {
    case "line":
    case "link":
      if (shape.kind === "link" && shape.route === "curved" && shape.pts.length === 3) {
        return [{ op: "M", to: shape.pts[0]! }, { op: "Q", c: shape.pts[1]!, to: shape.pts[2]! }];
      }
      if (shape.kind === "link" && shape.route === "curved" && shape.pts.length > 3) return roundedSteps(shape.pts);
      return shape.pts.map((p, i) => ({ op: i ? "L" : "M", to: p }));
    case "curve":
      return curveSteps(shape.pts);
    case "poly":
      return [...shape.pts.map((p, i): PathStep => ({ op: i ? "L" : "M", to: p })), { op: "Z" }];
    case "path":
      return shape.steps;
    default:
      return undefined;
  }
}

/** Where a ray from an item's center towards `toward` leaves its outline. */
export function edgePoint(item: Item, box: Box, toward: Pt): Pt {
  const c = centre(box);
  const dx = toward[0] - c[0];
  const dy = toward[1] - c[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return c;
  const ux = dx / len;
  const uy = dy / len;
  const s = item.shape;
  if (s.kind === "circle" || s.kind === "dot") return [c[0] + ux * s.r, c[1] + uy * s.r];
  if (s.kind === "ellipse") {
    const t = 1 / Math.hypot(ux / s.rx, uy / s.ry);
    return [c[0] + ux * t, c[1] + uy * t];
  }
  const hw = (box.x1 - box.x0) / 2;
  const hh = (box.y1 - box.y0) / 2;
  const t = Math.min(ux ? hw / Math.abs(ux) : Infinity, uy ? hh / Math.abs(uy) : Infinity);
  return [c[0] + ux * t, c[1] + uy * t];
}

/** Every drawn item a group stands for, each once, or the item itself. Each group is opened once, however often it is listed. */
export function leaves(item: Item, byName: ReadonlyMap<string, Item>, out = new Set<Item>(), opened = new Set<Item>()): Set<Item> {
  if (item.shape.kind !== "group") {
    out.add(item);
    return out;
  }
  if (opened.has(item)) return out;
  opened.add(item);
  for (const m of item.shape.members) {
    const member = byName.get(m);
    if (member) leaves(member, byName, out, opened);
  }
  return out;
}

/** Moves an item, or every item of a group. */
export function moveBy(item: Item, by: Pt, byName: ReadonlyMap<string, Item>): void {
  for (const leaf of leaves(item, byName)) {
    leaf.x += by[0];
    leaf.y += by[1];
  }
}
