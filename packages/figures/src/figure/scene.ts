/**
 * Builds the parts of one drawing in pixels and decides where each labelled part is pointed at. The spec never says
 * where a label goes; at most it names a spot on the part. Here the engine finds a spot that is on the part, not
 * hidden under a later one, clear of edges, and toward the side its label will sit on.
 */
import {
  boundsOf,
  boxContains,
  decimate,
  distance,
  distanceToEdge,
  flatten,
  pointInPolygon,
  resample,
  seededRandom,
  smoothOpen,
  unionBox,
} from "./geometry.ts";
import type { Box, Pt } from "../svg.ts";
import { buildFlow } from "./flows.ts";
import { buildGeometry, placePoint } from "./shapes.ts";
import type { Geometry, Instance, Placement } from "./shapes.ts";
import type { Part, Repeat, Scene } from "./types.ts";

export type BuiltPart = {
  part: Part;
  geometry: Geometry;
  /** The copies of a repeated part; its geometry is then drawn around the origin. */
  instances?: Instance[];
  /** Where the part is filled, with few enough points for hit tests to stay cheap. */
  filled: Pt[][];
  /** The box of each filled polygon, so a far one is skipped without walking its edges. */
  filledBoxes: Box[];
  holes: Pt[][];
  box: Box;
};

const HIT_POINTS = 48;
const GRID = 9;
/** Beyond this many pixels from any edge, a spot is as clear as it needs to be. */
const CLEAR_ENOUGH = 14;
const SCATTER_TRIES = 16;

function simplified(polygons: readonly Pt[][]): Pt[][] {
  return polygons.map((polygon) => decimate(polygon, HIT_POINTS));
}

function contains(built: BuiltPart, p: Pt): boolean {
  if (!boxContains(built.box, p)) return false;
  if (built.holes.some((hole) => pointInPolygon(p, hole))) return false;
  return built.filled.some((polygon, i) => boxContains(built.filledBoxes[i]!, p) && pointInPolygon(p, polygon));
}

/** The distance from a point to a part's nearest edge, or `limit` if none is nearer than that. */
function clearanceWithin(built: BuiltPart, p: Pt, limit: number): number {
  let nearest = limit;
  built.filled.forEach((polygon, i) => {
    if (nearBox(built.filledBoxes[i]!, p, nearest)) nearest = Math.min(nearest, distanceToEdge(p, polygon));
  });
  for (const hole of built.holes) nearest = Math.min(nearest, distanceToEdge(p, hole));
  return nearest;
}

function clearance(built: BuiltPart, p: Pt): number {
  let nearest = Infinity;
  for (const polygon of built.filled) nearest = Math.min(nearest, distanceToEdge(p, polygon));
  for (const hole of built.holes) nearest = Math.min(nearest, distanceToEdge(p, hole));
  return nearest;
}

function nearBox(box: Box, p: Pt, margin: number): boolean {
  return p.x > box.x - margin && p.x < box.x + box.w + margin && p.y > box.y - margin && p.y < box.y + box.h + margin;
}

function instancesAlong(repeat: Extract<Repeat, { mode: "along" }>, placement: Placement): Instance[] {
  const path = repeat.path.map((p) => ({ x: placement.dx + p.x * placement.scale, y: placement.dy + p.y * placement.scale }));
  const line = flatten(smoothOpen(path));
  return resample(line, repeat.count).map((point) => ({ at: point.at, angle: repeat.turn ? point.angle : 0, size: 1 }));
}

/**
 * Scatters copies inside a part: each new copy takes the roomiest of a few random spots, so they spread out evenly
 * without a grid showing, and stay off each other, the region's edge and the parts already sitting inside it.
 */
