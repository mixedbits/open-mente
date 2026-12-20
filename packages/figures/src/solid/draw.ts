/**
 * Drawing one solid as SVG from where the camera stands. Curved solids are drawn as what they are: a circle seen at
 * an angle is an ellipse, the side of a cylinder or a cone runs between two of them, a ball is a disc; none is a
 * mesh of flats. Each is shaded by one light (see `shade.ts`), outlined in a deeper tone of its own colour, and its
 * far edges are dashed when the scene asks to see them.
 */
import type { Defs } from "../figure/paint.ts";
import { shadeGradient } from "../figure/paint.ts";
import type { Tones } from "../figure/materials.ts";
import { n, n1, type Pt } from "../svg.ts";
import { CELLS, cellSign } from "./build.ts";
import { ballGradient, brightness, HIGHLIGHT, lineGradient, litColour, roundBrightness } from "./shade.ts";
import type { BallBody, BallLayer, Look, PolyBody, RoundBody, SheetBody } from "./types.ts";
import { along, anyPerpendicular, cross, dot, norm, project, projectDirection, scale, sub, unit, type Vec3, type View } from "./vec.ts";
import { work } from "./work.ts";

export type Pen = {
  view: View;
  light: Vec3;
  defs: Defs;
  /** Whether edges on the far side of an opaque solid are drawn, dashed. */
  hidden: boolean;
  /** The straight edges drawn so far, as they lie on the page: a label set in the picture keeps off them. */
  edges: { a: Pt; b: Pt }[];
};

/** What one solid adds to the picture: `back` lies behind whatever is inside it, `front` over it. */
export type Layers = { back: string; front: string };

const EDGE = 1.3;
const INNER_EDGE = 1;
const HIDDEN_DASH = `stroke-width="0.95" stroke-dasharray="4.5 3.5" opacity="0.62"`;

/** How much of a face's own colour shows, by look. */
const FILL_OPACITY: Record<Look, number> = { solid: 1, glass: 0.42, ghost: 0.1 };
/** The far side of something seen through is fainter still. */
const BACK_OPACITY: Record<Look, number> = { solid: 0, glass: 0.22, ghost: 0 };

function opacityAttr(value: number): string {
  if (value >= 1) return "";
  return ` fill-opacity="${value}"`;
}

function pathOf(points: readonly Pt[], closed: boolean): string {
  let d = "";
  points.forEach((p, i) => {
    d += `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`;
  });
  if (closed) d += "Z";
  return d;
}

