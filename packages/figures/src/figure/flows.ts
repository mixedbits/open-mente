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
  /** The arrow's outline as points, for keeping leaders' ends out from under it. */
  polygon: Pt[];
  /** Points along the arrow's body where a step number may sit, the middle first. */
  stations: Pt[];
};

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
  const middle = resample(line, 3)[1]!.at;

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
  return { d, start: line[0]!, end: tip, middle, polygon, stations };
}
