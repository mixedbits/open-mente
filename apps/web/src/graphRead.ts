import { compile, parse, type MathNode } from "mathjs";
import { limitOf } from "./graphLimit.ts";
import { CONSTANTS, THETA, axes, drawable, fn, grid2, grid3, span, texOf, variables } from "./graphMath.ts";
import { limitGraph } from "./graphOfLimit.ts";
import { asMath, isTex } from "./graphTex.ts";
import { equationSides, inequalityOf, piecewise, plainRelations, restrictionOf, type Relation } from "./graphForms.ts";
import type { Graph, Parsed } from "./graphTypes.ts";

/** What is typed, with its equation (the last part) replaced: the values given before it stay, one a line, however they were separated. */
export function withEquation(input: string, equation: string): string {
  const parts = input
    .split(/\n|(?<!\\);/)
    .map((l) => l.trim())
    .filter(Boolean);
  return [...parts.slice(0, -1), equation].join("\n");
}

/** The most functions on one graph (GR5; the tutor's graphs too, X3). */
export const GRAPHS_MAX = 10;

/**
 * What the Graph tab reads (GR5): one function, exactly as `readGraph` reads it, or several, one a line, on one
 * graph. Whatever `readGraph` reads as one is one, as before. Otherwise every line that isn't a value is a
 * function, read with all the values: a value is a name that isn't an axis, given something with no axis in it.
 * x, y, z and theta are axes; r and t are too, unless another line uses them as numbers (x^2 + y^2 = r^2 with
 * r = 3). Several must be of one kind (curves in the plane, polar curves, or surfaces), and a limit is graphed on
 * its own. Each comes with the line it was read from.
 */
export function readGraphs(input: string): { text: string; parsed: Parsed }[] {
  const lines = input
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const { values, functions } = valuesAndFunctions(lines);
  // One function: read as readGraph reads it, and what it says is why it can't be drawn. (Two lines that are both
  // functions are never one: "y = 2" before "y = x" is a line of its own, not a value for y.)
  if (functions.length <= 1) return [{ text: lines.at(-1) ?? input, parsed: readGraph(input) }];
  if (functions.length > GRAPHS_MAX) throw new Error(`Up to ${GRAPHS_MAX} functions on one graph.`);
  if (functions.some((f) => limitOf(f))) throw new Error("A limit is graphed on its own: one line for it, and nothing else.");
  const read = functions.map((f) => {
    try {
      return { text: f, parsed: readGraph([...values, f].join("\n")) };
    } catch (e) {
      throw new Error(`"${f}": ${(e as Error).message}`);
    }
  });
  // z = … is a surface, though it uses only x or only y.
  const kinds = read.map(({ parsed: p }) => {
    const g = p.graph;
    if (g.kind === "curve" && g.y === "z" && !g.swap) {
      p.graph = { kind: "surface", x: "x", y: "y", z: "z", f: g.x === "y" ? (_x, y) => g.f(y) : (x) => g.f(x) };
      return "space";
    }
    return g.kind === "polar" ? "polar" : g.kind === "surface" || g.kind === "implicit3" ? "space" : "plane";
  });
  if (new Set(kinds).size > 1) throw new Error("Functions on one graph are all of one kind: curves (y = …, or an equation in x and y), polar curves (r = …), or surfaces (z = …).");
  if (read.filter(({ parsed: p }) => p.graph.kind === "implicit3").length > 2) throw new Error("At most two equations in x, y and z on one graph.");
  return read;
}

/**
 * Which lines are values and which are functions, when several are typed (GR5): a value is a name that isn't an
 * axis, given something with no axis in it. x, y, z and theta are axes; r and t are too, unless another line uses
 * them as numbers.
 */