function group(content: string): string {
  if (content === "") return "";
  return `<g stroke-linejoin="round" stroke-linecap="round">${content}</g>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Flat faces

/**
 * The paint of a flat face lit `level` brightly: its colour easing a little from the corner nearer the light to
 * the far one, so a broad face is not a dead flat of one colour.
 */
function facePaint(points: readonly Pt[], tones: Tones, level: number, pen: Pen): string {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const id = pen.defs.nextId();
  pen.defs.add(lineGradient(id, minX, minY, maxX, maxY, [litColour(tones, level + 0.07), litColour(tones, level - 0.05)]));
  return `url(#${id})`;
}

/** A body of flat faces. A convex one needs no sorting: the faces turned to the camera never cover each other. */
export function drawPoly(body: PolyBody, tones: Tones, look: Look, pen: Pen): Layers {
  const { view, light } = pen;
  const toward = view.camera.toward;
  const points = body.vertices.map((vertex) => project(view, vertex));
  const facing = body.faces.map((face) => dot(face.normal, toward) > 1e-6);
  const loopPath = (loop: readonly number[]): string => pathOf(loop.map((index) => points[index]!), true);

  let back = "";
  if (BACK_OPACITY[look] > 0) {
    body.faces.forEach((face, index) => {
      if (facing[index]) return;
      const fill = litColour(tones, brightness(scale(face.normal, -1), light) - 0.15);
      back += `<path d="${loopPath(face.loop)}" fill="${fill}"${opacityAttr(BACK_OPACITY[look])}/>`;
    });
  }

  let order = body.faces.map((_, index) => index).filter((index) => facing[index]);
  if (!body.convex) order = order.sort((a, b) => dot(body.faces[a]!.centre, toward) - dot(body.faces[b]!.centre, toward));
  let front = "";
  for (const index of order) {
    const face = body.faces[index]!;
    const corners = face.loop.map((vertex) => points[vertex]!);
    const fill = facePaint(corners, tones, brightness(face.normal, light), pen);
    // A body with dents is painted face by face, far to near, each with its own outline: a nearer face then
    // covers the edges behind it.
    const stroke = body.convex ? "" : ` stroke="${tones.outline}" stroke-width="${EDGE}"`;
    front += `<path d="${loopPath(face.loop)}" fill="${fill}"${opacityAttr(FILL_OPACITY[look])}${stroke}/>`;
  }

  let crisp = "";
  let inner = "";
  let hidden = "";
  for (const edge of body.edges) {
    const a = points[edge.a]!;
    const b = points[edge.b]!;
    const segment = `M${n1(a.x)} ${n1(a.y)}L${n1(b.x)} ${n1(b.y)}`;
    const left = facing[edge.left] === true;
    const right = edge.right >= 0 && facing[edge.right] === true;
    if (left && right) inner += segment;
    else if (left || right) crisp += segment;
    else hidden += segment;
    if (left || right) pen.edges.push({ a, b });
  }
  if (body.convex) {
    if (inner !== "") front += `<path d="${inner}" fill="none" stroke="${tones.outline}" stroke-width="${INNER_EDGE}"/>`;
    if (crisp !== "") front += `<path d="${crisp}" fill="none" stroke="${tones.outline}" stroke-width="${EDGE}"/>`;
  }
  const showHidden = pen.hidden || look !== "solid";
  if (showHidden && hidden !== "") {
    const dashed = `<path d="${hidden}" fill="none" stroke="${tones.outline}" ${HIDDEN_DASH}/>`;
    if (look === "solid") front += dashed;
    else back += dashed;
  }
  return { back: group(back), front: group(front) };
}

/** A sheet: a pale see-through face with a firm edge, the same from either side. */
export function drawSheet(body: SheetBody, tones: Tones, pen: Pen): Layers {
  const points = body.vertices.map((vertex) => project(pen.view, vertex));
  const facing = dot(body.normal, pen.view.camera.toward) >= 0 ? body.normal : scale(body.normal, -1);
  const fill = litColour(tones, brightness(facing, pen.light));
  const d = pathOf(points, true);
  return { back: "", front: group(`<path d="${d}" fill="${fill}" fill-opacity="0.45" stroke="${tones.outline}" stroke-width="${INNER_EDGE}"/>`) };
}

// ---------------------------------------------------------------------------------------------------------------
// Circles in space

/**
 * A circle in space as the ellipse it is drawn as. A point on it is named by its angle from `e1`, the direction in
 * the circle's plane that leans most toward the camera: angle 0 is the nearest point of the circle, ±90° its two
 * ends as seen, 180° the farthest.
 */
export type Hoop = {
  centre: Vec3;
  e1: Vec3;
  e2: Vec3;
  r: number;
  rx: number;
  ry: number;
  /** The turn of the ellipse on the page, in degrees. */
  turn: number;
  /** Whether a growing angle runs clockwise on the page. */
  clockwise: boolean;
};

/** The two directions every circle about `axis` is measured from, for this camera. */
export function hoopBasis(axis: Vec3, toward: Vec3): { e1: Vec3; e2: Vec3 } {
  const lean = sub(toward, scale(axis, dot(axis, toward)));
  // Seen end-on, no part of the circle is nearer than another: any direction will do.
  const e1 = norm(lean) < 1e-6 ? anyPerpendicular(axis) : unit(lean);
  return { e1, e2: cross(axis, e1) };
}

export function hoopOf(view: View, centre: Vec3, axis: Vec3, r: number): Hoop {
  const { e1, e2 } = hoopBasis(axis, view.camera.toward);
  const across = projectDirection(view, e2);
  const near = projectDirection(view, e1);
  return {
    centre,
    e1,
    e2,
    r,
    rx: r * view.scale,
    ry: r * view.scale * Math.abs(dot(axis, view.camera.toward)),
    turn: (Math.atan2(across.y, across.x) * 180) / Math.PI,
    clockwise: near.x * across.y - near.y * across.x > 0,
  };
}

export function hoopPoint3(hoop: Hoop, angle: number): Vec3 {
  return along(along(hoop.centre, hoop.e1, hoop.r * Math.cos(angle)), hoop.e2, hoop.r * Math.sin(angle));
}

export function hoopPoint(view: View, hoop: Hoop, angle: number): Pt {
  return project(view, hoopPoint3(hoop, angle));
}

/** The most of a turn one arc is asked to cover. */
const ARC_PIECE = Math.PI / 2;

/**
 * The arc of `hoop` from angle `from` to angle `to`, as the continuation of a path that stands at `from`. It is
 * written a quarter turn at a time: an arc between two opposite points of an ellipse is found from its ends and
 * radii alone, and those rounded to a tenth of a pixel can put its centre several pixels out.
 */
function arcTo(view: View, hoop: Hoop, from: number, to: number): string {
  const pieces = Math.max(1, Math.ceil(Math.abs(to - from) / ARC_PIECE - 1e-9));
  const sweep = to > from === hoop.clockwise ? 1 : 0;
  // A flat ellipse still needs some height, or the arc is dropped by the renderer.
  const ry = Math.max(hoop.ry, 0.01);
  let d = "";
  for (let i = 1; i <= pieces; i++) {
    const end = hoopPoint(view, hoop, from + ((to - from) * i) / pieces);
    if (hoop.rx < 0.05) d += `L${n1(end.x)} ${n1(end.y)}`;
    else d += `A${n(hoop.rx)} ${n(ry)} ${n1(hoop.turn)} 0 ${sweep} ${n1(end.x)} ${n1(end.y)}`;
  }
  return d;
}

function arcPath(view: View, hoop: Hoop, from: number, to: number): string {
  const start = hoopPoint(view, hoop, from);
  return `M${n1(start.x)} ${n1(start.y)}${arcTo(view, hoop, from, to)}`;
}

/** The whole ellipse as a closed path: two half arcs, since one arc cannot go all the way round. */
function ellipsePath(view: View, hoop: Hoop): string {
  return `${arcPath(view, hoop, 0, Math.PI)}${arcTo(view, hoop, Math.PI, 2 * Math.PI)}Z`;
}

// ---------------------------------------------------------------------------------------------------------------
// Bodies of revolution

/** One stretch of a round body between two rings, and how much of its side the camera sees. */
type Band = {
  lower: Hoop;
  upper: Hoop;
  /** How fast the radius shrinks going up the axis. */
  taper: number;
  /** Half the angle of side that is visible, about the nearest line: 0 when none is, π when all of it is. */
  reach: number;
};

function bandOf(view: View, body: RoundBody, index: number): Band {
  const first = body.rings[index]!;
  const second = body.rings[index + 1]!;
  const lower = hoopOf(view, first.centre, body.axis, first.r);
  const upper = hoopOf(view, second.centre, body.axis, second.r);
  const height = dot(sub(second.centre, first.centre), body.axis);
  const lean = dot(body.axis, view.camera.toward);
  const spread = Math.sqrt(Math.max(0, 1 - lean * lean));
  let reach: number;
  let taper = 0;
  if (height < 1e-9) {
    // A flat ring: a step in the profile, seen whole from the side it faces and not at all from the other.
    reach = (first.r - second.r) * lean > 0 ? Math.PI : 0;
    taper = first.r > second.r ? 1e6 : -1e6;
  } else {
    taper = (first.r - second.r) / height;
    const edge = spread < 1e-9 ? -Math.sign(taper * lean) * Infinity : (-taper * lean) / spread;
    if (edge <= -1) reach = Math.PI;
    else if (edge >= 1) reach = 0;
    else reach = Math.acos(edge);
  }
  return { lower, upper, taper, reach };
}

/** The outward normal of a band's side at `angle` round it. */
function sideNormal(band: Band, axis: Vec3, angle: number): Vec3 {
  const outward = along(scale(band.lower.e1, Math.cos(angle)), band.lower.e2, Math.sin(angle));
  return unit(along(outward, axis, Math.max(-50, Math.min(50, band.taper))));
}


/** The gradient across a band's side: each stop lit as the strip of surface that is seen there. */
function sidePaint(band: Band, body: RoundBody, tones: Tones, pen: Pen): string {
  const widest = band.lower.r >= band.upper.r ? band.lower : band.upper;
  const middle = along(band.lower.centre, sub(band.upper.centre, band.lower.centre), 0.5);
  const from = project(pen.view, along(middle, widest.e2, -widest.r));
  const to = project(pen.view, along(middle, widest.e2, widest.r));
  const colours: string[] = [];
  // As many stops as the scene's detail allows: fewer where there is a great deal to draw.
  const stops = work().detail.sideStops;
  for (let i = 0; i < stops; i++) {
    const across = -1 + (2 * i) / (stops - 1);
    const angle = Math.asin(across);
    colours.push(litColour(tones, roundBrightness(sideNormal(band, body.axis, angle), pen.light, pen.view.camera.toward)));
  }
  const id = pen.defs.nextId();
  pen.defs.add(lineGradient(id, from.x, from.y, to.x, to.y, colours));
  return `url(#${id})`;
}

/** The visible side of a band as a closed path: along the lower ring, up one edge, back along the upper, down. */
function sidePath(view: View, band: Band, lowerReach: number, upperReach: number): string {
  const { lower, upper } = band;
  if (band.reach >= Math.PI) {
    // All of the side shows: it is the ring between the two ellipses.
    return ellipsePath(view, lower) + ellipsePath(view, upper);
  }
  const start = hoopPoint(view, lower, -lowerReach);
  const top = hoopPoint(view, upper, upperReach);
  return (
    `M${n1(start.x)} ${n1(start.y)}${arcTo(view, lower, -lowerReach, lowerReach)}` +
    `L${n1(top.x)} ${n1(top.y)}${arcTo(view, upper, upperReach, -upperReach)}Z`
  );
}

/** Whether a band narrows so much that light and shade must run to its point, not straight up it. */
function isPointed(band: Band): boolean {
  const wide = Math.max(band.lower.r, band.upper.r);
  return wide > 0 && Math.min(band.lower.r, band.upper.r) / wide < 0.55;
}


/**
 * The visible side of a strongly tapered band as a fan of thin slices, each in the tone of its own strip of
 * surface. A gradient can only run straight across; on a cone the shading has to converge on the apex.
 */
function fanFill(band: Band, body: RoundBody, tones: Tones, lowerReach: number, upperReach: number, pen: Pen): string {
  const { view } = pen;
  const reach = band.reach >= Math.PI ? Math.PI : Math.max(lowerReach, upperReach);
  let fills = "";
  const slices = work().detail.fanSlices;
  for (let i = 0; i < slices; i++) {
    const from = -reach + (2 * reach * i) / slices;
    const to = -reach + (2 * reach * (i + 1)) / slices;
    const corners = [hoopPoint(view, band.lower, from), hoopPoint(view, band.lower, to), hoopPoint(view, band.upper, to), hoopPoint(view, band.upper, from)];
    const level = roundBrightness(sideNormal(band, body.axis, (from + to) / 2), pen.light, view.camera.toward);
    const colour = litColour(tones, level);
    fills += `<path d="${pathOf(corners, true)}" fill="${colour}" stroke="${colour}" stroke-width="0.7"/>`;
  }
  return fills;
}

/** A cylinder, a cone, a frustum or any turned profile. */
export function drawRound(body: RoundBody, tones: Tones, look: Look, pen: Pen): Layers {
  const { view, light } = pen;
  const toward = view.camera.toward;
  const lean = dot(body.axis, toward);
  const count = body.rings.length;
  const bands: Band[] = [];
  for (let i = 0; i + 1 < count; i++) bands.push(bandOf(view, body, i));
  const hoops = body.rings.map((ring) => hoopOf(view, ring.centre, body.axis, ring.r));

  // How far round each ring the visible side reaches. Between two bands of a smooth profile it is the mean of
  // theirs, so the outline runs on without a jog; at a crease each band keeps its own.
  const reachAt = (ring: number, band: number): number => {
    const other = band === ring ? ring - 1 : ring;
    const neighbour = bands[other];
    if (body.rings[ring]!.rim || neighbour === undefined) return bands[band]!.reach;
    return (bands[band]!.reach + neighbour.reach) / 2;
  };

  const fillOpacity = opacityAttr(FILL_OPACITY[look]);
  const nearEnd = lean >= 0 ? count - 1 : 0;
  const farEnd = lean >= 0 ? 0 : count - 1;
  const capNormal = (ring: number): Vec3 => (ring === count - 1 ? body.axis : scale(body.axis, -1));
  const capFill = (ring: number, dim: number): string => litColour(tones, brightness(capNormal(ring), light) - dim);

  let back = "";
  const farHoop = hoops[farEnd]!;
  const showHidden = pen.hidden || look !== "solid";
  if (BACK_OPACITY[look] > 0 && farHoop.r > 0) {
    back += `<path d="${ellipsePath(view, farHoop)}" fill="${capFill(farEnd, 0.15)}"${opacityAttr(BACK_OPACITY[look])}/>`;
  }

  let fills = "";
  let crisp = "";
  let hidden = "";
  // Far bands first: where a profile narrows and widens again, the nearer part covers the farther.
  const bandOrder = bands.map((_, i) => i);
  if (lean < 0) bandOrder.reverse();
  for (const index of bandOrder) {
    const band = bands[index]!;
    if (band.reach <= 0) continue;
    const lowerReach = reachAt(index, index);
    const upperReach = reachAt(index + 1, index);
    if (look === "solid" && isPointed(band)) {
      fills += fanFill(band, body, tones, lowerReach, upperReach, pen);
    } else {
      const paint = sidePaint(band, body, tones, pen);
      const rule = band.reach >= Math.PI ? ` fill-rule="evenodd"` : "";
      // An opaque side is stroked in its own paint, so no hairline of background shows between one band and the next.
      const seam = look === "solid" ? ` stroke="${paint}" stroke-width="0.6"` : "";
      fills += `<path d="${sidePath(view, band, lowerReach, upperReach)}"${rule} fill="${paint}"${fillOpacity}${seam}/>`;
    }
    if (band.reach < Math.PI) {
      for (const side of [-1, 1]) {
        const a = hoopPoint(view, band.lower, side * lowerReach);
        const b = hoopPoint(view, band.upper, side * upperReach);
        crisp += `M${n1(a.x)} ${n1(a.y)}L${n1(b.x)} ${n1(b.y)}`;
      }
    }
  }

  // Rings drawn as edges: the two ends, and every crease between.
  for (let ring = 0; ring < count; ring++) {
    const hoop = hoops[ring]!;
    if (hoop.r <= 0 || hoop.rx < 0.3) continue;
    const isEnd = ring === 0 || ring === count - 1;
    if (!isEnd && !body.rings[ring]!.rim) continue;
    if (ring === nearEnd) continue;
    const below = bands[ring - 1];
    const above = bands[ring];
    let reach = 0;
    if (below) reach = Math.max(reach, below.reach);
    if (above) reach = Math.max(reach, above.reach);
    if (reach >= Math.PI) {
      crisp += ellipsePath(view, hoop);
      continue;
    }
    if (reach > 0) crisp += arcPath(view, hoop, -reach, reach);
    if (showHidden) hidden += arcPath(view, hoop, reach, 2 * Math.PI - reach);
  }

  let front = fills;
  const nearHoop = hoops[nearEnd]!;
  if (nearHoop.r > 0 && Math.abs(lean) > 1e-6) {
    const points = [hoopPoint(view, nearHoop, 0), hoopPoint(view, nearHoop, Math.PI / 2), hoopPoint(view, nearHoop, Math.PI), hoopPoint(view, nearHoop, -Math.PI / 2)];
    const paint = facePaint(points, tones, brightness(capNormal(nearEnd), light), pen);
    front += `<path d="${ellipsePath(view, nearHoop)}" fill="${paint}"${fillOpacity} stroke="${tones.outline}" stroke-width="${EDGE}"/>`;
  }
  if (crisp !== "") front += `<path d="${crisp}" fill="none" stroke="${tones.outline}" stroke-width="${EDGE}"/>`;
  if (hidden !== "") {
    const dashed = `<path d="${hidden}" fill="none" stroke="${tones.outline}" ${HIDDEN_DASH}/>`;
    if (look === "solid") front += dashed;
    else back += dashed;
  }
  return { back: group(back), front: group(front) };
}

// ---------------------------------------------------------------------------------------------------------------
// Balls

/** A whole ball of one shell: a disc, shaded as a ball. */
function drawPlainBall(body: BallBody, tones: Tones, look: Look, key: string, pen: Pen): Layers {
  const centre = project(pen.view, body.centre);
  const r = body.layers[0]!.r * pen.view.scale;
  const id = pen.defs.shared(`ball/${key}`, (gradientId) => shadeGradient(gradientId, "sphere", tones));
  const disc = `<circle cx="${n1(centre.x)}" cy="${n1(centre.y)}" r="${n1(r)}" fill="url(#${id})"${opacityAttr(FILL_OPACITY[look])} stroke="${tones.outline}" stroke-width="${EDGE}"/>`;
  let shine = "";
  if (look === "solid" && r > 9) {
    // A small soft glint where the light strikes squarely: what makes a shaded disc read as a polished ball.
    const x = centre.x + HIGHLIGHT.x * r * 0.92;
    const y = centre.y + HIGHLIGHT.y * r * 0.92;
    shine = `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(r * 0.17)}" ry="${n1(r * 0.1)}" transform="rotate(-35 ${n1(x)} ${n1(y)})" fill="#fff" opacity="0.32"/>`;
  }
  return { back: "", front: group(disc + shine) };
}

/**
 * Points along an arc of a unit circle from direction `from` to direction `to`, a quarter turn apart; `before` and
 * `after` carry it on that much (in radians) past either end.
 */
function quarterArc(from: Vec3, to: Vec3, steps: number, before: number = 0, after: number = 0): Vec3[] {
  const points: Vec3[] = [];
  const start = -before;
  const end = Math.PI / 2 + after;
  for (let i = 0; i <= steps; i++) {
    const angle = start + ((end - start) * i) / steps;
    points.push(along(scale(from, Math.cos(angle)), to, Math.sin(angle)));
  }
  return points;
}

/** How far a quarter of a flat face reaches under the quarter beside it, so no hairline shows where they join. */
const TUCK = 0.02;


/** The edge that follows a point of a patch's outline: one of the cell's three planes (0, 1, 2), or the ball's outline. */
const LIMB = -1;
type PatchPoint = { direction: Vec3; edge: number };

/** The most of a turn between two points set along the ball's outline. */
const LIMB_PIECE = 0.07;

/** Where the arc from `a` (turned to the camera) to `b` (turned away), or the other way, passes over the outline. */
function crossing(a: Vec3, b: Vec3, toward: Vec3): Vec3 {
  const liftA = Math.abs(dot(a, toward));
  const liftB = Math.abs(dot(b, toward));
  const between = unit(along(scale(a, liftB), b, liftA));
  return unit(sub(between, scale(toward, dot(between, toward))));
}

/**
 * The part of a cell's round face that is turned to the camera, as directions from the centre round its outline.
 * The face is a triangle on the ball between the cell's three planes; where it passes over the ball's outline it is
 * closed along that outline, which it leaves and rejoins at most once.
 */
function facingPatch(signed: readonly Vec3[], toward: Vec3): PatchPoint[] {
  const samples: { direction: Vec3; edge: number; facing: boolean }[] = [];
  const steps = work().detail.arcSteps;
  for (let axis = 0; axis < 3; axis++) {
    // The arc opposite `axis` lies in the plane of the other two.
    const arc = quarterArc(signed[(axis + 1) % 3]!, signed[(axis + 2) % 3]!, steps);
    for (let i = 0; i < steps; i++) samples.push({ direction: arc[i]!, edge: axis, facing: dot(arc[i]!, toward) >= 0 });
  }
  const start = samples.findIndex((sample) => sample.facing);
  if (start < 0) return [];
  const patch: PatchPoint[] = [];
  let left: Vec3 | undefined;
  for (let k = 0; k < samples.length; k++) {
    const here = samples[(start + k) % samples.length]!;
    const next = samples[(start + k + 1) % samples.length]!;
    if (here.facing) patch.push({ direction: here.direction, edge: here.edge });
    if (here.facing && !next.facing) {
      left = crossing(here.direction, next.direction, toward);
      patch.push({ direction: left, edge: LIMB });
    } else if (!here.facing && next.facing && left !== undefined) {
      const back = crossing(next.direction, here.direction, toward);
      // Round the outline from where the face left it to where it comes back, the short way.
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(left, back))));
      const pieces = Math.ceil(angle / LIMB_PIECE);
      for (let piece = 1; piece < pieces; piece++) {
        const t = piece / pieces;
        patch.push({ direction: unit(along(scale(left, Math.sin((1 - t) * angle)), back, Math.sin(t * angle))), edge: LIMB });
      }
      patch.push({ direction: back, edge: here.edge });
      left = undefined;
    }
  }
  return patch;
}

