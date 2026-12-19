import { type Box, boxOf, headLength, LINE_HEIGHT, labelLines, labelSize, roundedSteps, stepsOf, TARGET_GAP, union } from "./geometry.ts";
import { labelBoxAt, lineLabelAt } from "./labels.ts";
import { plan, type State, svgTransform } from "./timeline.ts";
import type { Colour, Item, PathStep, Pt, Scene, Shape } from "./types.ts";
import { drawThree } from "./views.ts";

/**
 * A scene as an SVG string, built here from numbers and escaped labels only: nothing a writer typed becomes markup.
 * The same string is the still picture (the gateway's, for the phone, paper and saved replies) and the first frame
 * `mount.ts` animates.
 */

export type Palette = Record<Colour, string> & { paper: string };

/**
 * A small, calm palette (D143), from the app's own colours where it has them: ink is its text, red and green its error
 * and success, gray its muted text. Strong enough for a thin line on paper; a fill is the same colour, faint.
 */
export const LIGHT: Palette = {
  ink: "#2b2620",
  blue: "#2f6cb3",
  red: "#c2382f",
  green: "#1f8a4c",
  orange: "#d9730d",
  purple: "#6d55c4",
  teal: "#16857a",
  gray: "#6d6558",
  yellow: "#b58105",
  paper: "#ffffff",
};

/**
 * The same palette on the app's dark surface: each colour lighter, so a thin line and a faint fill still read. The
 * app's styles swap a sketch's light colours for these in dark mode (`apps/web/src/styles.css`), so a still drawn once
 * suits either theme; a still on paper or the phone stays light.
 */
export const DARK: Palette = {
  ink: "#ece6dc",
  blue: "#7fb0ea",
  red: "#ff8a80",
  green: "#5fcf8e",
  orange: "#f2a356",
  purple: "#ac9cf2",
  teal: "#4fc4b6",
  gray: "#a39b8e",
  yellow: "#e8c15a",
  paper: "#1b1814",
};

export interface RenderOptions {
  palette?: Partial<Palette>;
  font?: string;
  /**
   * How large text and strokes are drawn beside their written size, from just above 0 to 1 (1 when not given). Under 1
   * for a picture shown larger than its own size: its shapes grow with it and its letters and lines grow less (DW2).
   */
  ink?: number;
}

/** The `ink` asked for, or 1 when it isn't a number from just above 0 to 1. */
export function inkOf(options: RenderOptions): number {
  const ink = options.ink ?? 1;
  return ink > 0 && ink <= 1 ? ink : 1;
}

/** The margin around the whole picture. */
const PAD = 16;
/** The app's font. */
export const FONT = "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
/** A box's corners, softly rounded; `round` makes it a pill, up to this radius. */
const CORNER = 6;
const ROUND_CORNER = 14;

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function n(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "0";
}

function pathData(steps: PathStep[]): string {
  return steps
    .map((s) => {
      if (s.op === "Z") return "Z";
      if (s.op === "Q") return `Q${n(s.c[0])} ${n(s.c[1])} ${n(s.to[0])} ${n(s.to[1])}`;
      if (s.op === "C") return `C${n(s.c1[0])} ${n(s.c1[1])} ${n(s.c2[0])} ${n(s.c2[1])} ${n(s.to[0])} ${n(s.to[1])}`;
      return `${s.op}${n(s.to[0])} ${n(s.to[1])}`;
    })
    .join("");
}

/** How far a line with a head stops short of its end, so it ends inside the head and never shows past its tip. */
function headInset(size: number): number {
  return size * 0.5;
}

