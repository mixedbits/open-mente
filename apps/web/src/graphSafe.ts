import { parse, type MathNode } from "mathjs";

/**
 * What the Graph tab's reader lets mathjs work out (GC7). The reader knows far more than a calculator: lists and
 * ranges (`range(0, 1e9)` builds a billion numbers, and took minutes), matrices, assignments, strings, units and
 * functions that do the reader's own work. What is typed (and what a lesson's formula holds) is kept to a
 * calculator's arithmetic: numbers, letters, the operations, comparisons and `a ? b : c`, and the functions below.
 * Anything else stops with a plain message before anything is worked out.
 */

/** What isn't arithmetic: said as it is wherever it is found (a value, a limit, a function). */
export class NotArithmetic extends Error {}

/** A calculator's functions, by mathjs's names. */
const FUNCTIONS = new Set([
  "sin", "cos", "tan", "sec", "csc", "cot", "asin", "acos", "atan", "atan2", "asec", "acsc", "acot",
  "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "sech", "csch", "coth",
  "exp", "log", "log10", "log2", "sqrt", "cbrt", "nthRoot", "abs", "floor", "ceil", "round", "sign",
  "min", "max", "mod", "factorial", "gamma", "erf",
]);

/** The longest formula read, and the most parts one may have: beyond them it would be slow to work out at every point. */
const LENGTH_MAX = 5000;
const PARTS_MAX = 800;

/** The kinds of part a formula may be made of. */
const KINDS = new Set(["OperatorNode", "ParenthesisNode", "ConstantNode", "SymbolNode", "FunctionNode", "ConditionalNode", "RelationalNode"]);

/** What a kind of part is called in a message. */
const KIND_SAID: Record<string, string> = {
  ArrayNode: "a list in square brackets",
  RangeNode: "a range (a:b)",
  AccessorNode: "a part of a value (a[1], a.b)",
  IndexNode: "an index",
  ObjectNode: "an object in braces",
  AssignmentNode: "an assignment",
  FunctionAssignmentNode: "a function defined inside a formula",
  BlockNode: "several formulas in one",
};

/** Throws with a plain reason when a formula holds something a calculator doesn't do; returns it otherwise. */
export function inert(node: MathNode): MathNode {
  let parts = 0;
  node.traverse((n) => {
    parts++;
    if (!KINDS.has(n.type)) throw new NotArithmetic(`The graph reads arithmetic only, not ${KIND_SAID[n.type] ?? "that"}.`);
    if (n.type === "ConstantNode" && typeof (n as unknown as { value: unknown }).value === "string") throw new NotArithmetic("The graph reads numbers, not text in quotes.");
    if (n.type === "FunctionNode") {
      const name = (n as unknown as { fn: MathNode }).fn;
      const called = name.type === "SymbolNode" ? (name as unknown as { name: string }).name : "";
      if (!FUNCTIONS.has(called)) throw new NotArithmetic(`${called || "That"} isn't a function the graph knows: it knows a calculator's (sin, sqrt, log, abs, floor, …).`);
    }
  });
  if (parts > PARTS_MAX) throw new NotArithmetic("That formula is too long to draw quickly: split it, or give parts of it a name (a = …).");
  return node;
}

/** A formula read as the Graph tab reads it: by mathjs, then kept to arithmetic (`inert`). */
export function parseInert(text: string): MathNode {
  if (text.length > LENGTH_MAX) throw new NotArithmetic("That formula is too long to draw quickly: split it, or give parts of it a name (a = …).");
  return inert(parse(text));
}

/**
 * A stop-watch over a graph's functions: once the time is up, every further value is NaN at once, and `state.over`
 * says so. (A tutor's graph is given a little time; the Graph tab more.)
 */
export function budget(ms: number) {
  const end = performance.now() + ms;
  let n = 0;
  const state = { over: false };
  const timed = <A extends number[]>(f: (...a: A) => number) => (...a: A): number => {
    if (state.over) return NaN;
    if ((++n & 127) === 0 && performance.now() > end) {
      state.over = true;
      return NaN;
    }
    return f(...a);
  };
  return { state, timed };
}
