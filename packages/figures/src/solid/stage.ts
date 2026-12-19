/**
 * A 3D scene as it stands part-way through its steps: each solid where the steps so far have moved, turned and
 * grown it, with whatever was placed on it or marked on it carried along, and the camera where the steps have put
 * it. The scene itself is never changed: every stage is a copy with the moved solids rebuilt.
 */
import type { Plan, Pose } from "../motion/plan.ts";
import { boundsOf, support } from "./build.ts";
import type { Body, Scene3, Solid } from "./types.ts";
import { add, along, cross, dot, type Frame, norm, scale, sub, type Vec3 } from "./vec.ts";

/** Where a solid is, from where the spec put it. */
type Shift = { move: Vec3; turn: number; grow: number };

const HOME: Shift = { move: { x: 0, y: 0, z: 0 }, turn: 0, grow: 1 };

export type Turned = { azimuth: number; elevation: number };

/** A point's way from where the spec put it to where a shift leaves it, and the same for a direction. */
type Motion = { point: (p: Vec3) => Vec3; direction: (d: Vec3) => Vec3; grow: number };

const STILL: Motion = { point: (p) => p, direction: (d) => d, grow: 1 };

function isHome(shift: Shift): boolean {
  return norm(shift.move) === 0 && shift.turn === 0 && shift.grow === 1;
}

/** `d` turned by `degrees` about the unit vector `axis` (Rodrigues' formula). */
function turnedAbout(d: Vec3, axis: Vec3, degrees: number): Vec3 {
  if (degrees === 0) return d;
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return add(add(scale(d, cos), scale(cross(axis, d), sin)), scale(axis, dot(axis, d) * (1 - cos)));
}

/**
 * The point a solid turns about and grows from: where its own axis meets its underside, so that a solid standing
 * on something stays standing on it. A ball has no underside: it grows from its middle.
 */
function footOf(solid: Solid): Vec3 {
  if (solid.body.kind === "ball" && !solid.body.dome) return solid.body.centre;
  const middle = scale(add(solid.low, solid.high), 0.5);
  const down = scale(solid.frame.ez, -1);
  return along(middle, down, support(solid.body, down) - dot(middle, down));
}

function motionOf(solid: Solid, shift: Shift): Motion {
  const foot = footOf(solid);
  const axis = solid.frame.ez;
  const direction = (d: Vec3): Vec3 => turnedAbout(d, axis, shift.turn);
  const point = (p: Vec3): Vec3 => add(add(foot, direction(scale(sub(p, foot), shift.grow))), shift.move);
  return { point, direction, grow: shift.grow };
}

/** Two motions one after the other: what a solid riding on a moved solid does when it is also moved itself. */
function after(first: Motion, second: Motion): Motion {
  return {
    point: (p) => second.point(first.point(p)),
    direction: (d) => second.direction(first.direction(d)),
    grow: first.grow * second.grow,
  };
}

function movedFrame(frame: Frame, motion: Motion): Frame {
  return { origin: motion.point(frame.origin), ex: motion.direction(frame.ex), ey: motion.direction(frame.ey), ez: motion.direction(frame.ez) };
}

function movedBody(body: Body, motion: Motion): Body {
  switch (body.kind) {
    case "poly":
      return {
        ...body,
        vertices: body.vertices.map(motion.point),
        faces: body.faces.map((face) => ({ loop: face.loop, normal: motion.direction(face.normal), centre: motion.point(face.centre) })),
      };
    case "sheet":
      return { ...body, vertices: body.vertices.map(motion.point), normal: motion.direction(body.normal) };
    case "round":
      return {
        ...body,
        axis: motion.direction(body.axis),
        rings: body.rings.map((ring) => ({ centre: motion.point(ring.centre), r: ring.r * motion.grow, rim: ring.rim })),
      };
    case "ball":
      return {
        ...body,
        centre: motion.point(body.centre),
        frame: movedFrame(body.frame, motion),
        layers: body.layers.map((layer) => ({ ...layer, r: layer.r * motion.grow })),
      };
  }
}

function movedSolid(solid: Solid, motion: Motion): Solid {
  const body = movedBody(solid.body, motion);
  const bounds = boundsOf(body);
  const moved: Solid = { ...solid, body, frame: movedFrame(solid.frame, motion), low: bounds.low, high: bounds.high };
  if (solid.seat !== undefined) moved.seat = movedFrame(solid.seat, motion);
  return moved;
}

function mixShift(a: Shift, b: Shift, t: number): Shift {
  const at = (from: number, to: number): number => from + (to - from) * t;
  return { move: { x: at(a.move.x, b.move.x), y: at(a.move.y, b.move.y), z: at(a.move.z, b.move.z) }, turn: at(a.turn, b.turn), grow: at(a.grow, b.grow) };
}

function shiftOf(pose: Pose): Shift {
  const last = pose.way[pose.way.length - 1] ?? { x: 0, y: 0 };
  return { move: { x: last.x, y: last.y, z: last.z ?? 0 }, turn: pose.rot, grow: pose.scale };
}

function indexOfKey(key: string): number {
  return Number(key.slice(1));
}

