/**
 * The forms a line can take beyond an equation (GC3), read as text before mathjs reads the formula:
 * - a restriction at its end, in braces: `y = x^2 {0 < x < 2}` (several: `{x > 0}{y < 3}`);
 * - a piecewise function, as on paper: `y = {x < 0: -x, x^2}` (each piece a condition and its formula; one with no
 *   condition, last, for everywhere else);
 * - an inequality: `y < x^2`, `x^2 + y^2 >= 9`.
 * A piecewise function becomes mathjs's own `condition ? a : b`, so the formula is still read by mathjs alone.
 */

const OPEN = "([{";
const CLOSE = ")]}";

/** The places in text, outside any brackets, where `at(i)` holds. */
function topLevel(text: string, at: (i: number) => boolean): number[] {
  const found: number[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth--;
    else if (depth === 0 && at(i)) found.push(i);
  }
  return found;
}

/** Text cut at the given places (each place's character left out). */
function cutAt(text: string, places: number[], width = 1): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const p of places) {
    parts.push(text.slice(from, p));
    from = p + width;
  }
  parts.push(text.slice(from));
  return parts;
}

/** ≤ and ≥ as mathjs writes them. */
export function plainRelations(text: string): string {
  return text.replace(/≤/g, "<=").replace(/≥/g, ">=");
}

/** Is the "=" at i an equals sign (not part of <=, >=, == or !=)? */
function isEquals(text: string, i: number): boolean {
  if (text[i] !== "=") return false;
  return !"<>=!".includes(text[i - 1] ?? "") && text[i + 1] !== "=";
}

/** The sides of an equation: split at each "=" outside brackets that is an equals sign. */
export function equationSides(text: string): string[] {
  return cutAt(text, topLevel(text, (i) => isEquals(text, i)));
}

/** Where a brace group that starts at `open` closes, or -1. */
function closing(text: string, open: number): number {
  // The closing brackets awaited, innermost last: one of another kind ("(0 < x}") closes nothing.
  const awaited: string[] = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (OPEN.includes(c)) awaited.push(CLOSE[OPEN.indexOf(c)]!);
    else if (CLOSE.includes(c)) {
      if (awaited.pop() !== c) return -1;
      if (awaited.length === 0) return i;
    }
  }
  return -1;
}

/** Does a brace group hold a piecewise function (a piece with a ":")? */
const isPieces = (inner: string) => topLevel(inner, (i) => inner[i] === ":").length > 0;

/**
 * A restriction at the end of a line, in braces with no ":" in them: the line without it, and the condition (several
 * joined by "and"). Null when there is none.
 */
export function restrictionOf(line: string): { body: string; condition: string | null } {
  let body = line.trim();
  const conditions: string[] = [];
  while (body.endsWith("}")) {
    const open = openingOf(body, body.length - 1);
    if (open < 0) break;
    const inner = body.slice(open + 1, -1);
    if (isPieces(inner)) break;
    // A brace group that is all there is on its side (y = {x > 0}) isn't a restriction of anything.
    const before = body.slice(0, open).trim();
    if (before === "" || /[=<>]$/.test(before)) break;
    conditions.unshift(inner.trim());
    body = before;
  }
  if (conditions.length === 0) return { body, condition: null };
  if (conditions.some((c) => c === "")) throw new Error("A restriction in braces says where the graph is drawn: y = x^2 {0 < x < 2}.");
  return { body, condition: conditions.map((c) => `(${c})`).join(" and ") };
}

/** Where the brace group that closes at `close` opens, or -1. */
function openingOf(text: string, close: number): number {
  const awaited: string[] = [];
  for (let i = close; i >= 0; i--) {
    const c = text[i]!;
    if (CLOSE.includes(c)) awaited.push(OPEN[CLOSE.indexOf(c)]!);
    else if (OPEN.includes(c)) {
      if (awaited.pop() !== c) return -1;
      if (awaited.length === 0) return i;
    }
  }
  return -1;
}

