import { callHelper, HELPERS, type Value } from "./construct.ts";
import type { Pt } from "./types.ts";

/**
 * Arithmetic in a sketch: `{$i * 12 + 4}`, `({cos($a) * 30}, 40)`. Read by this small parser, never run: numbers,
 * `$` variables, + − × ÷ ^, brackets, and a few functions (angles in degrees). Anything else is an error.
 * A value can also be a point, `(x, y)`, given to and made by the geometry helpers (`construct.ts`).
 */

export type Vars = ReadonlyMap<string, number | string | Pt>;

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: (d) => Math.sin(toRadians(d)),
  cos: (d) => Math.cos(toRadians(d)),
  tan: (d) => Math.tan(toRadians(d)),
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  min: Math.min,
  max: Math.max,
};

/** The largest number arithmetic gives, either way. */
export const LIMIT = 10_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The number an expression works out to, or an error message. */
export function evaluate(text: string, vars: Vars): number | string {
  const v = evaluateValue(text, vars);
  if (Array.isArray(v)) return "a point can't be used as a number here";
  return v;
}

function numeric(v: Value): number {
  if (Array.isArray(v)) throw new Error("a point can't be used in arithmetic");
  return v;
}

/** The number or point an expression works out to, or an error message. */
export function evaluateValue(text: string, vars: Vars): Value | string {
  // Braces are brackets here, so `({$a * 2}, 4)` reads as `(($a * 2), 4)`.
  const tokens = text.replace(/\{/g, "(").replace(/\}/g, ")").match(/\d+(?:\.\d+)?|\.\d+|\$?[A-Za-z_]\w*|[-+*/^(),]|\S/g) ?? [];
  let at = 0;

  const peek = () => tokens[at];
  const take = () => tokens[at++];

  function primary(): Value {
    const t = take();
    if (t === undefined) throw new Error("an expression ends too soon");
    if (t === "(") return bracket();
    if (t === "-") return -numeric(power());
    if (t === "+") return numeric(power());
    if (/^[\d.]/.test(t)) return Number(t);
    if (t.startsWith("$")) return variable(t.slice(1));
    if (t === "pi") return Math.PI;
    if (t === "len") return lengthOf();
    if (Object.hasOwn(FUNCTIONS, t)) return FUNCTIONS[t]!(...args(t).map(numeric));
    if (Object.hasOwn(HELPERS, t)) return callHelper(t, args(t));
    throw new Error(`"${t}" can't be used in arithmetic`);
  }

  /** A bracketed value, or a point: `(x, y)`. */
  function bracket(): Value {
    const v = sum();
    let out = v;
    if (peek() === ",") {
      take();
      out = [numeric(v), numeric(sum())];
    }
    if (take() !== ")") throw new Error("a bracket isn't closed");
    return out;
  }

  function variable(name: string): Value {
    const v = vars.get(name);
    if (typeof v === "string" || v === undefined) throw new Error(`$${name} isn't a number here`);
    return v;
  }

  /** `len($label)`: how many characters a def's text input has, to size a shape to its label. */
  function lengthOf(): number {
    const [open, name, close] = [take(), take(), take()];
    if (open !== "(" || !name?.startsWith("$") || close !== ")") throw new Error("write len as: len($label)");
    const v = vars.get(name.slice(1));
    if (v === undefined || Array.isArray(v)) throw new Error(`${name} isn't text here`);
    return String(v).length;
  }

  /** A function's inputs, in brackets after its name. */
  function args(name: string): Value[] {
    if (take() !== "(") throw new Error(`${name} needs brackets`);
    const list = [sum()];
    while (peek() === ",") {
      take();
      list.push(sum());
    }
    if (take() !== ")") throw new Error(`${name}'s bracket isn't closed`);
    return list;
  }

  function power(): Value {
    const base = primary();
    if (peek() !== "^") return base;
    take();
    return numeric(base) ** numeric(power());
  }

  function product(): Value {
    let v = power();
    while (peek() === "*" || peek() === "/") {
      const op = take();
      const left = numeric(v);
      const right = numeric(power());
      v = op === "*" ? left * right : left / right;
    }
    return v;
  }

  function sum(): Value {
    let v = product();
    while (peek() === "+" || peek() === "-") {
      const op = take();
      const left = numeric(v);
      const right = numeric(product());
      v = op === "+" ? left + right : left - right;
    }
    return v;
  }

  try {
    const v = sum();
    if (at < tokens.length) return `"${tokens[at]}" doesn't belong in arithmetic`;
    const parts = Array.isArray(v) ? v : [v];
    if (!parts.every(Number.isFinite)) return "the arithmetic has no finite value";
    if (parts.some((part) => Math.abs(part) > LIMIT)) return `a number is larger than ${LIMIT}`;
    return v;
  } catch (e) {
    return (e as Error).message;
  }
}
