/**
 * Whether a point in space is hidden by a solid: whether the straight line from it to the camera passes through
 * one. It is what lets a line drawn through a scene be dashed where it runs inside or behind a solid, as a
 * textbook draws the diagonal of a box.
 */
import { CELLS } from "./build.ts";
import type { BallBody, PolyBody, RoundBody, Solid } from "./types.ts";
import { add, along, dot, mix3, norm, scale, sub, unit, type Vec3 } from "./vec.ts";
import { work } from "./work.ts";

/** How far along the line a hit must be to count: a point on a surface is not hidden by that surface. */
const SKIN = 1e-4;

function insideLoop(body: PolyBody, loop: readonly number[], normal: Vec3, hit: Vec3): boolean {
  // Flattened onto the pair of world axes the face is broadest in, then the usual crossing count.
  const ax = Math.abs(normal.x);
  const ay = Math.abs(normal.y);
  const az = Math.abs(normal.z);
  const flat = (p: Vec3): [number, number] => {
    if (ax >= ay && ax >= az) return [p.y, p.z];
    if (ay >= az) return [p.x, p.z];
    return [p.x, p.y];
  };
  const [x, y] = flat(hit);
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = flat(body.vertices[loop[i]!]!);
    const [xj, yj] = flat(body.vertices[loop[j]!]!);
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polyHides(body: PolyBody, p: Vec3, toward: Vec3, skin: number): boolean {
  for (const face of body.faces) {
    const slope = dot(face.normal, toward);
    if (Math.abs(slope) < 1e-9) continue;
    const s = dot(face.normal, sub(face.centre, p)) / slope;
    if (s <= skin) continue;
    if (insideLoop(body, face.loop, face.normal, along(p, toward, s))) return true;
  }
  return false;
}

function roundHides(body: RoundBody, p: Vec3, toward: Vec3, skin: number): boolean {
  const axis = body.axis;
  const lean = dot(toward, axis);
  const acrossStep = sub(toward, { x: axis.x * lean, y: axis.y * lean, z: axis.z * lean });
  for (let i = 0; i + 1 < body.rings.length; i++) {
    const lower = body.rings[i]!;
    const upper = body.rings[i + 1]!;
    const offset = sub(p, lower.centre);
    const height = dot(sub(upper.centre, lower.centre), axis);
    const z0 = dot(offset, axis);
    const across0 = sub(offset, { x: axis.x * z0, y: axis.y * z0, z: axis.z * z0 });
    const radiusAt = (s: number): number => Math.hypot(across0.x + s * acrossStep.x, across0.y + s * acrossStep.y, across0.z + s * acrossStep.z);
    // The two flat ends of this stretch, where it has them.
    if (Math.abs(lean) > 1e-9) {
      for (const [level, r, isEnd] of [[0, lower.r, i === 0], [height, upper.r, i + 2 === body.rings.length]] as const) {
        if (!isEnd) continue;
        const s = (level - z0) / lean;
        if (s > skin && radiusAt(s) <= r) return true;
      }
    }
    if (height < 1e-9) continue;
    const taper = (lower.r - upper.r) / height;
    const r0 = lower.r - taper * z0;
    const a = dot(acrossStep, acrossStep) - taper * taper * lean * lean;
    const b = 2 * (dot(across0, acrossStep) + taper * r0 * lean);
    const c = dot(across0, across0) - r0 * r0;
    const roots: number[] = [];
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) roots.push(-c / b);
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const root = Math.sqrt(disc);
        roots.push((-b - root) / (2 * a), (-b + root) / (2 * a));
      }
    }
    for (const s of roots) {
      if (s <= skin) continue;
      const z = z0 + s * lean;
      if (z >= 0 && z <= height && lower.r - taper * z >= 0) return true;
    }
  }
  return false;
}

function ballHides(body: BallBody, p: Vec3, toward: Vec3, skin: number): boolean {
  const outer = body.layers[0]!.r;
  const offset = sub(p, body.centre);
  const half = dot(offset, toward);
  const disc = half * half - (dot(offset, offset) - outer * outer);
  if (disc <= 0) return false;
  const root = Math.sqrt(disc);
  const enter = Math.max(skin, -half - root);
  const leave = -half + root;
  if (leave <= enter) return false;
  if (body.plain) return true;
  // In the ball's own directions the line crosses each of its three planes at most once: between crossings it
  // stays in one cell, and is hidden there if it comes within that cell's outermost shell.
  const axes = [body.frame.ex, body.frame.ey, body.frame.ez];
  const start = axes.map((axis) => dot(offset, axis));
  const step = axes.map((axis) => dot(toward, axis));
  const cuts = [enter, leave];
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(step[axis]!) < 1e-12) continue;
    const s = -start[axis]! / step[axis]!;
    if (s > enter && s < leave) cuts.push(s);
  }
  cuts.sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i]!;
    const to = cuts[i + 1]!;
    if (to - from < 1e-9) continue;
    const middle = (from + to) / 2;
    let cell = 0;
    for (let axis = 0; axis < 3; axis++) if (start[axis]! + middle * step[axis]! > 0) cell |= 1 << axis;
    if (cell >= CELLS) continue;
    let reach = 0;
    for (const layer of body.layers) {
      if (layer.present[cell]) {
        reach = layer.r;
        break;
      }
    }
    if (reach <= 0) continue;
    // The nearest the line comes to the centre within this stretch.
    const nearest = Math.max(from, Math.min(to, -half));
    const point = along(offset, toward, nearest);
    if (dot(point, point) <= reach * reach) return true;
  }
  return false;
}

