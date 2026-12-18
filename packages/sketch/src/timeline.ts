import { boxOf, centre, leaves, sampleSteps, stepsOf } from "./geometry.ts";
import type { Item, Motion, Pt, Scene } from "./types.ts";

/**
 * What moves when, worked out from a scene as plain keyframes: `mount.ts` hands them to the browser's Web
 * Animations, and `render.ts` draws the state a step ends in. Only transform, opacity and a stroke's dash offset
 * change, so the browser can animate them without laying the page out again.
 */

/** Where a drawn item is, relative to where the scene put it. */
export interface State {
  dx: number;
  dy: number;
  /** Rotation in degrees about (px, py), in the scene's coordinates before the move. */
  rot: number;
  px: number;
  py: number;
  /** Scale about (qx, qy), likewise. */
  s: number;
  qx: number;
  qy: number;
  opacity: number;
}

export type Frame = { offset?: number; transform?: string; opacity?: number; strokeDasharray?: string; strokeDashoffset?: number };

/** One animation: on the item, or on its strokes (drawing them in), or on its arrowheads. */
export interface Track {
  name: string;
  part: "item" | "stroke" | "head";
  frames: Frame[];
  delay: number;
  dur: number;
}

/** An item track's states while it is planned (turned into frames at the end of its step). */
interface Key {
  offset?: number;
  s: State;
}

interface ItemTrack {
  name: string;
  keys: Key[];
  delay: number;
  dur: number;
}

export interface StepPlan {
  caption: string;
  start: Map<string, State>;
  tracks: Track[];
  end: Map<string, State>;
  /** Seconds. */
  length: number;
}

const APPEAR = 0.4;
const ALONG_SAMPLES = 40;

const still = (): State => ({ dx: 0, dy: 0, rot: 0, px: 0, py: 0, s: 1, qx: 0, qy: 0, opacity: 1 });

function n(v: number): number {
  return Math.round(v * 100) / 100;
}

/** The state as a CSS transform: the same list of functions every time, so the browser blends each one. */
export function cssTransform(s: State): string {
  return (
    `translate(${n(s.dx)}px, ${n(s.dy)}px) translate(${n(s.px)}px, ${n(s.py)}px) rotate(${n(s.rot)}deg) ` +
    `translate(${n(-s.px)}px, ${n(-s.py)}px) translate(${n(s.qx)}px, ${n(s.qy)}px) scale(${n(s.s)}) translate(${n(-s.qx)}px, ${n(-s.qy)}px)`
  );
}

/** The state as an SVG transform attribute, for a still picture; empty when nothing moved. */
export function svgTransform(s: State): string {
  const parts: string[] = [];
  if (s.dx || s.dy) parts.push(`translate(${n(s.dx)} ${n(s.dy)})`);
  if (s.rot) parts.push(`rotate(${n(s.rot)} ${n(s.px)} ${n(s.py)})`);
  if (s.s !== 1) parts.push(`translate(${n(s.qx)} ${n(s.qy)}) scale(${n(s.s)}) translate(${n(-s.qx)} ${n(-s.qy)})`);
  return parts.join(" ");
}

class Planner {
  byName: Map<string, Item>;
  states = new Map<string, State>();
  tracks: Track[] = [];
  items: ItemTrack[] = [];

  scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
    this.byName = new Map(scene.items.map((it) => [it.name, it]));
  }

  leavesOf(names: string[]): Item[] {
    const out = new Set<Item>();
    for (const name of names) {
      const item = this.byName.get(name);
      if (item) for (const leaf of leaves(item, this.byName)) out.add(leaf);
    }
    return [...out];
  }

  state(name: string): State {
    let s = this.states.get(name);
    if (!s) {
      s = still();
      this.states.set(name, s);
    }
    return s;
  }

  /** Where an item's centre is now: where the scene put it, moved as its first drawn part has moved. */
  centreNow(name: string): Pt | undefined {
    const item = this.byName.get(name);
    const box = item && boxOf(item, this.byName);
    const first = this.leavesOf([name])[0];
    if (!box || !first) return undefined;
    const s = this.state(first.name);
    const c = centre(box);
    return [c[0] + s.dx, c[1] + s.dy];
  }

  centreThen(name: string): Pt | undefined {
    const item = this.byName.get(name);
    const box = item && boxOf(item, this.byName);
    return box && centre(box);
  }

  /** Changes each target's state, with one track from the old state to the new. */
  change(names: string[], delay: number, dur: number, edit: (s: State, leaf: Item) => void): void {
    for (const leaf of this.leavesOf(names)) {
      const s = this.state(leaf.name);
      const before = { ...s };
      edit(s, leaf);
      this.items.push({ name: leaf.name, keys: [{ s: before }, { s: { ...s } }], delay, dur });
    }
  }

  /** Sets where items turn or grow about, before the track that turns or grows them starts. */
  setPivots(names: string[], edit: (s: State) => void): void {
    for (const leaf of this.leavesOf(names)) edit(this.state(leaf.name));
  }

  draw(names: string[], delay: number, dur: number): void {
    for (const leaf of this.leavesOf(names)) {
      const s = this.state(leaf.name);
      const fadeOnly = leaf.shape.kind === "text" || !!leaf.style.dash || leaf.shape.kind === "dot";
      const show = fadeOnly ? dur : Math.min(0.15, dur);
      this.items.push({ name: leaf.name, keys: [{ s: { ...s } }, { s: { ...s, opacity: 1 } }], delay, dur: show });
      s.opacity = 1;
      if (fadeOnly) continue;
      this.tracks.push({ name: leaf.name, part: "stroke", frames: [{ strokeDasharray: "1", strokeDashoffset: 1 }, { strokeDasharray: "1", strokeDashoffset: 0 }], delay, dur });
      this.tracks.push({ name: leaf.name, part: "head", frames: [{ opacity: 0 }, { opacity: 1 }], delay: delay + dur * 0.85, dur: dur * 0.15 });
    }
  }

  move(m: Extract<Motion, { verb: "move" }>, delay: number): void {
    const target = m.targets[0]!;
    const from = this.centreNow(target);
    const to = m.toItem ? this.centreNow(m.toItem) : m.to;
    const by: Pt | undefined = m.by ?? (from && to ? [to[0] - from[0], to[1] - from[1]] : undefined);
    if (!by) return;
    this.change(m.targets, delay, m.dur, (s) => {
      s.dx += by[0];
      s.dy += by[1];
    });
  }

  /** Points of a line, curve or path, or of the outline of a circle, ellipse or rect, where they are now. */
  pathPoints(name: string): Pt[] {
    const item = this.byName.get(name);
    if (!item) return [];
    const s = this.state(name);
    const shape = item.shape;
    let local: Pt[] = [];
    const steps = stepsOf(shape);
    if (steps) local = sampleSteps(steps);
    else if (shape.kind === "circle" || shape.kind === "ellipse") {
      const rx = shape.kind === "circle" ? shape.r : shape.rx;
      const ry = shape.kind === "circle" ? shape.r : shape.ry;
      local = Array.from({ length: ALONG_SAMPLES + 1 }, (_, k) => {
        const a = -Math.PI / 2 + (2 * Math.PI * k) / ALONG_SAMPLES;
        return [rx * Math.cos(a), ry * Math.sin(a)] as Pt;
      });
    } else if (shape.kind === "rect") {
      const [w, h] = [shape.w / 2, shape.h / 2];
      local = sampleSteps([
        { op: "M", to: [-w, -h] },
        { op: "L", to: [w, -h] },
        { op: "L", to: [w, h] },
        { op: "L", to: [-w, h] },
        { op: "Z" },
      ]);
    }
    return local.map((p) => [p[0] + item.x + s.dx, p[1] + item.y + s.dy]);
  }

  /** Every so many points, so a long path doesn't make hundreds of keyframes. */
  thin(pts: Pt[]): Pt[] {
    if (pts.length <= ALONG_SAMPLES) return pts;
    const step = (pts.length - 1) / ALONG_SAMPLES;
    return Array.from({ length: ALONG_SAMPLES + 1 }, (_, k) => pts[Math.round(k * step)]!);
  }

  along(m: Extract<Motion, { verb: "along" }>, delay: number): void {
    const pts = this.thin(this.pathPoints(m.path));
    const origin = this.centreThen(m.targets[0]!);
    if (pts.length < 2 || !origin) return;
    for (const leaf of this.leavesOf(m.targets)) {
      const s = this.state(leaf.name);
      const keys = pts.map((p): Key => ({ s: { ...s, dx: p[0] - origin[0], dy: p[1] - origin[1] } }));
      const last = pts[pts.length - 1]!;
      s.dx = last[0] - origin[0];
      s.dy = last[1] - origin[1];
      this.items.push({ name: leaf.name, keys, delay, dur: m.dur });
    }
  }

  /** The way from one item to the next: along the link between them when there is one. */
  leg(a: string, b: string): Pt[] {
    for (const it of this.scene.items) {
      if (it.shape.kind !== "link") continue;
      if (it.shape.from === a && it.shape.to === b) return sampleSteps(stepsOf(it.shape)!);
      if (it.shape.from === b && it.shape.to === a) return sampleSteps(stepsOf(it.shape)!).reverse();
    }
    const ca = this.centreNow(a);
    const cb = this.centreNow(b);
    return ca && cb ? [ca, cb] : [];
  }

  flow(m: Extract<Motion, { verb: "flow" }>, delay: number): void {
    let pts: Pt[] = [];
    const single = m.chain.length === 1 ? this.byName.get(m.chain[0]!) : undefined;
    if (single?.shape.kind === "link") pts = sampleSteps(stepsOf(single.shape)!);
    else for (let k = 0; k + 1 < m.chain.length; k++) pts.push(...this.leg(m.chain[k]!, m.chain[k + 1]!));
    pts = this.thin(pts);
    if (pts.length < 2) return;
    const s = this.state(m.dot);
    const keys = pts.map((p): Key => ({ s: { ...s, dx: p[0], dy: p[1], opacity: 1 } }));
    keys.push({ s: { ...keys[keys.length - 1]!.s, opacity: 0 } });
    s.opacity = 0;
    this.items.push({ name: m.dot, keys, delay, dur: m.dur });
  }

  pulse(names: string[], delay: number, dur: number): void {
    for (const leaf of this.leavesOf(names)) {
      const s = this.state(leaf.name);
      // About the item's centre, unless it was scaled before: then about the same point, so it doesn't jump.
      const c = s.s !== 1 ? ([s.qx, s.qy] as Pt) : (this.centreThen(names[0]!) ?? [0, 0]);
      const rest = { ...s, qx: c[0], qy: c[1] };
      const big = { ...rest, s: s.s * 1.15 };
      this.items.push({ name: leaf.name, keys: [{ s: rest }, { s: big }, { s: rest }], delay, dur });
    }
  }

  highlight(names: string[], delay: number, dur: number): void {
    const lit = new Set(this.leavesOf(names));
    for (const item of this.scene.items) {
      if (lit.has(item) || item.shape.kind === "group" || item.hidden) continue;
      const s = this.state(item.name);
      if (!s.opacity) continue;
      const dim = { ...s, opacity: 0.25 };
      this.items.push({ name: item.name, keys: [{ s: { ...s } }, { offset: 0.2, s: dim }, { offset: 0.8, s: dim }, { s: { ...s } }], delay, dur });
    }
    this.pulse(names, delay, Math.min(dur, 0.6));
  }

  motion(m: Motion, delay: number): void {
    switch (m.verb) {
      case "draw":
        return this.draw(m.targets, delay, m.dur);
      case "fadein":
      case "fadeout":
        return this.change(m.targets, delay, m.dur, (s) => {
          s.opacity = m.verb === "fadein" ? 1 : 0;
        });
      case "move":
        return this.move(m, delay);
      case "along":
        return this.along(m, delay);
      case "rotate": {
        const about = m.about ?? this.centreNow(m.targets[0]!);
        if (!about) return;
        this.setPivots(m.targets, (s) => {
          // A new pivot only while the item isn't turned, so it doesn't jump.
          if (s.rot % 360 === 0) [s.px, s.py] = [about[0] - s.dx, about[1] - s.dy];
        });
        return this.change(m.targets, delay, m.dur, (s) => {
          s.rot += m.angle;
        });
      }
      case "scale": {
        const c = this.centreThen(m.targets[0]!);
        if (!c) return;
        this.setPivots(m.targets, (s) => {
          if (s.s === 1) [s.qx, s.qy] = c;
        });
        return this.change(m.targets, delay, m.dur, (s) => {
          s.s *= m.factor;
        });
      }
      case "pulse":
        return this.pulse(m.targets, delay, m.dur);
      case "highlight":
        return this.highlight(m.targets, delay, m.dur);
      case "flow":
        return this.flow(m, delay);
      case "wait":
        return;
    }
  }

  snapshot(): Map<string, State> {
    return new Map([...this.states].map(([k, s]) => [k, { ...s }]));
  }

  /** Items whose first motion is draw or fade in: hidden from the start until that motion, at its step. */
  hiddenUntilRevealed(): Set<string> {
    const seen = new Set<string>();
    const hidden = new Set<string>();
    for (const line of this.scene.motions) {
      for (const m of line.motions) {
        for (const leaf of this.leavesOf(m.targets)) {
          if (seen.has(leaf.name)) continue;
          seen.add(leaf.name);
          if (m.verb === "draw" || m.verb === "fadein") hidden.add(leaf.name);
        }
      }
    }
    return hidden;
  }

  /**
   * Motions on one line play together; when two of them move the same item, its tracks become one, the changes
   * added (a wheel rolls along a path and turns), since the browser would otherwise let the later track win.
   */
  mergeLine(from: number): void {
    const line = this.items.slice(from);
    const byName = new Map<string, ItemTrack[]>();
    for (const t of line) byName.set(t.name, [...(byName.get(t.name) ?? []), t]);
    const merged: ItemTrack[] = [];
    for (const [name, tracks] of byName) {
      if (tracks.length === 1) {
        merged.push(tracks[0]!);
        continue;
      }
      const start = Math.min(...tracks.map((t) => t.delay));
      const dur = Math.max(...tracks.map((t) => t.delay + t.dur)) - start;
      const keys = Array.from({ length: MERGED_KEYS + 1 }, (_, k): Key => {
        const time = start + (dur * k) / MERGED_KEYS;
        return { s: combine(tracks, time) };
      });
      merged.push({ name, keys, delay: start, dur });
    }
    this.items.splice(from, line.length, ...merged);
  }

  plan(): StepPlan[] {
    const plans: StepPlan[] = [];
    const waiting = this.hiddenUntilRevealed();
    for (const item of this.scene.items) {
      this.state(item.name).opacity = item.hidden || item.step > 0 || waiting.has(item.name) ? 0 : 1;
    }
    this.scene.steps.forEach((caption, step) => {
      this.tracks = [];
      this.items = [];
      let cursor = 0;
      const start = this.snapshot();
      if (step > 0) {
        const arriving = this.scene.items.filter((it) => it.step === step && !it.hidden && it.shape.kind !== "group" && !waiting.has(it.name));
        if (arriving.length) {
          this.change(arriving.map((it) => it.name), 0, APPEAR, (s) => {
            s.opacity = 1;
          });
          cursor = APPEAR;
        }
      }
      for (const line of this.scene.motions) {
        if (line.step !== step) continue;
        const from = this.items.length;
        for (const m of line.motions) this.motion(m, cursor);
        if (line.motions.length > 1) this.mergeLine(from);
        cursor += Math.max(...line.motions.map((m) => m.dur));
      }
      const itemTracks = this.items.map((t): Track => ({ name: t.name, part: "item", frames: t.keys.map(toFrame), delay: t.delay, dur: t.dur }));
      plans.push({ caption, start, tracks: [...itemTracks, ...this.tracks], end: this.snapshot(), length: cursor });
    });
    return plans;
  }
}

