import type { Pt } from "../svg.ts";
import { n } from "../svg.ts";
import type { Theme } from "../theme.ts";
import type { LinkPoint, MarkInfo, Marks } from "./marks.ts";
import type { Plan, PlanStep, PlanSwap, Pose } from "./plan.ts";

/**
 * From a plan to a timeline: for each step, what changes, when and for how long. This is where motion is designed.
 * The spec said what happens; everything about how it moves is chosen here from what was drawn: how long a line is,
 * how far a part travels, how many things arrive at once.
 *
 * The timeline is data, small enough to sit beside the SVG: numbers, keys the engine made, and captions. The runtime
 * (`runtime/mount.ts`) plays it and knows nothing else; a still of any step is the same data folded up to that step.
 *
 * An action is a flat list, its first entry saying which kind it is:
 *
 *   [OPACITY, key, start, duration, opacity]
 *   [POSE, key, start, duration, jump, originX, originY, …poses]   a pose is dx, dy, degrees, scaleX, scaleY
 *   [DRAW, key, start, duration, hiddenAt]                        a dash slid from hiddenAt to 0: a line's mask, a trail
 *   [PULSE, key, start, duration, from, to, times]                a bead or a sheen run along a line, seen only as it runs
 *   [SCENE, "scene", start, duration]                             a 3D figure's solids go to where this step leaves them
 *   [CAMERA, "camera", start, duration, azimuth, elevation]           a 3D figure is turned to be seen from there
 *
 * The last two cannot be played by sliding what is drawn: the figure is drawn again for every frame, by whoever
 * mounted it with the engine at hand. Without the engine they are skipped.
 *
 * A pose action runs from where the thing is through each pose to the last, where it stays; with `jump` it starts
 * at its first pose instead (a card rising into place ends where it already was).
 */

export const OPACITY = 0;
export const POSE = 1;
export const DRAW = 2;
export const PULSE = 3;
export const SCENE = 4;
export const CAMERA = 5;

export type Action = (string | number)[];

export interface TimelineStep {
  /** The caption. */
  c: string;
  /** How long the step's motion lasts, in milliseconds. */
  d: number;
  a: Action[];
}

export interface Timeline {
  v: 1;
  /** Colours for the controls, from the theme. */
  ink: { text: string; muted: string; line: string; face: string };
  /** What is not as drawn before the first step: keys and their opacity. */
  init: [string, number][];
  steps: TimelineStep[];
}

/** Every time below is in milliseconds, every speed in pixels a second. */
const TIME = {
  fade: 320,
  quick: 220,
  /** The longest a step's motion may last; a step that would run over is played faster as a whole. */
  step: 2500,
  /** The longest wait between two things arriving one after the other, and the time shared out among many. */
  stagger: 90,
  staggerShare: 700,
  drawSpeed: 520,
  drawMin: 280,
  drawMax: 900,
  pulseSpeed: 300,
  pulseMin: 420,
  pulseMax: 1300,
  moveBase: 420,
  movePerPixel: 2.8,
  moveMax: 1400,
  beat: 520,
  swap: 480,
  /** A 3D figure's solids moving, and its camera going round: slow enough to follow what passes behind what. */
  scene: 900,
  camera: 1100,
} as const;

/** How faint what is out of focus becomes: still readable as being there, plainly not what the step is about. */
const DIM = 0.26;
const RISE = 7;
/** How many straight pieces a leader's sweep is cut into between two poses of its part, to stay on its spot. */
const LEADER_PIECES = 4;
/** How many pieces a link's sweep is cut into across a step: a crank's half turn stays within a pixel of round. */
const LINK_PIECES = 12;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function isLine(info: MarkInfo | undefined): boolean {
  return info?.length !== undefined;
}

/** Whether a key is something laid over the figure for one step: the ring round a node, the trail along a line. */
function isOverlay(key: string): boolean {
  return key.endsWith("~r") || key.endsWith("~p");
}

/** Whether a key is one a step can leave to dim: groups hold things and stay as they are. */
function canDim(key: string): boolean {
  return !key.startsWith("g") && !key.includes("~");
}

interface PoseState {
  dx: number;
  dy: number;
  rot: number;
  scale: number;
}

const HOME: PoseState = { dx: 0, dy: 0, rot: 0, scale: 1 };