/** A unit step from `from` toward `to`. */
function unit(from: Pt, to: Pt): Pt {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  return [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
}

/** A point moved `by` along a unit step. */
function moved(p: Pt, u: Pt, by: number): Pt {
  return [p[0] + u[0] * by, p[1] + u[1] * by];
}

/** A filled arrowhead with its tip exactly at `tip`, pointing away from `from`: slim, its back gently curved in. */
function head(tip: Pt, from: Pt, size: number): string {
  const u = unit(from, tip);
  const half = size * 0.42;
  const back = moved(tip, u, -size);
  const inward = moved(tip, u, -size * 0.62);
  const left: Pt = [back[0] - u[1] * half, back[1] + u[0] * half];
  const right: Pt = [back[0] + u[1] * half, back[1] - u[0] * half];
  return `M${n(tip[0])} ${n(tip[1])}L${n(left[0])} ${n(left[1])}Q${n(inward[0])} ${n(inward[1])} ${n(right[0])} ${n(right[1])}Z`;
}

/** Where a step's line arrives from, for its direction at its end. */
function arrivesFrom(step: PathStep, before: Pt): Pt {
  if (step.op === "Q") return step.c;
  if (step.op === "C") return step.c2;
  return before;
}

/** Where a step's line leaves toward, for its direction at its start. */
function leavesToward(step: PathStep): Pt | undefined {
  if (step.op === "Q") return step.c;
  if (step.op === "C") return step.c1;
  if (step.op === "Z") return undefined;
  return step.to;
}

/** A step with its end point moved. */
function withEnd(step: PathStep, to: Pt): PathStep {
  if (step.op === "Z") return step;
  return { ...step, to };
}

/** A path's steps with its last line ended short by `by`, toward where it comes from (no shorter than a third of it). */
function endShort(steps: PathStep[], by: number): PathStep[] {
  const last = steps[steps.length - 1];
  const before = steps[steps.length - 2];
  if (!last || !before || last.op === "Z" || before.op === "Z") return steps;
  const from = arrivesFrom(last, before.to);
  const room = Math.hypot(last.to[0] - from[0], last.to[1] - from[1]);
  const cut = Math.min(by, room / 3);
  return [...steps.slice(0, -1), withEnd(last, moved(last.to, unit(last.to, from), cut))];
}

/** A path's steps with its first line started late by `by` (no more than a third of it). */
function startLate(steps: PathStep[], by: number): PathStep[] {
  const first = steps[0];
  const next = steps[1];
  if (!first || first.op === "Z" || !next) return steps;
  const toward = leavesToward(next);
  if (!toward) return steps;
  const room = Math.hypot(toward[0] - first.to[0], toward[1] - first.to[1]);
  const cut = Math.min(by, room / 3);
  return [withEnd(first, moved(first.to, unit(first.to, toward), cut)), ...steps.slice(1)];
}

/** How round a laid-out link's square corners are drawn: a small radius, so it still reads as square. */
const LINK_CORNER = 4;

/** The steps a line is drawn with: a link laid out with square corners has them softly rounded. */
function drawnSteps(s: Shape, steps: PathStep[]): PathStep[] {
  if (s.kind !== "link" || s.route === "curved" || s.pts.length < 3) return steps;
  return roundedSteps(s.pts, LINK_CORNER);
}

/** A line's steps shortened by `by` at each end that has a head. */
function shortAtHeads(steps: PathStep[], heads: string, by: number): PathStep[] {
  let out = steps;
  if (heads === "end" || heads === "both") out = endShort(out, by);
  if (heads === "start" || heads === "both") out = startLate(out, by);
  return out;
}

/** A label's weight: bold if asked; a shape's own name a little heavier than the words on a line or loose text. */
function labelWeight(item: Item, onLine: boolean): string {
  if (item.style.bold) return ` font-weight="600"`;
  if (onLine || item.shape.kind === "text") return "";
  return ` font-weight="500"`;
}

/** How strong a fill is: faint, so the outline and the label lead. */
function fillOpacity(fill: Item["style"]["fill"]): number {
  if (fill === "solid") return 1;
  if (fill === "tint") return 0.12;
  return 0.16;
}

/** A dash pattern long enough to read as dashed at a thin width; dots are round. */
function dashAttrs(dash: Item["style"]["dash"], ink: number): string {
  if (dash === "dashed") return ` stroke-dasharray="${n(6 * ink)} ${n(4.5 * ink)}"`;
  if (dash === "dotted") return ` stroke-dasharray="${n(0.1 * ink)} ${n(3.5 * ink)}"`;
  return "";
}

/** A dashed line's dashes end square, so its gaps stay open; every other line ends round. */
function capOf(dash: Item["style"]["dash"]): string {
  return dash === "dashed" ? "butt" : "round";
}

/** A rect's corner radius: softly rounded, or a pill when `round`, never more than half its height. */
function cornerOf(item: Item, h: number): number {
  const radius = item.style.round ? ROUND_CORNER : CORNER;
  return Math.min(radius, h);
}

/** Motions that may take something anywhere on the canvas. */
const MOVES = new Set(["move", "along", "rotate", "scale"]);
/** How much a pulse grows a shape at its largest (`timeline.ts`), and a little more for its outline. */
const PULSE = 1.2;

/** A box grown about its centre. */
function scaledBox(b: Box, by: number): Box {
  const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const [hw, hh] = [((b.x1 - b.x0) / 2) * by, ((b.y1 - b.y0) / 2) * by];
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

/** A box of a size centred at a point. */
function centredBox(at: Pt, [w, h]: Pt): Box {
  return { x0: at[0] - w / 2, y0: at[1] - h / 2, x1: at[0] + w / 2, y1: at[1] + h / 2 };
}

/** Whether an item's label goes along its line (a line, a link, a path, an arc) rather than in its middle. */
function labelOnLine(item: Item): boolean {
  return "pts" in item.shape || item.shape.kind === "path" || item.shape.kind === "arc";
}

/** The signed turn an arc's path covers: what is past a whole turn isn't drawn. */
function drawnSpan(from: number, to: number): number {
  const turn = Math.abs(to - from) % 360;
  if (to >= from) return turn;
  return -turn;
}

/** An arc's label: outside the middle of what is drawn. */
function arcLabelAt(item: Item, r: number, from: number, to: number): Pt {
  const span = drawnSpan(from, to);
  const mid = ((from + span / 2) * Math.PI) / 180;
  const out = r + item.style.textSize * 0.8;
  return [out * Math.cos(mid), -out * Math.sin(mid)];
}

/**
 * Where a link's end meets a dot (a circuit's terminal or corner): half a line's width past its middle, so with square
 * ends the link runs into the line it joins (a part's lead, or the wire round the corner) with no seam or notch.
 */
function intoDot(dot: Item | undefined, from: Pt, width: number): Pt | undefined {
  if (!dot) return undefined;
  const at: Pt = [dot.x, dot.y];
  return moved(at, unit(from, at), width / 2);
}

class Painter {
  palette: Palette;
  font: string;
  ink: number;
  scene: Scene;

  byName: Map<string, Item>;

  constructor(scene: Scene, options: RenderOptions) {
    this.scene = scene;
    this.byName = new Map(scene.items.map((it) => [it.name, it]));
    this.palette = { ...LIGHT, ...options.palette };
    this.font = options.font ?? FONT;
    this.ink = inkOf(options);
  }

  /** An item as it is drawn: its stroke and text scaled by `ink`. Where it is and how large stay as laid out. */
  inked(item: Item): Item {
    if (this.ink === 1) return item;
    const style = { ...item.style, width: item.style.width * this.ink, textSize: item.style.textSize * this.ink };
    return { ...item, style };
  }

  /**
   * A halo of the paper's colour round a line's label, so a line passing near never runs into its letters. Labels sit
   * beside their lines, so it is a margin, not a backing: where `paint-order` is ignored (a PDF), it is left out.
   */
  halo(): string {
    return ` stroke="${this.palette.paper}" stroke-width="${n(3 * this.ink)}" stroke-linejoin="round" paint-order="stroke"`;
  }

  /** A shape's outline colour: its own, or for an ink outline round a coloured fill, the fill's colour (darker than its tint). */
  outlineColour(item: Item): string {
    const { stroke, fill } = item.style;
    const coloured = fill && fill !== "tint" && fill !== "solid" && fill !== "ink";
    if (stroke === "ink" && coloured) return this.palette[fill];
    return this.palette[stroke];
  }

  strokeAttrs(item: Item, drawable: boolean): string {
    const st = item.style;
    const colour = this.outlineColour(item);
    let fillColour: string | undefined;
    if (st.fill === "tint" || st.fill === "solid") fillColour = colour;
    else if (st.fill) fillColour = this.palette[st.fill];
    const fill = fillColour ? `fill="${fillColour}" fill-opacity="${fillOpacity(st.fill)}"` : `fill="none"`;
    const length = drawable && !st.dash ? ` pathLength="1"` : "";
    return `class="sk-d" stroke="${colour}" stroke-width="${n(st.width)}" stroke-linecap="${capOf(st.dash)}" stroke-linejoin="round" ${fill}${dashAttrs(st.dash, this.ink)}${length}`;
  }

  /** An item's label centred at `at`, a long one on several lines; beside a line, with a halo. */
  text(item: Item, at: Pt, onLine: boolean): string {
    const st = item.style;
    const colour = item.shape.kind === "text" ? this.palette[st.stroke] : this.palette.ink;
    const weight = labelWeight(item, onLine);
    const halo = onLine ? this.halo() : "";
    const attrs = `font-size="${n(st.textSize)}" text-anchor="middle" dominant-baseline="central" fill="${colour}"${weight}${halo}`;
    const lines = labelLines(item);
    if (lines.length === 1) return `<text x="${n(at[0])}" y="${n(at[1])}" ${attrs}>${escapeXml(lines[0]!)}</text>`;
    const step = st.textSize * LINE_HEIGHT;
    const top = at[1] - (step * (lines.length - 1)) / 2;
    const spans = lines.map((line, k) => `<tspan x="${n(at[0])}" y="${n(top + k * step)}">${escapeXml(line)}</tspan>`);
    return `<text ${attrs}>${spans.join("")}</text>`;
  }

  /** The shape's own elements, around its origin. */
  shape(item: Item): string {
    const s = item.shape;
    const attrs = this.strokeAttrs(item, true);
    switch (s.kind) {
      case "rect": {
        const [w, h] = [s.w / 2, s.h / 2];
        return `<rect x="${n(-w)}" y="${n(-h)}" width="${n(s.w)}" height="${n(s.h)}" rx="${n(cornerOf(item, h))}" ${attrs}/>`;
      }
      case "circle":
        return `<circle r="${n(s.r)}" ${attrs}/>`;
      case "ellipse":
        return `<ellipse rx="${n(s.rx)}" ry="${n(s.ry)}" ${attrs}/>`;
      case "dot":
        return `<circle class="sk-d" r="${n(s.r)}" fill="${this.palette[item.style.stroke]}"/>`;
      case "text":
        return "";
      case "arc": {
        const a0 = (s.from * Math.PI) / 180;
        const a1 = (s.to * Math.PI) / 180;
        const large = Math.abs(s.to - s.from) % 360 > 180 ? 1 : 0;
        const sweep = s.to > s.from ? 0 : 1;
        const p0: Pt = [s.r * Math.cos(a0), -s.r * Math.sin(a0)];
        const p1: Pt = [s.r * Math.cos(a1), -s.r * Math.sin(a1)];
        return `<path d="M${n(p0[0])} ${n(p0[1])}A${n(s.r)} ${n(s.r)} 0 ${large} ${sweep} ${n(p1[0])} ${n(p1[1])}" ${attrs}/>`;
      }
      case "group":
        return "";
      default:
        return this.stroked(item, attrs);
    }
  }

  /**
   * A wire's shape: a link with no heads that meets a dot (a circuit's terminal or corner) is run on into the line it
   * joins there. Drawn from the dot's edge with round ends, the two lines pinched where they met.
   */
  joined(s: Shape, width: number): Shape {
    if (!this.meetsDot(s)) return s;
    if (s.kind !== "link") return s;
    const pts = [...s.pts];
    const last = pts.length - 1;
    const from = this.dotNamed(s.from);
    const to = this.dotNamed(s.to);
    pts[0] = intoDot(from, pts[1]!, width) ?? pts[0]!;
    pts[last] = intoDot(to, pts[last - 1]!, width) ?? pts[last]!;
    return { ...s, pts };
  }

  /** The dot a name is: a dot, or a shape made of one dot alone (a circuit's `corner`). */
  dotNamed(name: string): Item | undefined {
    const item = this.byName.get(name);
    if (item?.shape.kind === "group" && item.shape.members.length === 1) return this.dotNamed(item.shape.members[0]!);
    return item?.shape.kind === "dot" ? item : undefined;
  }

  /** Whether a link has no heads and an end on a dot: a wire, drawn with square ends that run into what it joins. */
  meetsDot(s: Shape): boolean {
    if (s.kind !== "link" || s.heads !== "none" || s.pts.length < 2) return false;
    return this.dotNamed(s.from) !== undefined || this.dotNamed(s.to) !== undefined;
  }

  /** How long the head is on a line drawn `width` wide: its length as written, scaled as the line is by `ink`. */
  headSize(width: number): number {
    return headLength(width / this.ink) * this.ink;
  }

  /** Lines, curves, polygons, paths and links, with their arrowheads. */
  stroked(item: Item, given: string): string {
    const wire = this.meetsDot(item.shape);
    const s = wire ? this.joined(item.shape, item.style.width) : item.shape;
    const attrs = wire ? given.replace('stroke-linecap="round"', 'stroke-linecap="butt"') : given;
    const steps = stepsOf(s);
    if (!steps || steps.length < 2) return "";
    const heads = "heads" in s ? s.heads : "none";
    const drawn = drawnSteps(s, steps);
    if (heads === "none") return `<path d="${pathData(drawn)}" ${attrs}/>`;
    const gap = s.kind === "link" ? TARGET_GAP : 0;
    const size = this.headSize(item.style.width);
    let out = `<path d="${pathData(shortAtHeads(drawn, heads, gap + headInset(size)))}" ${attrs}/>`;
    const tips = shortAtHeads(steps, heads, gap);
    const colour = this.palette[item.style.stroke];
    if (heads === "end" || heads === "both") out += this.endHead(tips, size, colour);
    if (heads === "start" || heads === "both") out += this.startHead(tips, size, colour);
    return out;
  }

  /** The head at a line's end, pointing the way its last step arrives. */
  endHead(steps: PathStep[], size: number, colour: string): string {
    const last = steps[steps.length - 1];
    const before = steps[steps.length - 2];
    if (!last || !before || last.op === "Z" || before.op === "Z") return "";
    return `<path class="sk-h" d="${head(last.to, arrivesFrom(last, before.to), size)}" fill="${colour}"/>`;
  }

  /** The head at a line's start, pointing back the way its first step leaves. */
  startHead(steps: PathStep[], size: number, colour: string): string {
    const first = steps[0];
    const toward = steps[1] && leavesToward(steps[1]);
    if (!first || first.op === "Z" || !toward) return "";
    return `<path class="sk-h" d="${head(first.to, toward, size)}" fill="${colour}"/>`;
  }

  /** Where a line's label goes: an arc's outside its middle; any other's beside its line (`labels.ts`). */
  lineLabelAt(item: Item): Pt | undefined {
    if (item.shape.kind === "arc") return arcLabelAt(item, item.shape.r, item.shape.from, item.shape.to);
    return lineLabelAt(item);
  }

  item(item: Item, state: State | undefined): string {
    if (item.shape.kind === "group") return "";
    const outer: string[] = [`data-k="${escapeXml(item.name)}"`];
    const transform = state ? svgTransform(state) : "";
    if (transform) outer.push(`transform="${transform}"`);
    const opacity = state?.opacity ?? 1;
    if (opacity !== 1) outer.push(`opacity="${n(opacity)}"`);
    const drawn = this.inked(item);
    const inner: string[] = [this.shape(drawn)];
    if (item.label) {
      const onLine = labelOnLine(item);
      const at = onLine ? this.lineLabelAt(item) : [0, 0];
      if (at) inner.push(this.text(drawn, at as Pt, onLine));
    }
    const own = item.style.opacity !== 1 ? ` opacity="${n(item.style.opacity)}"` : "";
    const place = item.x || item.y ? ` transform="translate(${n(item.x)} ${n(item.y)})"` : "";
    return `<g ${outer.join(" ")}><g${place}${own}>${inner.join("")}</g></g>`;
  }

  /**
   * What the picture covers: its shapes and labels, with no empty canvas around them, and room for a shape that
   * pulses to grow. The whole canvas when something moves (it may move anywhere on it) or there are solids (drawn to
   * fill it).
   */
  bounds(): Box {
    const byName = this.byName;
    const canvas: Box = { x0: 0, y0: 0, x1: this.scene.width, y1: this.scene.height };
    const boxes: Box[] = this.keepsCanvas() ? [canvas] : this.pulsed();
    for (const it of this.scene.items) {
      if (it.hidden || it.shape.kind === "group") continue;
      const b = boxOf(it, byName);
      if (b) boxes.push(b);
      if (!it.label) continue;
      if (labelOnLine(it)) {
        const at = this.lineLabelAt(it);
        if (at) boxes.push(labelBoxAt(it, [it.x + at[0], it.y + at[1]]));
      } else {
        // A shape's label is drawn at its middle, and may be wider than the shape (a small dot's long name).
        boxes.push(centredBox([it.x, it.y], labelSize(it)));
      }
    }
    return union(boxes) ?? canvas;
  }

  /** Whether the picture keeps its whole canvas: something moves on it, or there are solids. */
  keepsCanvas(): boolean {
    const moving = this.scene.motions.some((line) => line.motions.some((m) => MOVES.has(m.verb)));
    return moving || this.scene.three !== undefined;
  }

  /** The boxes of shapes that pulse (or are highlighted, which pulses them), at their largest. */
  pulsed(): Box[] {
    const boxes: Box[] = [];
    for (const line of this.scene.motions) {
      for (const m of line.motions) {
        if (m.verb !== "pulse" && m.verb !== "highlight") continue;
        for (const name of m.targets) {
          const item = this.byName.get(name);
          const box = item && boxOf(item, this.byName);
          if (box) boxes.push(scaledBox(box, PULSE));
        }
      }
    }
    return boxes;
  }

  svg(states: ReadonlyMap<string, State>): string {
    const b = this.bounds();
    const w = b.x1 - b.x0 + PAD * 2;
    const h = b.y1 - b.y0 + PAD * 2;
    const title = this.scene.title ? `<title>${escapeXml(this.scene.title)}</title>` : "";
    const three = this.scene.three ? `<g class="sk-3d">${drawThree(this.scene.three, this.scene.width, this.scene.height, this.palette, this.font, this.scene.three.camera, this.ink)}</g>` : "";
    const body = three + this.scene.items.map((it) => this.item(it, states.get(it.name))).join("");
    // The picture starts at 0 0, so a CSS transform's origin and the SVG's agree.
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}" role="img" class="sk" font-family="${escapeXml(this.font)}">` +
      `${title}<g transform="translate(${n(PAD - b.x0)} ${n(PAD - b.y0)})">${body}</g></svg>`
    );
  }
}

