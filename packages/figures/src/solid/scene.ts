/**
 * One view of a scene as SVG: its solids painted far to near over their ground shadow, then what is marked on
 * them (axes, vectors, lines, angles, dimensions, points) with each line dashed where a solid hides it, and the
 * short labels that sit beside those marks.
 */
import { Defs } from "../figure/paint.ts";
import { materialTones, type MaterialName, type Tones } from "../figure/materials.ts";
import { type Box, n1, type Pt } from "../svg.ts";
import type { Theme } from "../theme.ts";
import { ownBox, ownPoint, support } from "./build.ts";
import { drawBall, drawPoly, drawRound, drawSheet, hoopBasis, type Layers, type LayerSpot, type Pen } from "./draw.ts";
import { type LineMark, mark, marking, markLine } from "../motion/marks.ts";
import { crossedLabels, drawLabel, type Kept, type LabelRequest, type LabelStyle, placeLabels, type Stroke } from "./labels.ts";
import { hiddenAt, hides, runsOf } from "./occlude.ts";
import { paintOrder } from "./order.ts";
import { lightOf, litColour, mixHex } from "./shade.ts";
import type { AngleMark, Dimension, Scene3, Solid } from "./types.ts";
import { add, along, dot, mix3, norm, project, projectDirection, scale, sub, unit, vec, type Vec3, type View, X_AXIS, Y_AXIS, Z_AXIS } from "./vec.ts";
import { work } from "./work.ts";

export type ViewOptions = {
  /** Dashed far edges, whatever the scene says: an orthographic view always shows them. */
  hidden: boolean;
  shadow: boolean;
  /** Axes, vectors, lines, angles and points. */
  marks: boolean;
  /** Dimensions: all of them, none, or the ones with these indices. */
  dimensions: "all" | "none" | ReadonlySet<number>;
  /** Whether to work out where the solids' labels should point, for callouts beside the picture. */
  callouts: boolean;
  /** Where the labels in the picture were last put, for a figure that is being turned. */
  kept?: Kept;
};

/** Where a callout for a solid (or a shell of one) should point, and whether anything of it shows there. */
export type CalloutSpot = {
  /** The step key of the solid it names. */
  key: string;
  name: string;
  note?: string;
  at: Pt;
  hidden: boolean;
  /** How much of a level line from the spot to the left edge of the picture, and to the right, lies over solids. */
  coverLeft: number;
  coverRight: number;
};

export type DrawnView = {
  svg: string;
  /** The box everything drawn falls in, labels included. */
  box: Box;
  spots: CalloutSpot[];
  /** The boxes of the labels set in the picture. */
  labelBoxes: Box[];
  /** The text of each label set in the picture that a line or an edge runs through; worked out only when asked. */
  crossed: () => string[];
};

const tonesCache = new Map<string, Tones>();

function tonesFor(material: MaterialName, theme: Theme): Tones {
  const key = `${theme.name}/${material}`;
  let tones = tonesCache.get(key);
  if (tones === undefined) {
    tones = materialTones(material, theme.name);
    tonesCache.set(key, tones);
  }
  return tones;
}

class Extent {
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;

  point(p: Pt, margin: number = 0): void {
    this.minX = Math.min(this.minX, p.x - margin);
    this.minY = Math.min(this.minY, p.y - margin);
    this.maxX = Math.max(this.maxX, p.x + margin);
    this.maxY = Math.max(this.maxY, p.y + margin);
  }

  box(box: Box): void {
    this.point({ x: box.x, y: box.y });
    this.point({ x: box.x + box.w, y: box.y + box.h });
  }

  toBox(): Box {
    if (this.minX > this.maxX) return { x: 0, y: 0, w: 0, h: 0 };
    return { x: this.minX, y: this.minY, w: this.maxX - this.minX, h: this.maxY - this.minY };
  }
}

