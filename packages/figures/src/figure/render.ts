/**
 * Draws a validated figure as one SVG string. The spec gave rough geometry and names; everything that makes it look
 * drawn is decided here: the shading and rim of every body from one light direction, outlines in a deeper tone of
 * the fill, textures, parts clipped inside others, flow arrows, and the labels set in columns beside the drawing.
 */
import { layoutColumn, columnHeight, naturalColumnWidth, WIDE_STYLE } from "./callouts.ts";
import type { Callout, CalloutRequest, Column, Side, TextStyle } from "./callouts.ts";
import { buildFlow } from "./flows.ts";
import { fmt } from "./geometry.ts";
import type { Box, Pt } from "./geometry.ts";
import { MATERIALS, THEMES, flowTones, materialTones } from "./materials.ts";
import type { ShadeName, Theme, ThemeName, Tones } from "./materials.ts";
import { Defs, shadeGradient, texturePattern } from "./paint.ts";
import { buildParts, chooseAnchor } from "./scene.ts";
import type { BuiltPart } from "./scene.ts";
import type { Placement } from "./shapes.ts";
import { FONT_FAMILY, escapeText, textWidth, wrapText } from "./text.ts";
import type { Figure, Flow, Scene } from "./types.ts";
import { parseFigure } from "./validate.ts";

export type RenderOptions = {
  theme?: ThemeName;
  /** The width the figure is laid out for, in pixels. Under 560 it is drawn compact, with a numbered key below. */
  width?: number;
  /** Starts every id in the SVG; give each figure on a page its own. Defaults to a hash of the spec. */
  idPrefix?: string;
  /** Whether to paint the surface behind the figure. */
  background?: boolean;
};

/** A block of label text as placed, for checks and for anything that wants to hit-test labels. */
export type PlacedLabel = { text: string; box: Box };

export type RenderResult =
  | { ok: true; svg: string; width: number; height: number; labels: PlacedLabel[]; markers: Box[] }
  | { ok: false; errors: string[] };

type Context = {
  theme: Theme;
  defs: Defs;
  compact: boolean;
  style: TextStyle;
};

type SceneResult = { svg: string; height: number; labels: PlacedLabel[]; markers: Box[] };

