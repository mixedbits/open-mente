import { said } from "./graphMath.ts";

/**
 * A table of x and y values in the Graph tab (GC4), typed or pasted (from a spreadsheet: a pair a line, the two
 * separated by a tab, a comma or spaces), and the curve fitted to it by least squares: a line, a parabola, an
 * exponential or a power, with its equation and r². Worked out here; nothing is sent.
 */

export type FitKind = "linear" | "quadratic" | "exponential" | "power";

export interface Fit {
  kind: FitKind;
  f: (x: number) => number;
  /** The equation fitted, as TeX. */
  tex: string;
  /** r²: the share of the spread of the y values the curve accounts for (1 is all of it), taken on the values as given. */
  r2: number;
}

/** The pairs of a table, and the lines that aren't a pair of numbers (a heading first is passed over quietly). */
export function readTable(text: string): { xs: number[]; ys: number[]; unread: string[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  const unread: string[] = [];
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  lines.forEach((line, k) => {
    const cells = line.replace(/−/g, "-").split(/[\s,;]+/).filter(Boolean);
    const numbers = cells.map(Number);
    const pair = cells.length === 2 && numbers.every(Number.isFinite);
    if (pair) {
      xs.push(numbers[0]!);
      ys.push(numbers[1]!);
      return;
    }
    // The first line may be the columns' names (x, y; time, height).
    if (k === 0 && numbers.some((n) => !Number.isFinite(n))) return;
    unread.push(line);
  });
  return { xs, ys, unread };
}

/** Solve a small square system by elimination (with the largest pivot); null when it has no single answer. */
function solve(m: number[][], v: number[]): number[] | null {
  const n = v.length;
  const a = m.map((row, i) => [...row, v[i]!]);
  // "Nearly zero" by the size of the numbers: x values near 123456 make every sum large.
  const scale = Math.max(...m.flat().map(Math.abs), 1e-300);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[pivot]![c]!)) pivot = r;
    if (Math.abs(a[pivot]![c]!) < 1e-12 * scale) return null;
    [a[c], a[pivot]] = [a[pivot]!, a[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const factor = a[r]![c]! / a[c]![c]!;
      for (let k = c; k <= n; k++) a[r]![k]! -= factor * a[c]![k]!;
    }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}

/** The least-squares polynomial of a degree through the points: its coefficients from the constant up. */
function polynomial(xs: number[], ys: number[], degree: number): number[] | null {
  const size = degree + 1;
  const m = Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_, j) => xs.reduce((s, x) => s + x ** (i + j), 0)));
  const v = Array.from({ length: size }, (_, i) => xs.reduce((s, x, k) => s + ys[k]! * x ** i, 0));
  return solve(m, v);
}

/** r² of a curve against the points. */
function rSquared(f: (x: number) => number, xs: number[], ys: number[]): number {
  const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
  const total = ys.reduce((s, y) => s + (y - mean) ** 2, 0);
  const left = ys.reduce((s, y, k) => s + (y - f(xs[k]!)) ** 2, 0);
  if (total === 0) return left === 0 ? 1 : 0;
  return 1 - left / total;
}

/** A coefficient in an equation: four significant figures. */
const c = (n: number) => said(Number(n.toPrecision(4)));

/** A coefficient before a letter: none for 1, a minus sign alone for −1. */
function times(n: number): string {
  const written = c(n);
  if (written === "1") return "";
  if (written === "−1") return "−";
  return written;
}

/** "+ 2" or "- 2" after a term. */
const signed = (n: number) => (n < 0 ? `- ${c(-n)}` : `+ ${c(n)}`);

/** How many points each fit needs at least. */
const NEEDS: Record<FitKind, number> = { linear: 2, quadratic: 3, exponential: 2, power: 2 };

/** The curve of a kind fitted to the points, or a plain reason it can't be. */
export function fitTable(kind: FitKind, xs: number[], ys: number[]): Fit | string {
  if (xs.length < NEEDS[kind]) return `A ${kind} fit needs at least ${NEEDS[kind]} points.`;
  if (kind === "linear" || kind === "quadratic") {
    const p = polynomial(xs, ys, kind === "linear" ? 1 : 2);
    if (!p) return "These points don't decide a single curve (are all the x values the same?).";
    const f = (x: number) => p.reduce((s, coef, i) => s + coef * x ** i, 0);
    const tex = kind === "linear" ? `y = ${times(p[1]!)}x ${signed(p[0]!)}` : `y = ${times(p[2]!)}x^2 ${signed(p[1]!)}x ${signed(p[0]!)}`;
    return { kind, f, tex, r2: rSquared(f, xs, ys) };
  }
  if (ys.some((y) => y <= 0)) return `A ${kind} fit needs every y above 0.`;
  if (kind === "power" && xs.some((x) => x <= 0)) return "A power fit needs every x above 0.";
  // Fitted as a line through the logarithms: ln y = ln a + b x (exponential), ln y = ln a + b ln x (power).
  const us = kind === "power" ? xs.map(Math.log) : xs;
  const line = polynomial(us, ys.map(Math.log), 1);
  if (!line) return "These points don't decide a single curve (are all the x values the same?).";
  const a = Math.exp(line[0]!);
  const b = line[1]!;
  if (kind === "exponential") {
    const f = (x: number) => a * Math.exp(b * x);
    return { kind, f, tex: `y = ${c(a)}e^{${c(b)}x}`, r2: rSquared(f, xs, ys) };
  }
  const f = (x: number) => a * x ** b;
  return { kind, f, tex: `y = ${times(a)}x^{${c(b)}}`, r2: rSquared(f, xs, ys) };
}
