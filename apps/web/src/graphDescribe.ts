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

/** The values of f read across [a, b] (those it has). */
function valuesAcross(f: (x: number) => number, a: number, b: number, n = SAMPLES): number[] {
  const ys: number[] = [];
  for (let i = 0; i <= n; i++) {
    const y = f(a + ((b - a) * i) / n);
    if (Number.isFinite(y)) ys.push(y);
  }
  return ys;
}

/** How values run: up, down, both, or level; and whether in steps (many neighbours equal), as floor(x) does. */
function runAcross(ys: number[]): { way: "rises" | "falls" | "both" | "level"; steps: boolean } {
  let ups = 0;
  let downs = 0;
  let flats = 0;
  for (let i = 1; i < ys.length; i++) {
    if (ys[i]! > ys[i - 1]!) ups++;
    else if (ys[i]! < ys[i - 1]!) downs++;
    else flats++;
  }
  const steps = flats > (ys.length - 1) / 10;
  if (ups > 0 && downs > 0) return { way: "both", steps };
  if (ups > 0) return { way: "rises", steps };
  if (downs > 0) return { way: "falls", steps };
  return { way: "level", steps: false };
}

/** A stretch of a curve with no turn found in it, in words. */
function stretchSaid(ys: number[]): string {
  const run = runAcross(ys);
  if (run.way === "level") return "is level";
  if (run.way === "both") return "rises and falls";
  if (run.steps) return `${run.way} in steps`;
  return `${run.way} throughout`;
}

/**
 * How a curve runs: turning at each maximum and minimum in order, said as rising to a maximum or falling to a
 * minimum where the values before it do (across a gap, tan(x), they need not: then only where it is).
 */
function runOf(f: (x: number) => number, turns: KeyPoint[], range: Range): string {
  if (turns.length === 0) return stretchSaid(valuesAcross(f, range.min, range.max));
  const shown = turns.slice(0, NAMED_MAX);
  const steps = shown.map((t, k) => {
    const from = k === 0 ? range.min : shown[k - 1]!.x;
    const way = runAcross(valuesAcross(f, from, t.x, 100)).way;
    if (t.kind === "maximum" && way === "rises") return `rises to a maximum at ${at(t)}`;
    if (t.kind === "minimum" && way === "falls") return `falls to a minimum at ${at(t)}`;
    return `has a ${t.kind} at ${at(t)}`;
  });
  const more = turns.length > NAMED_MAX ? `, turning ${turns.length - NAMED_MAX} more times` : "";
  const after = runAcross(valuesAcross(f, turns.at(-1)!.x, range.max, 100)).way;
  let then = "";
  if (after === "rises" || after === "falls") then = `, then ${after}`;
  return `${steps.join(", ")}${more}${then}`;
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

/** Where a curve meets zero, in words; nothing when its key points couldn't be read in time. */
function zerosSaid(zeros: KeyPoint[], values: { low: number; high: number }, pointsRead: boolean): string | null {
  if (values.low === 0 && values.high === 0) return "It lies on the x-axis.";
  if (!pointsRead) return null;
  if (zeros.length > 0) return `It crosses zero at x = ${listed(zeros.map((z) => said(z.x)))}.`;
  return "It doesn't cross zero.";
}

/** One curve in words. Its label may hold math between "$". */
function curveSaid(curve: Traceable, index: number, curves: Traceable[], points: KeyPoint[], range: Range, pointsRead: boolean): string {
  const values = valuesOf(curve.f, range);
  const where = `from x = ${said(range.min)} to ${said(range.max)}`;
  if (!values) return `${curve.label} has no value ${where}.`;
  const mine = points.filter((p) => p.curves[0] === index && p.curves.length === 1);
  const turns = mine.filter((p) => p.kind === "maximum" || p.kind === "minimum").sort((a, b) => a.x - b.x);
  const zeros = mine.filter((p) => p.kind === "zero").sort((a, b) => a.x - b.x);
  const sentences = [`${curve.label}, ${where}: it ${pointsRead ? runOf(curve.f, turns, range) : stretchSaid(valuesAcross(curve.f, range.min, range.max))}.`];
  const zeroSentence = zerosSaid(zeros, values, pointsRead);
  if (zeroSentence) sentences.push(zeroSentence);
  const span = values.low === values.high ? `Its value is ${said(values.low)}` : `Its values run from ${said(values.low)} to ${said(values.high)}`;
  sentences.push(`${span}${values.gaps ? ", and it has no value at some x" : ""}.`);
  const meetings = points.filter((p) => p.kind === "intersection" && p.curves[0] === index);
  for (let other = index + 1; other < curves.length; other++) {
    const here = meetings.filter((p) => p.curves[1] === other).map(at);
    if (here.length > 0) sentences.push(`It meets ${curves[other]!.label} at ${listed(here)}.`);
  }
  return sentences.join(" ");
}

/**
 * The curves of a graph in words, one paragraph each; or nothing when it has no curve y = f(x). `pointsRead` is false
 * when its key points couldn't be read in time: then nothing is said of its turns and zeros.
 */
export function describeCurves(curves: Traceable[], points: KeyPoint[], range: Range, pointsRead = true): string[] {
  return curves.map((c, i) => curveSaid(c, i, curves, points, range, pointsRead));
}