/** Whether `solid` stands between `p` and the camera. What is seen through hides nothing. */
export function hides(solid: Solid, p: Vec3, toward: Vec3, size: number): boolean {
  if (solid.look !== "solid" || solid.absent === true) return false;
  if (missesBall(solid, p, toward)) return false;
  // What is hidden by what is counted work: past its budget nothing more is found to be hidden.
  if (!work().mayAsk(solid)) return false;
  const skin = SKIN * size;
  switch (solid.body.kind) {
    case "poly":
      return polyHides(solid.body, p, toward, skin);
    case "round":
      return roundHides(solid.body, p, toward, skin);
    case "ball":
      return ballHides(solid.body, p, toward, skin);
    case "sheet":
      return false;
  }
}

/**
 * Whether the line of sight through `p` passes clear of the ball round a solid's box: then the solid cannot hide
 * the point, and its surfaces need not be looked at. Most solids of a scene are nowhere near most lines of sight.
 */
function missesBall(solid: Solid, p: Vec3, toward: Vec3): boolean {
  const centre = { x: (solid.low.x + solid.high.x) / 2, y: (solid.low.y + solid.high.y) / 2, z: (solid.low.z + solid.high.z) / 2 };
  const radius = norm(sub(solid.high, solid.low)) / 2;
  const to = sub(centre, p);
  const alongSight = dot(to, toward);
  const apart = dot(to, to) - alongSight * alongSight;
  return apart > radius * radius * 1.0001;
}

export function hiddenAt(solids: readonly Solid[], p: Vec3, toward: Vec3, size: number): boolean {
  for (const solid of solids) if (hides(solid, p, toward, size)) return true;
  return false;
}

/** A stretch of a line, by how far along it (0 to 1), that is all seen or all hidden. */
export type Run = { from: number; to: number; hidden: boolean };

const SAMPLES = 24;

/** The line from `a` to `b` cut into the stretches that are seen and the stretches that are hidden. */
export function runsOf(solids: readonly Solid[], a: Vec3, b: Vec3, toward: Vec3, size: number): Run[] {
  const hiddenAtT = (t: number): boolean => hiddenAt(solids, along(a, sub(b, a), t), toward, size);
  const runs: Run[] = [];
  let start = 0;
  let state = hiddenAtT(0.5 / SAMPLES);
  for (let i = 1; i < SAMPLES; i++) {
    const t = (i + 0.5) / SAMPLES;
    const here = hiddenAtT(t);
    if (here === state) continue;
    // The change lies between the last sample and this one: halve the gap a few times to find it.
    let low = (i - 0.5) / SAMPLES;
    let high = t;
    for (let k = 0; k < 6; k++) {
      const middle = (low + high) / 2;
      if (hiddenAtT(middle) === state) low = middle;
      else high = middle;
    }
    const change = (low + high) / 2;
    runs.push({ from: start, to: change, hidden: state });
    start = change;
    state = here;
  }
  runs.push({ from: start, to: 1, hidden: state });
  return runs;
}

/** Points on the side of a solid that faces the camera, spread over it: enough to tell how much of it shows. */
function nearPoints(solid: Solid, camera: { toward: Vec3; right: Vec3; up: Vec3 }): Vec3[] {
  const body = solid.body;
  const points: Vec3[] = [];
  switch (body.kind) {
    case "ball": {
      const r = body.layers[0]!.r;
      points.push(along(body.centre, camera.toward, r));
      for (const tilt of [40, 68]) {
        const lean = (tilt * Math.PI) / 180;
        for (let k = 0; k < 6; k++) {
          const round = (k * Math.PI) / 3 + lean;
          const aside = add(scale(camera.right, Math.cos(round)), scale(camera.up, Math.sin(round)));
          points.push(along(along(body.centre, camera.toward, r * Math.cos(lean)), aside, r * Math.sin(lean)));
        }
      }
      return points;
    }
    case "poly": {
      for (const face of body.faces) {
        if (dot(face.normal, camera.toward) <= 0.05) continue;
        points.push(face.centre);
        for (const vertex of face.loop) points.push(mix3(face.centre, body.vertices[vertex]!, 0.6));
      }
      return points;
    }
    case "round": {
      const first = body.rings[0]!;
      const last = body.rings[body.rings.length - 1]!;
      const across = sub(camera.toward, scale(body.axis, dot(camera.toward, body.axis)));
      const near = norm(across) < 1e-6 ? camera.up : unit(across);
      for (const part of [0.15, 0.5, 0.85]) points.push(along(mix3(first.centre, last.centre, part), near, first.r + (last.r - first.r) * part));
      return points;
    }
    case "sheet":
      return points;
  }
}

/** The part of a solid's near side, from 0 to 1, that other solids stand in front of. */
export function hiddenShare(solids: readonly Solid[], index: number, camera: { toward: Vec3; right: Vec3; up: Vec3 }, size: number): number {
  const points = nearPoints(solids[index]!, camera);
  if (points.length === 0) return 0;
  let hidden = 0;
  for (const point of points) {
    // Lifted off its own surface a little, so that what it rests against does not count as in front of it.
    const lifted = along(point, camera.toward, size * 1e-3);
    if (solids.some((other, at) => at !== index && hides(other, lifted, camera.toward, size))) hidden++;
  }
  return hidden / points.length;
}