function instancesInside(
  repeat: Extract<Repeat, { mode: "inside" }>,
  target: BuiltPart,
  obstacles: readonly BuiltPart[],
  radius: number,
): Instance[] {
  const random = seededRandom(repeat.seed);
  const instances: Instance[] = [];
  for (let k = 0; k < repeat.count; k++) {
    let best: Pt | undefined;
    let bestRoom = -Infinity;
    for (let attempt = 0; attempt < SCATTER_TRIES; attempt++) {
      const candidate = { x: target.box.x + random() * target.box.w, y: target.box.y + random() * target.box.h };
      if (!contains(target, candidate)) continue;
      if (obstacles.some((obstacle) => contains(obstacle, candidate))) continue;
      let room = clearance(target, candidate) - radius;
      for (const obstacle of obstacles) {
        // Only an obstacle near enough to matter is measured; the rest can't be what limits the room here.
        if (nearBox(obstacle.box, candidate, radius * 3)) room = Math.min(room, clearanceWithin(obstacle, candidate, radius * 3) - radius);
      }
      for (const placed of instances) room = Math.min(room, distance(placed.at, candidate) / 2 - radius);
      if (room > bestRoom) {
        bestRoom = room;
        best = candidate;
      }
    }
    // A copy that would sit on another, or hang over the edge, is left out: the count is the most there may be.
    if (!best || bestRoom < -radius * 0.15) continue;
    const angle = repeat.turn ? random() * Math.PI * 2 : 0;
    instances.push({ at: best, angle, size: 0.88 + random() * 0.24 });
  }
  return instances;
}

function builtRepeat(part: Part, shapeAtOrigin: Geometry, instances: Instance[]): BuiltPart {
  const filled: Pt[][] = [];
  const outline = simplified(shapeAtOrigin.polygons)[0] ?? [];
  for (const instance of instances) filled.push(decimate(outline, 20).map((p) => placePoint(p, instance)));
  const geometry = { ...shapeAtOrigin, hints: instances.map((instance) => instance.at) };
  return { part, geometry, instances, filled, filledBoxes: filled.map(boundsOf), holes: [], box: boundsOf(filled.flat()) };
}

/** Every part of a scene as it will be drawn, in the scene's order. */
export function buildParts(scene: Scene, placement: Placement, scatter: boolean = true): BuiltPart[] {
  const built: (BuiltPart | undefined)[] = scene.parts.map((part) => {
    if (part.repeat) return undefined;
    const geometry = buildGeometry(part.shape, placement);
    const filled = simplified(geometry.polygons);
    return { part, geometry, filled, filledBoxes: filled.map(boundsOf), holes: simplified(geometry.holes), box: geometry.box };
  });

  // Repeats come second: a scattered one needs the part it sits in, and the parts it must keep off, to exist.
  scene.parts.forEach((part, index) => {
    const repeat = part.repeat;
    if (!repeat) return;
    const atOrigin = buildGeometry(part.shape, { scale: placement.scale, dx: 0, dy: 0 });
    let instances: Instance[] = [];
    if (repeat.mode === "along") {
      instances = instancesAlong(repeat, placement);
    } else {
      const target = built[repeat.target];
      if (target && scatter) {
        const obstacles: BuiltPart[] = [];
        built.forEach((other, otherIndex) => {
          if (other && otherIndex !== repeat.target && other.part.inside === repeat.target) obstacles.push(other);
        });
        // A copy's size for spacing: between its half length and half width, so long thin copies can sit side by side.
        const radius = (atOrigin.box.w + atOrigin.box.h) / 4;
        instances = instancesInside(repeat, target, obstacles, radius);
      }
    }
    built[index] = builtRepeat(part, atOrigin, instances);
  });
  return built.map((entry) => entry!);
}

/** Whether a spot on a part can be seen: inside whatever the part is clipped to, and under no later part. */
function visible(built: readonly BuiltPart[], index: number, p: Pt): boolean {
  let ancestor = built[index]!.part.inside;
  while (ancestor !== undefined) {
    if (!contains(built[ancestor]!, p)) return false;
    ancestor = built[ancestor]!.part.inside;
  }
  for (let later = index + 1; later < built.length; later++) {
    // A copy of the part in another material stands in for it; it does not cover it.
    if (built[later]!.part.variantOf === built[index]!.part) continue;
    if (contains(built[later]!, p)) return false;
  }
  return true;
}