/** How a figure's steps leave its solids and its camera, for any point along them. */
export class Stage {
  private readonly scene: Scene3;
  /** After each number of steps (0: none): every moved solid's shift, what is not there, and the camera. */
  private readonly shifts: Map<number, Shift>[] = [];
  private readonly absent: Set<number>[] = [];
  private readonly cameras: Turned[] = [];
  /** Whether any step moves a solid or the camera: the picture then keeps one scale through all of them. */
  readonly moving: boolean;
  /** The radius of the ball about the scene's middle that holds it at every step. */
  readonly radius: number;

  constructor(scene: Scene3, plan: Plan) {
    this.scene = scene;
    let shifts = new Map<number, Shift>();
    const gone = new Set<number>();
    for (const key of plan.hidden) if (key.startsWith("o")) gone.add(indexOfKey(key));
    let camera: Turned = scene.camera;
    let moving = false;
    this.shifts.push(shifts);
    this.absent.push(new Set(gone));
    this.cameras.push(camera);
    for (const step of plan.steps) {
      shifts = new Map(shifts);
      for (const [key, pose] of step.pose) {
        shifts.set(indexOfKey(key), shiftOf(pose));
        moving = true;
      }
      for (const key of step.show) if (key.startsWith("o")) gone.delete(indexOfKey(key));
      for (const key of step.hide) if (key.startsWith("o")) gone.add(indexOfKey(key));
      if (step.view !== undefined) {
        camera = step.view;
        moving = true;
      }
      this.shifts.push(shifts);
      this.absent.push(new Set(gone));
      this.cameras.push(camera);
    }
    this.moving = moving;
    let radius = scene.radius;
    for (let k = 1; k < this.shifts.length; k++) {
      for (const solid of this.sceneAt(k).solids) {
        const middle = scale(add(solid.low, solid.high), 0.5);
        radius = Math.max(radius, norm(sub(middle, scene.centre)) + norm(sub(solid.high, solid.low)) / 2);
      }
    }
    this.radius = radius;
  }

  get steps(): number {
    return this.shifts.length - 1;
  }

  /** Where the camera stands once `played` steps have played. */
  cameraAfter(played: number): Turned {
    return this.cameras[Math.max(0, Math.min(this.steps, Math.round(played)))]!;
  }

  private shiftAt(index: number, at: number): Shift {
    const before = Math.max(0, Math.min(this.steps, Math.floor(at)));
    const next = Math.min(this.steps, before + 1);
    const from = this.shifts[before]!.get(index) ?? HOME;
    const to = this.shifts[next]!.get(index) ?? HOME;
    return mixShift(from, to, Math.max(0, Math.min(1, at - before)));
  }

  /** The scene once `at` steps have played; a fraction is part-way through the next. */
  sceneAt(at: number): Scene3 {
    const { scene } = this;
    const motions: (Motion | undefined)[] = scene.solids.map(() => undefined);
    const motionFor = (index: number, depth: number): Motion => {
      const known = motions[index];
      if (known !== undefined) return known;
      const solid = scene.solids[index]!;
      const shift = this.shiftAt(index, at);
      let motion = isHome(shift) ? STILL : motionOf(solid, shift);
      // What a solid rides on carries it. A chain of riders is never longer than the solids there are.
      if (solid.rides !== undefined && depth < scene.solids.length) {
        const carrier = motionFor(solid.rides, depth + 1);
        if (carrier !== STILL) motion = motion === STILL ? carrier : after(motion, carrier);
      }
      motions[index] = motion;
      return motion;
    };
    // A step still to come counts as played for what is there: a solid fading in already covers what is behind it.
    const absent = this.absent[Math.max(0, Math.min(this.steps, Math.ceil(at)))]!;
    const solids = scene.solids.map((solid, index) => {
      const motion = motionFor(index, 0);
      const moved = motion === STILL ? { ...solid } : movedSolid(solid, motion);
      if (absent.has(index)) moved.absent = true;
      return moved;
    });
    const carried = (p: Vec3, on: number | undefined): Vec3 => {
      if (on === undefined) return p;
      return (motions[on] ?? STILL).point(p);
    };
    return {
      ...scene,
      solids,
      radius: this.radius,
      arrows: scene.arrows.map((arrow) => {
        const from = carried(arrow.from, arrow.fromOn);
        // An arrow given by a direction keeps it: gravity still points down on a block that has slid.
        const to = arrow.toOn === undefined ? add(from, sub(arrow.to, arrow.from)) : carried(arrow.to, arrow.toOn);
        return { ...arrow, from, to };
      }),
      segments: scene.segments.map((segment) => ({ ...segment, from: carried(segment.from, segment.fromOn), to: carried(segment.to, segment.toOn) })),
      dots: scene.dots.map((point) => ({ ...point, at: carried(point.at, point.atOn) })),
      angles: scene.angles.map((angle) => ({ ...angle, at: carried(angle.at, angle.atOn), from: carried(angle.from, angle.fromOn), to: carried(angle.to, angle.toOn) })),
      dimensions: scene.dimensions.map((dimension) => {
        if (dimension.from === undefined || dimension.to === undefined) return dimension;
        return { ...dimension, from: carried(dimension.from, dimension.fromOn), to: carried(dimension.to, dimension.toOn) };
      }),
    };
  }
}
