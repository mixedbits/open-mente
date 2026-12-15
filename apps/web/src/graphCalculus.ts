import { derivative, parse, type MathNode } from "mathjs";
import { parseInert } from "./graphSafe.ts";
import { asMath } from "./graphTex.ts";

/**
 * Calculus and statistics helpers in the Graph tab (GC5), read as text before mathjs reads the formulas:
 * - a function defined by name, `f(x) = x^3`, and used by later lines: `f'(x)` (its derivative, worked out
 *   symbolically by mathjs from the formula, never run as code), `f''(x)`, `f(x - 1)`;
 * - the area under a curve, `integral x^2 from 0 to 2` (or as typeset, `\int_{0}^{2} x^2 \, dx`);
 * - a histogram or a box plot of a list, `histogram 1, 2, 2, 3, 5` or `box plot [4, 8, 15, 16, 23, 42]`.
 */

/** A function's definition by name: f(x) = …, for a single letter that isn't an axis. */
const DEFINITION = /^([a-wA-W])\s*\(\s*x\s*\)\s*=\s*(.+)$/;
/** The start of a use of a function by name: its name and its primes, then its opening bracket. */
const USE = /(?<![A-Za-z])([a-wA-W])\s*('*)\s*\(/g;

/** The most derivatives taken of one function (f''' is the third). */
const PRIMES_MAX = 3;
/** The longest a line may grow as its functions are written out, and the most parts a derivative may have. */
const WRITTEN_MAX = 4000;
const PARTS_MAX = 600;
/** A derivative is tidied (3x^2, not 3 * x ^ (3 - 1)) only when what it is taken of is small: tidying a long one is slow. */
const TIDY_MAX = 25;

/** The names of the functions a line defines and uses, read by `withDefinitions`. */
export function definedNames(lines: string[]): string[] {
  return lines.map((l) => DEFINITION.exec(l)?.[1]).filter((n): n is string => !!n && !/^[xyzrt]$/i.test(n));
}

/**
 * Lines with the functions defined by name written out: `f'(x)` becomes the derivative's formula, `f(2)` the
 * formula at 2, `f(f(x))` f of f. A definition stays a line (it is drawn), written out in the functions defined
 * before it. A function used with primes but never defined says so.
 */
export function withDefinitions(lines: string[]): string[] {
  const defined = new Map<string, MathNode>();
  return lines.map((line) => {
    const written = expandUses(line, defined);
    const m = DEFINITION.exec(written);
    if (m && !/^[xyzrt]$/i.test(m[1]!)) {
      try {
        defined.set(m[1]!, parseInert(asMath(m[2]!)));
      } catch {
        // Not a formula that can be read: the reader says so when it reads the line.
      }
    }
    return written;
  });
}

/** Where the bracket opened at `open` closes, or -1. */
function closingBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** A line with every use of a defined function (other than its own definition's name) written out, inside out. */
function expandUses(line: string, defined: Map<string, MathNode>): string {
  const own = DEFINITION.exec(line)?.[1];
  const ownAt = own ? line.indexOf("(") : -1;
  let out = "";
  let from = 0;
  USE.lastIndex = 0;
  for (let m = USE.exec(line); m; m = USE.exec(line)) {
    const [whole, name, primes] = m as unknown as [string, string, string];
    const open = m.index + whole.length - 1;
    // The name of the definition itself (f in "f(x) = …"), or a letter before brackets that isn't a function defined.
    const node = defined.get(name);
    if ((name === own && m.index < ownAt) || !node) {
      if (!node && primes) throw new Error(`${name}${primes}(x) is the derivative of ${name}: define ${name} on a line before it, as ${name}(x) = x^3.`);
      continue;
    }
    const close = closingBracket(line, open);
    if (close < 0) continue;
    const inside = expandUses(line.slice(open + 1, close), defined);
    out += `${line.slice(from, m.index)}(${formulaAt(differentiated(node, name, primes.length), inside)})`;
    from = close + 1;
    USE.lastIndex = from;
    if (out.length > WRITTEN_MAX) throw new Error("Written out, the functions defined by name grow too long to draw.");
  }
  return out + line.slice(from);
}

/** Derivatives already taken, by the formula and how many times: a slider moved reads the lines again. */
const taken = new Map<string, MathNode>();
const TAKEN_MAX = 100;

/** A formula differentiated some number of times in x. */
function differentiated(node: MathNode, name: string, times: number): MathNode {
  if (times > PRIMES_MAX) throw new Error(`Up to ${PRIMES_MAX} primes: ${name}''' is the third derivative.`);
  const key = `${times}|${node.toString()}`;
  const known = taken.get(key);
  if (known) return known;
  let out = node;
  for (let i = 0; i < times; i++) {
    const small = out.filter(() => true).length <= TIDY_MAX;
    try {
      out = derivative(out, "x", { simplify: small });
    } catch {
      throw new Error(`The derivative of ${name} can't be worked out from its formula (a piecewise function, or floor and the like).`);
    }
    if (out.filter(() => true).length > PARTS_MAX) throw new Error(`The derivative of ${name} grows too long to draw: try fewer primes, or a simpler formula.`);
  }
  if (taken.size >= TAKEN_MAX) taken.clear();
  taken.set(key, out);
  return out;
}

/** A formula in x, written out at another value or formula for x. */
function formulaAt(node: MathNode, at: string): string {
  if (at.trim() === "" || at.trim() === "x") return node.toString();
  const value = at;
  const replaced = node.transform((n) => {
    if (n.type === "SymbolNode" && (n as unknown as { name: string }).name === "x") return parseInert(`(${asMath(value)})`);
    return n;
  });
  return replaced.toString();
}

/** An area asked for: the formula, its variable, and the ends. */
export interface Integral {
  body: string;
  variable: string;
  from: string;
  to: string;
}

/**
 * The area under a curve, as asked for: `integral x^2 from 0 to 2`, `area under sin(x) from 0 to pi`, or typeset,
 * `\int_{0}^{2} x^2 \, dx` (the formula editor's). Null when the line is none.
 */
export function integralOf(text: string): Integral | null {
  const plain = /^(?:integral|area(?:\s+under)?|∫)\s+(.+?)\s+from\s+(\S.*?)\s+to\s+(\S.*?)$/i.exec(text.trim());
  if (plain) {
    const body = plain[1]!.replace(/\s*d([a-z])$/, "");
    const variable = /\s*d([a-z])$/.exec(plain[1]!)?.[1] ?? "x";
    return { body, variable, from: plain[2]!, to: plain[3]! };
  }
  const tex = text.trim().replace(/^\$+|\$+$/g, "");
  const typeset = /^\\int\s*_\s*(\{[^{}]*\}|\S)\s*\^\s*(\{[^{}]*\}|\S)\s*(.+?)\s*(?:\\[,;!: ]\s*)*\\?(?:mathrm\{d\}|d)\s*([a-z])\s*$/.exec(tex);
  if (!typeset) return null;
  const ungroup = (g: string) => g.replace(/^\{|\}$/g, "");
  return { body: `$${typeset[3]!}$`, variable: typeset[4]!, from: `$${ungroup(typeset[1]!)}$`, to: `$${ungroup(typeset[2]!)}$` };
}

/** How many pieces the area is worked out in (by Simpson's rule). */
const AREA_PIECES = 2000;

/** The signed area between f and the x-axis from a to b (above it counts, below takes away), or null where f has no value. */
export function areaUnder(f: (x: number) => number, a: number, b: number): number | null {
  const coarse = simpson(f, a, b, AREA_PIECES);
  const fine = simpson(f, a, b, AREA_PIECES * 2);
  if (coarse === null || fine === null) return null;
  // Read twice as finely, an area that is there barely changes; one that runs off to an infinity between the values
  // read (1/x^2 across 0) changes a lot.
  if (Math.abs(fine - coarse) > 1e-4 * (1 + Math.abs(fine))) return null;
  return fine;
}

/** Simpson's rule in so many pieces (an even number), or null where f has no value. */
function simpson(f: (x: number) => number, a: number, b: number, pieces: number): number | null {
  const h = (b - a) / pieces;
  let sum = 0;
  for (let i = 0; i <= pieces; i++) {
    const y = f(a + h * i);
    if (!Number.isFinite(y)) return null;
    let weight = 2;
    if (i === 0 || i === pieces) weight = 1;
    else if (i % 2 === 1) weight = 4;
    sum += weight * y;
  }
  return (sum * h) / 3;
}

export type StatsKind = "histogram" | "box";

/** A histogram or a box plot asked for, with its list of values as written. Null when the line is none. */
export function statsOf(text: string): { kind: StatsKind; values: string[] } | null {
  const m = /^(histogram|box\s*plot|boxplot)\s*(?:of\s+)?\[?(.*?)\]?$/i.exec(text.trim());
  if (!m) return null;
  const kind: StatsKind = m[1]!.toLowerCase().startsWith("hist") ? "histogram" : "box";
  const values = m[2]!.split(/[,\s]+/).filter(Boolean);
  return { kind, values };
}

/** A list's five numbers (least, lower quartile, median, upper quartile, greatest) and its mean. */
export function summary(values: number[]): { min: number; q1: number; median: number; q3: number; max: number; mean: number } {
  const sorted = [...values].sort((a, b) => a - b);
  // A quantile between the values around it (as a spreadsheet's QUARTILE does).
  const at = (p: number) => {
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
  };
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return { min: sorted[0]!, q1: at(0.25), median: at(0.5), q3: at(0.75), max: sorted.at(-1)!, mean };
}