/** The SVG of a scene with each item in the given state. */
export function renderSvg(scene: Scene, states: ReadonlyMap<string, State>, options: RenderOptions = {}): string {
  return new Painter(scene, options).svg(states);
}

function nameOf(item: Item | undefined, byName: ReadonlyMap<string, Item>): string | undefined {
  if (!item) return undefined;
  if (item.label) return item.label;
  if (item.shape.kind === "group") {
    for (const m of item.shape.members) {
      const label = nameOf(byName.get(m), byName);
      if (label) return label;
    }
  }
  return item.name.startsWith("_") ? undefined : item.name.split(".").pop();
}

/** The picture in words, for a screen reader and wherever the picture can't be shown. */
export function describe(scene: Scene): string {
  const byName = new Map(scene.items.map((it) => [it.name, it]));
  const parts: string[] = [];
  if (scene.title) parts.push(scene.title + ".");
  if (scene.alt) parts.push(scene.alt + (/[.!?]$/.test(scene.alt) ? "" : "."));
  const links: string[] = [];
  const labels: string[] = [];
  for (const s of scene.three?.solids ?? []) if (s.label && !labels.includes(s.label)) labels.push(s.label);
  for (const l of scene.three?.labels ?? []) if (!labels.includes(l.text)) labels.push(l.text);
  for (const it of scene.items) {
    if (it.shape.kind === "link") {
      const a = nameOf(byName.get(it.shape.from), byName);
      const b = nameOf(byName.get(it.shape.to), byName);
      if (a && b) links.push(`${a} to ${b}${it.label ? ` (${it.label})` : ""}`);
    } else if (it.label && !labels.includes(it.label)) labels.push(it.label);
  }
  if (labels.length) parts.push(`Labelled: ${labels.join(", ")}.`);
  if (links.length) parts.push(`Connections: ${links.join("; ")}.`);
  const captions = scene.steps.filter(Boolean);
  if (scene.steps.length > 1) parts.push(`In ${scene.steps.length} steps${captions.length ? `: ${captions.join("; ")}` : ""}.`);
  return parts.join(" ");
}

/** The picture as it ends, and its words: what the gateway keeps and what paper shows. */
export function still(scene: Scene, options: RenderOptions = {}): { svg: string; words: string } {
  const steps = plan(scene);
  const end = steps[steps.length - 1]?.end ?? new Map<string, State>();
  return { svg: renderSvg(scene, end, options), words: describe(scene) };
}