function roomAround(built: readonly BuiltPart[], index: number, p: Pt): number {
  let room = Math.min(clearance(built[index]!, p), CLEAR_ENOUGH);
  for (let later = index + 1; later < built.length && room > 0; later++) {
    const other = built[later]!;
    if (other.part.variantOf === built[index]!.part) continue;
    if (nearBox(other.box, p, room)) room = clearanceWithin(other, p, room);
  }
  return room;
}

const EDGE_STEPS = 28;
const EDGE_INSETS = [2.5, 5, 9];

function signedArea(polygon: readonly Pt[]): number {
  let twice = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    twice += (polygon[j]!.x + polygon[i]!.x) * (polygon[j]!.y - polygon[i]!.y);
  }
  return twice / 2;
}

/**
 * Spots just inside a part's outline. When most of a part is hidden under others (a wall around a cell, a coat
 * around an eye) the grid can miss the thin strip still showing; walking the edge finds it.
 */
function edgeCandidates(part: BuiltPart): Pt[] {
  const candidates: Pt[] = [];
  for (const polygon of part.filled.slice(0, 3)) {
    const closed = [...polygon, polygon[0]!];
    const inward = signedArea(polygon) > 0 ? -1 : 1;
    for (const point of resample(closed, EDGE_STEPS)) {
      const nx = -Math.sin(point.angle) * inward;
      const ny = Math.cos(point.angle) * inward;
      for (const inset of EDGE_INSETS) {
        const candidate = { x: point.at.x + nx * inset, y: point.at.y + ny * inset };
        if (contains(part, candidate)) candidates.push(candidate);
      }
    }
  }
  return candidates;
}

function gridCandidates(part: BuiltPart): Pt[] {
  const candidates: Pt[] = [];
  for (let row = 0; row < GRID; row++) {
    for (let column = 0; column < GRID; column++) {
      const p = { x: part.box.x + ((column + 0.5) / GRID) * part.box.w, y: part.box.y + ((row + 0.5) / GRID) * part.box.h };
      if (contains(part, p)) candidates.push(p);
    }
  }
  return candidates;
}

/** Where a leader ends, and whether nothing of the part shows there: it is under a later part or an arrow. */
export type Anchor = { at: Pt; hidden: boolean };

/**
 * The spot on a part its leader ends at. `side` is -1 when the label sits to the left, 1 to the right: among spots
 * that are clear enough, the one nearer the label wins, which keeps leaders short and off the rest of the figure.
 */
export function chooseAnchor(
  built: readonly BuiltPart[],
  index: number,
  side: number,
  frame: Box,
  placement: Placement,
  arrows: readonly Pt[][],
  taken: readonly Pt[],
): Anchor {
  const part = built[index]!;
  if (part.part.anchor) {
    const at = { x: placement.dx + part.part.anchor.x * placement.scale, y: placement.dy + part.part.anchor.y * placement.scale };
    return { at, hidden: false };
  }
  const hints = part.geometry.hints;
  let candidates = hints;
  if (!part.instances) candidates = [...hints, ...gridCandidates(part)];
  if (!part.instances && !part.geometry.linear) candidates = [...candidates, ...edgeCandidates(part)];
  const centreX = part.box.x + part.box.w / 2;
  let best: Pt | undefined;
  let bestSeen = false;
  let bestScore = -Infinity;
  candidates.forEach((candidate, order) => {
    if (!boxContains(frame, candidate)) return;
    const underArrow = arrows.some((arrow) => pointInPolygon(candidate, arrow));
    const seen = !underArrow && visible(built, index, candidate);
    let room = clearance(part, candidate) - 1000;
    if (seen) {
      room = roomAround(built, index, candidate);
      for (const arrow of arrows) room = Math.min(room, distanceToEdge(candidate, arrow));
    }
    const towardLabel = ((candidate.x - centreX) / Math.max(1, part.box.w)) * side * 8;
    // A shape's own hints are where an illustrator would point; they win unless clearly more cramped.
    const hinted = order < hints.length ? 2 : 0;
    // Two leaders ending on nearly the same spot can't be told apart.
    const crowded = taken.some((other) => distance(other, candidate) < CLEAR_ENOUGH) ? 7 : 0;
    const score = Math.min(room, CLEAR_ENOUGH) + towardLabel + hinted - crowded;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
      bestSeen = seen;
    }
  });
  if (!best) return { at: { x: centreX, y: part.box.y + part.box.h / 2 }, hidden: true };
  return { at: best, hidden: !bestSeen };
}