/** The radius of the outermost shell present in `cell`, and which shell it is; `-1` when the cell is empty. */
function outerLayer(layers: readonly BallLayer[], cell: number): number {
  for (let i = 0; i < layers.length; i++) if (layers[i]!.present[cell]) return i;
  return -1;
}

function radiusIn(layers: readonly BallLayer[], cell: number): number {
  const index = outerLayer(layers, cell);
  if (index < 0) return 0;
  return layers[index]!.r;
}

/** Where a label for one shell of a cut ball can point: a spot on a cut face, and how squarely it is seen. */
export type LayerSpot = { layer: number; at: Vec3; weight: number };

export type BallDrawing = Layers & { spots: LayerSpot[] };

/**
 * A ball with cells missing, or of several shells. Its three planes split it into eight convex pieces that can be
 * painted far to near with no further sorting; each piece shows the part of its round face turned to the camera
 * and the flat faces it has where its neighbour is missing or smaller.
 */
export function drawCellBall(body: BallBody, tonesOf: (layer: number) => Tones, look: Look, pen: Pen): BallDrawing {
  const { view, light } = pen;
  const toward = view.camera.toward;
  const axes = [body.frame.ex, body.frame.ey, body.frame.ez];
  const centre = project(view, body.centre);
  const { layers } = body;
  const spots: LayerSpot[] = [];
  const fillOpacity = opacityAttr(FILL_OPACITY[look]);

  const gradientOf = (layer: number): string => {
    const tones = tonesOf(layer);
    const id = pen.defs.nextId();
    pen.defs.add(ballGradient(id, centre.x, centre.y, layers[layer]!.r * view.scale, tones));
    return `url(#${id})`;
  };
  const gradients = new Map<number, string>();
  const paintOf = (layer: number): string => {
    let paint = gradients.get(layer);
    if (paint === undefined) {
      paint = gradientOf(layer);
      gradients.set(layer, paint);
    }
    return paint;
  };

  const depthOf = (cell: number): number => {
    let depth = 0;
    for (let axis = 0; axis < 3; axis++) depth += cellSign(cell, axis) * dot(axes[axis]!, toward);
    return depth;
  };
  const order: number[] = [];
  for (let cell = 0; cell < CELLS; cell++) order.push(cell);
  order.sort((a, b) => depthOf(a) - depthOf(b));

  // The ball's own outline is a true circle wherever the shell that reaches it is there. It is laid down twice:
  // first as a band of the shell's paint just inside the edge, which closes the slivers the pieces leave where
  // they meet at the outline, and last as the firm line.
  const fullRadius = layers[0]!.r;
  const limb = limbArcs(body, view, centre, 0);
  let front = "";
  if (limb !== "" && look === "solid") front += `<path d="${limbArcs(body, view, centre, 1.4)}" fill="none" stroke="${paintOf(0)}" stroke-width="3"/>`;
  for (const cell of order) {
    const outer = outerLayer(layers, cell);
    if (outer < 0) continue;
    const radius = layers[outer]!.r;
    const signed = axes.map((axis, index) => scale(axis, cellSign(cell, index)));

    // Flat faces first: they lie on the far side of this piece's round face wherever the two overlap.
    for (let axis = 0; axis < 3; axis++) {
      const neighbour = cell ^ (1 << axis);
      const neighbourRadius = radiusIn(layers, neighbour);
      if (neighbourRadius >= radius) continue;
      const outward = scale(signed[axis]!, -1);
      const squareness = dot(outward, toward);
      if (squareness <= 1e-6) continue;
      const uAxis = (axis + 1) % 3;
      const wAxis = (axis + 2) % 3;
      const u = signed[uAxis]!;
      const w = signed[wAxis]!;
      const arc = quarterArc(u, w, work().detail.arcSteps);
      // A straight side of this quarter is an edge only where the flat face ends there: where the cell on its
      // other side has no face in this plane to carry it on (a half cut is one flat disc, not four quarters).
      const carriesOn = (across: number): boolean => {
        const beside = cell ^ (1 << across);
        return radiusIn(layers, beside) === radius && radiusIn(layers, beside ^ (1 << axis)) === neighbourRadius;
      };
      const sides: Vec3[] = [];
      if (!carriesOn(wAxis)) sides.push(u);
      if (!carriesOn(uAxis)) sides.push(w);
      const filled = quarterArc(u, w, work().detail.arcSteps, carriesOn(wAxis) ? TUCK : 0, carriesOn(uAxis) ? TUCK : 0);
      const corner = project(view, body.centre);
      for (let layer = outer; layer < layers.length; layer++) {
        const r = layers[layer]!.r;
        if (r <= neighbourRadius) break;
        const tones = tonesOf(layer);
        const rim = arc.map((direction) => project(view, along(body.centre, direction, r)));
        // The inside of something cut open is lit evenly and a little paler than its skin; a dome's flat face is
        // a face like any other.
        const level = body.dome ? brightness(outward, light) : 0.62 + 0.22 * Math.max(0, dot(outward, light));
        const fill = litColour(tones, level);
        const area = filled.map((direction) => project(view, along(body.centre, direction, r)));
        front += `<path d="${pathOf([corner, ...area], true)}" fill="${fill}"${fillOpacity}/>`;
        let edges = pathOf(rim, false);
        for (const side of sides) {
          const end = project(view, along(body.centre, side, r));
          edges += `M${n1(corner.x)} ${n1(corner.y)}L${n1(end.x)} ${n1(end.y)}`;
        }
        front += `<path d="${edges}" fill="none" stroke="${tones.outline}" stroke-width="${INNER_EDGE}"/>`;
        const inner = Math.max(layers[layer + 1]?.r ?? 0, neighbourRadius);
        for (const turn of [0.5, 0.28, 0.72]) {
          const angle = turn * (Math.PI / 2);
          const direction = along(scale(u, Math.cos(angle)), w, Math.sin(angle));
          spots.push({ layer, at: along(body.centre, direction, (r + inner) / 2), weight: squareness - Math.abs(turn - 0.5) * 0.2 });
        }
      }
    }

    // The round face: the part of it turned to the camera.
    const patch = facingPatch(signed, toward);
    if (patch.length < 3) continue;
    const corners = patch.map((entry) => project(view, along(body.centre, entry.direction, radius)));
    const paint = paintOf(outer);
    front += `<path d="${pathOf(corners, true)}" fill="${paint}"${fillOpacity} stroke="${paint}" stroke-width="0.7"/>`;
    const diagonal = unit(along(along(signed[0]!, signed[1]!, 1), signed[2]!, 1));
    if (dot(diagonal, toward) > 0.2) spots.push({ layer: outer, at: along(body.centre, diagonal, radius), weight: dot(diagonal, toward) - 0.45 });

    // Its outline: each edge where the neighbour does not carry the round face on, and, for a shell smaller
    // than the ball, its own edge against the sky (the ball's own is drawn once, as a circle, at the end).
    let stroke = "";
    let drawing = false;
    for (let i = 0; i <= patch.length; i++) {
      const here = patch[i % patch.length]!;
      const p = corners[i % patch.length]!;
      let wanted = false;
      if (i < patch.length) {
        if (here.edge === LIMB) wanted = radius !== fullRadius;
        else wanted = radiusIn(layers, cell ^ (1 << here.edge)) !== radius;
      }
      if (wanted || drawing) stroke += `${drawing ? "L" : "M"}${n1(p.x)} ${n1(p.y)}`;
      drawing = wanted;
    }
    if (stroke !== "") front += `<path d="${stroke}" fill="none" stroke="${tonesOf(outer).outline}" stroke-width="${EDGE}"/>`;
  }
  if (limb !== "") front += `<path d="${limb}" fill="none" stroke="${tonesOf(0).outline}" stroke-width="${EDGE}"/>`;
  return { back: "", front: group(front), spots };
}