/**
 * Piecewise functions written as on paper, `{x < 0: -x, x >= 0: x^2}` or with a last piece for everywhere else
 * (`{x < 0: -x, x^2}`), as mathjs's `(x < 0) ? (-x) : (x^2)`. Where no piece holds there is no value (NaN).
 */
export function piecewise(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "{") {
      out += text[i];
      i++;
      continue;
    }
    const end = closing(text, i);
    if (end < 0) throw new Error("A brace isn't closed: a piecewise function is written {x < 0: -x, x^2}.");
    out += pieces(text.slice(i + 1, end));
    i = end + 1;
  }
  return out;
}

/** The inside of one brace group, as a chain of `condition ? formula : …`. */
function pieces(inner: string): string {
  const parts = cutAt(inner, topLevel(inner, (i) => inner[i] === ",")).map((p) => p.trim());
  if (!isPieces(inner)) throw new Error("Braces in a formula hold a piecewise function, {x < 0: -x, x^2}, or, at the end of a line, where it is drawn: y = x^2 {0 < x < 2}.");
  let chain = "NaN";
  for (let k = parts.length - 1; k >= 0; k--) {
    const part = parts[k]!;
    const colon = topLevel(part, (i) => part[i] === ":");
    if (colon.length === 0) {
      // A piece with no condition holds everywhere else: the last one only.
      if (k !== parts.length - 1) throw new Error(`In a piecewise function only the last piece may have no condition: "${part}".`);
      chain = `(${piecewise(part)})`;
      continue;
    }
    const [condition, formula] = cutAt(part, [colon[0]!]);
    if (!condition!.trim() || !formula!.trim()) throw new Error(`A piece is a condition and its formula: "x < 0: -x", not "${part}".`);
    chain = `((${piecewise(condition!)}) ? (${piecewise(formula!)}) : ${chain})`;
  }
  return chain;
}

export type Relation = "<" | ">" | "<=" | ">=";

/** An inequality, split at its one comparison outside brackets: `y < x^2` is y, <, x^2. Null when the line is none. */
export function inequalityOf(text: string): { lhs: string; op: Relation; rhs: string } | null {
  // (Not a shift, x << 1, and not a line with an equals sign: y = x > 0 ? x : -x is an equation.)
  const shift = (i: number) => text[i - 1] === text[i] || text[i + 1] === text[i];
  const places = topLevel(text, (i) => (text[i] === "<" || text[i] === ">") && !shift(i));
  if (places.length === 0 || equationSides(text).length > 1) return null;
  if (places.length > 1) throw new Error("Write one inequality (y < x^2); a range of values goes in braces at the end: y = x^2 {0 < x < 2}.");
  const at = places[0]!;
  const withEquals = text[at + 1] === "=";
  const op = `${text[at]}${withEquals ? "=" : ""}` as Relation;
  const lhs = text.slice(0, at).trim();
  const rhs = text.slice(at + (withEquals ? 2 : 1)).trim();
  if (!lhs || !rhs) throw new Error("An inequality has something on each side: y < x^2.");
  return { lhs, op, rhs };
}

/**
 * A point, or a list of points, written as pairs: `(1, 2)`, `(1, 2), (3, 4)`, or in square brackets `[(1, 2), (3, 4)]`.
 * Each pair's two coordinates as written; null when the line is no such list.
 */
export function pairsOf(text: string): [string, string][] | null {
  let body = text.trim();
  if (body.startsWith("[") && closing(body, 0) === body.length - 1) body = body.slice(1, -1).trim();
  if (!body.startsWith("(")) return null;
  const groups = cutAt(body, topLevel(body, (i) => body[i] === ",")).map((g) => g.trim());
  const pairs: [string, string][] = [];
  for (const g of groups) {
    if (!g.startsWith("(") || closing(g, 0) !== g.length - 1) return null;
    const inner = g.slice(1, -1);
    const commas = topLevel(inner, (i) => inner[i] === ",");
    if (commas.length !== 1) return null;
    const [a, b] = cutAt(inner, commas).map((c) => c.trim()) as [string, string];
    if (!a || !b) return null;
    pairs.push([a, b]);
  }
  return pairs.length > 0 ? pairs : null;
}