/** One part's move in one step: from where it is, through each pose, in `duration` milliseconds. */
interface Move {
  key: string;
  origin: Pt;
  from: PoseState;
  states: PoseState[];
  duration: number;
}

function mix(a: PoseState, b: PoseState, t: number): PoseState {
  const at = (from: number, to: number): number => from + (to - from) * t;
  return { dx: at(a.dx, b.dx), dy: at(a.dy, b.dy), rot: at(a.rot, b.rot), scale: at(a.scale, b.scale) };
}

/** Where `point` is when the part it lies on, whose middle is `origin`, is in `pose`. */
function posed(point: Pt, origin: Pt, pose: PoseState): Pt {
  const angle = (pose.rot * Math.PI) / 180;
  const x = (point.x - origin.x) * pose.scale;
  const y = (point.y - origin.y) * pose.scale;
  return {
    x: origin.x + x * Math.cos(angle) - y * Math.sin(angle) + pose.dx,
    y: origin.y + x * Math.sin(angle) + y * Math.cos(angle) + pose.dy,
  };
}

/** The pose that swings a leader about its label so that its far end, drawn at `leader.to`, lies on `end`. */
function leaderSwing(leader: { from: Pt; to: Pt }, end: Pt): number[] {
  const home = Math.atan2(leader.to.y - leader.from.y, leader.to.x - leader.from.x);
  const reach = Math.hypot(leader.to.x - leader.from.x, leader.to.y - leader.from.y);
  const angle = Math.atan2(end.y - leader.from.y, end.x - leader.from.x) - home;
  const stretch = reach < 1 ? 1 : Math.hypot(end.x - leader.from.x, end.y - leader.from.y) / reach;
  // The turn is kept the short way round, so a leader never swings the long way about its label.
  const degrees = (((angle * 180) / Math.PI + 540) % 360) - 180;
  return [0, 0, round(degrees), round3(stretch), round3(stretch)];
}

