import { type MathNode } from "mathjs";
import { inert } from "./graphSafe.ts";

/** Names that are numbers, not variables. Others (phi, tau, i, E) are letters a formula uses as variables. */
export const CONSTANTS = new Set(["e", "pi", "Infinity", "NaN", "true", "false"]);
export const THETA = new Set(["theta", "θ", "t"]);
/** Functions a formula may call (with or without brackets): their names are never variables. */
const FUNCTIONS = ["sin", "cos", "tan", "sec", "csc", "cot", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "sqrt", "abs", "nthRoot", "floor", "ceil", "round", "sign"];
export const FN = FUNCTIONS.join("|");
/** Greek letters a lesson writes as \alpha …: each a single variable, never split into letters. */
const GREEK = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "rho", "sigma", "tau", "phi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Sigma", "Phi", "Psi", "Omega"];
export const WORDS = new Set([...FUNCTIONS, ...GREEK, "pi", "Infinity", "NaN"]);

/** The letters in an expression that are variables: not functions, not constants, not values given. */
export function variables(node: MathNode, scope: Record<string, number>): string[] {
  const found = new Set<string>();
  node.traverse((n, _path, parent) => {
    if (n.type !== "SymbolNode") return;
    const name = (n as unknown as { name: string }).name;
    // The name of a function being called (sin in sin(x)) isn't a variable.
    if (parent && parent.type === "FunctionNode" && (parent as unknown as { fn: MathNode }).fn === n) return;
    if (CONSTANTS.has(name) || name in scope) return;
    found.add(name);
  });
  return [...found].sort();
}

export type Fn = ((...v: number[]) => number) & { why: (...v: number[]) => string | null };

/** A function of named variables, evaluated with the given values; anything not a real number is NaN. `why` says what went wrong at a point. */
export function fn(node: MathNode, names: string[], scope: Record<string, number>): Fn {
  // Only arithmetic is ever worked out (GC7), however the formula was read.
  const code = inert(node).compile();
  const run = (v: number[]) => {
    const s: Record<string, number> = { ...scope };
    names.forEach((n, i) => (s[n] = v[i]!));
    return code.evaluate(s) as unknown;
  };
  const f = (...v: number[]) => {
    try {
      const r = run(v);
      return typeof r === "number" && Number.isFinite(r) ? r : NaN;
    } catch {
      return NaN;
    }
  };
  return Object.assign(f, {
    why: (...v: number[]) => {
      try {
        const r = run(v);
        return typeof r === "number" ? null : `it gives ${typeof r === "object" ? "something other than a real number" : String(r)}`;
      } catch (err) {
        return (err as Error).message;
      }
    },
  });
}

/** Throws with a plain reason when a formula gives no real number anywhere it would be drawn (a function that doesn't exist, say). */
/** A formula as mathjs writes it out, tidied: no thin spaces, variables as variables whatever their letter, subscripts kept. */
export const texOf = (n: MathNode): string =>
  n
    .toTex({ parenthesis: "auto", implicit: "hide" })
    .replace(/~/g, " ")
    // (After a command, "\cdot", the letter keeps a space before it: "\cdott" is no command, and "\cdots" is another.)
    .replace(/(\\[A-Za-z]+)?\\mathrm\{([A-Za-z])\}/g, (_m, command: string | undefined, letter: string) => (command ? `${command} ${letter}` : letter))
    .replace(/\\_/g, "_")
    .replace(/\{\s+/g, "{")
    .replace(/\s+/g, " ")
    .trim();

/** A number in a sentence: an infinity by its sign, a real minus sign, at most four decimal places. */
export const said = (n: number): string => (n === Infinity ? "+∞" : n === -Infinity ? "−∞" : String(Math.abs(n) >= 1 || n === 0 ? Math.round(n * 1e4) / 1e4 : Number(n.toPrecision(4))).replace(/-/g, "−"));

export function drawable(f: Fn, points: number[][]) {
  if (points.some((p) => Number.isFinite(f(...p)))) return;
  const why = points.map((p) => f.why(...p)).find(Boolean);
  throw new Error(`It can't be worked out as a number anywhere it would be drawn${why ? ` (${why})` : ""}. Check the names of functions: ln is log, and powers are written x^2.`);
}
export const span = (n: number, lo = -10, hi = 10) => Array.from({ length: n }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / n);
export const grid2 = span(15).flatMap((a) => span(15).map((b) => [a, b]));
export const grid3 = span(7, -6, 6).flatMap((a) => span(7, -6, 6).flatMap((b) => span(7, -6, 6).map((c) => [a, b, c])));

/** The variables in the order they go on the axes: x, y, z first, then the others by name. */
export function axes(names: string[]): string[] {
  const rank = (n: string) => (n === "x" ? 0 : n === "y" ? 1 : n === "z" ? 2 : 3);
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