const MERGED_KEYS = 30;

function offsets(keys: Key[]): number[] {
  return keys.map((k, i) => k.offset ?? (keys.length > 1 ? i / (keys.length - 1) : 0));
}

function lerpState(a: State, b: State, u: number): State {
  const mix = (x: number, y: number) => x + (y - x) * u;
  return { dx: mix(a.dx, b.dx), dy: mix(a.dy, b.dy), rot: mix(a.rot, b.rot), px: mix(a.px, b.px), py: mix(a.py, b.py), s: mix(a.s, b.s), qx: mix(a.qx, b.qx), qy: mix(a.qy, b.qy), opacity: mix(a.opacity, b.opacity) };
}

/** A track's state at a time: its first before it starts, its last after it ends. */
function stateAt(track: ItemTrack, time: number): State {
  const u = Math.min(1, Math.max(0, (time - track.delay) / (track.dur || 1e-9)));
  const at = offsets(track.keys);
  for (let i = 1; i < track.keys.length; i++) {
    if (u <= at[i]!) {
      const span = at[i]! - at[i - 1]! || 1;
      return lerpState(track.keys[i - 1]!.s, track.keys[i]!.s, (u - at[i - 1]!) / span);
    }
  }
  return track.keys[track.keys.length - 1]!.s;
}

/**
 * Tracks of one item at one moment, as one state: the first track's state, plus what each other track has changed
 * since its own start. Each track began from the state the one before it left, so its start holds theirs.
 */
function combine(tracks: ItemTrack[], time: number): State {
  const [first, ...rest] = tracks;
  const out = { ...stateAt(first!, time) };
  for (const t of rest) {
    const now = stateAt(t, time);
    const was = t.keys[0]!.s;
    out.dx += now.dx - was.dx;
    out.dy += now.dy - was.dy;
    out.rot += now.rot - was.rot;
    out.s *= now.s / (was.s || 1);
    out.opacity = Math.min(1, Math.max(0, out.opacity + now.opacity - was.opacity));
    if (now.rot !== was.rot) [out.px, out.py] = [now.px, now.py];
    if (now.s !== was.s) [out.qx, out.qy] = [now.qx, now.qy];
  }
  return out;
}

function toFrame(k: Key): Frame {
  return k.offset === undefined ? { transform: cssTransform(k.s), opacity: k.s.opacity } : { offset: k.offset, transform: cssTransform(k.s), opacity: k.s.opacity };
}


/** Each step's start, motions and end. */
export function plan(scene: Scene): StepPlan[] {
  return new Planner(scene).plan();
}
