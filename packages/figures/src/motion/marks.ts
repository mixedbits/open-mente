import type { Box, Pt } from "../svg.ts";
import { n } from "../svg.ts";
import type { Theme } from "../theme.ts";
import type { Plan } from "./plan.ts";

/**
 * Marking what a step can name. While a figure with steps is drawn, each thing a step may show, dim, run along or
 * move is wrapped in a group carrying a key the engine made (`data-k="e3"`), and what the timeline needs to know of
 * it is noted here: how long a line is, where a part's middle is, which label belongs to which part.
 *
 * The collector is a module-level variable set for the length of one synchronous draw. That keeps the renderers'
 * signatures as they were: a renderer asks `mark(key, svg)` and gets its markup back unchanged when nothing is being
 * collected, which is every figure without steps.
 *
 * A key is only ever letters, digits and `~`, made here or by a renderer from an index; no text of the spec's is in one.
 */

export type Reveal = "fade" | "rise" | "draw" | "grow";

export interface MarkInfo {
  key: string;
  reveal: Reveal;
  /** The key whose coming and going this one follows: a label follows its part, a bar its series. */
  parent?: string;
  /** A follower that is a piece of its parent appears with it, in turn; one that names it appears after it. */
  when?: "with" | "after";
  /** For a line: its length, and the dash offset at which its mask hides all of it. */
  length?: number;
  hiddenAt?: number;
  /** Where what runs along it starts and ends, as dash offsets. */
  pulse?: [number, number];
  /** The dash offset at which the trail left along it is not there at all; absent when running leaves no trail. */
  trail?: number;
  /** For a thing that grows from a baseline, the baseline; for a part that can move, its middle. In pixels. */
  origin?: Pt;
  /** The key whose pose this one takes: what is clipped inside a part moves with it. */
  carrier?: string;
  /**
   * The key of the one group around everything this key names, when it names several pieces drawn apart. It is
   * that group which fades and dims: dimmed one by one, each piece would show through the piece over it.
   */
  wrapper?: string;
  /**
   * A leader from a label to a spot on a part: it turns and stretches about `from` to keep its end on the part.
   * `lift` is how far the part's drawing sits below where its own coordinates say, which the leader's do not.
   */
  leader?: { from: Pt; to: Pt; lift: number };
  /**
   * A rod kept on two places. Each end is where it is drawn and, when it is on a part, that part's key: the rod
   * goes where that part goes. This key is the rod's outer group, which carries it and turns it about its first
   * end; `inner` is the group inside that is stretched along the rod to reach the second.
   */
  link?: { from: LinkPoint; to: LinkPoint; inner: string };
}

export interface LinkPoint {
  at: Pt;
  on?: string;
  /** When the part it is on is clipped inside another: that one's key, whose pose it takes as well. */
  within?: string;
}

export interface LineMark {
  /** The line as path data, from where it starts to where it ends. */
  d: string;
  length: number;
  /** How wide a stroke along `d` covers everything drawn for the line (its heads, a ribbon's body). */
  cover: number;
  /** A box holding everything drawn for the line. */
  box: Box;
  /** For a ribbon: its outline, which the pulse is kept inside. */
  within?: string;
  /**
   * Dashes along it are counted in hundredths of its length instead of pixels. A 3D figure is drawn again from every
   * new camera, where the same vector is a different length on the page: its timeline must not depend on that.
   */
  normal?: boolean;
}

/** The length a line's dashes are counted along: its own in pixels, or 100 when it is `normal`. */
function spanOf(line: LineMark): number {
  return line.normal === true ? 100 : line.length;
}

function unitOf(line: LineMark): string {
  return line.normal === true ? ' pathLength="100"' : "";
}

export class Marks {
  readonly infos = new Map<string, MarkInfo>();
  readonly order: string[] = [];
  /** Pixels to one of the figure's units, for an illustration. */
  unit = 1;
  /**
   * Set when a figure's steps are drawn as panels, one drawing for each step: called with each panel's markup once
   * it is whole, it answers with the markup as that step leaves it, and forgets what was noted for the next.
   */
  panelDone?: (index: number, markup: string) => string;
  private counter = 0;
  readonly plan: Plan;
  readonly theme: Theme;
  readonly id: string;

  constructor(plan: Plan, theme: Theme, id: string) {
    this.plan = plan;
    this.theme = theme;
    this.id = id;
  }

  note(key: string, info: Omit<MarkInfo, "key">): void {
    if (this.infos.has(key)) return;
    this.infos.set(key, { key, ...info });
    this.order.push(key);
  }

  /** Forgets everything noted, for the same things to be drawn again somewhere else. */
  forget(): void {
    this.infos.clear();
    this.order.length = 0;
  }

  nextId(): string {
    this.counter += 1;
    return `${this.id}-m${this.counter}`;
  }
}

let active: Marks | undefined;

/** Starts collecting for one draw; `endMarks` must follow it, whatever the draw does. */
export function beginMarks(marks: Marks | undefined): void {
  active = marks;
}

export function endMarks(): void {
  active = undefined;
}

export function marking(): Marks | undefined {
  return active;
}

function wrapped(key: string, svg: string): string {
  return `<g data-k="${key}">${svg}</g>`;
}

export interface MarkOptions {
  reveal?: Reveal;
  parent?: string;
  when?: "with" | "after";
  origin?: Pt;
  carrier?: string;
  wrapper?: string;
  leader?: { from: Pt; to: Pt; lift: number };
  link?: { from: LinkPoint; to: LinkPoint; inner: string };
}