const LIMB_STEPS = 120;

/**
 * The parts of a ball's outline circle where its outermost shell is present, as arcs. A direction round the
 * outline belongs to one of the ball's eight cells; the outline is there where that cell has the outer shell.
 * `inset` draws them that many pixels inside the outline.
 */
function limbArcs(body: BallBody, view: View, centre: Pt, inset: number): string {
  const { right, up } = view.camera;
  const axes = [body.frame.ex, body.frame.ey, body.frame.ez];
  const outer = body.layers[0]!;
  const r = outer.r * view.scale - inset;
  const presentAt = (angle: number): boolean => {
    const direction = along(scale(right, Math.cos(angle)), up, Math.sin(angle));
    let cell = 0;
    for (let axis = 0; axis < 3; axis++) if (dot(direction, axes[axis]!) > 0) cell |= 1 << axis;
    return outer.present[cell] === true;
  };
  const pointAt = (angle: number): string => `${n1(centre.x + r * Math.cos(angle))} ${n1(centre.y - r * Math.sin(angle))}`;
  const arc = (from: number, to: number): string => {
    // A quarter turn at a time, as every arc is written.
    const pieces = Math.max(1, Math.ceil((to - from) / (Math.PI / 2) - 1e-9));
    let d = `M${pointAt(from)}`;
    for (let i = 1; i <= pieces; i++) d += `A${n(r)} ${n(r)} 0 0 0 ${pointAt(from + ((to - from) * i) / pieces)}`;
    return d;
  };
  const step = (2 * Math.PI) / LIMB_STEPS;
  /** The angle between `inside` (present) and `outside` (absent) where the outline starts or stops. */
  const edge = (inside: number, outside: number): number => {
    let a = inside;
    let b = outside;
    for (let k = 0; k < 10; k++) {
      const middle = (a + b) / 2;
      if (presentAt(middle)) a = middle;
      else b = middle;
    }
    return a;
  };
  const states: boolean[] = [];
  for (let i = 0; i < LIMB_STEPS; i++) states.push(presentAt((i + 0.5) * step));
  if (states.every((state) => state)) return arc(0, 2 * Math.PI);
  let d = "";
  for (let i = 0; i < LIMB_STEPS; i++) {
    // A run starts where the outline appears, and is followed round to where it stops.
    if (!states[i] || states[(i + LIMB_STEPS - 1) % LIMB_STEPS]) continue;
    let end = i;
    while (states[(end + 1) % LIMB_STEPS]) end++;
    const from = edge((i + 0.5) * step, (i - 0.5) * step);
    const to = edge((end + 0.5) * step, (end + 1.5) * step);
    d += arc(from, to);
  }
  return d;
}

export function drawBall(body: BallBody, tonesOf: (layer: number) => Tones, look: Look, key: string, pen: Pen): BallDrawing {
  if (body.plain) return { ...drawPlainBall(body, tonesOf(0), look, key, pen), spots: [] };
  return drawCellBall(body, tonesOf, look, pen);
}