/**
 * The box that holds everything a scene draws, in the figure's own units. The drawing is framed to this, so a spec
 * need not know how far a tree's branches reach or leave room around what it draws.
 */
/** Where a step leaves a body: an offset in the figure's units, a turn in degrees and a size, about its middle. */
export type BodyPose = { dx: number; dy: number; rot: number; scale: number };

/** The box that holds a body's points in every pose a step puts it in. */
function posedBox(points: readonly Pt[], pivot: Pt, poses: readonly BodyPose[]): Box | undefined {
  if (points.length === 0) return undefined;
  const turns = poses.some((pose) => pose.rot !== 0);
  let reach = 0;
  for (const point of points) reach = Math.max(reach, Math.hypot(point.x - pivot.x, point.y - pivot.y));
  const corners: Pt[] = [];
  for (const pose of poses) {
    if (turns) {
      // On the way from one turn to the next it sweeps a circle about its middle: the box of that circle will do.
      const r = reach * Math.max(1, pose.scale);
      corners.push({ x: pivot.x + pose.dx - r, y: pivot.y + pose.dy - r }, { x: pivot.x + pose.dx + r, y: pivot.y + pose.dy + r });
      continue;
    }
    for (const point of points) {
      corners.push({ x: pivot.x + pose.dx + (point.x - pivot.x) * pose.scale, y: pivot.y + pose.dy + (point.y - pivot.y) * pose.scale });
    }
  }
  return boundsOf(corners);
}

/**
 * The box that holds everything drawn in a scene. `poses` are the places steps move bodies to, by the index of the
 * body's first part: a part that swings out of the drawing as it stands is framed in too.
 */
export function sceneExtent(scene: Scene, eachPart?: (index: number, box: Box) => void, poses?: ReadonlyMap<number, readonly BodyPose[]>): Box | undefined {
  let extent: Box | undefined;
  const include = (box: Box): void => {
    extent = extent ? unionBox(extent, box) : box;
  };
  // Copies scattered inside a part lie within it, so they add nothing to the extent and are not placed here.
  const built = buildParts(scene, { scale: 1, dx: 0, dy: 0 }, false);
  built.forEach((part, index) => {
    if (part.filled.length === 0) return;
    include(part.box);
    eachPart?.(index, part.box);
  });
  for (const [root, list] of poses ?? []) {
    const body = built[root];
    if (body === undefined) continue;
    const pivot = { x: body.box.x + body.box.w / 2, y: body.box.y + body.box.h / 2 };
    built.forEach((part, index) => {
      // What is clipped inside another part shows only there, wherever it is moved to.
      if ((part.part.fuse ?? index) !== root || part.part.inside !== undefined) return;
      const box = posedBox(part.filled.flat(), pivot, list);
      if (box !== undefined) include(box);
    });
  }
  for (const flow of scene.flows) {
    const arrow = buildFlow(flow.points, flow.width);
    if (arrow) include(boundsOf(arrow.polygon));
  }
  return extent;
}
