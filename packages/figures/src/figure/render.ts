/**
 * Draws a validated figure as one SVG string. The spec gave rough geometry and names; everything that makes it look
 * drawn is decided here: the shading and rim of every body from one light direction, outlines in a deeper tone of
 * the fill, textures, parts clipped inside others, flow arrows, and the labels set in columns beside the drawing.
 */
import { type LinkPoint, mark, marking, markLine } from "../motion/marks.ts";
import { bodyKey } from "../motion/plan.ts";
import { caption, heading, openFigure, textAt } from "../paint.ts";
import { quoted, type Report } from "../report.ts";
import { type Box, type Pt, n1 } from "../svg.ts";
import { measure, wrap } from "../text.ts";
import { LEADING, SPACE, type Theme, TYPE } from "../theme.ts";
import { crossingLeaders, fitsColumn, layoutColumn, columnHeight, naturalColumnWidth, LABEL_STYLE, segmentsCross } from "./callouts.ts";
import type { Callout, CalloutRequest, Column, Side, TextStyle } from "./callouts.ts";
import { atLeast, buildFlow, MIN_FLOW_LENGTH } from "./flows.ts";
import { boundsOf, pathLength, unionBox } from "./geometry.ts";
import { MATERIALS, materialTones } from "./materials.ts";
import type { ShadeName, Tones } from "./materials.ts";
import { Defs, shadeGradient, texturePattern } from "./paint.ts";
import { buildParts, chooseAnchor, sceneExtent } from "./scene.ts";
import type { BodyPose, BuiltPart } from "./scene.ts";
import type { Placement } from "./shapes.ts";
import type { Figure, Flow, LinkEnd, Part, Scene } from "./types.ts";
import { outlined } from "../print.ts";

/** A block of label text as placed, for checks and for anything that wants to hit-test labels. */
export type PlacedLabel = { text: string; box: Box };

/** An illustration as drawn: its SVG, and where its labels and numbered markers ended up. */
export type Illustration = { svg: string; width: number; height: number; labels: PlacedLabel[]; markers: Box[] };

type Context = {
  theme: Theme;
  defs: Defs;
  /** Too narrow for labels beside the drawing: they go in a numbered key beneath it. */
  compact: boolean;
  style: TextStyle;
  report: Report;
};

type SceneResult = { svg: string; height: number; labels: PlacedLabel[]; markers: Box[] };

const MIN_WIDTH = 280;
const MAX_WIDTH = 1600;
const COMPACT_BELOW = 560;
const PAD = SPACE.margin;
const PANEL_GAP = 28;
const ROW_GAP = 22;
/** Between the drawing and a column of labels: room for a leader to start level before it turns. */
const COLUMN_GAP = 30;
const MAX_DRAWING_HEIGHT = 540;
const PANEL_TITLE_LINE = 24;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

type LineStyle = { size: number; fill: string; weight?: 400 | 600; anchor?: "start" | "middle" | "end" };

/** One line of text set on its baseline: label blocks are stacked by line, so they count from baselines. */
function lineAt(text: string, x: number, baseline: number, style: LineStyle): string {
  return textAt(x, baseline - style.size * 0.35, text, style);
}

// ---------------------------------------------------------------------------------------------------------------
// Parts

/** What one part contributes to each pass of its body: the outline beneath, the fill, and the detail on top. */
type Layers = { under: string; fill: string; detail: string };

class PartPainter {
  private readonly built: readonly BuiltPart[];
  private readonly context: Context;
  private readonly placement: Placement;
  private readonly outlineWidth: number;
  private readonly pathIds = new Map<number, string>();
  private readonly clipIds = new Map<number, string>();

