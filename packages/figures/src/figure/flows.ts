/**
 * A flow arrow: a bold ribbon that follows a smooth path through the figure, thin at its tail and widening into its
 * head, so the direction reads at a glance even where the path bends.
 */
import { cubicsToPath, cubicsToSegments, flatten, pathLength, resample, ribbon, smoothOpen } from "./geometry.ts";
import { n1 } from "../svg.ts";
import type { Pt } from "../svg.ts";

export type FlowGeometry = {
  /** The arrow's outline, body and head as one closed path. */
  d: string;
  start: Pt;
  end: Pt;
  /** The middle of the arrow, where a step number sits. */
  middle: Pt;
  /** The direction the arrow runs at its middle, in radians. */
  middleAngle: number;
  /** The arrow's length along its path, in pixels. */
  length: number;
  /** The path the arrow follows, tail to tip, for whatever is drawn or run along it. */
  centre: string;
  /** The arrow's outline as points, for keeping leaders' ends out from under it. */
  polygon: Pt[];
  /** Points along the arrow's body where a step number may sit, the middle first. */
  stations: Pt[];
};

/** An arrow shorter than this, in pixels, is all head: it is drawn this long instead, about its middle. */
export const MIN_FLOW_LENGTH = 36;

/**
 * `points` stretched at both ends, along the way each end already runs, to be `least` long; as they are when they
 * are long enough; nothing when they have no length, and so no direction to stretch in.
 */
export function atLeast(points: readonly Pt[], least: number): Pt[] | undefined {
  const length = pathLength(points);
  if (length >= least) return [...points];
  if (length < 0.5) return undefined;
  const grow = (least - length) / 2;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const afterFirst = points.find((p) => Math.hypot(p.x - first.x, p.y - first.y) > 0.01) ?? last;
  const beforeLast = [...points].reverse().find((p) => Math.hypot(p.x - last.x, p.y - last.y) > 0.01) ?? first;
  return [stretched(afterFirst, first, grow), ...points.slice(1, -1), stretched(beforeLast, last, grow)];
}

/** The point `by` further along the line from `from` through `to`. */
function stretched(from: Pt, to: Pt, by: number): Pt {
  const span = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: to.x + ((to.x - from.x) / span) * by, y: to.y + ((to.y - from.y) / span) * by };
}

const HEAD_LENGTH = 2.5;
const HEAD_HALF_WIDTH = 1.3;
const TAIL_WIDTH = 0.6;

/** `width` is the body's width at the head, in pixels. */
export function buildFlow(points: readonly Pt[], width: number): FlowGeometry | undefined {
  const line = flatten(smoothOpen(points));
  const length = pathLength(line);
  // A path with no length has no direction to point in.
  if (length < 2) return undefined;
  const headLength = Math.min(width * HEAD_LENGTH, length * 0.5);
  const steps = Math.max(4, Math.min(32, Math.round(length / 10)));
  const whole = resample(line, steps + 1);
  const tip = whole[whole.length - 1]!.at;
  const halfway = resample(line, 3)[1]!;
  const middle = halfway.at;

  // The body stops where the head begins; the head is a triangle from there to the end of the path.
  const bodyFraction = length === 0 ? 0 : (length - headLength) / length;
  const body = whole.filter((_, i) => i / steps < bodyFraction);
  const neck = resample(line, 201)[Math.round(bodyFraction * 200)]!;
  body.push(neck);
  const widthAt = (t: number): number => width * (TAIL_WIDTH + (1 - TAIL_WIDTH) * t);
  const outline = ribbon(body, widthAt, false);
  const half = outline.length / 2;
  const left = outline.slice(0, half);
  const right = outline.slice(half);

  const direction = Math.atan2(tip.y - neck.at.y, tip.x - neck.at.x);
  const nx = -Math.sin(direction) * width * HEAD_HALF_WIDTH;
  const ny = Math.cos(direction) * width * HEAD_HALF_WIDTH;
  const barbLeft = { x: neck.at.x + nx, y: neck.at.y + ny };
  const barbRight = { x: neck.at.x - nx, y: neck.at.y - ny };
  const firstRight = right[0]!;
  const d =
    cubicsToPath(smoothOpen(left), false) +
    `L${n1(barbLeft.x)} ${n1(barbLeft.y)}L${n1(tip.x)} ${n1(tip.y)}L${n1(barbRight.x)} ${n1(barbRight.y)}` +
    `L${n1(firstRight.x)} ${n1(firstRight.y)}${cubicsToSegments(smoothOpen(right))}Z`;
  const polygon = [...left, barbLeft, tip, barbRight, ...right];
  const along = resample(line, 9);
  const stations = [4, 3, 5, 2, 6].map((k) => along[k]!.at);
  const centre = cubicsToPath(smoothOpen(points), false);
  return { d, start: line[0]!, end: tip, middle, middleAngle: halfway.angle, length, centre, polygon, stations };
}