/** The box a solid's picture falls in, from how far it reaches across and up the page. */
function solidExtent(solid: Solid, view: View, extent: Extent): void {
  const { right, up } = view.camera;
  const maxX = view.ox + view.scale * support(solid.body, right);
  const minX = view.ox - view.scale * support(solid.body, scale(right, -1));
  const minY = view.oy - view.scale * support(solid.body, up);
  const maxY = view.oy + view.scale * support(solid.body, scale(up, -1));
  extent.point({ x: minX, y: minY }, 1);
  extent.point({ x: maxX, y: maxY }, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Ground shadow

/** How far a shadow is thrown for each unit of height: short, so it grounds a solid without sprawling. */
const SHADOW_THROW = 0.32;

function hull(points: Pt[]): Pt[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const turn = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && turn(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/** Points on the surface of a body, enough to throw its shadow from. */
function shadowPoints(solid: Solid): Vec3[] {
  const body = solid.body;
  if (body.kind === "poly") return body.vertices;
  const points: Vec3[] = [];
  const circle = (centre: Vec3, axis: Vec3, r: number): void => {
    const { e1, e2 } = hoopBasis(axis, X_AXIS);
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * 2 * Math.PI;
      points.push(along(along(centre, e1, r * Math.cos(angle)), e2, r * Math.sin(angle)));
    }
  };
  if (body.kind === "round") for (const ring of body.rings) circle(ring.centre, body.axis, ring.r);
  // A ball meets the ground at a point: its shadow is drawn smaller than the ball, as the eye expects of one.
  if (body.kind === "ball") circle(body.centre, Z_AXIS, body.layers[0]!.r * 0.72);
  return points;
}

function drawShadows(scene: Scene3, view: View, theme: Theme, light: Vec3, defs: Defs, extent: Extent): string {
  // Seen from below, the ground is between the camera and the solids: there is no shadow to see on it.
  if (light.z < 0.25 || view.camera.toward.z < 0.05) return "";
  let shapes = "";
  for (let index = 0; index < scene.solids.length; index++) {
    const solid = scene.solids[index]!;
    if (solid.look === "ghost" || solid.body.kind === "sheet" || solid.absent === true) continue;
    const thrown = shadowPoints(solid).map((p) => {
      const height = p.z - scene.ground;
      const slide = (height * SHADOW_THROW) / light.z;
      return project(view, vec(p.x - light.x * slide, p.y - light.y * slide, scene.ground));
    });
    const outline = hull(thrown);
    if (outline.length < 3) continue;
    let d = "";
    outline.forEach((p, i) => {
      d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
      extent.point(p, 6);
    });
    // A solid's shadow comes and goes with it.
    shapes += mark(`o${index}~s`, `<path d="${d}Z"/>`, { parent: `o${index}`, when: "with" });
  }
  if (shapes === "") return "";
  // On paper the shadow is a flat, fainter tone with a hard edge: it still says where the ground is.
  if (theme.print === true) return `<g fill="${theme.shadow}" opacity="${theme.name === "dark" ? 0.26 : 0.1}">${shapes}</g>`;
  const blur = defs.shared("ground-shadow", (id) => `<filter id="${id}" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="${n1(Math.max(2, view.scale * scene.size * 0.012))}"/></filter>`);
  const opacity = theme.name === "dark" ? 0.38 : 0.15;
  return `<g fill="${theme.shadow}" opacity="${opacity}" filter="url(#${blur})">${shapes}</g>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Marks

type Marks = {
  svg: string;
  requests: LabelRequest[];
  strokes: Stroke[];
};

type MarkContext = {
  scene: Scene3;
  view: View;
  theme: Theme;
  marks: Marks;
  extent: Extent;
  /** The middle of the scene on the page: labels and dimension lines lean away from it. */
  middle: Pt;
};

function away(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return { x: 0, y: -1 };
  return { x: dx / length, y: dy / length };
}

function perpendicular(direction: Pt): Pt {
  return { x: -direction.y, y: direction.x };
}

/** Of the two directions at right angles to a stroke, the one that leads away from the middle of the scene. */
function outwardOf(a: Pt, b: Pt, middle: Pt): Pt {
  const side = perpendicular(away(a, b));
  const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const lead = (centre.x - middle.x) * side.x + (centre.y - middle.y) * side.y;
  if (lead >= 0) return side;
  return { x: -side.x, y: -side.y };
}

const HIDDEN_LINE = `stroke-dasharray="3.5 3" opacity="0.6"`;

/**
 * The line from `a` to `b`: firm where it is seen, dashed and fainter where a solid hides it. `ownDash` is the
 * dash of a line that is dashed anyway.
 */
function strokeLine(a: Vec3, b: Vec3, colour: string, width: number, context: MarkContext, ownDash: string = "", through: boolean = false): void {
  const { scene, view, marks } = context;
  const runs = through ? [{ from: 0, to: 1, hidden: false }] : runsOf(scene.solids, a, b, view.camera.toward, scene.size);
  let seen = "";
  let hidden = "";
  for (const run of runs) {
    const from = project(view, mix3(a, b, run.from));
    const to = project(view, mix3(a, b, run.to));
    const piece = `M${n1(from.x)} ${n1(from.y)}L${n1(to.x)} ${n1(to.y)}`;
    if (run.hidden) hidden += piece;
    else seen += piece;
  }
  const dash = ownDash === "" ? "" : ` stroke-dasharray="${ownDash}"`;
  if (seen !== "") marks.svg += `<path d="${seen}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"${dash}/>`;
  if (hidden !== "") marks.svg += `<path d="${hidden}" fill="none" stroke="${colour}" stroke-width="${Math.min(width, 1.2)}" ${HIDDEN_LINE}/>`;
  const pa = project(view, a);
  const pb = project(view, b);
  marks.strokes.push({ a: pa, b: pb });
  context.extent.point(pa, 2);
  context.extent.point(pb, 2);
}

/** A slim filled arrowhead with its tip at `tip`, pointing along `direction`. */
function head(tip: Pt, direction: Pt, length: number, colour: string): string {
  const half = length * 0.36;
  const side = perpendicular(direction);
  const backX = tip.x - direction.x * length;
  const backY = tip.y - direction.y * length;
  return (
    `<path d="M${n1(tip.x)} ${n1(tip.y)}L${n1(backX + side.x * half)} ${n1(backY + side.y * half)}` +
    `L${n1(tip.x - direction.x * length * 0.78)} ${n1(tip.y - direction.y * length * 0.78)}` +
    `L${n1(backX - side.x * half)} ${n1(backY - side.y * half)}Z" fill="${colour}" stroke="${colour}" stroke-width="0.8" stroke-linejoin="round"/>`
  );
}

/** How far apart the page is sampled when measuring what a leader would have to cross. */
/** Text on a solid: dark on a pale one, pale on a dark one, whatever the theme. */
const INK = { dark: "#161A23", pale: "#F4F6F9" };

const TEXT = { vector: 13, dimension: 12.5, point: 13, angle: 12, axis: 13 } as const;

function ask(context: MarkContext, text: string | undefined, anchor: Pt, prefer: Pt, gap: number, style: LabelStyle): void {
  if (text === undefined || text === "") return;
  context.marks.requests.push({ text, anchor, prefer, gap, style });
}

/** A straight line on the page as something a step can draw in or run along. */
function guideOf(a: Pt, b: Pt, cover: number): LineMark {
  const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  return { d: `M${n1(a.x)} ${n1(a.y)}L${n1(b.x)} ${n1(b.y)}`, length: Math.hypot(b.x - a.x, b.y - a.y), cover, box, normal: true };
}

/**
 * Draws one mark, and names what it drew `key`: its labels are known by it from one camera to the next, and when
 * the figure has steps the mark is one a step can show, hide or dim. A mark that answers with a line can also be
 * drawn in along it, and run along.
 */
function keyed(context: MarkContext, key: string, draw: () => LineMark | undefined): void {
  const { marks } = context;
  const before = marks.svg.length;
  const firstRequest = marks.requests.length;
  const guide = draw();
  for (let k = firstRequest; k < marks.requests.length; k++) {
    const request = marks.requests[k]!;
    request.id = `${key}/${k - firstRequest}`;
    request.key = key;
  }
  if (marking() === undefined) return;
  const drawn = marks.svg.slice(before);
  marks.svg = marks.svg.slice(0, before) + (guide === undefined ? mark(key, drawn) : markLine(key, drawn, guide));
}

/**
 * An arrow from `from` to `to`: its shaft stops inside the head so the tip stays sharp. `through` draws it firm
 * from end to end, as a force is drawn on the body it acts on, whatever it passes behind.
 */
function drawArrow(from: Vec3, to: Vec3, colour: string, width: number, headLength: number, through: boolean, context: MarkContext): { tail: Pt; tip: Pt; direction: Pt } | undefined {
  const { view } = context;
  const tail = project(view, from);
  const tip = project(view, to);
  const length = Math.hypot(tip.x - tail.x, tip.y - tail.y);
  // An arrow pointing straight at the camera has no length on the page: it is a dot.
  if (length < 3) {
    context.marks.svg += `<circle cx="${n1(tip.x)}" cy="${n1(tip.y)}" r="${width + 1.2}" fill="${colour}"/>`;
    return undefined;
  }
  const direction = away(tail, tip);
  const shown = Math.min(headLength, length * 0.5);
  const shaftEnd = mix3(from, to, 1 - (shown * 0.7) / length);
  strokeLine(from, shaftEnd, colour, width, context, "", through);
  context.marks.svg += head(tip, direction, shown, colour);
  context.extent.point(tip, 3);
  return { tail, tip, direction };
}

function drawAxes(context: MarkContext): void {
  const axes = context.scene.axes;
  if (axes === undefined) return;
  const colour = context.theme.textMuted;
  const style: LabelStyle = { size: TEXT.axis, weight: 500, fill: context.theme.text, italic: true, plain: true };
  [X_AXIS, Y_AXIS, Z_AXIS].forEach((direction, index) => {
    const end = along(axes.origin, direction, axes.length);
    const drawn = drawArrow(axes.origin, end, colour, 1.3, 9, false, context);
    if (!drawn) return;
    const first = context.marks.requests.length;
    ask(context, axes.labels[index], drawn.tip, drawn.direction, 5, style);
    const asked = context.marks.requests[first];
    if (asked !== undefined) asked.id = `axis${index}`;
  });
}

/** How wide a stroke along a vector covers its head, for the mask that draws it in. */
const ARROW_COVER = 12;

function drawArrows(context: MarkContext): void {
  const { scene, theme, middle } = context;
  scene.arrows.forEach((arrow, index) => {
    const colours = arrow.colour === undefined ? undefined : theme.flows[arrow.colour];
    const colour = colours === undefined ? theme.text : colours.fill;
    const ink = colours === undefined ? theme.text : colours.badge;
    keyed(context, `v${index}`, () => {
      const drawn = drawArrow(arrow.from, arrow.to, colour, 2.2, 11, true, context);
      if (!drawn) return undefined;
      // Beside the shaft, past its middle, on the side away from the rest of the scene.
      const at = { x: drawn.tail.x + (drawn.tip.x - drawn.tail.x) * 0.62, y: drawn.tail.y + (drawn.tip.y - drawn.tail.y) * 0.62 };
      ask(context, arrow.label, at, outwardOf(drawn.tail, drawn.tip, middle), 5, { size: TEXT.vector, weight: 600, fill: ink, plain: colours === undefined, onDark: mixHex(colour, "#ffffff", 0.55) });
      return guideOf(drawn.tail, drawn.tip, ARROW_COVER);
    });
  });
}

function drawSegments(context: MarkContext): void {
  const { scene, theme, view, middle } = context;
  scene.segments.forEach((segment, index) => {
    keyed(context, `w${index}`, () => {
      strokeLine(segment.from, segment.to, theme.text, 1.4, context, segment.dashed ? "5 4" : "");
      const a = project(view, segment.from);
      const b = project(view, segment.to);
      const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      ask(context, segment.label, at, outwardOf(a, b, middle), 4, { size: TEXT.dimension, weight: 500, fill: theme.text, plain: true });
      return guideOf(a, b, 6);
    });
  });
}

function drawDots(context: MarkContext): void {
  const { scene, theme, view, middle } = context;
  scene.dots.forEach((dot3, index) => {
    keyed(context, `d${index}`, () => {
      const at = project(view, dot3.at);
      context.marks.svg += `<circle cx="${n1(at.x)}" cy="${n1(at.y)}" r="2.8" fill="${theme.text}" stroke="${theme.canvas}" stroke-width="1"/>`;
      context.extent.point(at, 4);
      ask(context, dot3.label, at, away(middle, at), 5, { size: TEXT.point, weight: 600, fill: theme.text, plain: true });
      return undefined;
    });
  });
}

const ANGLE_RADIUS = 22;
const SQUARE_SIDE = 9;

function drawAngle(angle: AngleMark, context: MarkContext): void {
  const { scene, theme, view } = context;
  const first = sub(angle.from, angle.at);
  const second = sub(angle.to, angle.at);
  const reach = Math.min(norm(first), norm(second));
  if (reach < 1e-9) return;
  const u = unit(first);
  const w = unit(second);
  const cosine = Math.max(-1, Math.min(1, dot(u, w)));
  const opening = Math.acos(cosine);
  const colour = theme.text;
  const bisector = unit(add(u, w), u);
  let radius = Math.min(ANGLE_RADIUS / view.scale, reach * 0.45);
  // An angle at the middle of a ball (the bonds of an atom) is marked outside the ball, where it can be seen.
  for (const solid of scene.solids) {
    if (solid.body.kind !== "ball") continue;
    const r = solid.body.layers[0]!.r;
    if (norm(sub(solid.body.centre, angle.at)) < r * 0.5) radius = Math.min(Math.max(radius, r * 1.45), reach * 0.85);
  }
  let d = "";
  if (Math.abs(cosine) < 0.01) {
    // A right angle is marked with a small square, drawn in the plane of its two arms.
    radius = Math.min(SQUARE_SIDE / view.scale, reach * 0.3);
    const corners = [along(angle.at, u, radius), along(along(angle.at, u, radius), w, radius), along(angle.at, w, radius)];
    corners.forEach((corner, i) => {
      const p = project(view, corner);
      d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
    });
  } else {
    const across = unit(sub(w, scale(u, cosine)));
    const steps = Math.max(6, Math.ceil(opening / 0.12));
    for (let i = 0; i <= steps; i++) {
      const turn = (opening * i) / steps;
      const p = project(view, along(along(angle.at, u, radius * Math.cos(turn)), across, radius * Math.sin(turn)));
      d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
      if (i > 0 && i % 3 === 0) context.marks.strokes.push({ a: p, b: p });
    }
  }
  context.marks.svg += `<path d="${d}" fill="none" stroke="${colour}" stroke-width="1.1" stroke-linejoin="round"/>`;
  const vertex = project(view, angle.at);
  const tip = project(view, along(angle.at, bisector, radius));
  ask(context, angle.label, tip, away(vertex, tip), 4, { size: TEXT.angle, weight: 500, fill: theme.text, plain: true });
}

function drawAngles(context: MarkContext): void {
  context.scene.angles.forEach((angle, index) => {
    keyed(context, `a${index}`, () => {
      drawAngle(angle, context);
      return undefined;
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Dimensions

/**
 * A dimension as the engine draws it: beside the solid on thin extension lines, or as a line inside it. `across`
 * are the directions in space its extension lines may follow: the other two edges of the box it measures.
 */
type Span = { from: Vec3; to: Vec3; style: "beside" | "inside" | "radius"; across?: Vec3[] };

/** What finding a dimension's place needs to know of the view. */
type SpanContext = Pick<MarkContext, "scene" | "view" | "middle">;

/**
 * The edge of a solid's own box along its direction `axis` (0 its width, 1 its length, 2 its height) that stands
 * furthest out on the page. The box is the solid's own, so a block tilted on a slope is measured along its edges.
 */
function outerBoxEdge(solid: Solid, axis: number, context: SpanContext): Span {
  const { view, middle } = context;
  const box = ownBox(solid.body, solid.frame);
  const corner = (bits: number): Vec3 => ownPoint(box, [bits & 1 ? 1 : 0, bits & 2 ? 1 : 0, bits & 4 ? 1 : 0]);
  let best: Span | undefined;
  let bestScore = -Infinity;
  for (let bits = 0; bits < 8; bits++) {
    if (bits & (1 << axis)) continue;
    const from = corner(bits);
    const to = corner(bits | (1 << axis));
    const a = project(view, from);
    const b = project(view, to);
    const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // Furthest from the middle; of two equally far, the lower and nearer reads better than one up behind.
    const nearness = dot(scale(add(from, to), 0.5), view.camera.toward) * view.scale;
    const score = Math.hypot(centre.x - middle.x, centre.y - middle.y) + 0.3 * nearness + 0.15 * (centre.y - middle.y);
    if (score > bestScore) {
      bestScore = score;
      best = { from, to, style: "beside", across: box.axes.filter((_, index) => index !== axis) };
    }
  }
  return best!;
}

function hasApex(solid: Solid): boolean {
  return solid.shape === "cone" || solid.shape === "pyramid";
}

function spanOf(dimension: Dimension, context: SpanContext): Span | undefined {
  const { scene, view } = context;
  if (dimension.from !== undefined && dimension.to !== undefined) return { from: dimension.from, to: dimension.to, style: "beside" };
  const solid = dimension.solid === undefined ? undefined : scene.solids[dimension.solid];
  const measure = dimension.measure;
  if (solid === undefined || measure === undefined) return undefined;
  const body = solid.body;
  if (body.kind === "ball") {
    const r = body.layers[0]!.r;
    if (measure === "d") return { from: along(body.centre, view.camera.right, -r), to: along(body.centre, view.camera.right, r), style: "inside" };
    return { from: body.centre, to: along(body.centre, view.camera.right, r), style: "radius" };
  }
  if (body.kind === "round") {
    const first = body.rings[0]!;
    const last = body.rings[body.rings.length - 1]!;
    const { e2 } = hoopBasis(body.axis, view.camera.toward);
    if (measure === "h") {
      if (hasApex(solid)) return { from: first.centre, to: last.centre, style: "inside" };
      const widest = Math.max(first.r, last.r);
      // On the side of the solid that is further from the middle of the scene.
      const middle3 = mix3(first.centre, last.centre, 0.5);
      const rightSide = project(view, along(middle3, e2, widest));
      const leftSide = project(view, along(middle3, e2, -widest));
      const distance = (p: Pt): number => Math.hypot(p.x - context.middle.x, p.y - context.middle.y);
      const side = distance(leftSide) > distance(rightSide) + 1 ? -1 : 1;
      return { from: along(first.centre, e2, side * widest), to: along(last.centre, e2, side * widest), style: "beside" };
    }
    // A radius is shown on the end that can be seen; on a cone, on its base.
    const lean = dot(body.axis, view.camera.toward);
    let ring = lean >= 0 ? last : first;
    if (ring.r <= 0 || hasApex(solid)) ring = first.r >= last.r ? first : last;
    if (measure === "d") return { from: along(ring.centre, e2, -ring.r), to: along(ring.centre, e2, ring.r), style: "inside" };
    return { from: ring.centre, to: along(ring.centre, e2, ring.r), style: "radius" };
  }
  if (measure === "h") {
    if (hasApex(solid)) {
      // From the middle of its base to its apex, up its own axis.
      const box = ownBox(solid.body, solid.frame);
      return { from: ownPoint(box, [0.5, 0.5, 0]), to: ownPoint(box, [0.5, 0.5, 1]), style: "inside" };
    }
    return outerBoxEdge(solid, 2, context);
  }
  if (measure === "w") return outerBoxEdge(solid, 0, context);
  return outerBoxEdge(solid, 1, context);
}

const DIMENSION_OFFSET = 15;
/** An extension line follows an edge of the solid when that edge leads outward at least this squarely. */
const FOLLOWS_EDGE = 0.8;

/**
 * The way a dimension's extension lines run on the page: straight out from the measured edge, or, where an edge of
 * the solid leads out nearly that way, along it, as a draughtsman carries the lines of the solid on.
 */
function extensionDirection(span: Span, a: Pt, b: Pt, context: MarkContext): Pt {
  const outward = outwardOf(a, b, context.middle);
  let best = outward;
  let bestLead = FOLLOWS_EDGE;
  for (const direction of span.across ?? []) {
    const drawn = projectDirection(context.view, direction);
    const length = Math.hypot(drawn.x, drawn.y);
    if (length < 1e-6) continue;
    const lead = (drawn.x * outward.x + drawn.y * outward.y) / length;
    if (Math.abs(lead) <= bestLead) continue;
    bestLead = Math.abs(lead);
    const sign = lead > 0 ? 1 : -1;
    best = { x: (sign * drawn.x) / length, y: (sign * drawn.y) / length };
  }
  return best;
}

function drawDimension(dimension: Dimension, context: MarkContext): void {
  const { theme, view, marks } = context;
  const colour = theme.leader;
  const style: LabelStyle = { size: TEXT.dimension, weight: 500, fill: theme.text, plain: true };
  const span = spanOf(dimension, context);
  if (span === undefined) return;
  const a = project(view, span.from);
  const b = project(view, span.to);
  const shown = Math.hypot(b.x - a.x, b.y - a.y);
  if (shown < 4) return;
  const outward = extensionDirection(span, a, b, context);
  const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (span.style !== "beside") {
    strokeLine(span.from, span.to, colour, 1.2, context);
    if (span.style === "radius") marks.svg += `<circle cx="${n1(a.x)}" cy="${n1(a.y)}" r="2.2" fill="${colour}"/>`;
    // Above the line where there is a choice: a label under a line reads as belonging to what is below it.
    const above = outward.y > 0.3 ? { x: -outward.x, y: -outward.y } : outward;
    ask(context, dimension.label, centre, above, 4, style);
    return;
  }
  const shift = (p: Pt, by: number): Pt => ({ x: p.x + outward.x * by, y: p.y + outward.y * by });
  const from = shift(a, DIMENSION_OFFSET);
  const to = shift(b, DIMENSION_OFFSET);
  let d = "";
  for (const end of [a, b]) {
    const start = shift(end, 3);
    const stop = shift(end, DIMENSION_OFFSET + 4);
    d += `M${n1(start.x)} ${n1(start.y)}L${n1(stop.x)} ${n1(stop.y)}`;
  }
  marks.svg += `<path d="${d}" fill="none" stroke="${colour}" stroke-width="0.8" opacity="0.8"/>`;
  const direction = away(from, to);
  const inset = (p: Pt, by: number): Pt => ({ x: p.x + direction.x * by, y: p.y + direction.y * by });
  const lineFrom = inset(from, 5);
  const lineTo = inset(to, -5);
  marks.svg += `<path d="M${n1(lineFrom.x)} ${n1(lineFrom.y)}L${n1(lineTo.x)} ${n1(lineTo.y)}" fill="none" stroke="${colour}" stroke-width="1"/>`;
  marks.svg += head(from, { x: -direction.x, y: -direction.y }, 7.5, colour) + head(to, direction, 7.5, colour);
  marks.strokes.push({ a: from, b: to });
  context.extent.point(from, 3);
  context.extent.point(to, 3);
  ask(context, dimension.label, shift(centre, DIMENSION_OFFSET), outward, 5, style);
}

function drawDimensions(context: MarkContext, mode: ViewOptions["dimensions"]): void {
  if (mode === "none") return;
  context.scene.dimensions.forEach((dimension, index) => {
    if (mode !== "all" && !mode.has(index)) return;
    keyed(context, `m${index}`, () => {
      drawDimension(dimension, context);
      return undefined;
    });
  });
}

/** The dimensions that lie flat to `view`: seen at their true length, so they can be read off it. */
export function flatDimensions(scene: Scene3, view: View): number[] {
  const context: SpanContext = { scene, view, middle: project(view, scene.centre) };
  const flat: number[] = [];
  scene.dimensions.forEach((dimension, index) => {
    const span = spanOf(dimension, context);
    if (span === undefined) return;
    const a = project(view, span.from);
    const b = project(view, span.to);
    const real = norm(sub(span.to, span.from)) * view.scale;
    if (Math.hypot(b.x - a.x, b.y - a.y) >= real * 0.98) flat.push(index);
  });
  return flat;
}

/** The equator of a ball that has a radius or a diameter marked: the near half firm, the far half dashed. */
function equatorOf(solid: Solid, view: View, tones: Tones): string {
  const body = solid.body;
  if (body.kind !== "ball" || !body.plain) return "";
  const r = body.layers[0]!.r;
  const lean = Math.abs(dot(Z_AXIS, view.camera.toward));
  if (lean < 0.03 || lean > 0.97) return "";
  const centre = project(view, body.centre);
  const rx = r * view.scale;
  const ry = rx * lean;
  const left = `${n1(centre.x - rx)} ${n1(centre.y)}`;
  const right = `${n1(centre.x + rx)} ${n1(centre.y)}`;
  const nearSweep = view.camera.toward.z > 0 ? 0 : 1;
  return (
    `<path d="M${left}A${n1(rx)} ${n1(ry)} 0 0 ${nearSweep} ${right}" fill="none" stroke="${tones.outline}" stroke-width="0.9" opacity="0.75"/>` +
    `<path d="M${left}A${n1(rx)} ${n1(ry)} 0 0 ${1 - nearSweep} ${right}" fill="none" stroke="${tones.outline}" stroke-width="0.9" stroke-dasharray="4.5 3.5" opacity="0.55"/>`
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Where callouts point

function visibleAt(scene: Scene3, view: View, p: Vec3): boolean {
  return !hiddenAt(scene.solids, p, view.camera.toward, scene.size);
}

/** Points on a solid worth pointing a label at, best first. */
function spotCandidates(solid: Solid, view: View): Vec3[] {
  const toward = view.camera.toward;
  const body = solid.body;
  switch (body.kind) {
    case "poly": {
      const faces = body.faces.filter((face) => dot(face.normal, toward) > 0.05);
      faces.sort((a, b) => dot(b.normal, toward) - dot(a.normal, toward));
      return faces.map((face) => face.centre);
    }
    case "sheet": {
      let sum = vec(0, 0, 0);
      for (const vertex of body.vertices) sum = add(sum, vertex);
      return [scale(sum, 1 / body.vertices.length)];
    }
    case "round": {
      const first = body.rings[0]!;
      const last = body.rings[body.rings.length - 1]!;
      const { e1 } = hoopBasis(body.axis, toward);
      const middle = mix3(first.centre, last.centre, 0.5);
      const side = along(middle, e1, (first.r + last.r) / 2);
      const nearEnd = dot(body.axis, toward) >= 0 ? last : first;
      return [side, nearEnd.centre];
    }
    case "ball": {
      const r = body.layers[0]!.r;
      const lit = unit(along(along(toward, view.camera.right, 0.35), view.camera.up, -0.2));
      return [along(body.centre, lit, r), along(body.centre, toward, r)];
    }
  }
}

function solidSpot(scene: Scene3, solid: Solid, view: View): { at: Vec3; hidden: boolean } {
  const candidates = spotCandidates(solid, view);
  for (const candidate of candidates) if (visibleAt(scene, view, candidate)) return { at: candidate, hidden: false };
  return { at: candidates[0] ?? scale(add(solid.low, solid.high), 0.5), hidden: true };
}

function layerSpots(scene: Scene3, solid: Solid, key: string, spots: readonly LayerSpot[], view: View, out: CalloutSpot[]): void {
  const body = solid.body;
  if (body.kind !== "ball" || body.plain) return;
  const centre = project(view, body.centre);
  let labelled = 0;
  body.layers.forEach((layer, index) => {
    if (layer.label === undefined) return;
    // Shells take turns to be labelled on the right and on the left, each at a spot on that side of the ball, so
    // their leaders fan out both ways instead of crossing the cut in a bundle.
    const wantRight = labelled % 2 === 0;
    labelled++;
    const score = (spot: LayerSpot): number => {
      const onRight = project(view, spot.at).x >= centre.x;
      return spot.weight + (onRight === wantRight ? 0.5 : 0);
    };
    const mine = spots.filter((spot) => spot.layer === index).sort((a, b) => score(b) - score(a));
    const seen = mine.find((spot) => visibleAt(scene, view, spot.at));
    const chosen = seen ?? mine[0];
    const at = chosen === undefined ? body.centre : chosen.at;
    const spot: CalloutSpot = { key, name: layer.label, at: project(view, at), hidden: seen === undefined, coverLeft: 0, coverRight: 0 };
    if (layer.note !== undefined) spot.note = layer.note;
    out.push(spot);
  });
}

// ---------------------------------------------------------------------------------------------------------------

export function drawView(scene: Scene3, view: View, theme: Theme, defs: Defs, options: ViewOptions): DrawnView {
  const light = lightOf(view.camera);
  const pen: Pen = { view, light, defs, hidden: options.hidden || scene.hidden, edges: [] };
  const extent = new Extent();
  for (const solid of scene.solids) solidExtent(solid, view, extent);

  let svg = "";
  if (options.shadow && work().detail.shadows) svg += drawShadows(scene, view, theme, light, defs, extent);

  const measured = new Set<number>();
  if (options.dimensions === "all") {
    for (const dimension of scene.dimensions) if (dimension.solid !== undefined && dimension.measure !== "h") measured.add(dimension.solid);
  }
  const spots: CalloutSpot[] = [];
  const layersOf: (Layers | undefined)[] = scene.solids.map(() => undefined);
  const drawSolid = (index: number): Layers => {
    const known = layersOf[index];
    if (known) return known;
    const solid = scene.solids[index]!;
    const tones = tonesFor(solid.material, theme);
    let layers: Layers;
    switch (solid.body.kind) {
      case "poly":
        layers = drawPoly(solid.body, tones, solid.look, pen);
        break;
      case "round":
        layers = drawRound(solid.body, tones, solid.look, pen);
        break;
      case "sheet":
        layers = drawSheet(solid.body, tones, pen);
        break;
      case "ball": {
        const body = solid.body;
        const drawn = drawBall(body, (layer) => tonesFor(body.layers[layer]!.material, theme), solid.look, `${theme.name}/${solid.material}`, pen);
        layers = { back: drawn.back, front: drawn.front };
        if (measured.has(index)) layers.front += equatorOf(solid, view, tones);
        if (options.callouts) layerSpots(scene, solid, `o${index}`, drawn.spots, view, spots);
        break;
      }
    }
    layersOf[index] = layers;
    return layers;
  };
  const order = paintOrder(scene.solids, view.camera.toward, scene.size);
  for (const item of order) {
    const layers = drawSolid(item.solid);
    let drawn = layers.back + layers.front;
    if (item.pass === "back") drawn = layers.back;
    else if (item.pass === "front") drawn = layers.front;
    // A solid seen through is drawn in two goes, behind and in front of what is inside it: both are the one solid.
    svg += mark(`o${item.solid}`, drawn);
  }

  if (options.callouts) {
    scene.solids.forEach((solid, index) => {
      // A cut ball's own label is its outer shell's, placed with the other shells.
      if (solid.label === undefined || (solid.body.kind === "ball" && !solid.body.plain)) return;
      const spot = solidSpot(scene, solid, view);
      const callout: CalloutSpot = { key: `o${index}`, name: solid.label, at: project(view, spot.at), hidden: spot.hidden, coverLeft: 0, coverRight: 0 };
      if (solid.note !== undefined) callout.note = solid.note;
      spots.push(callout);
    });
  }

  const marks: Marks = { svg: "", requests: [], strokes: [] };
  const middle = project(view, scene.centre);
  const context: MarkContext = { scene, view, theme, marks, extent, middle };
  if (options.marks) {
    drawAxes(context);
    drawSegments(context);
  }
  drawDimensions(context, options.dimensions);
  if (options.marks) {
    drawAngles(context);
    drawArrows(context);
    drawDots(context);
  }
  svg += marks.svg;
  // What lies under a spot of the page: asked of a point far behind the scene on the line of sight through it,
  // of the solids from the last painted to the first, so the answer is the one that shows there.
  const painted = order.map((item) => item.solid).reverse();
  const solidUnder = (p: Pt): Solid | undefined => {
    const across = (p.x - view.ox) / view.scale;
    const up = -(p.y - view.oy) / view.scale;
    const behind = along(along(scale(view.camera.right, across), view.camera.up, up), view.camera.toward, dot(scene.centre, view.camera.toward) - scene.size * 4);
    for (const index of painted) if (hides(scene.solids[index]!, behind, view.camera.toward, scene.size)) return scene.solids[index];
    return undefined;
  };
  const colourUnder = (p: Pt): string | undefined => {
    const solid = solidUnder(p);
    if (solid === undefined) return undefined;
    return litColour(tonesFor(solid.material, theme), 0.66);
  };
  const strokes = [...marks.strokes, ...pen.edges];
  const placed = placeLabels(marks.requests, strokes, colourUnder, options.kept);
  const crossed = (): string[] => crossedLabels(placed, strokes).map((label) => label.request.text);
  if (options.callouts) {
    const box = extent.toBox();
    const coverBetween = (from: Pt, toX: number): number => {
      let covered = 0;
      // While the figure is dragged its labels keep their sides: nothing is asked about what lies in their way.
      if (work().held) return covered;
      const stride = work().detail.coverStep;
      const step = toX > from.x ? stride : -stride;
      for (let x = from.x + step; (toX - x) * step > 0; x += step) if (solidUnder({ x, y: from.y })) covered += stride;
      return covered;
    };
    for (const spot of spots) {
      spot.coverLeft = coverBetween(spot.at, box.x);
      spot.coverRight = coverBetween(spot.at, box.x + box.w);
    }
  }
  const labelBoxes: Box[] = [];
  for (const label of placed) {
    const text = drawLabel(label, theme.canvas, { dark: INK.dark, pale: INK.pale });
    const key = label.request.key;
    // The name of a mark arrives after it and leaves with it.
    svg += key === undefined ? text : mark(`${key}~t`, text, { parent: key, when: "after" });
    extent.box(label.box);
    labelBoxes.push(label.box);
  }
  return { svg, box: extent.toBox(), spots, labelBoxes, crossed };
}

