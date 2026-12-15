import { said } from "./graphMath.ts";
import type { KeyPoint } from "./graphPoints.ts";
import type { Traceable } from "./graphReadOff.ts";
import type { Range } from "./graphSample.ts";

/**
 * A graph in words, for someone who can't see it (GC8): for each curve y = f(x), how it runs across the range (where
 * it rises and falls, between its turning points), where it crosses zero, the values it takes, and where it meets
 * the other curves. Read from the same values and key points the graph is drawn and marked with.
 */

/** How many values a curve is read at to tell how it runs, and the most points named in one sentence. */
const SAMPLES = 400;
const NAMED_MAX = 6;

/** Points named in a list: "(1, 2), (3, 4) and (5, 6)", with how many more there are past the first few. */
function listed(items: string[]): string {
  const shown = items.slice(0, NAMED_MAX);
  const more = items.length - shown.length;
  let text = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
  if (more > 0) text += `, and ${more} more`;
  return text;
}

/** A point as said: (x, y). */
const at = (p: { x: number; y: number }) => `(${said(p.x)}, ${said(p.y)})`;

/** Which way a curve goes over the values read: up, down or level, from the first two values that differ. */
function direction(ys: number[]): "rises" | "falls" | "is level" {
  for (let i = 1; i < ys.length; i++) {
    if (ys[i]! > ys[i - 1]!) return "rises";
    if (ys[i]! < ys[i - 1]!) return "falls";
  }
  return "is level";
}

/** How a curve runs: rising or falling, turning at each maximum and minimum in order. */
function runOf(f: (x: number) => number, turns: KeyPoint[], range: Range): string {
  const firstTurn = turns[0]?.x ?? range.max;
  const ys: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const x = range.min + ((firstTurn - range.min) * i) / SAMPLES;
    const y = f(x);
    if (Number.isFinite(y)) ys.push(y);
  }
  const start = direction(ys);
  if (turns.length === 0) return start === "is level" ? "is level" : `${start} throughout`;
  const steps = turns.slice(0, NAMED_MAX).map((t) => `${t.kind === "maximum" ? "rises to a maximum" : "falls to a minimum"} at ${at(t)}`);
  const last = turns.at(-1)!;
  const after = last.kind === "maximum" ? "then falls" : "then rises";
  const more = turns.length > NAMED_MAX ? `, turning ${turns.length - NAMED_MAX} more times` : "";
  return `${steps.join(", ")}${more}, ${after}`;
}

/** The lowest and highest values a curve takes over the range, and whether it has no value somewhere in it. */
function valuesOf(f: (x: number) => number, range: Range): { low: number; high: number; gaps: boolean } | null {
  let low = Infinity;
  let high = -Infinity;
  let gaps = false;
  for (let i = 0; i <= SAMPLES; i++) {
    const y = f(range.min + ((range.max - range.min) * i) / SAMPLES);
    if (!Number.isFinite(y)) {
      gaps = true;
      continue;
    }
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  if (!Number.isFinite(low)) return null;
  return { low, high, gaps };
}

/** One curve in words. Its label may hold math between "$". */
function curveSaid(curve: Traceable, index: number, curves: Traceable[], points: KeyPoint[], range: Range): string {
  const values = valuesOf(curve.f, range);
  const where = `from x = ${said(range.min)} to ${said(range.max)}`;
  if (!values) return `${curve.label} has no value ${where}.`;
  const mine = points.filter((p) => p.curves[0] === index && p.curves.length === 1);
  const turns = mine.filter((p) => p.kind === "maximum" || p.kind === "minimum").sort((a, b) => a.x - b.x);
  const zeros = mine.filter((p) => p.kind === "zero").sort((a, b) => a.x - b.x);
  const sentences = [`${curve.label}, ${where}: it ${runOf(curve.f, turns, range)}.`];
  if (zeros.length > 0) sentences.push(`It crosses zero at x = ${listed(zeros.map((z) => said(z.x)))}.`);
  else sentences.push("It doesn't cross zero.");
  const span = values.low === values.high ? `Its value is ${said(values.low)}` : `Its values run from ${said(values.low)} to ${said(values.high)}`;
  sentences.push(`${span}${values.gaps ? ", and it has no value at some x" : ""}.`);
  const meetings = points.filter((p) => p.kind === "intersection" && p.curves[0] === index);
  for (let other = index + 1; other < curves.length; other++) {
    const here = meetings.filter((p) => p.curves[1] === other).map(at);
    if (here.length > 0) sentences.push(`It meets ${curves[other]!.label} at ${listed(here)}.`);
  }
  return sentences.join(" ");
}

/** The curves of a graph in words, one paragraph each; or nothing when it has no curve y = f(x). */
export function describeCurves(curves: Traceable[], points: KeyPoint[], range: Range): string[] {
  return curves.map((c, i) => curveSaid(c, i, curves, points, range));
}