  constructor(built: readonly BuiltPart[], context: Context, placement: Placement) {
    this.built = built;
    this.context = context;
    this.placement = placement;
    this.outlineWidth = clamp(placement.scale * 0.27, 0.8, 1.3);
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
      const shift = direction === 0 ? "" : ` transform="translate(${n1(direction * reach * 0.6)} ${n1(direction * reach * 0.8)})"`;
      return `<use href="#${pathId}" stroke="${colour}" stroke-opacity="${opacity}" stroke-width="${n1(reach * 2)}"${shift}/>`;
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
    const outlineOf = (width: number): string => `stroke="${tones.outline}" stroke-width="${n1(width)}" stroke-linejoin="round"`;
    const outline = outlineOf(this.outlineWidth * 2);
    if (part.geometry.linear) {
      let streaks = "";
      if (part.geometry.shadow) streaks += `<path d="${part.geometry.shadow}" fill="${tones.deep}" opacity="0.28"/>`;
      if (part.geometry.ribs) streaks += `<path d="${part.geometry.ribs}" fill="${tones.lighter}" opacity="0.7"/>`;
      return {
        under: `<use href="#${pathId}" fill="${tones.outline}" ${outline}/>`,
        fill: `<use href="#${pathId}" fill="${tones.base}"/>`,
        detail: streaks,
      };
    }
    // A sectioned face has a heavier edge. The width is written once: an attribute given twice is not XML.
    const edge = part.part.cut ? outlineOf(this.outlineWidth * 2.8) : outline;
    return {
      under: `<use href="#${pathId}" fill="none" ${edge}/>`,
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
      let transform = `translate(${n1(instance.at.x)} ${n1(instance.at.y)})`;
      if (instance.angle !== 0) transform += ` rotate(${n1((instance.angle * 180) / Math.PI)})`;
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

  private isSolidBody(index: number): boolean {
    const part = this.built[index]!;
    return !part.instances && !part.geometry.linear && MATERIALS[part.part.material].alpha >= 1;
  }

  /**
   * The rim of several fused bodies as one. Their joint outline isn't known, so each band of the rim is painted
   * through a mask instead: everything inside the bodies that a shifted copy of them doesn't cover.
   */
  private joinedRim(members: readonly number[]): string {
    const defs = this.context.defs;
    let box = this.built[members[0]!]!.box;
    let shapes = "";
    for (const index of members) {
      box = unionBox(box, this.built[index]!.box);
      shapes += `<use href="#${this.pathId(index)}"/>`;
    }
    const area = `x="${n1(box.x - 2)}" y="${n1(box.y - 2)}" width="${n1(box.w + 4)}" height="${n1(box.h + 4)}"`;
    const clipId = defs.nextId();
    defs.add(`<clipPath id="${clipId}">${shapes}</clipPath>`);
    const tones = materialTones(this.built[members[0]!]!.part.material, this.context.theme.name);
    const size = clamp(Math.min(box.w, box.h) * 0.09, 1.5, 7);
    const band = (colour: string, opacity: number, reach: number, direction: number): string => {
      const maskId = defs.nextId();
      const shift = `translate(${n1(direction * reach * 0.6)} ${n1(direction * reach * 0.8)})`;
      defs.add(`<mask id="${maskId}" maskUnits="userSpaceOnUse" ${area}><rect ${area} fill="#fff"/><g transform="${shift}" fill="#000">${shapes}</g></mask>`);
      return `<rect ${area} fill="${colour}" opacity="${opacity}" mask="url(#${maskId})"/>`;
    };
    const glint = this.context.theme.name === "dark" ? 0.12 : 0.26;
    const bands = band(tones.deep, 0.16, size, -1) + band(tones.deep, 0.16, size * 0.45, -1) + band("#fff", glint, size * 0.45, 1);
    return `<g clip-path="url(#${clipId})">${bands}</g>`;
  }

  /** The middle of a part, about which it turns and grows when a step says so. */
  private middle(index: number): Pt {
    const box = this.built[index]!.box;
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }

  /**
   * A piece of body `root` that belongs to part `index`, clipped to what that part is inside. When the figure is
   * played and the body has clipped parts (`split`), each piece is marked on its own, inside its clip, so the part
   * can move within what holds it; the clip itself is marked to move with the part that holds it. One group around
   * all the pieces (`~w`) is what fades.
   */
  private placed(index: number, root: number, split: boolean, markup: string): string {
    if (!split) return this.clipped(index, markup);
    if (!markup) return markup;
    const own = mark(`p${root}`, markup, { origin: this.middle(root), wrapper: `p${root}~w` });
    const parent = this.built[index]!.part.inside;
    if (parent === undefined) return own;
    const holder = this.built[parent]!.part.fuse ?? parent;
    return mark(`p${holder}~x`, `<g clip-path="url(#${this.clipId(parent)})">${own}</g>`, { carrier: `p${holder}` });
  }

  /** One body: a part and every part fused to it, drawn in passes so their outlines join into one. */
  private body(root: number, members: readonly number[], split: boolean): string {
    let under = "";
    let fill = "";
    let detail = "";
    // Bodies fused together share one rim, drawn around them all; a rim each would show a seam where they meet.
    const joined = members.filter((index) => this.isSolidBody(index));
    for (const index of members) {
      const part = this.built[index]!;
      if (part.instances) {
        fill += this.placed(index, root, split, this.seeThrough(index, this.repeated(index)));
        continue;
      }
      const layers = this.layersOf(index);
      if (MATERIALS[part.part.material].alpha < 1) {
        // Seen through, the outline beneath a fill would show; such a part is faded as a whole instead.
        fill += this.placed(index, root, split, this.seeThrough(index, layers.under + layers.fill + layers.detail));
        continue;
      }
      under += this.placed(index, root, split, layers.under);
      fill += this.placed(index, root, split, layers.fill);
      if (joined.includes(index)) continue;
      detail += this.placed(index, root, split, layers.detail);
    }
    if (joined.length > 1) detail = this.placed(members[0]!, root, split, this.joinedRim(joined)) + detail;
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
    for (const root of roots) {
      const members = membersByRoot.get(root)!;
      const split = marking() !== undefined && members.some((index) => this.built[index]!.part.inside !== undefined);
      const body = this.body(root, members, split);
      const link = this.built[root]!.part.link;
      if (link !== undefined && marking() !== undefined) markup += this.linked(root, link, body);
      else if (split) markup += mark(`p${root}~w`, body);
      else markup += mark(`p${root}`, body, { origin: this.middle(root) });
    }
    return markup;
  }

  /**
   * A link of a figure that is played. To stay on both its ends it must be carried, turned about its first end and
   * stretched along its own length, and a group can only be stretched along the page's x. So the rod is laid
   * level inside a group that is stretched, and that group is stood back up inside the one that is carried and
   * turned: two turns that undo each other while nothing moves, so a still is drawn exactly as without them.
   */
  private linked(root: number, link: NonNullable<Part["link"]>, body: string): string {
    const pixels = (p: Pt): Pt => ({ x: this.placement.dx + p.x * this.placement.scale, y: this.placement.dy + p.y * this.placement.scale });
    const from = pixels(link.from.at);
    const to = pixels(link.to.at);
    const degrees = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
    const about = `${n1(from.x)} ${n1(from.y)}`;
    const parts = this.built.map((entry) => entry.part);
    const endOf = (end: LinkEnd, at: Pt): LinkPoint => {
      if (end.part === undefined) return { at };
      const point: LinkPoint = { at, on: bodyKey(parts, end.part) };
      const holder = parts[end.part]!.inside;
      if (holder !== undefined) point.within = bodyKey(parts, holder);
      return point;
    };
    const level = mark(`p${root}`, `<g transform="rotate(${n1(-degrees)} ${about})">${body}</g>`, { origin: from });
    const stood = `<g transform="rotate(${n1(degrees)} ${about})">${level}</g>`;
    return mark(`p${root}~o`, stood, { link: { from: endOf(link.from, from), to: endOf(link.to, to), inner: `p${root}` } });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Flows

type DrawnFlow = {
  flow: Flow;
  markup: string;
  middle: Pt;
  polygon: Pt[];
  box: Box;
  stations: Pt[];
  badge: string;
  /** Points just clear of the arrow on either side of its middle, for a step number that would hide a short arrow. */
  beside: Pt[];
  /** Too short to carry a step number and still show which way it points. */
  short: boolean;
};

/** How far an arrow's head reaches to each side of its path, in widths of its body. */
const HEAD_REACH = 1.3;

/** An arrow shorter than this, in pixels, would be mostly hidden by a step number sitting on it. */
const SHORT_FLOW = 62;

/** The two points `clear` away from an arrow's middle, one on each side of it. */
function besideMiddle(middle: Pt, angle: number, clear: number): Pt[] {
  const nx = -Math.sin(angle) * clear;
  const ny = Math.cos(angle) * clear;
  return [
    { x: middle.x + nx, y: middle.y + ny },
    { x: middle.x - nx, y: middle.y - ny },
  ];
}

function drawFlows(scene: Scene, placement: Placement, context: Context): DrawnFlow[] {
  const drawn: DrawnFlow[] = [];
  for (let index = 0; index < scene.flows.length; index++) {
    const flow = scene.flows[index]!;
    const given = flow.points.map((p) => ({ x: placement.dx + p.x * placement.scale, y: placement.dy + p.y * placement.scale }));
    const width = clamp(flow.width * placement.scale, 3.5, 16);
    const points = atLeast(given, MIN_FLOW_LENGTH);
    const geometry = points === undefined ? undefined : buildFlow(points, width);
    if (!geometry) {
      context.report.must(flowName(scene, flow), "has no length, so no arrow is drawn; give its path two points apart");
      continue;
    }
    if (pathLength(given) < MIN_FLOW_LENGTH) {
      const least = Math.ceil(MIN_FLOW_LENGTH / placement.scale);
      context.report.note(flowName(scene, flow), `its path is too short to show as an arrow, so it is drawn longer; make it at least ${least} units long`);
    }
    const from = context.theme.flows[flow.from];
    const to = context.theme.flows[flow.to];
    let paint = from.fill;
    if (flow.from !== flow.to) {
      const id = context.defs.nextId();
      // The colour turns along the arrow, from its first point to its last.
      context.defs.add(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n1(geometry.start.x)}" y1="${n1(geometry.start.y)}" ` +
          `x2="${n1(geometry.end.x)}" y2="${n1(geometry.end.y)}"><stop offset="0.15" stop-color="${from.fill}"/>` +
          `<stop offset="0.85" stop-color="${to.fill}"/></linearGradient>`,
      );
      paint = `url(#${id})`;
    }
    // A rim in the surface colour lifts the arrow off whatever it crosses.
    const arrow = outlined(`<path d="${geometry.d}"`, ` stroke="${context.theme.canvas}" stroke-width="2" stroke-linejoin="round"`, paint, "/>");
    const { middle, polygon, stations } = geometry;
    // Drawn in or run along, an arrow is followed down its middle by a stroke wide enough to cover its head.
    const cover = width * 2 * HEAD_REACH + 6;
    const markup = markLine(`f${index}`, arrow, { d: geometry.centre, length: geometry.length, cover, box: boundsOf(polygon), within: geometry.d });
    const beside = besideMiddle(middle, geometry.middleAngle, width / 2 + context.style.badgeRadius + 3);
    const short = geometry.length < SHORT_FLOW;
    drawn.push({ flow, markup, middle, polygon, box: boundsOf(polygon), stations, badge: to.badge, beside, short });
  }
  return drawn;
}

/** What a flow is called in a note: its label if it has one, else its place in the spec. */
function flowName(scene: Scene, flow: Flow): string {
  if (flow.label) return `flow "${quoted(flow.label)}"`;
  return `flows[${scene.flows.indexOf(flow)}]`;
}

/**
 * A numbered disc: an arrow's step number, or a label's number in a key. It is filled with an ink of the theme and
 * numbered in the surface's colour, so it reads the same way round in light and in dark.
 */
function badge(centre: Pt, number: number, colour: string, context: Context): string {
  const radius = context.style.badgeRadius;
  const size = number > 9 ? TYPE.caption : TYPE.edge;
  const { canvas } = context.theme;
  return (
    `<circle cx="${n1(centre.x)}" cy="${n1(centre.y)}" r="${radius}" fill="${colour}" stroke="${canvas}" stroke-width="1.5"/>` +
    textAt(centre.x, centre.y, String(number), { size, weight: 600, fill: canvas, anchor: "middle" })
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
  // Left of the drawing, text ends flush against the column's edge; right of it, it starts there.
  const alignEnd = request.side === "left";
  const badgeSpace = hasBadge ? style.badgeRadius * 2 + 6 : 0;
  const x = alignEnd ? callout.box.x + callout.box.w : callout.box.x + badgeSpace;
  const anchor = alignEnd ? "end" : "start";
  let markup = "";
  let y = callout.box.y;
  if (hasBadge) {
    // The badge sits just before the first line of the name, wherever that line starts.
    const firstLine = callout.nameLines[0] ?? "";
    const nameStart = alignEnd ? x - measure(firstLine, style.nameSize, 600) : x;
    const centre = { x: nameStart - 6 - style.badgeRadius, y: callout.box.y + style.nameLine / 2 };
    markup += badge(centre, request.badge!, request.badgeColour ?? theme.text, context);
  }
  for (const line of callout.nameLines) {
    markup += lineAt(line, x, y + style.nameLine * 0.74, { size: style.nameSize, weight: 600, fill: theme.text, anchor });
    y += style.nameLine;
  }
  for (const line of callout.noteLines) {
    markup += lineAt(line, x, y + style.noteLine * 0.74, { size: style.noteSize, fill: theme.textMuted, anchor });
    y += style.noteLine;
  }
  return markup;
}

/** What a label belongs to when the figure is played: the key it comes and goes with, and its own keys. */
type LabelKeys = { parent: string; text: string; leader: string; moves: boolean };

function labelKeys(scene: Scene, source: LabelSource): LabelKeys {
  if (source.partIndex !== undefined) {
    return { parent: bodyKey(scene.parts, source.partIndex), text: `c${source.partIndex}`, leader: `l${source.partIndex}`, moves: true };
  }
  return { parent: `f${source.flowIndex ?? 0}`, text: `fc${source.flowIndex ?? 0}`, leader: `fl${source.flowIndex ?? 0}`, moves: false };
}

/**
 * The leaders of a played figure, each on its own: it comes and goes with its part, and when the part moves it turns
 * about its label to keep its end on it. `lift` is how far the drawing was moved down to sit beside its labels.
 */
function drawKeyedLeaders(callouts: readonly Callout[], keys: Map<CalloutRequest, LabelKeys>, lift: number, context: Context): string {
  let out = "";
  for (const callout of callouts) {
    const own = keys.get(callout.request);
    const leader = callout.leader;
    if (own === undefined || !leader || leader.length < 2) {
      out += drawLeaders([callout], context);
      continue;
    }
    const from = leader[0]!;
    const to = leader[leader.length - 1]!;
    const follow = own.moves ? { carrier: own.parent, leader: { from, to, lift } } : {};
    out += mark(own.leader, drawLeaders([callout], context), { parent: own.parent, when: "after", ...follow });
  }
  return out;
}

function drawLeaders(callouts: readonly Callout[], context: Context): string {
  let lines = "";
  let dots = "";
  for (const callout of callouts) {
    const leader = callout.leader;
    if (!leader) continue;
    leader.forEach((point, i) => {
      lines += `${i === 0 ? "M" : "L"}${n1(point.x)} ${n1(point.y)}`;
    });
    const end = leader[leader.length - 1]!;
    dots += `<circle cx="${n1(end.x)}" cy="${n1(end.y)}" r="2.6"/>`;
  }
  if (!lines) return "";
  const { canvas: surface, leader: colour } = context.theme;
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

/** Draws a scene so that the part of it inside `extent` (in the figure's units) fills `frame` (in pixels). */
function drawScene(scene: Scene, extent: Box, frame: Box, scale: number, context: Context): Drawing {
  const placement = { scale, dx: frame.x - extent.x * scale, dy: frame.y - extent.y * scale };
  const built = buildParts(scene, placement);
  const flows = drawFlows(scene, placement, context);
  let markup = new PartPainter(built, context, placement).paint();
  for (const flow of flows) markup += flow.markup;
  return { built, flows, frame, placement, markup };
}

/** Room left around the frame for the outlines of whatever touches its edge. */
const FRAME_BLEED = 2;

/** The drawing inside its frame: nothing a spec draws can land on the labels or the next panel. */
function framed(drawing: Drawing, shiftY: number, extra: string, context: Context): string {
  const { frame } = drawing;
  const id = context.defs.nextId();
  context.defs.add(
    `<clipPath id="${id}"><rect x="${n1(frame.x - FRAME_BLEED)}" y="${n1(frame.y - FRAME_BLEED)}" ` +
      `width="${n1(frame.w + 2 * FRAME_BLEED)}" height="${n1(frame.h + 2 * FRAME_BLEED)}" rx="5"/></clipPath>`,
  );
  const shift = shiftY === 0 ? "" : ` transform="translate(0 ${n1(shiftY)})"`;
  return `<g clip-path="url(#${id})"${shift}>${drawing.markup}${extra}</g>`;
}

function flowOf(source: LabelSource, scene: Scene, drawing: Drawing): DrawnFlow | undefined {
  if (source.flowIndex === undefined) return undefined;
  const flow = scene.flows[source.flowIndex];
  return drawing.flows.find((drawn) => drawn.flow === flow);
}

/** Where a label's part or arrow is, roughly, before any anchor is chosen: enough to pick a side. */
function roughPosition(source: LabelSource, scene: Scene, drawing: Drawing): number {
  if (source.partIndex !== undefined) return centreX(drawing.built[source.partIndex]!.box);
  return flowOf(source, scene, drawing)?.middle.x ?? centreX(drawing.frame);
}

function isInside(point: Pt, frame: Box, margin: number): boolean {
  return point.x >= frame.x + margin && point.x <= frame.x + frame.w - margin && point.y >= frame.y + margin && point.y <= frame.y + frame.h - margin;
}

function clearOf(point: Pt, others: readonly Pt[], apart: number): boolean {
  return others.every((other) => Math.hypot(other.x - point.x, other.y - point.y) >= apart);
}

/**
 * Where an arrow's step number sits: at its middle, or at the nearest other point along it, that is clear of the
 * numbers already placed and of the spots where leaders end. A short arrow has its number beside it, where the
 * number does not hide it. When no spot is clear of everything, the leaders' ends give way first.
 */
function badgeSpot(flow: DrawnFlow | undefined, taken: readonly Pt[], anchors: readonly Pt[], frame: Box, radius: number): Pt {
  if (!flow) return { x: centreX(frame), y: frame.y + radius };
  const fromNumbers = radius * 2 + 3;
  const fromAnchors = radius + 5;
  let spots = flow.stations;
  if (flow.short) spots = [...flow.beside.filter((spot) => isInside(spot, frame, radius)), ...flow.stations];
  for (const spot of spots) {
    if (clearOf(spot, taken, fromNumbers) && clearOf(spot, anchors, fromAnchors)) return spot;
  }
  for (const spot of spots) {
    if (clearOf(spot, taken, fromNumbers)) return spot;
  }
  return spots[0] ?? flow.middle;
}

// ---------------------------------------------------------------------------------------------------------------
// Notes: what a second look at the drawing would catch, from what the layout already knows

function segmentBox(a: Pt, b: Pt): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

function boxesMeet(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/** Whether a leader's line runs across an arrow. `shiftY` is how far the leader was moved down after the arrow was drawn. */
function leaderCrossesFlow(leader: readonly Pt[], flow: DrawnFlow, shiftY: number): boolean {
  const outline = flow.polygon;
  for (let i = 0; i + 1 < leader.length; i++) {
    const a = { x: leader[i]!.x, y: leader[i]!.y - shiftY };
    const b = { x: leader[i + 1]!.x, y: leader[i + 1]!.y - shiftY };
    // Most leaders are nowhere near most arrows; the outline is walked only for those that are.
    if (!boxesMeet(segmentBox(a, b), flow.box)) continue;
    for (let k = 0; k < outline.length; k++) {
      if (segmentsCross(a, b, outline[k]!, outline[(k + 1) % outline.length]!)) return true;
    }
  }
  return false;
}

/** Whether wrapping lost some of `whole`: the lines no longer say all of it. */
function wasCut(lines: readonly string[], whole: string | undefined): boolean {
  if (whole === undefined) return false;
  return lines.join(" ") !== whole;
}

function labelName(name: string): string {
  return `label "${quoted(name)}"`;
}

function noteCutText(name: string, note: string | undefined, nameLines: readonly string[], noteLines: readonly string[], report: Report): void {
  if (wasCut(nameLines, name)) report.must(labelName(name), "is too long for its column and was cut; shorten it");
  if (wasCut(noteLines, note)) report.must(labelName(name), "its note was cut after four lines; shorten it");
}

/** Says what the placed labels of one drawing still get wrong: leaders across arrows or each other, text cut short. */
function noteCallouts(scene: Scene, callouts: readonly Callout[], flows: readonly DrawnFlow[], shiftY: number, report: Report): void {
  for (const callout of callouts) {
    const { name, note } = callout.request;
    noteCutText(name, note, callout.nameLines, callout.noteLines, report);
    const leader = callout.leader;
    if (!leader) continue;
    const crossed = flows.find((flow) => leaderCrossesFlow(leader, flow, shiftY));
    if (crossed) report.note(labelName(name), `its leader runs across ${flowName(scene, crossed.flow)}; move the part or the flow's path`);
  }
  for (const [first, second] of crossingLeaders(callouts)) {
    report.note(labelName(first.request.name), `its leader crosses the leader of "${quoted(second.request.name)}"; the two parts sit too close for both labels`);
  }
}

/** What a scene's labels were given to work with: which sides, and how wide a column of them is. */
type LabelRoom = { sides: Figure["labels"]; width: number };

const HIDDEN_PART = "nothing of its part shows: it is covered by later parts or an arrow; draw it later or move it";

function sideLabels(scene: Scene, extent: Box, frame: Box, scale: number, room: LabelRoom, context: Context): SceneResult {
  const style = context.style;
  const drawing = drawScene(scene, extent, frame, scale, context);
  const sources = labelSources(scene);
  const arrows = drawing.flows.map((flow) => flow.polygon);

  // Sides first, from where things roughly are; then each anchor, leaning toward its label's side.
  const positions = sources.map((source) => roughPosition(source, scene, drawing));
  const sides = chooseSides(positions, frame, room.sides);
  let step = 0;
  const steps: { at: Pt; number: number; colour: string; flow: number }[] = [];
  const anchors: Pt[] = [];
  const requests: CalloutRequest[] = sources.map((source, i) => {
    const side = sides[i]!;
    if (source.partIndex !== undefined) {
      const lean = side === "left" ? -1 : 1;
      const anchor = chooseAnchor(drawing.built, source.partIndex, lean, frame, drawing.placement, arrows, anchors);
      anchors.push(anchor.at);
      if (anchor.hidden) context.report.must(labelName(source.name), HIDDEN_PART);
      return { name: source.name, note: source.note, anchor: anchor.at, side };
    }
    step++;
    const flow = flowOf(source, scene, drawing);
    const at = badgeSpot(flow, steps.map((placed) => placed.at), anchors, frame, style.badgeRadius);
    const colour = flow?.badge ?? context.theme.text;
    if (flow) steps.push({ at, number: step, colour, flow: source.flowIndex ?? 0 });
    return { name: source.name, note: source.note, anchor: at, side, badge: step, badgeColour: colour };
  });
  const keys = new Map<CalloutRequest, LabelKeys>();
  requests.forEach((request, i) => keys.set(request, labelKeys(scene, sources[i]!)));

  const left = requests.filter((request) => request.side === "left");
  const right = requests.filter((request) => request.side === "right");
  const needed = Math.max(columnHeight(left, room.width, style), columnHeight(right, room.width, style));
  const regionHeight = Math.max(frame.h, needed);
  // When the labels need more height than the drawing, it is centred beside them.
  const shiftY = (regionHeight - frame.h) / 2;
  for (const request of requests) request.anchor = { x: request.anchor.x, y: request.anchor.y + shiftY };

  const columnFor = (side: Side): Column => ({
    side,
    edge: side === "left" ? frame.x - COLUMN_GAP : frame.x + frame.w + COLUMN_GAP,
    width: room.width,
    top: frame.y,
    bottom: frame.y + regionHeight,
  });
  const callouts = [...layoutColumn(left, columnFor("left"), style), ...layoutColumn(right, columnFor("right"), style)];
  noteCallouts(scene, callouts, drawing.flows, shiftY, context.report);

  let svg = framed(drawing, shiftY, "", context);
  svg += marking() === undefined ? drawLeaders(callouts, context) : drawKeyedLeaders(callouts, keys, shiftY, context);
  // Step numbers go on last, so no leader runs across one.
  for (const placed of steps) {
    const disc = badge({ x: placed.at.x, y: placed.at.y + shiftY }, placed.number, placed.colour, context);
    svg += mark(`fb${placed.flow}`, disc, { parent: `f${placed.flow}`, when: "after" });
  }
  for (const callout of callouts) {
    const own = keys.get(callout.request);
    const text = drawCallout(callout, context);
    svg += own === undefined ? text : mark(own.text, text, { parent: own.parent, when: "after" });
  }
  const labels = callouts.map((callout) => ({ text: calloutText(callout), box: callout.box }));
  return { svg, height: regionHeight, labels, markers: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// A drawing with its labels in a numbered key below, for narrow figures

export type Marker = { at: Pt; number: number; colour: string };

const KEY_GAP = 16;
const KEY_ROW_GAP = 8;
const KEY_COLUMN_GAP = 18;

/** Moves markers that sit on top of each other apart, a bounded number of times, keeping them in the frame. */
export function separateMarkers(markers: Marker[], frame: Box, radius: number): void {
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

type KeyEntry = { marker: Marker; nameLines: string[]; noteLines: string[]; height: number };

function drawKeyEntry(entry: KeyEntry, x: number, y: number, context: Context): string {
  const { style, theme } = context;
  const indent = style.badgeRadius * 2 + 7;
  let markup = badge({ x: x + style.badgeRadius, y: y + style.nameLine / 2 }, entry.marker.number, entry.marker.colour, context);
  let lineY = y;
  for (const line of entry.nameLines) {
    markup += lineAt(line, x + indent, lineY + style.nameLine * 0.74, { size: style.nameSize, weight: 600, fill: theme.text });
    lineY += style.nameLine;
  }
  for (const line of entry.noteLines) {
    markup += lineAt(line, x + indent, lineY + style.noteLine * 0.74, { size: style.noteSize, fill: theme.textMuted });
    lineY += style.noteLine;
  }
  return markup;
}

function keyedLabels(scene: Scene, extent: Box, frame: Box, scale: number, keyX: number, keyWidth: number, context: Context): SceneResult {
  const style = context.style;
  const drawing = drawScene(scene, extent, frame, scale, context);
  const sources = labelSources(scene);
  const arrows = drawing.flows.map((flow) => flow.polygon);

  const markers: Marker[] = sources.map((source, i) => {
    if (source.partIndex !== undefined) {
      const anchor = chooseAnchor(drawing.built, source.partIndex, 0, frame, drawing.placement, arrows, []);
      if (anchor.hidden) context.report.must(labelName(source.name), HIDDEN_PART);
      return { at: anchor.at, number: i + 1, colour: context.theme.text };
    }
    const flow = flowOf(source, scene, drawing);
    return { at: badgeSpot(flow, [], [], frame, style.badgeRadius), number: i + 1, colour: flow?.badge ?? context.theme.text };
  });
  separateMarkers(markers, frame, style.badgeRadius);
  let marks = "";
  for (const marker of markers) marks += badge(marker.at, marker.number, marker.colour, context);
  let svg = framed(drawing, 0, marks, context);

  // The key: one or two columns of numbered names under the drawing.
  const columns = keyWidth >= 330 && sources.length >= 4 ? 2 : 1;
  const columnWidth = (keyWidth - (columns - 1) * KEY_COLUMN_GAP) / columns;
  const textRoom = columnWidth - (style.badgeRadius * 2 + 7);
  const entries: KeyEntry[] = sources.map((source, i) => {
    const nameLines = wrap(source.name, textRoom, style.nameSize, 600, 2);
    const noteLines = source.note ? wrap(source.note, textRoom, style.noteSize, 400, 4) : [];
    noteCutText(source.name, source.note, nameLines, noteLines, context.report);
    const height = nameLines.length * style.nameLine + noteLines.length * style.noteLine;
    return { marker: markers[i]!, nameLines, noteLines, height };
  });
  let total = 0;
  for (const entry of entries) total += entry.height + KEY_ROW_GAP;

  const labels: PlacedLabel[] = [];
  const keyTop = frame.y + frame.h + KEY_GAP;
  let column = 0;
  let y = keyTop;
  let keyBottom = keyTop;
  for (const entry of entries) {
    // The second column starts once the first holds half of the key's height.
    if (columns === 2 && column === 0 && y - keyTop >= total / 2) {
      column = 1;
      y = keyTop;
    }
    const x = keyX + column * (columnWidth + KEY_COLUMN_GAP);
    svg += drawKeyEntry(entry, x, y, context);
    labels.push({ text: [...entry.nameLines, ...entry.noteLines].join(" "), box: { x, y, w: columnWidth, h: entry.height } });
    keyBottom = Math.max(keyBottom, y + entry.height);
    y += entry.height + KEY_ROW_GAP;
  }
  const height = entries.length === 0 ? frame.h : keyBottom - frame.y;
  const radius = style.badgeRadius;
  const markerBoxes = markers.map((marker) => ({ x: marker.at.x - radius, y: marker.at.y - radius, w: radius * 2, h: radius * 2 }));
  return { svg, height, labels, markers: markerBoxes };
}

// ---------------------------------------------------------------------------------------------------------------
// The whole figure

/**
 * How the figure's width is shared out. Panels sit in a grid; each grid column is a drawing with room for labels on
 * either side of it, as wide as the widest labels in that column need. Every drawing is the same size.
 */
type Grid = {
  columns: number;
  scale: number;
  /** Whether labels sit beside the drawings, or as numbers on them with a key below. */
  keyed: boolean;
  sides: Figure["labels"];
  /** For each scene, the width of a column of its labels (0 when it has none). */
  labelWidth: number[];
  /** For each grid column, the space kept left and right of its drawing. */
  left: number[];
  right: number[];
};

/** A drawing narrower than this is too small to read; the layout gives up label room before going under it. */
const MIN_DRAWING_WIDTH = 120;
/** The same for one panel of several: side by side they are compared, so each has to show its detail. */
const MIN_PANEL_WIDTH = 150;
/** A drawing is never blown up past this many pixels per unit, however little it contains. */
const MAX_SCALE = 9;

/** A scene's labels as requests with no place yet: enough to measure the column they need. */
function unplacedRequests(scene: Scene): CalloutRequest[] {
  return labelSources(scene).map((source) => ({
    name: source.name,
    note: source.note,
    badge: source.flowIndex === undefined ? undefined : 1,
    anchor: { x: 0, y: 0 },
    side: "left",
  }));
}

/**
 * The shares of the figure's width one column of labels may take, widest first. A narrower column leaves more of
 * the card to the drawing and wraps the labels' notes onto more lines.
 */
const LABEL_SHARES = [0.25, 0.2, 0.16] as const;
/** A note may run to four lines; a column is not narrowed so far that one runs past three. */
const NARROW_NOTE_LINES = 3;
/** A narrower column of labels is worth its extra lines only if the drawing grows by this much. */
const WORTH_NARROWING = 1.08;

function gridFor(figure: Figure, extent: Box, inner: number, columns: number, sides: Figure["labels"], keyed: boolean, style: TextStyle, share: number = LABEL_SHARES[0]): Grid {
  const cap = clamp(inner * share, 80, 190);
  const labelWidth = figure.scenes.map((scene) => {
    const requests = unplacedRequests(scene);
    if (keyed || requests.length === 0) return 0;
    return naturalColumnWidth(requests, cap, style);
  });
  const left: number[] = [];
  const right: number[] = [];
  for (let column = 0; column < columns; column++) {
    let widest = 0;
    for (let index = column; index < figure.scenes.length; index += columns) widest = Math.max(widest, labelWidth[index]!);
    const space = widest === 0 ? 0 : widest + COLUMN_GAP;
    left.push(sides === "right" ? 0 : space);
    right.push(sides === "left" ? 0 : space);
  }
  let taken = (columns - 1) * PANEL_GAP;
  for (let column = 0; column < columns; column++) taken += left[column]! + right[column]!;
  const widthScale = (inner - taken) / (columns * extent.w);
  const scale = Math.min(widthScale, MAX_DRAWING_HEIGHT / extent.h, MAX_SCALE);
  return { columns, scale, keyed, sides, labelWidth, left, right };
}

/**
 * Picks the layout: as many panels across as keep each drawing readable, with labels beside the drawings as the
 * spec asked; failing that with labels on the right only; failing that numbered, with a key under each drawing.
 */
function chooseGrid(figure: Figure, extent: Box, inner: number, context: Context): Grid {
  const count = figure.scenes.length;
  const anyLabels = figure.scenes.some((scene) => labelSources(scene).length > 0);
  if (context.compact) {
    const columns = anyLabels ? 1 : Math.min(count, 2);
    return gridFor(figure, extent, inner, columns, figure.labels, true, context.style);
  }
  let across = [Math.min(count, 4), Math.ceil(count / 2), 1];
  // Steps drawn as panels are read in order, each with a caption over it: two or three to a row, not four.
  if (marking()?.panelDone !== undefined) across = count <= 4 ? [Math.min(count, 2), 1] : [3, 2, 1];
  if (figure.columns) across = [Math.min(figure.columns, count)];
  const least = count > 1 ? MIN_PANEL_WIDTH : MIN_DRAWING_WIDTH;
  const readable = (grid: Grid): boolean => grid.scale * extent.w >= least;
  const attempts: [Figure["labels"], boolean][] = [[figure.labels, false]];
  if (figure.labels === "both") attempts.push(["right", false]);
  attempts.push([figure.labels, true]);
  // Panels side by side before panels in a column: a column of them is several cards tall. Among layouts with the
  // same panels across, labels beside the drawings before labels in a key.
  let last: Grid | undefined;
  for (const columns of across) {
    for (const [sides, keyed] of attempts) {
      last = gridFor(figure, extent, inner, columns, sides, keyed, context.style);
      if (readable(last)) return keyed ? last : withNarrowerLabels(figure, extent, inner, last, context.style);
    }
  }
  return last!;
}

/** Whether every label of the figure sits well in the column its scene has in `grid`. */
function labelsWhole(figure: Figure, grid: Grid, style: TextStyle): boolean {
  return figure.scenes.every((scene, index) => unplacedRequests(scene).every((request) => fitsColumn(request, grid.labelWidth[index]!, style, NARROW_NOTE_LINES)));
}

/**
 * The same grid with narrower columns of labels, when that makes the drawing clearly larger and cuts no label: a
 * drawing with long notes on both sides is otherwise left with a third of the card.
 */
function withNarrowerLabels(figure: Figure, extent: Box, inner: number, grid: Grid, style: TextStyle): Grid {
  let best = grid;
  for (const share of LABEL_SHARES.slice(1)) {
    const narrower = gridFor(figure, extent, inner, grid.columns, grid.sides, false, style, share);
    if (narrower.scale < best.scale * WORTH_NARROWING) continue;
    if (!labelsWhole(figure, narrower, style)) break;
    best = narrower;
  }
  return best;
}

function panelTag(index: number): string {
  return `(${String.fromCharCode(97 + index)})`;
}

type PanelHeading = { svg: string; height: number };

/** A panel's tag and title, and under them its note, wrapped to the panel's width. */
function panelHeading(scene: Scene, index: number, x: number, y: number, width: number, context: Context): PanelHeading {
  const { theme } = context;
  const tag = panelTag(index);
  const baseline = y + TYPE.node;
  let svg = lineAt(tag, x, baseline, { size: TYPE.node, weight: 600, fill: theme.text });
  if (scene.title) {
    const offset = measure(`${tag} `, TYPE.node, 600);
    const title = wrap(scene.title, Math.max(40, width - offset), TYPE.node, 600, 1)[0] ?? "";
    svg += lineAt(title, x + offset, baseline, { size: TYPE.node, weight: 600, fill: theme.text });
  }
  let height = PANEL_TITLE_LINE;
  if (scene.note) {
    let lineY = y + PANEL_TITLE_LINE - 4;
    for (const line of wrap(scene.note, width, TYPE.detail, 400, 4)) {
      svg += lineAt(line, x, lineY + TYPE.detail * 0.8, { size: TYPE.detail, fill: theme.textMuted });
      lineY += LEADING.detail;
    }
    height = lineY - y + 8;
  }
  return { svg, height };
}

/** How far past the 0–100 canvas a part may reach before it is worth saying: a little overhang is normal. */
const CANVAS_SLACK = 12;

/** What a part is called in a note: its label if it has one, else its place among the scene's parts. */
function partName(scene: Scene, index: number): string {
  const label = scene.parts[index]?.label;
  if (label) return `part "${quoted(label)}"`;
  return `part ${index + 1}`;
}

/** Every place the steps of the figure being drawn move a body to, by the index of the body's first part. */
function stepPoses(): Map<number, BodyPose[]> | undefined {
  const plan = marking()?.plan;
  if (plan === undefined) return undefined;
  const poses = new Map<number, BodyPose[]>();
  for (const step of plan.steps) {
    for (const [key, pose] of step.pose) {
      const root = Number(key.slice(1));
      const list = poses.get(root) ?? [];
      for (const offset of pose.way) list.push({ dx: offset.x, dy: offset.y, rot: pose.rot, scale: pose.scale });
      poses.set(root, list);
    }
  }
  if (poses.size === 0) return undefined;
  return poses;
}

/**
 * The box, in the figure's units, that every panel is framed to: the same for all, so panels can be compared. A part
 * drawn far outside the 0–100 canvas widens that box and so shrinks everything else, which is worth a note.
 */
function figureExtent(figure: Figure, report: Report): Box {
  let extent: Box | undefined;
  const poses = stepPoses();
  for (const scene of figure.scenes) {
    const noteIfBeyond = (index: number, part: Box): void => {
      const beyond = Math.max(-part.x, part.x + part.w - 100);
      if (beyond > CANVAS_SLACK) {
        report.note(partName(scene, index), `reaches ${Math.round(beyond)} units past the 0–100 width, so the whole drawing is framed wider and drawn smaller`);
      }
    };
    const box = sceneExtent(scene, noteIfBeyond, poses);
    if (box) extent = extent ? unionBox(extent, box) : box;
  }
  if (!extent) return { x: 0, y: 0, w: 100, h: 60 };
  return { x: extent.x, y: extent.y, w: Math.max(extent.w, 4), h: Math.max(extent.h, 4) };
}

/** Says where the layout had to fall back: labels moved into a key, or a drawing too small to read. */
function noteGrid(figure: Figure, grid: Grid, extent: Box, width: number, context: Context): void {
  const labelled = figure.scenes.some((scene) => labelSources(scene).length > 0);
  if (grid.keyed && labelled && !context.compact) {
    context.report.note("labels", `no room beside the drawing at ${width} px, so they are numbered with a key below; use fewer panels or shorter labels`);
  }
  const drawn = Math.round(grid.scale * extent.w);
  if (drawn < MIN_DRAWING_WIDTH) {
    context.report.must("figure", `each drawing is only ${drawn} px wide at ${width} px; use fewer panels or fewer labels`);
  }
  for (const scene of figure.scenes) {
    const count = labelSources(scene).length;
    if (count > MANY_LABELS) context.report.note("labels", `${count} on one drawing, where their leaders start to tangle; label only what matters`);
  }
}

/** More labels than this on one drawing and their leaders start to tangle. */
const MANY_LABELS = 18;

/** Room between the drawings and a caption under them. */
const CAPTION_GAP = 16;

/**
 * Draws an illustration that has been read from its spec. `maxWidth` is the width it is laid out for: under 560 px it
 * is drawn compact, with its labels in a numbered key below.
 */
export function renderIllustration(figure: Figure, theme: Theme, id: string, maxWidth: number, report: Report): Illustration {
  const width = clamp(Math.round(maxWidth), MIN_WIDTH, MAX_WIDTH);
  const context: Context = { theme, defs: new Defs(id), compact: width < COMPACT_BELOW, style: LABEL_STYLE, report };
  const inner = width - 2 * PAD;
  let body = "";
  const labels: PlacedLabel[] = [];
  const markers: Box[] = [];

  const head = heading(theme, figure.title, figure.subtitle, PAD, PAD, inner);
  body += head.svg;
  let y = PAD + head.height;

  const extent = figureExtent(figure, report);
  const grid = chooseGrid(figure, extent, inner, context);
  const marks = marking();
  if (marks !== undefined) marks.unit = grid.scale;
  noteGrid(figure, grid, extent, width, context);
  const drawingWidth = extent.w * grid.scale;
  const drawingHeight = extent.h * grid.scale;
  const cellWidth = (column: number): number => grid.left[column]! + drawingWidth + grid.right[column]!;
  let used = (grid.columns - 1) * PANEL_GAP;
  for (let column = 0; column < grid.columns; column++) used += cellWidth(column);
  // A figure that doesn't need the whole width sits in the middle of it.
  const cellX: number[] = [];
  let x = PAD + Math.max(0, (inner - used) / 2);
  for (let column = 0; column < grid.columns; column++) {
    cellX.push(x);
    x += cellWidth(column) + PANEL_GAP;
  }

  for (let first = 0; first < figure.scenes.length; first += grid.columns) {
    const row = figure.scenes.slice(first, first + grid.columns);
    // Headings first: the drawings of a row all start under the tallest of them.
    let headingHeight = 0;
    if (figure.panelled) {
      row.forEach((scene, column) => {
        const panel = panelHeading(scene, first + column, cellX[column]!, y, cellWidth(column), context);
        body += panel.svg;
        headingHeight = Math.max(headingHeight, panel.height);
      });
    }
    const top = y + headingHeight;
    let rowHeight = 0;
    const results: SceneResult[] = [];
    row.forEach((scene, column) => {
      const frame = { x: cellX[column]! + grid.left[column]!, y: top, w: drawingWidth, h: drawingHeight };
      let result: SceneResult;
      if (grid.keyed) {
        result = keyedLabels(scene, extent, frame, grid.scale, cellX[column]!, cellWidth(column), context);
      } else {
        const room = { sides: grid.sides, width: grid.labelWidth[first + column]! };
        result = sideLabels(scene, extent, frame, grid.scale, room, context);
      }
      if (marks?.panelDone !== undefined) result.svg = marks.panelDone(first + column, result.svg);
      results.push(result);
      rowHeight = Math.max(rowHeight, result.height);
    });
    for (const result of results) {
      // A drawing with fewer labels than its neighbour is shorter: it sits level with it, in the middle of the row.
      const drop = grid.keyed ? 0 : (rowHeight - result.height) / 2;
      body += drop === 0 ? result.svg : `<g transform="translate(0 ${n1(drop)})">${result.svg}</g>`;
      for (const label of result.labels) labels.push({ text: label.text, box: { ...label.box, y: label.box.y + drop } });
      for (const marker of result.markers) markers.push({ ...marker, y: marker.y + drop });
    }
    y = top + rowHeight + ROW_GAP;
  }
  y -= ROW_GAP;

  const foot = caption(theme, figure.caption, PAD, y + CAPTION_GAP, inner);
  body += foot.svg;
  if (foot.height > 0) y += CAPTION_GAP + foot.height;

  const height = Math.ceil(y + PAD);
  const opening = openFigure(theme, { id, width, height, dots: false, cards: false, label: figure.title || "figure" });
  const svg = `${opening}${context.defs.toString()}${body}</svg>`;
  return { svg, width, height, labels, markers };
}