const DEFAULT_WIDTH = 820;
const MIN_WIDTH = 280;
const MAX_WIDTH = 1600;
const COMPACT_BELOW = 560;
const PAD = 22;
const PANEL_GAP = 28;
const ROW_GAP = 22;
/** Between the drawing and a column of labels: room for a leader to start level before it turns. */
const COLUMN_GAP = 30;
const MAX_DRAWING_HEIGHT = 540;
const TITLE_SIZE = 17;
const TITLE_LINE = 23;
const CAPTION_SIZE = 12.5;
const CAPTION_LINE = 17;
const PANEL_TITLE_SIZE = 13.5;
const PANEL_TITLE_LINE = 24;
const COMPACT_STYLE: TextStyle = { nameSize: 13, noteSize: 12, nameLine: 17, noteLine: 15, badgeRadius: 8.5 };

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/** A short stable name for a spec, so two figures on one page don't share ids. */
function hashOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function textElement(text: string, x: number, y: number, size: number, fill: string, extra: string = ""): string {
  return `<text x="${fmt(x)}" y="${fmt(y)}" font-size="${size}" fill="${fill}"${extra}>${escapeText(text)}</text>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Parts

/** What one part contributes to each pass of its body: the outline beneath, the fill, and the detail on top. */
type Layers = { under: string; fill: string; detail: string };

class PartPainter {
  private readonly built: readonly BuiltPart[];
  private readonly context: Context;
  private readonly outlineWidth: number;
  private readonly pathIds = new Map<number, string>();
  private readonly clipIds = new Map<number, string>();

  constructor(built: readonly BuiltPart[], context: Context, scale: number) {
    this.built = built;
    this.context = context;
    this.outlineWidth = clamp(scale * 0.27, 0.8, 1.3);
  }

  private pathId(index: number): string {
    const known = this.pathIds.get(index);
    if (known) return known;
    const geometry = this.built[index]!.geometry;
    const id = this.context.defs.nextId();
    const rule = geometry.evenOdd ? ' fill-rule="evenodd" clip-rule="evenodd"' : "";
    this.context.defs.add(`<path id="${id}" d="${geometry.d}"${rule}/>`);
    this.pathIds.set(index, id);
    return id;
  }

  /** The clip that keeps drawing inside part `index` (and inside whatever that part is itself inside). */
  private clipId(index: number): string {
    const known = this.clipIds.get(index);
    if (known) return known;
    const part = this.built[index]!;
    const id = this.context.defs.nextId();
    // A repeated part's outline is drawn around the origin, where its ancestors' clips don't apply.
    const parent = part.instances ? undefined : part.part.inside;
    const within = parent === undefined ? "" : ` clip-path="url(#${this.clipId(parent)})"`;
    this.context.defs.add(`<clipPath id="${id}"${within}><use href="#${this.pathId(index)}"/></clipPath>`);
    this.clipIds.set(index, id);
    return id;
  }

  private shadeOf(part: BuiltPart): ShadeName {
    if (part.part.cut) return "flat";
    return part.part.shade ?? MATERIALS[part.part.material].shade;
  }

  private fillPaint(part: BuiltPart, tones: Tones): string {
    const shade = this.shadeOf(part);
    if (shade === "flat") return tones.base;
    const key = `shade/${part.part.material}/${shade}`;
    return `url(#${this.context.defs.shared(key, (id) => shadeGradient(id, shade, tones))})`;
  }

  private textureLayer(part: BuiltPart, pathId: string, tones: Tones): string {
    const texture = part.part.texture ?? MATERIALS[part.part.material].texture;
    if (texture === "none") return "";
    const key = `texture/${part.part.material}/${texture}`;
    const id = this.context.defs.shared(key, (patternId) => texturePattern(patternId, texture, tones));
    return `<use href="#${pathId}" fill="url(#${id})"/>`;
  }

  /**
   * The rim that makes a flat fill read as a body: copies of the outline, stroked and clipped to the shape. Moved up
   * and left, a dark copy leaves a shadow along the lower right inside edge; moved down and right, a pale one leaves
   * a highlight along the upper left. A few copies of falling width stand in for a blur, which costs far more.
   */
  private rimLayer(part: BuiltPart, index: number, pathId: string, tones: Tones): string {
    const shade = this.shadeOf(part);
    const size = clamp(Math.min(part.geometry.box.w, part.geometry.box.h) * 0.09, 1.5, 7);
    const use = (colour: string, opacity: number, reach: number, direction: number): string => {
      const shift = direction === 0 ? "" : ` transform="translate(${fmt(direction * reach * 0.6)} ${fmt(direction * reach * 0.8)})"`;
      return `<use href="#${pathId}" stroke="${colour}" stroke-opacity="${opacity}" stroke-width="${fmt(reach * 2)}"${shift}/>`;
    };
    const dark = this.context.theme.name === "dark";
    const glint = dark ? 0.1 : 0.2;
    let strokes = "";
    if (shade === "round") {
      strokes += use(tones.deep, 0.13, size, -1) + use(tones.deep, 0.13, size * 0.6, -1) + use(tones.deep, 0.14, size * 0.28, -1);
      strokes += use("#fff", glint, size * 0.6, 1) + use("#fff", glint, size * 0.28, 1);
    } else if (shade === "soft") {
      strokes += use(tones.deep, 0.12, size * 0.6, -1) + use(tones.deep, 0.12, size * 0.28, -1);
      strokes += use("#fff", glint, size * 0.3, 1);
    } else if (shade === "flat") {
      // A cut face has no roundness; a crisp darker edge shows where the cut meets the surface.
      strokes += use(tones.deep, 0.3, 1.4, 0);
    } else {
      strokes += use(tones.deep, 0.16, size * 0.7, 0) + use(tones.deep, 0.16, size * 0.3, 0);
    }
    return `<g clip-path="url(#${this.clipId(index)})" fill="none">${strokes}</g>`;
  }

  private layersOf(index: number): Layers {
    const part = this.built[index]!;
    const tones = materialTones(part.part.material, this.context.theme.name);
    const pathId = this.pathId(index);
    const outline = `stroke="${tones.outline}" stroke-width="${fmt(this.outlineWidth * 2)}" stroke-linejoin="round"`;
    if (part.geometry.linear) {
      const ribs = part.geometry.ribs ? `<path d="${part.geometry.ribs}" fill="${tones.lighter}" opacity="0.6"/>` : "";
      return {
        under: `<use href="#${pathId}" fill="${tones.outline}" ${outline}/>`,
        fill: `<use href="#${pathId}" fill="${tones.base}"/>`,
        detail: ribs,
      };
    }
    const cutEdge = part.part.cut ? ` stroke-width="${fmt(this.outlineWidth * 2.8)}"` : "";
    return {
      under: `<use href="#${pathId}" fill="none" ${outline}${cutEdge}/>`,
      fill: `<use href="#${pathId}" fill="${this.fillPaint(part, tones)}"/>${this.textureLayer(part, pathId, tones)}`,
      detail: this.rimLayer(part, index, pathId, tones),
    };
  }

  private clipped(index: number, markup: string): string {
    const parent = this.built[index]!.part.inside;
    if (parent === undefined || !markup) return markup;
    return `<g clip-path="url(#${this.clipId(parent)})">${markup}</g>`;
  }

  /** A repeated part: its body is defined once around the origin and stamped at each copy's place. */
  private repeated(index: number): string {
    const part = this.built[index]!;
    const layers = this.layersOf(index);
    const id = this.context.defs.nextId();
    this.context.defs.add(`<g id="${id}">${layers.under}${layers.fill}${layers.detail}</g>`);
    let stamps = "";
    for (const instance of part.instances ?? []) {
      let transform = `translate(${fmt(instance.at.x)} ${fmt(instance.at.y)})`;
      if (instance.angle !== 0) transform += ` rotate(${fmt((instance.angle * 180) / Math.PI)})`;
      if (instance.size !== 1) transform += ` scale(${Math.round(instance.size * 100) / 100})`;
      stamps += `<use href="#${id}" transform="${transform}"/>`;
    }
    return stamps;
  }

  private seeThrough(index: number, markup: string): string {
    const alpha = MATERIALS[this.built[index]!.part.material].alpha;
    if (alpha >= 1) return markup;
    return `<g opacity="${alpha}">${markup}</g>`;
  }

  /** One body: a part and every part fused to it, drawn in passes so their outlines join into one. */
  private body(members: readonly number[]): string {
    let under = "";
    let fill = "";
    let detail = "";
    for (const index of members) {
      const part = this.built[index]!;
      if (part.instances) {
        fill += this.clipped(index, this.seeThrough(index, this.repeated(index)));
        continue;
      }
      const layers = this.layersOf(index);
      if (MATERIALS[part.part.material].alpha < 1) {
        // Seen through, the outline beneath a fill would show; such a part is faded as a whole instead.
        fill += this.clipped(index, this.seeThrough(index, layers.under + layers.fill + layers.detail));
        continue;
      }
      under += this.clipped(index, layers.under);
      fill += this.clipped(index, layers.fill);
      detail += this.clipped(index, layers.detail);
    }
    return under + fill + detail;
  }

  paint(): string {
    const membersByRoot = new Map<number, number[]>();
    this.built.forEach((part, index) => {
      const root = part.part.fuse ?? index;
      const members = membersByRoot.get(root) ?? [];
      members.push(index);
      membersByRoot.set(root, members);
    });
    let markup = "";
    const roots = [...membersByRoot.keys()].sort((a, b) => a - b);
    for (const root of roots) markup += this.body(membersByRoot.get(root)!);
    return markup;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Flows

type DrawnFlow = { flow: Flow; markup: string; middle: Pt; tones: Tones };

function drawFlows(scene: Scene, placement: Placement, context: Context): DrawnFlow[] {
  const drawn: DrawnFlow[] = [];
  for (const flow of scene.flows) {
    const points = flow.points.map((p) => ({ x: placement.dx + p.x * placement.scale, y: placement.dy + p.y * placement.scale }));
    const width = clamp(flow.width * placement.scale, 3.5, 16);
    const geometry = buildFlow(points, width);
    if (!geometry) continue;
    const from = flowTones(flow.from, context.theme.name);
    const to = flowTones(flow.to, context.theme.name);
    let paint = from.base;
    if (flow.from !== flow.to) {
      const id = context.defs.nextId();
      // The colour turns along the arrow, from its first point to its last.
      context.defs.add(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(geometry.start.x)}" y1="${fmt(geometry.start.y)}" ` +
          `x2="${fmt(geometry.end.x)}" y2="${fmt(geometry.end.y)}"><stop offset="0.15" stop-color="${from.base}"/>` +
          `<stop offset="0.85" stop-color="${to.base}"/></linearGradient>`,
      );
      paint = `url(#${id})`;
    }
    // A rim in the surface colour lifts the arrow off whatever it crosses.
    const markup = `<path d="${geometry.d}" fill="${paint}" stroke="${context.theme.surface}" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke"/>`;
    drawn.push({ flow, markup, middle: geometry.middle, tones: from.base === to.base ? from : to });
  }
  return drawn;
}

function badge(centre: Pt, number: number, colour: string, context: Context): string {
  const radius = context.style.badgeRadius;
  const size = number > 9 ? 9.5 : 11;
  return (
    `<circle cx="${fmt(centre.x)}" cy="${fmt(centre.y)}" r="${radius}" fill="${colour}" stroke="${context.theme.surface}" stroke-width="1.5"/>` +
    textElement(String(number), centre.x, centre.y + size * 0.36, size, "#fff", ' font-weight="700" text-anchor="middle"')
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Labels

type LabelSource = { name: string; note?: string; partIndex?: number; flowIndex?: number };

function labelSources(scene: Scene): LabelSource[] {
  const sources: LabelSource[] = [];
  scene.parts.forEach((part, partIndex) => {
    if (part.label) sources.push({ name: part.label, note: part.note, partIndex });
  });
  scene.flows.forEach((flow, flowIndex) => {
    if (flow.label) sources.push({ name: flow.label, note: flow.note, flowIndex });
  });
  return sources;
}

function centreX(box: Box): number {
  return box.x + box.w / 2;
}

/**
 * Which side each label goes on. What lies clearly left or right of the drawing's middle goes to that side; what
 * sits near the middle goes wherever there are fewer labels, so the two columns come out about even.
 */
function chooseSides(positions: readonly number[], frame: Box, mode: Figure["labels"]): Side[] {
  if (mode !== "both") return positions.map(() => mode);
  const middle = centreX(frame);
  const slack = frame.w * 0.07;
  const sides: (Side | undefined)[] = positions.map((x) => {
    if (x < middle - slack) return "left";
    if (x > middle + slack) return "right";
    return undefined;
  });
  let left = sides.filter((side) => side === "left").length;
  let right = sides.filter((side) => side === "right").length;
  return sides.map((side) => {
    if (side) return side;
    if (left <= right) {
      left++;
      return "left";
    }
    right++;
    return "right";
  });
}

function drawCallout(callout: Callout, context: Context): string {
  const { style, theme } = context;
  const request = callout.request;
  const hasBadge = request.badge !== undefined;
  const alignEnd = request.side === "left" && !hasBadge;
  let x = callout.box.x;
  if (alignEnd) x = callout.box.x + callout.box.w;
  if (hasBadge) x = callout.box.x + style.badgeRadius * 2 + 6;
  const anchor = alignEnd ? ' text-anchor="end"' : "";
  let markup = "";
  let y = callout.box.y;
  if (hasBadge) {
    const centre = { x: callout.box.x + style.badgeRadius, y: callout.box.y + style.nameLine / 2 };
    markup += badge(centre, request.badge!, request.badgeColour ?? theme.text, context);
  }
  for (const line of callout.nameLines) {
    markup += textElement(line, x, y + style.nameLine * 0.74, style.nameSize, theme.text, ` font-weight="600"${anchor}`);
    y += style.nameLine;
  }
  for (const line of callout.noteLines) {
    markup += textElement(line, x, y + style.noteLine * 0.74, style.noteSize, theme.muted, anchor);
    y += style.noteLine;
  }
  return markup;
}

function drawLeaders(callouts: readonly Callout[], context: Context): string {
  let lines = "";
  let dots = "";
  for (const callout of callouts) {
    const leader = callout.leader;
    if (!leader) continue;
    leader.forEach((point, i) => {
      lines += `${i === 0 ? "M" : "L"}${fmt(point.x)} ${fmt(point.y)}`;
    });
    const end = leader[leader.length - 1]!;
    dots += `<circle cx="${fmt(end.x)}" cy="${fmt(end.y)}" r="2.6"/>`;
  }
  if (!lines) return "";
  const { surface, leader: colour } = context.theme;
  // Each leader is drawn twice: a wider pale line beneath keeps the thin dark one readable across the figure.
  return (
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${lines}" stroke="${surface}" stroke-width="3.2" stroke-opacity="0.7"/>` +
    `<path d="${lines}" stroke="${colour}" stroke-width="1"/></g>` +
    `<g fill="${colour}" stroke="${surface}" stroke-width="1.2">${dots}</g>`
  );
}

function calloutText(callout: Callout): string {
  return [...callout.nameLines, ...callout.noteLines].join(" ");
}

// ---------------------------------------------------------------------------------------------------------------
// One drawing

type Drawing = {
  built: BuiltPart[];
  flows: DrawnFlow[];
  frame: Box;
  placement: Placement;
  markup: string;
};

function drawScene(scene: Scene, frame: Box, scale: number, context: Context): Drawing {
  const placement = { scale, dx: frame.x, dy: frame.y };
  const built = buildParts(scene, placement);
  const flows = drawFlows(scene, placement, context);
  let markup = new PartPainter(built, context, scale).paint();
  for (const flow of flows) markup += flow.markup;
  return { built, flows, frame, placement, markup };
}

/** The drawing inside its frame: anything a spec puts outside the box is cut off there, never over the labels. */
function framed(drawing: Drawing, shiftY: number, extra: string, context: Context): string {
  const { frame } = drawing;
  const id = context.defs.nextId();
  context.defs.add(
    `<clipPath id="${id}"><rect x="${fmt(frame.x)}" y="${fmt(frame.y)}" width="${fmt(frame.w)}" height="${fmt(frame.h)}" rx="6"/></clipPath>`,
  );
  const shift = shiftY === 0 ? "" : ` transform="translate(0 ${fmt(shiftY)})"`;
  return `<g clip-path="url(#${id})"${shift}>${drawing.markup}${extra}</g>`;
}

/** Where a labelled part is, roughly, before any anchor is chosen: enough to pick a side. */
function roughPosition(source: LabelSource, drawing: Drawing): number {
  if (source.partIndex === undefined) return centreX(drawing.frame);
  return centreX(drawing.built[source.partIndex]!.box);
}

function flowOf(source: LabelSource, scene: Scene, drawing: Drawing): DrawnFlow | undefined {
  if (source.flowIndex === undefined) return undefined;
  const flow = scene.flows[source.flowIndex];
  return drawing.flows.find((drawn) => drawn.flow === flow);
}

function wideScene(scene: Scene, figure: Figure, x0: number, y0: number, cellWidth: number, context: Context): SceneResult {
  const style = context.style;
  const sources = labelSources(scene);
  const prelim: CalloutRequest[] = sources.map((source) => ({
    name: source.name,
    note: source.note,
    badge: source.flowIndex === undefined ? undefined : 1,
    anchor: { x: 0, y: 0 },
    side: "left",
  }));
  const columnCount = sources.length === 0 ? 0 : figure.labels === "both" ? 2 : 1;
  const columnCap = clamp(cellWidth * 0.27, 80, 190);
  const columnWidth = columnCount === 0 ? 0 : naturalColumnWidth(prelim, columnCap, style);
  const room = cellWidth - columnCount * (columnWidth + COLUMN_GAP);
  const scale = Math.min(room / 100, MAX_DRAWING_HEIGHT / figure.height);
  const drawingWidth = 100 * scale;
  const drawingHeight = figure.height * scale;
  const hasLeft = columnCount === 2 || (columnCount === 1 && figure.labels === "left");
  const leftSpace = hasLeft ? columnWidth + COLUMN_GAP : 0;
  const frame = { x: x0 + leftSpace + (room - drawingWidth) / 2, y: y0, w: drawingWidth, h: drawingHeight };
  const drawing = drawScene(scene, frame, scale, context);

  // Sides first, from where things roughly are; then each anchor, leaning toward its label's side.
  const positions = sources.map((source) => flowOf(source, scene, drawing)?.middle.x ?? roughPosition(source, drawing));
  const sides = chooseSides(positions, frame, figure.labels);
  let step = 0;
  let badges = "";
  const requests: CalloutRequest[] = sources.map((source, i) => {
    const side = sides[i]!;
    const flow = flowOf(source, scene, drawing);
    if (source.partIndex !== undefined) {
      const anchor = chooseAnchor(drawing.built, source.partIndex, side === "left" ? -1 : 1, frame, drawing.placement);
      return { name: source.name, note: source.note, anchor, side };
    }
    step++;
    const middle = flow?.middle ?? { x: centreX(frame), y: frame.y };
    const colour = flow?.tones.deep ?? context.theme.text;
    if (flow) badges += badge(middle, step, colour, context);
    return { name: source.name, note: source.note, anchor: middle, side, badge: step, badgeColour: colour };
  });

  const left = requests.filter((request) => request.side === "left");
  const right = requests.filter((request) => request.side === "right");
  const needed = Math.max(columnHeight(left, columnWidth, style), columnHeight(right, columnWidth, style));
  const regionHeight = Math.max(drawingHeight, needed);
  // When the labels need more height than the drawing, it is centred beside them.
  const shiftY = (regionHeight - drawingHeight) / 2;
  for (const request of requests) request.anchor = { x: request.anchor.x, y: request.anchor.y + shiftY };

  const columnFor = (side: Side): Column => ({
    side,
    edge: side === "left" ? frame.x - COLUMN_GAP : frame.x + frame.w + COLUMN_GAP,
    width: columnWidth,
    top: y0,
    bottom: y0 + regionHeight,
  });
  const callouts = [...layoutColumn(left, columnFor("left"), style), ...layoutColumn(right, columnFor("right"), style)];

  let svg = framed(drawing, shiftY, badges, context);
  svg += drawLeaders(callouts, context);
  for (const callout of callouts) svg += drawCallout(callout, context);
  const labels = callouts.map((callout) => ({ text: calloutText(callout), box: callout.box }));
  return { svg, height: regionHeight, labels, markers: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// Compact drawing: numbers on the figure, a key below

type Marker = { at: Pt; number: number; colour: string };

/** Moves markers that sit on top of each other apart, a bounded number of times, keeping them in the frame. */
function separateMarkers(markers: Marker[], frame: Box, radius: number): void {
  const apart = radius * 2 + 2;
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < markers.length; i++) {
      for (let j = i + 1; j < markers.length; j++) {
        const a = markers[i]!.at;
        const b = markers[j]!.at;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const gap = Math.hypot(dx, dy);
        if (gap >= apart) continue;
        const push = (apart - gap) / 2;
        const ux = gap === 0 ? 1 : dx / gap;
        const uy = gap === 0 ? 0 : dy / gap;
        markers[i]!.at = { x: a.x - ux * push, y: a.y - uy * push };
        markers[j]!.at = { x: b.x + ux * push, y: b.y + uy * push };
      }
    }
    for (const marker of markers) {
      marker.at = {
        x: clamp(marker.at.x, frame.x + radius, frame.x + frame.w - radius),
        y: clamp(marker.at.y, frame.y + radius, frame.y + frame.h - radius),
      };
    }
  }
}

type KeyEntry = { marker: Marker; nameLines: string[]; noteLines: string[]; height: number; text: string };

function compactScene(scene: Scene, figure: Figure, x0: number, y0: number, cellWidth: number, context: Context): SceneResult {
  const { style, theme } = context;
  const scale = Math.min(cellWidth / 100, MAX_DRAWING_HEIGHT / figure.height);
  const frame = { x: x0 + (cellWidth - 100 * scale) / 2, y: y0, w: 100 * scale, h: figure.height * scale };
  const drawing = drawScene(scene, frame, scale, context);
  const sources = labelSources(scene);

  const markers: Marker[] = sources.map((source, i) => {
    const flow = flowOf(source, scene, drawing);
    if (source.partIndex !== undefined) {
      const at = chooseAnchor(drawing.built, source.partIndex, 0, frame, drawing.placement);
      return { at, number: i + 1, colour: theme.text };
    }
    return { at: flow?.middle ?? { x: centreX(frame), y: frame.y }, number: i + 1, colour: flow?.tones.deep ?? theme.text };
  });
  separateMarkers(markers, frame, style.badgeRadius);
  let marks = "";
  for (const marker of markers) marks += badge(marker.at, marker.number, marker.colour === theme.text ? "#2b313a" : marker.colour, context);
  let svg = framed(drawing, 0, marks, context);

  // The key: one or two columns of numbered names under the drawing.
  const columns = cellWidth >= 330 && sources.length >= 4 ? 2 : 1;
  const gap = 18;
  const columnWidth = (cellWidth - (columns - 1) * gap) / columns;
  const indent = style.badgeRadius * 2 + 7;
  const entries: KeyEntry[] = sources.map((source, i) => {
    const nameLines = wrapText(source.name, columnWidth - indent, style.nameSize, true, 2);
    const noteLines = source.note ? wrapText(source.note, columnWidth - indent, style.noteSize, false, 4) : [];
    const height = nameLines.length * style.nameLine + noteLines.length * style.noteLine;
    return { marker: markers[i]!, nameLines, noteLines, height, text: [...nameLines, ...noteLines].join(" ") };
  });
  const rowGap = 8;
  let total = 0;
  for (const entry of entries) total += entry.height + rowGap;
  const labels: PlacedLabel[] = [];
  const keyTop = y0 + frame.h + 16;
  let column = 0;
  let y = keyTop;
  let tallest = 0;
  for (const entry of entries) {
    // The second column starts once the first holds half of the key's height.
    if (columns === 2 && column === 0 && y - keyTop >= total / 2) {
      column = 1;
      y = keyTop;
    }
    const x = x0 + column * (columnWidth + gap);
    svg += badge({ x: x + style.badgeRadius, y: y + style.nameLine / 2 }, entry.marker.number, entry.marker.colour === theme.text ? "#2b313a" : entry.marker.colour, context);
    let lineY = y;
    for (const line of entry.nameLines) {
      svg += textElement(line, x + indent, lineY + style.nameLine * 0.74, style.nameSize, theme.text, ' font-weight="600"');
      lineY += style.nameLine;
    }
    for (const line of entry.noteLines) {
      svg += textElement(line, x + indent, lineY + style.noteLine * 0.74, style.noteSize, theme.muted);
      lineY += style.noteLine;
    }
    labels.push({ text: entry.text, box: { x, y, w: columnWidth, h: entry.height } });
    y += entry.height + rowGap;
    tallest = Math.max(tallest, y - rowGap - keyTop);
  }
  const keyHeight = entries.length === 0 ? 0 : 16 + tallest;
  const radius = style.badgeRadius;
  const markerBoxes = markers.map((marker) => ({ x: marker.at.x - radius, y: marker.at.y - radius, w: radius * 2, h: radius * 2 }));
  return { svg, height: frame.h + keyHeight, labels, markers: markerBoxes };
}

// ---------------------------------------------------------------------------------------------------------------
// The whole figure

function panelTag(index: number): string {
  return `(${String.fromCharCode(97 + index)})`;
}

function panelHeading(scene: Scene, index: number, x: number, y: number, context: Context): string {
  const tag = panelTag(index);
  const baseline = y + PANEL_TITLE_SIZE;
  let markup = textElement(tag, x, baseline, PANEL_TITLE_SIZE, context.theme.text, ' font-weight="700"');
  if (scene.title) {
    const offset = textWidth(`${tag} `, PANEL_TITLE_SIZE, true);
    markup += textElement(scene.title, x + offset, baseline, PANEL_TITLE_SIZE, context.theme.text, ' font-weight="600"');
  }
  return markup;
}

function columnsFor(figure: Figure, compact: boolean): number {
  const count = figure.scenes.length;
  if (compact) {
    const anyLabels = figure.scenes.some((scene) => labelSources(scene).length > 0);
    return anyLabels ? 1 : Math.min(count, 2);
  }
  if (figure.columns) return Math.min(figure.columns, count);
  return count <= 3 ? count : 2;
}

function drawFigure(figure: Figure, width: number, context: Context, background: boolean): RenderResult {
  const { theme } = context;
  const inner = width - 2 * PAD;
  let body = "";
  let y = PAD;
  const labels: PlacedLabel[] = [];
  const markers: Box[] = [];

  if (figure.title) {
    const lines = wrapText(figure.title, inner, TITLE_SIZE, true, 2);
    for (const line of lines) {
      body += textElement(line, PAD, y + TITLE_SIZE, TITLE_SIZE, theme.text, ' font-weight="700"');
      y += TITLE_LINE;
    }
    y += 12;
  }

  const columns = columnsFor(figure, context.compact);
  const cellWidth = (inner - (columns - 1) * PANEL_GAP) / columns;
  for (let first = 0; first < figure.scenes.length; first += columns) {
    let rowHeight = 0;
    for (let k = 0; k < columns && first + k < figure.scenes.length; k++) {
      const scene = figure.scenes[first + k]!;
      const x = PAD + k * (cellWidth + PANEL_GAP);
      let top = y;
      if (figure.panelled) {
        body += panelHeading(scene, first + k, x, y, context);
        top += PANEL_TITLE_LINE;
      }
      const draw = context.compact ? compactScene : wideScene;
      const result = draw(scene, figure, x, top, cellWidth, context);
      body += result.svg;
      labels.push(...result.labels);
      markers.push(...result.markers);
      rowHeight = Math.max(rowHeight, top - y + result.height);
    }
    y += rowHeight + ROW_GAP;
  }
  y -= ROW_GAP;

  if (figure.caption) {
    y += 16;
    const lines = wrapText(figure.caption, inner, CAPTION_SIZE, false, 5);
    for (const line of lines) {
      body += textElement(line, PAD, y + CAPTION_SIZE, CAPTION_SIZE, theme.muted);
      y += CAPTION_LINE;
    }
  }

  const height = Math.ceil(y + PAD);
  const label = figure.title ? ` aria-label="${escapeText(figure.title)}"` : "";
  const surface = background ? `<rect width="${width}" height="${height}" rx="10" fill="${theme.surface}"/>` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"${label} ` +
    `font-family='${FONT_FAMILY}'>${context.defs.toString()}${surface}${body}</svg>`;
  return { ok: true, svg, width, height, labels, markers };
}

function safePrefix(given: string | undefined, fallback: string): string {
  if (given && /^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(given)) return `${given}-`;
  return `f${fallback}-`;
}

/** Draws a figure spec (JSON text or a parsed value) as an SVG string, or says what is wrong with the spec. */
export function renderFigure(input: unknown, options: RenderOptions = {}): RenderResult {
  const parsed = parseFigure(input);
  if (!parsed.ok) return parsed;
  const wanted = Number.isFinite(options.width) ? Math.round(options.width!) : DEFAULT_WIDTH;
  const width = clamp(wanted, MIN_WIDTH, MAX_WIDTH);
  const compact = width < COMPACT_BELOW;
  const themeName = options.theme === "dark" ? "dark" : "light";
  const source = typeof input === "string" ? input : JSON.stringify(input);
  const context: Context = {
    theme: THEMES[themeName],
    defs: new Defs(safePrefix(options.idPrefix, hashOf(source))),
    compact,
    style: compact ? COMPACT_STYLE : WIDE_STYLE,
  };
  return drawFigure(parsed.figure, width, context, options.background !== false);
}