/** `svg` as the thing `key` names. The same key may be given to several pieces drawn apart. */
export function mark(key: string, svg: string, options: MarkOptions = {}): string {
  if (active === undefined || svg === "") return svg;
  active.note(key, { reveal: options.reveal ?? "fade", ...options });
  return wrapped(key, svg);
}

/** Notes a key that has no markup of its own: a series whose bars are its pieces. */
export function markKey(key: string): void {
  active?.note(key, { reveal: "fade" });
}

/** What runs along a diagram's line: a bead, and the trail it leaves so a still shows the way taken. */
const RUN = { bead: 6.5, trail: 2.5, sheen: 0.4 } as const;
/** A trail stops short of its line's end, at the back of the arrowhead there. */
const TRAIL_SHORT = 7;

/**
 * A line as the thing `key` names. When a step draws it in, it is given a mask whose stroke the runtime runs along
 * it; when something runs along it, a short bright dash lies on it, unseen until then. Both are plain markup at rest:
 * a still with them looks like one without.
 */
export function markLine(key: string, svg: string, line: LineMark, options: MarkOptions = {}): string {
  const marks = active;
  if (marks === undefined || svg === "") return svg;
  const info: Omit<MarkInfo, "key"> = { reveal: "fade", ...options, length: line.length };
  let out = svg;
  if (marks.plan.draw.has(key) && line.length > 1) {
    // In pixels the dash is a cover longer than the line and has square ends, to take in an arrowhead past the
    // line's end; counted in hundredths nothing may reach past either end, so the ends are cut square at them.
    const covered = line.normal === true ? 100 : line.length + line.cover;
    const cap = line.normal === true ? "butt" : "square";
    const maskId = marks.nextId();
    const pad = line.cover;
    // The mask is sized in the figure's own units: a straight line has no height of its own to size it by.
    const area = `x="${n(line.box.x - pad)}" y="${n(line.box.y - pad)}" width="${n(line.box.w + 2 * pad)}" height="${n(line.box.h + 2 * pad)}"`;
    // One dash as long as the line and a gap longer still: slid along, it uncovers the line from its start.
    const dashes = `${n(covered)} ${n(2 * covered + 10)}`;
    out =
      `<mask id="${maskId}" maskUnits="userSpaceOnUse" ${area}><path data-k="${key}~m" d="${line.d}"${unitOf(line)} fill="none" stroke="#fff" ` +
      `stroke-width="${n(line.cover)}" stroke-linecap="${cap}" stroke-linejoin="round" stroke-dasharray="${dashes}"/></mask>` +
      `<g mask="url(#${maskId})">${svg}</g>`;
    info.reveal = "draw";
    info.hiddenAt = line.normal === true ? covered : covered + line.cover;
  }
  out = wrapped(key, out);
  if (marks.plan.pulse.has(key) && line.length > 1) {
    if (line.within === undefined) out += beadAndTrail(marks, key, line, info);
    else out += sheen(marks, key, line, info);
  }
  marks.note(key, info);
  return out;
}

/**
 * What runs along a line of a diagram: a bead, unseen until it runs, and under it the trail it leaves. The trail is
 * a key of its own, shown for the step and gone at the next, so a still of the step shows the way that was taken.
 */
function beadAndTrail(marks: Marks, key: string, line: LineMark, info: Omit<MarkInfo, "key">): string {
  const { solid, ink } = marks.theme.hues.blue;
  const span = spanOf(line);
  const reach = Math.max(1, (span * (line.length - TRAIL_SHORT)) / line.length);
  const trail =
    `<path data-k="${key}~q" d="${line.d}"${unitOf(line)} fill="none" stroke="${solid}" stroke-width="${RUN.trail}" ` +
    `stroke-dasharray="${n(reach)} ${n(2 * span + 10)}"/>`;
  // A dash of no length with round ends is a dot: the bead.
  const bead =
    `<path data-k="${key}~b" d="${line.d}"${unitOf(line)} fill="none" stroke="${ink}" stroke-width="${RUN.bead}" stroke-linecap="round" ` +
    `stroke-dasharray="0.01 ${n(2 * span + 10)}" opacity="0"/>`;
  info.pulse = [0, -reach];
  info.trail = reach + 1;
  marks.note(`${key}~p`, { reveal: "fade" });
  return wrapped(`${key}~p`, trail) + bead;
}

/** What runs along a ribbon: a sheen across its whole width, kept inside its outline. */
function sheen(marks: Marks, key: string, line: LineMark, info: Omit<MarkInfo, "key">): string {
  const dash = line.length * RUN.sheen;
  const clipId = marks.nextId();
  info.pulse = [dash, -line.length];
  return (
    `<clipPath id="${clipId}"><path d="${line.within ?? ""}"/></clipPath>` +
    `<path data-k="${key}~b" d="${line.d}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="${n(line.cover)}" ` +
    `clip-path="url(#${clipId})" stroke-dasharray="${n(dash)} ${n(2 * line.length + 2 * dash + 10)}" opacity="0"/>`
  );
}

/** The outline that marks a node as where things are now, unseen until something arrives. Follows nothing. */
export function markRing(key: string, d: string): string {
  const marks = active;
  if (marks === undefined || !marks.plan.ring.has(key)) return "";
  marks.note(`${key}~r`, { reveal: "fade" });
  return wrapped(`${key}~r`, `<path d="${d}" fill="none" stroke="${marks.theme.hues.blue.solid}" stroke-width="2.25"/>`);
}