export function valuesAndFunctions(lines: string[]): { values: string[]; functions: string[] } {
  const words = (t: string): string[] => t.match(/\b[A-Za-z]\w*/g) ?? [];
  const named = (l: string) => /^([A-Za-z]\w*)\s*=\s*(.+)$/.exec(l);
  // r or t used as a number by another line (not as that line's own name): then a value, not an axis.
  const usedElsewhere = (letter: string, self: string) =>
    lines.some((l) => l !== self && words(named(l) && /^[rt]$/.test(named(l)![1]!) ? named(l)![2]! : l).includes(letter));
  const isAxis = (w: string, line: string) => /^(?:[xyz]|theta)$/.test(w) || (/^[rt]$/.test(w) && !usedElsewhere(w, line));
  const isValue = (l: string) => {
    const m = named(l);
    return !!m && !isAxis(m[1]!, l) && !words(m[2]!).some((w) => /^(?:[xyz]|theta)$/.test(w) || (/^[rt]$/.test(w) && isAxis(w, l)));
  };
  return { values: lines.filter(isValue), functions: lines.filter((l) => !isValue(l)) };
}

/** Read what was typed (one or more lines; values first) as a graph. Throws with a plain reason when it can't be drawn. */
export function readGraph(input: string): Parsed {
  // Lines, or parts split by ";" (but not TeX's "\;" space).
  const typed = input
    .split(/\n|(?<!\\);/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (typed.length === 0) throw new Error("Type an equation or an expression, such as y = x^2 or x^2 + y^2 = 1.");
  const lines = typed.map(asMath);
  const given = givenValues(lines.slice(0, -1), typed);
  const lastTyped = typed.at(-1)!;
  // A limit: the curve of what is inside it, near the point approached, with what its values approach there.
  const lim = limitOf(lastTyped);
  if (lim) return limitGraph(lim, given.scope, given.written);
  // Written as a limit, but not in a way that is read: say so, instead of drawing its letters as something else.
  if (looksLikeLimit(lastTyped)) {
    throw new Error("That limit can't be read. Write what is approached and then the expression: lim x->2 (x^2 - 4)/(x - 2), or lim x->0+ 1/x, or lim x->inf 1/x.");
  }
  // GC3: a restriction at the end ({0 < x < 2}), an inequality, piecewise functions ({x < 0: -x, x^2}).
  const { body, condition } = restrictionOf(plainRelations(lines.at(-1)!));
  const inequality = inequalityOf(body);
  let parsed: Parsed;
  if (inequality) parsed = regionGraph(inequality, lastTyped, given.scope);
  else parsed = equationGraph(readEquation(equationSides(body).map(piecewise), lastTyped, given.scope));
  if (condition) return restricted(parsed, condition);
  return parsed;
}

/** How each comparison is typeset. */
const RELATION_TEX: Record<Relation, string> = { "<": "<", ">": ">", "<=": "\\le", ">=": "\\ge" };

/** TeX as it was written, without its dollar signs or \( \). */
function writtenTex(written: string): string {
  return written.replace(/(?<!\\)\$/g, "").replace(/^\\\(|\\\)$/g, "").trim();
}

/** An inequality in x and y (GC3): the region where it holds, shaded. */
function regionGraph(inequality: { lhs: string; op: Relation; rhs: string }, lastTyped: string, scope: Record<string, number>): Parsed {
  const left = piecewise(inequality.lhs);
  const right = piecewise(inequality.rhs);
  let lhs: MathNode;
  let rhs: MathNode;
  try {
    lhs = parse(left);
    rhs = parse(right);
  } catch (err) {
    throw new Error(`That can't be read as math: ${(err as Error).message}`);
  }
  const all = axes([...new Set([...variables(lhs, scope), ...variables(rhs, scope)])]);
  if (all.length > 2) throw new Error(`An inequality is shaded in the plane, in two variables: this one has ${all.length} (${all.join(", ")}). Give values for the others first (${all[2]} = 1).`);
  const [a, b] = planeAxes(all);
  const f = fn(parse(`(${left}) - (${right})`), [a, b], scope);
  drawable(f, grid2);
  const written = lastTyped.replace(/\s+/g, " ");
  let tex = "";
  if (isTex(written)) tex = writtenTex(written);
  else {
    try {
      tex = `${texOf(lhs)} ${RELATION_TEX[inequality.op]} ${texOf(rhs)}`;
    } catch {
      tex = "";
    }
  }
  const shown = tex ? `$${tex}$` : written;
  const strict = inequality.op.length === 1;
  const edge = strict ? "; its edge is dashed, as it isn't part of it" : "";
  return { graph: { kind: "region", x: a, y: b, f, below: inequality.op.startsWith("<"), strict }, says: `The region where ${shown} holds, shaded${edge}.`, tex, scope };
}

/**
 * A graph drawn only where its restriction holds (GC3): `y = x^2 {0 < x < 2}`. The condition may use the graph's
 * own letters (for a curve y = f(x), x and y) and the values given; elsewhere there is no value, so nothing is drawn.
 */
function restricted(p: Parsed, condition: string): Parsed {
  let node: MathNode;
  try {
    node = parse(piecewise(condition));
  } catch (err) {
    throw new Error(`The restriction in braces can't be read: ${(err as Error).message}`);
  }
  const drawn = restrictionLetters(p.graph);
  const stray = variables(node, p.scope).filter((v) => !drawn.includes(v));
  if (stray.length > 0) throw new Error(`The restriction uses ${stray.join(", ")}, which the graph doesn't: it can use ${drawn.join(", ")}, and letters given a value.`);
  const code = node.compile();
  const holds = (values: Record<string, number>): boolean => {
    try {
      return code.evaluate({ ...p.scope, ...values }) === true;
    } catch {
      return false;
    }
  };
  let conditionTex = "";
  try {
    conditionTex = texOf(node);
  } catch {
    conditionTex = "";
  }
  const where = conditionTex ? `$${conditionTex}$` : condition;
  let tex = p.tex;
  if (conditionTex && p.tex) tex = `${p.tex} \\quad \\{${conditionTex}\\}`;
  return { ...p, graph: restrictedGraph(p.graph, holds), says: `${p.says.replace(/\.$/, "")}, where ${where}.`, tex };
}

/** The letters a graph's restriction may use: its axes (a polar curve's angle by any of its names). */
function restrictionLetters(g: Graph): string[] {
  if (g.kind === "polar") return ["theta", "θ", "t", "r"];
  if (g.kind === "curve" || g.kind === "implicit2" || g.kind === "region") return [g.x, g.y];
  return [g.x, g.y, g.z];
}

/** The same graph with no value wherever the restriction doesn't hold. */
function restrictedGraph(g: Graph, holds: (values: Record<string, number>) => boolean): Graph {
  if (g.kind === "curve") {
    const f = (v: number) => {
      const y = g.f(v);
      return holds({ [g.x]: v, [g.y]: y }) ? y : NaN;
    };
    return { ...g, f };
  }
  if (g.kind === "polar") {
    const f = (a: number) => {
      const r = g.f(a);
      return holds({ theta: a, θ: a, t: a, r }) ? r : NaN;
    };
    return { ...g, f };
  }
  if (g.kind === "implicit2" || g.kind === "region") {
    const f = (a: number, b: number) => (holds({ [g.x]: a, [g.y]: b }) ? g.f(a, b) : NaN);
    return { ...g, f };
  }
  if (g.kind === "surface") {
    const f = (a: number, b: number) => {
      const z = g.f(a, b);
      return holds({ [g.x]: a, [g.y]: b, [g.z]: z }) ? z : NaN;
    };
    return { ...g, f };
  }
  const f = (a: number, b: number, c: number) => (holds({ [g.x]: a, [g.y]: b, [g.z]: c }) ? g.f(a, b, c) : NaN);
  return { ...g, f };
}

/** Is this written as a limit (typeset, or "lim x ->")? */
function looksLikeLimit(typed: string): boolean {
  return /\\lim(?![A-Za-z])/.test(typed) || /^lim(it)?\s*_?\s*[({]?\s*[A-Za-z]\w*\s*(->|→)/i.test(typed);
}

/**
 * Values for letters, given before the equation: a = 2. `written` holds the same values as they were written
 * (a = pi), for arithmetic that keeps more figures than a number holds.
 */
function givenValues(lines: string[], typed: string[]): { scope: Record<string, number>; written: [string, string][] } {
  const scope: Record<string, number> = {};
  const written: [string, string][] = [];
  lines.forEach((line, i) => {
    const m = /^([A-Za-z]\w*)\s*=\s*(.+)$/.exec(line);
    if (!m) throw new Error(`"${typed[i]}" isn't a value: give one as a = 2, on a line before the equation.`);
    let value: unknown;
    try {
      value = compile(m[2]!).evaluate({ ...scope }) as unknown;
    } catch {
      value = null;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`"${typed[i]}" isn't a number. Values (a = 2) go first, and the equation goes on the last line.`);
    scope[m[1]!] = value;
    written.push([m[1]!, m[2]!]);
  });
  return { scope, written };
}

/** The last line, read: its two sides (or its one expression), its variables, and how it is shown. */
interface Equation {
  /** The text on each side of the "=" (one, for an expression). */
  sides: string[];
  /** The left side, or null for an expression. */
  lhs: MathNode | null;
  rhs: MathNode;
  /** The left side when it is a single name (y in y = x^2). */
  lhsName: string | null;
  /** The variables of the right side. */
  rv: string[];
  /** The variables of both sides, in the order they go on the axes. */
  all: string[];
  /** As it was typed, with single spaces. */
  written: string;
  /** As TeX, to show typeset: what was written when it was written as TeX; otherwise what was read, written out. */
  tex: string;
  /** In a sentence: typeset where it can be, as written otherwise. */
  shown: string;
  scope: Record<string, number>;
}

function readEquation(sides: string[], lastTyped: string, scope: Record<string, number>): Equation {
  if (sides.length > 2) throw new Error("Write one equation (a single =).");
  let lhs: MathNode | null = null;
  let rhs: MathNode;
  try {
    if (sides.length === 2) {
      lhs = parse(sides[0]!);
      rhs = parse(sides[1]!);
    } else rhs = parse(sides[0]!);
  } catch (err) {
    throw new Error(`That can't be read as math: ${(err as Error).message}`);
  }
  const lhsName = lhs && lhs.type === "SymbolNode" ? (lhs as unknown as { name: string }).name : null;
  const rv = variables(rhs, scope);
  const all = axes([...new Set([...(lhs ? variables(lhs, scope) : []), ...rv])]);
  const written = lastTyped.replace(/\s+/g, " ");
  const tex = equationTex(written, lhs, rhs);
  const shown = tex ? `$${tex}$` : written;
  return { sides, lhs, rhs, lhsName, rv, all, written, tex, shown, scope };
}

function equationTex(written: string, lhs: MathNode | null, rhs: MathNode): string {
  if (isTex(written)) return written.replace(/(?<!\\)\$/g, "").replace(/^\\\(|\\\)$/g, "").trim();
  try {
    const tex = lhs ? `${texOf(lhs)} = ${texOf(rhs)}` : texOf(rhs);
    // A piecewise function with no piece for everywhere else has no value there (NaN, which mathjs writes as ∞): no line for it.
    return tex.replace(/\\\\\{\\infty\}, &\\quad\{\\text\{otherwise\}\}/g, "");
  } catch {
    return "";
  }
}

/** The graph of an equation or an expression, by how it is written. */
function equationGraph(eq: Equation): Parsed {
  const { lhsName, rv, scope } = eq;
  if (lhsName && !CONSTANTS.has(lhsName) && !(lhsName in scope) && !rv.includes(lhsName)) return solvedGraph(eq, lhsName);
  if (eq.lhs) return implicitGraph(eq);
  return expressionGraph(eq);
}

/** Solved for one variable: y = f(x), x = f(y), z = f(x, y), r = f(θ). */
function solvedGraph(eq: Equation, lhsName: string): Parsed {
  const { rhs, rv, tex, scope } = eq;
  if (lhsName === "r" && rv.every((v) => THETA.has(v)) && rv.length <= 1) {
    const t = rv[0] ?? "theta";
    const f = fn(rhs, [t], scope);
    drawable(f, span(24, 0, 2 * Math.PI).map((v) => [v]));
    return { graph: { kind: "polar", f }, says: `A polar curve: r as θ goes round.`, tex, scope };
  }
  if (rv.length <= 1) {
    const v = rv[0] ?? (lhsName === "x" ? "y" : "x");
    const f = fn(rhs, [v], scope);
    drawable(f, span(41).map((t) => [t]));
    return { graph: { kind: "curve", x: v, y: lhsName, f, swap: lhsName === "x" && v === "y" }, says: `${lhsName} as a function of ${v}.`, tex, scope };
  }
  if (rv.length === 2) {
    const [a, b] = axes(rv) as [string, string];
    const f = fn(rhs, [a, b], scope);
    drawable(f, grid2);
    return { graph: { kind: "surface", x: a, y: b, z: lhsName, f }, says: `A surface: ${lhsName} over ${a} and ${b}.`, tex, scope };
  }
  throw new Error(`${lhsName} depends on ${rv.length} variables (${rv.join(", ")}): a graph can show up to two. Give values for the others first (${axes(rv)[2]} = 1).`);
}

/** The two axes of an equation in at most two variables: a missing one is x or y. */
function planeAxes(all: string[]): [string, string] {
  if (all.length === 2) return all as [string, string];
  if (all[0] === "y") return ["x", "y"];
  return [all[0] ?? "x", "y"];
}

/** An equation that isn't solved for one variable: where it holds. */
function implicitGraph(eq: Equation): Parsed {
  const { sides, all, shown, tex, scope } = eq;
  const diff = parse(`(${sides[0]}) - (${sides[1]})`);
  if (all.length <= 2) {
    const [a, b] = planeAxes(all);
    const f = fn(diff, [a, b], scope);
    drawable(f, grid2);
    return { graph: { kind: "implicit2", x: a, y: b, f }, says: `The curve where ${shown} holds.`, tex, scope };
  }
  if (all.length === 3) {
    const [a, b, c] = all as [string, string, string];
    const f = fn(diff, [a, b, c], scope);
    drawable(f, grid3);
    return { graph: { kind: "implicit3", x: a, y: b, z: c, f }, says: `The surface where ${shown} holds (${all.join(", ")}).`, tex, scope };
  }
  throw new Error(`It has ${all.length} variables (${all.join(", ")}): a graph can show up to three. Give values for the others first, one a line (${all[3]} = 1).`);
}

/** An expression: a curve in one variable, a surface in two. */
function expressionGraph(eq: Equation): Parsed {
  const { rhs, rv, shown, written, tex, scope } = eq;
  if (rv.length <= 1) {
    const v = rv[0] ?? "x";
    const f = fn(rhs, [v], scope);
    drawable(f, span(41).map((t) => [t]));
    return { graph: { kind: "curve", x: v, y: "y", f, swap: false }, says: `y = ${shown} as a function of ${v}.`, tex, scope };
  }
  if (rv.length === 2) {
    const [a, b] = axes(rv) as [string, string];
    const f = fn(rhs, [a, b], scope);
    drawable(f, grid2);
    return { graph: { kind: "surface", x: a, y: b, z: "z", f }, says: `A surface: z = ${shown} over ${a} and ${b}.`, tex, scope };
  }
  throw new Error(`An expression in three variables (${rv.join(", ")}) is a value in space: write it as an equation, such as ${written} = 1, to see the surface where it holds.`);
}