function flat(pose: PoseState): number[] {
  return [round(pose.dx), round(pose.dy), round(pose.rot), round3(pose.scale), round3(pose.scale)];
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

class Builder {
  private readonly marks: Marks;
  private readonly plan: Plan;
  private readonly followers = new Map<string, MarkInfo[]>();
  private readonly carried = new Map<string, MarkInfo[]>();
  private readonly links: MarkInfo[] = [];
  private readonly visible = new Set<string>();
  private dimmed = new Set<string>();
  /** The rings and trails of the step before, which go as the next begins. */
  private overlays: string[] = [];
  /** For a part drawn in several materials, the copy that shows now in place of it. */
  private readonly standIn = new Map<string, string>();
  private readonly poses = new Map<string, PoseState>();
  private actions: Action[] = [];
  private end = 0;

  constructor(marks: Marks, plan: Plan) {
    this.marks = marks;
    this.plan = plan;
    for (const info of marks.infos.values()) {
      if (info.parent !== undefined) this.push(this.followers, info.parent, info);
      if (info.carrier !== undefined) this.push(this.carried, info.carrier, info);
      if (info.link !== undefined) this.links.push(info);
    }
    for (const key of marks.order) {
      const info = marks.infos.get(key)!;
      if (info.parent === undefined && !plan.hidden.has(key) && !isOverlay(key)) this.visible.add(key);
    }
  }

  private push(map: Map<string, MarkInfo[]>, key: string, info: MarkInfo): void {
    const list = map.get(key) ?? [];
    list.push(info);
    map.set(key, list);
  }

  /** What is hidden before the first step, with everything that follows it. */
  init(): [string, number][] {
    const init: [string, number][] = [];
    for (const key of this.marks.order) {
      const info = this.marks.infos.get(key)!;
      const root = info.parent ?? key;
      if (!this.plan.hidden.has(root) && !isOverlay(key)) continue;
      const faded = info.wrapper ?? key;
      if (!init.some((entry) => entry[0] === faded)) init.push([faded, 0]);
    }
    return init;
  }

  private add(action: Action, endsAt: number): void {
    this.actions.push(action);
    this.end = Math.max(this.end, endsAt);
  }

  private fade(key: string, start: number, duration: number, opacity: number): void {
    const info = this.marks.infos.get(key);
    if (info === undefined) return;
    this.add([OPACITY, info.wrapper ?? key, start, duration, opacity], start + duration);
  }

  /** `key`, all that follows it and whatever stands in for it, to `opacity`. */
  private fadeAll(key: string, start: number, duration: number, opacity: number): void {
    this.fade(key, start, duration, opacity);
    for (const follower of this.followers.get(key) ?? []) this.fade(follower.key, start, duration, opacity);
    const standIn = this.standIn.get(key);
    if (standIn !== undefined) this.fade(standIn, start, duration, opacity);
  }

  /**
   * A part changes material. Its copies lie over it, one for each other material, and the one on top that shows is
   * what is seen; the part itself stays beneath, so its label and its place in the figure are untouched.
   */
  private swap(swap: PlanSwap, start: number): void {
    const opacity = this.dimmed.has(swap.part) ? DIM : 1;
    const shown = this.visible.has(swap.part);
    const leaving = swap.from === swap.part ? undefined : swap.from;
    const arriving = swap.to === swap.part ? undefined : swap.to;
    if (arriving === undefined) this.standIn.delete(swap.part);
    else this.standIn.set(swap.part, arriving);
    if (!shown) return;
    if (arriving !== undefined && swap.above) {
      this.fade(arriving, start, TIME.swap, opacity);
      if (leaving !== undefined) this.fade(leaving, start + TIME.swap, 0, 0);
      return;
    }
    // The new one lies beneath the old: it is simply there, and the old fades off it.
    if (arriving !== undefined) this.fade(arriving, 0, 0, opacity);
    if (leaving !== undefined) this.fade(leaving, start, TIME.swap, 0);
  }

  /** Brings one marked thing in, the way its kind arrives; returns how long that takes. */
  private reveal(info: MarkInfo, start: number): number {
    const key = info.key;
    if (info.reveal === "draw" && info.length !== undefined && info.hiddenAt !== undefined) {
      const duration = clamp((info.length / TIME.drawSpeed) * 1000, TIME.drawMin, TIME.drawMax);
      // The mask hides the line until its turn, so the line itself is simply there from the start.
      this.add([OPACITY, key, 0, 0, 1], 0);
      this.add([DRAW, `${key}~m`, start, duration, round(info.hiddenAt)], start + duration);
      return duration;
    }
    this.fade(key, start, TIME.fade, 1);
    if (info.reveal === "rise") this.add([POSE, key, start, TIME.fade, 1, 0, 0, 0, RISE, 0, 1, 1, 0, 0, 0, 1, 1], start + TIME.fade);
    if (info.reveal === "grow" && info.origin !== undefined) {
      const { x, y } = info.origin;
      this.add([POSE, key, start, TIME.fade + 160, 1, round(x), round(y), 0, 0, 0, 1, 0.02, 0, 0, 0, 1, 1], start + TIME.fade + 160);
      return TIME.fade + 160;
    }
    return TIME.fade;
  }

  /** Brings `key` in with its pieces (one after another) and then what names it; returns when the next may start. */
  private show(key: string, start: number, stagger: number): number {
    const info = this.marks.infos.get(key);
    if (info === undefined) return start;
    this.visible.add(key);
    let duration = this.reveal(info, start);
    const followers = this.followers.get(key) ?? [];
    const pieces = followers.filter((follower) => follower.when !== "after");
    const pieceStagger = Math.min(stagger, TIME.staggerShare / Math.max(1, pieces.length));
    pieces.forEach((piece, k) => {
      const at = start + k * pieceStagger;
      duration = Math.max(duration, at + this.reveal(piece, at) - start);
    });
    for (const label of followers.filter((follower) => follower.when === "after")) {
      // A label arrives as its thing settles: with it, not before it and not as an afterthought.
      this.fade(label.key, start + duration * 0.55, TIME.fade, 1);
    }
    const standIn = this.standIn.get(key);
    if (standIn !== undefined) this.fade(standIn, start, TIME.fade, 1);
    if (isLine(info)) return start + duration * 0.7;
    return start + stagger;
  }

  private poseOf(key: string): PoseState {
    return this.poses.get(key) ?? HOME;
  }

  private poseAction(key: string, start: number, duration: number, origin: Pt, states: PoseState[]): void {
    if (!this.marks.infos.has(key)) return;
    const action: Action = [POSE, key, start, duration, 0, round(origin.x), round(origin.y)];
    for (const state of states) action.push(...flat(state));
    this.add(action, start + duration);
  }

  /** A leader keeps its end on its part: about its start it turns and stretches as the part goes through `states`. */
  private leaderAction(info: MarkInfo, start: number, duration: number, origin: Pt, from: PoseState, states: PoseState[]): void {
    const leader = info.leader;
    if (leader === undefined) return;
    const middle = { x: origin.x, y: origin.y + leader.lift };
    const reach = Math.hypot(leader.to.x - leader.from.x, leader.to.y - leader.from.y);
    if (reach < 1) return;
    const action: Action = [POSE, info.key, start, duration, 0, round(leader.from.x), round(leader.from.y)];
    let before = from;
    for (const state of states) {
      for (let piece = 1; piece <= LEADER_PIECES; piece++) {
        action.push(...leaderSwing(leader, posed(leader.to, middle, mix(before, state, piece / LEADER_PIECES))));
      }
      before = state;
    }
    this.add(action, start + duration);
  }

  /** Where a step takes one part, and how long that should last; nothing when it goes nowhere. */
  private planMove(key: string, pose: Pose): Move | undefined {
    const info = this.marks.infos.get(key);
    if (info === undefined) return undefined;
    const origin = info.origin ?? { x: 0, y: 0 };
    const unit = this.marks.unit;
    const from = this.poseOf(key);
    const states = pose.way.map((point) => ({ dx: point.x * unit, dy: point.y * unit, rot: pose.rot, scale: pose.scale }));
    // The last pose is given all of the turn and the growth; on the way there they come in evenly.
    states.forEach((state, k) => {
      const share = (k + 1) / states.length;
      state.rot = from.rot + (pose.rot - from.rot) * share;
      state.scale = from.scale + (pose.scale - from.scale) * share;
    });
    let travelled = 0;
    let at = from;
    for (const state of states) {
      travelled += Math.hypot(state.dx - at.dx, state.dy - at.dy);
      at = state;
    }
    const last = states[states.length - 1]!;
    // A turn or a change of size is timed as the travel of a point a little way out from the middle.
    const reach = 40;
    const turned = (Math.abs(last.rot - from.rot) / 180) * Math.PI * reach;
    const grown = Math.abs(last.scale - from.scale) * reach * 2;
    const distance = travelled + turned + grown;
    if (distance < 0.05) return undefined;
    const duration = Math.round(clamp(TIME.moveBase + distance * TIME.movePerPixel, TIME.moveBase, TIME.moveMax));
    return { key, origin, from, states, duration };
  }

  private playMove(move: Move, start: number): void {
    const { key, origin, from, states, duration } = move;
    this.poseAction(key, start, duration, origin, states);
    for (const follower of this.carried.get(key) ?? []) {
      if (follower.leader !== undefined) this.leaderAction(follower, start, duration, origin, from, states);
      else this.poseAction(follower.key, start, duration, origin, states);
    }
    this.poses.set(key, states[states.length - 1]!);
  }

  /**
   * Parts joined by a link move in the same time, the longest any of them needs: the link is then on both ends
   * all the way, not only when they have arrived.
   */
  private agree(moves: readonly Move[]): void {
    const byKey = new Map(moves.map((move) => [move.key, move]));
    // Each pass carries a duration across one more link; a chain is no longer than the links there are.
    for (let pass = 0; pass < this.links.length; pass++) {
      for (const info of this.links) {
        const { from, to } = info.link!;
        const ends = [from.on, to.on, from.within, to.within].map((key) => (key === undefined ? undefined : byKey.get(key)));
        const longest = Math.max(0, ...ends.map((move) => move?.duration ?? 0));
        for (const move of ends) if (move !== undefined) move.duration = longest;
      }
    }
  }

  /** The pose `key` has when `part` of this step's moves has played. */
  private poseDuring(key: string, moves: ReadonlyMap<string, Move>, part: number): PoseState {
    const move = moves.get(key);
    if (move === undefined) return this.poseOf(key);
    const along = part * move.states.length;
    const piece = Math.min(move.states.length - 1, Math.floor(along));
    const before = piece === 0 ? move.from : move.states[piece - 1]!;
    return mix(before, move.states[piece]!, along - piece);
  }

  /** Where one end of a link is when `part` of this step's moves has played. */
  private endAt(end: LinkPoint, moves: ReadonlyMap<string, Move>, part: number): Pt {
    if (end.on === undefined) return end.at;
    const origin = this.marks.infos.get(end.on)?.origin ?? end.at;
    const own = posed(end.at, origin, this.poseDuring(end.on, moves, part));
    if (end.within === undefined) return own;
    // A part clipped inside another is drawn inside that one's group: it is moved by both.
    const holder = this.marks.infos.get(end.within)?.origin ?? end.at;
    return posed(own, holder, this.poseDuring(end.within, moves, part));
  }

  /**
   * Keeps a link on its two ends while either moves: its outer group is carried to the first end and turned to
   * point at the second, and its inner group is stretched to reach it. Both are cut into short pieces, each exact
   * at its ends.
   */
  private linkAction(info: MarkInfo, moves: ReadonlyMap<string, Move>, start: number): void {
    const link = info.link;
    if (link === undefined) return;
    const moving = [link.from.on, link.to.on, link.from.within, link.to.within].map((key) => (key === undefined ? undefined : moves.get(key)));
    const duration = Math.max(0, ...moving.map((move) => move?.duration ?? 0));
    if (duration === 0) return;
    const home = Math.atan2(link.to.at.y - link.from.at.y, link.to.at.x - link.from.at.x);
    const length = Math.hypot(link.to.at.x - link.from.at.x, link.to.at.y - link.from.at.y);
    if (length < 0.5) return;
    const about = [round(link.from.at.x), round(link.from.at.y)];
    const carry: Action = [POSE, info.key, start, duration, 0, ...about];
    const stretch: Action = [POSE, link.inner, start, duration, 0, ...about];
    // The leader of the rod's label keeps its end on the same spot of the rod.
    const leaders = (this.carried.get(link.inner) ?? []).filter((follower) => follower.leader !== undefined);
    const swings = leaders.map((follower): Action => [POSE, follower.key, start, duration, 0, round(follower.leader!.from.x), round(follower.leader!.from.y)]);
    let turned = this.poseOf(info.key).rot;
    for (let piece = 1; piece <= LINK_PIECES; piece++) {
      const from = this.endAt(link.from, moves, piece / LINK_PIECES);
      const to = this.endAt(link.to, moves, piece / LINK_PIECES);
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const degrees = ((angle - home) * 180) / Math.PI;
      // The turn nearest the one before: a rod never swings the long way round between two pieces.
      turned += ((((degrees - turned) % 360) + 540) % 360) - 180;
      const reach = Math.hypot(to.x - from.x, to.y - from.y) / length;
      carry.push(round(from.x - link.from.at.x), round(from.y - link.from.at.y), round(turned), 1, 1);
      stretch.push(0, 0, 0, round3(Math.max(0.02, reach)), 1);
      leaders.forEach((follower, k) => {
        const leader = follower.leader!;
        // The spot on the rod as so far along it and so far to its side, which is where it is on the moved rod.
        const spot = { x: leader.to.x - link.from.at.x, y: leader.to.y - leader.lift - link.from.at.y };
        const along = (spot.x * Math.cos(home) + spot.y * Math.sin(home)) * reach;
        const aside = -spot.x * Math.sin(home) + spot.y * Math.cos(home);
        const end = {
          x: from.x + along * Math.cos(angle) - aside * Math.sin(angle),
          y: from.y + along * Math.sin(angle) + aside * Math.cos(angle) + leader.lift,
        };
        swings[k]!.push(...leaderSwing(leader, end));
      });
    }
    this.add(carry, start + duration);
    this.add(stretch, start + duration);
    for (const swing of swings) this.add(swing, start + duration);
    this.poses.set(info.key, { dx: 0, dy: 0, rot: turned, scale: 1 });
  }

  /** Every part a step moves, and with them the links that are on any of them. */
  private moveAll(step: PlanStep, start: number): void {
    const moves: Move[] = [];
    for (const [key, pose] of step.pose) {
      const move = this.planMove(key, pose);
      if (move !== undefined) moves.push(move);
    }
    this.agree(moves);
    const byKey = new Map(moves.map((move) => [move.key, move]));
    // The links first: they are worked out from where each part is before this step moves it.
    for (const info of this.links) this.linkAction(info, byKey, start);
    for (const move of moves) this.playMove(move, start);
  }

  private run(step: PlanStep, start: number): void {
    let at = start;
    let arrived: string | undefined;
    for (const run of step.run) {
      const info = this.marks.infos.get(run.key);
      if (info === undefined) continue;
      if (info.pulse !== undefined && info.length !== undefined) {
        const [from, to] = run.reverse ? [info.pulse[1], info.pulse[0]] : info.pulse;
        const inRibbon = run.key.startsWith("f");
        const once = clamp((info.length / TIME.pulseSpeed) * 1000, TIME.pulseMin, TIME.pulseMax);
        // Along a ribbon the sheen passes twice: a flow is something that keeps going.
        const times = inRibbon ? 2 : 1;
        this.add([PULSE, `${run.key}~b`, at, Math.round(once), round(from), round(to), times], at + once * times);
        const trail = `${run.key}~p`;
        if (info.trail !== undefined && !this.overlays.includes(trail)) {
          // The trail is laid as the bead goes, from whichever end it set out.
          const hidden = run.reverse ? -info.trail : info.trail;
          this.add([OPACITY, trail, 0, 0, 1], 0);
          this.add([DRAW, `${run.key}~q`, at, Math.round(once), round(hidden)], at + once);
          this.overlays.push(trail);
        }
        // Runs follow one another like a message passed on; flows of a picture all move together.
        if (!inRibbon) at += once;
      } else if (run.key.startsWith("p")) {
        const origin = info.origin ?? { x: 0, y: 0 };
        const now = this.poseOf(run.key);
        this.poseAction(run.key, at, TIME.beat, origin, [{ ...now, scale: now.scale * 1.06 }, now]);
      }
      arrived = run.dest;
    }
    if (arrived !== undefined && this.marks.infos.has(`${arrived}~r`)) {
      this.fade(`${arrived}~r`, Math.max(0, at - 120), TIME.quick, 1);
      this.overlays.push(`${arrived}~r`);
    }
  }

  /**
   * A step of a 3D figure. Its solids move and its camera turns first, since the figure is drawn again for each
   * frame of that and nothing else can be in motion meanwhile; what the step shows (the actions from `firstShown`
   * on) comes in once they have settled, and what runs follows that.
   */
  private stage(step: PlanStep, settle: number, firstShown: number): void {
    // Whatever fades out or dims as the step begins has done so before the first new frame is drawn.
    let start = settle;
    for (const action of this.actions.slice(0, firstShown)) start = Math.max(start, (action[2] as number) + (action[3] as number));
    let length = 0;
    if (step.pose.size > 0) length = TIME.scene;
    if (step.view !== undefined) length = Math.max(length, TIME.camera);
    const wait = length === 0 ? 0 : start + length - settle;
    let end = 0;
    this.actions.forEach((action, index) => {
      const duration = action[3] as number;
      if (index >= firstShown && duration > 0) action[2] = (action[2] as number) + wait;
      end = Math.max(end, (action[2] as number) + duration);
    });
    this.end = end;
    if (step.pose.size > 0) this.add([SCENE, "scene", start, TIME.scene], start + TIME.scene);
    if (step.view !== undefined) {
      this.add([CAMERA, "camera", start, TIME.camera, round(step.view.azimuth), round(step.view.elevation)], start + TIME.camera);
    }
    this.run(step, Math.max(this.end, settle + wait));
  }

  step(step: PlanStep): TimelineStep {
    this.actions = [];
    this.end = 0;
    for (const overlay of this.overlays) this.fade(overlay, 0, TIME.quick, 0);
    this.overlays = [];

    for (const key of step.hide) {
      if (!this.visible.has(key)) continue;
      this.visible.delete(key);
      this.dimmed.delete(key);
      this.fadeAll(key, 0, TIME.quick, 0);
    }
    const arriving = new Set(step.show);
    const dims = new Set<string>();
    if (step.focus.length > 0) {
      for (const key of this.visible) {
        if (canDim(key) && !step.focus.includes(key) && !arriving.has(key)) dims.add(key);
      }
    }
    for (const key of this.dimmed) {
      if (!dims.has(key) && this.visible.has(key)) this.fadeAll(key, 0, TIME.fade, 1);
    }
    for (const key of dims) {
      if (!this.dimmed.has(key)) this.fadeAll(key, 0, TIME.fade, DIM);
    }
    this.dimmed = dims;

    const settle = this.actions.length > 0 ? 140 : 0;
    const stagger = Math.min(TIME.stagger, TIME.staggerShare / Math.max(1, step.show.length));
    let cursor = settle;
    const firstShown = this.actions.length;
    for (const key of step.show) cursor = this.show(key, cursor, stagger);
    const shown = step.show.length > 0 ? this.end : settle;

    if (this.plan.solid) {
      this.stage(step, settle, firstShown);
    } else {
      this.moveAll(step, settle);
      for (const swap of step.swap) this.swap(swap, settle);
      this.run(step, shown);
    }

    let duration = this.end;
    if (duration > TIME.step) {
      const faster = TIME.step / duration;
      for (const action of this.actions) {
        action[2] = Math.round((action[2] as number) * faster);
        action[3] = Math.round((action[3] as number) * faster);
      }
      duration = TIME.step;
    }
    for (const action of this.actions) {
      action[2] = Math.round(action[2] as number);
      action[3] = Math.round(action[3] as number);
    }
    return { c: step.caption, d: Math.round(duration), a: this.actions };
  }
}

/** The timeline of a plan, timed from what the draw noted in `marks`. */
export function buildTimeline(plan: Plan, marks: Marks, theme: Theme): Timeline {
  const builder = new Builder(marks, plan);
  const init = builder.init();
  const steps = plan.steps.map((step) => builder.step(step));
  return {
    v: 1,
    ink: { text: theme.text, muted: theme.textMuted, line: theme.groupBorder, face: theme.canvas },
    init,
    steps,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Stills

export interface KeyState {
  opacity: number;
  /** originX, originY, dx, dy, degrees, scaleX, scaleY; absent while the thing is where it was drawn. */
  pose?: number[];
}

/** How everything stands once steps `0…last` have played (`-1`: before the first). The runtime folds the same way. */
export function stateAt(timeline: Timeline, last: number): Map<string, KeyState> {
  const states = new Map<string, KeyState>();
  const of = (key: string): KeyState => {
    let state = states.get(key);
    if (state === undefined) {
      state = { opacity: 1 };
      states.set(key, state);
    }
    return state;
  };
  for (const [key, opacity] of timeline.init) of(key).opacity = opacity;
  for (let k = 0; k <= last && k < timeline.steps.length; k++) {
    for (const action of timeline.steps[k]!.a) {
      const key = String(action[1]);
      if (action[0] === OPACITY) of(key).opacity = Number(action[4]);
      if (action[0] === POSE) of(key).pose = [Number(action[5]), Number(action[6]), ...action.slice(-5).map(Number)];
    }
  }
  return states;
}

function transformOf(pose: number[]): string {
  const [ox, oy, dx, dy, rot, sx, sy] = pose as [number, number, number, number, number, number, number];
  let out = "";
  if (dx !== 0 || dy !== 0) out += `translate(${n(dx)} ${n(dy)})`;
  if (rot !== 0 || sx !== 1 || sy !== 1) {
    out += `translate(${n(ox)} ${n(oy)})`;
    if (rot !== 0) out += `rotate(${n(rot)})`;
    if (sx !== 1 || sy !== 1) out += `scale(${sx} ${sy})`;
    out += `translate(${n(-ox)} ${n(-oy)})`;
  }
  return out;
}

const MARKED = /<g data-k="([a-z0-9~]+)">/g;

/**
 * The SVG as it stands in `states`: each marked group is given its opacity and its place as plain attributes. What
 * is not there at all is not displayed, so a still does not carry the look of things to come.
 */
export function applyStates(svg: string, states: Map<string, KeyState>): string {
  return svg.replace(MARKED, (whole, key: string) => {
    const state = states.get(key);
    if (state === undefined) return whole;
    let attributes = "";
    if (state.opacity <= 0) attributes += ' display="none"';
    else if (state.opacity < 1) attributes += ` opacity="${n(state.opacity)}"`;
    const transform = state.pose === undefined ? "" : transformOf(state.pose);
    if (transform !== "") attributes += ` transform="${transform}"`;
    if (attributes === "") return whole;
    return `<g data-k="${key}"${attributes}>`;
  });
}
