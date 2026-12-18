/**
 * Arithmetic in a sketch: `{$i * 12 + 4}`, `({cos($a) * 30}, 40)`. Read by this small parser, never run: numbers,
 * `$` variables, + − × ÷ ^, brackets, and a few functions (angles in degrees). Anything else is an error.
 */

export type Vars = ReadonlyMap<string, number | string>;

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

const LIMIT = 10_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The value of an expression, or an error message. */
export function evaluate(text: string, vars: Vars): number | string {
  // Braces are brackets here, so `({$a * 2}, 4)` reads as `(($a * 2), 4)`.
  const tokens = text.replace(/\{/g, "(").replace(/\}/g, ")").match(/\d+(?:\.\d+)?|\.\d+|\$?[A-Za-z_]\w*|[-+*/^(),]|\S/g) ?? [];
  let at = 0;

  const peek = () => tokens[at];
  const take = () => tokens[at++];

  function primary(): number {
    const t = take();
    if (t === undefined) throw new Error("an expression ends too soon");
    if (t === "(") {
      const v = sum();
      if (take() !== ")") throw new Error("a bracket isn't closed");
      return v;
    }
    if (t === "-") return -power();
    if (t === "+") return power();
    if (/^[\d.]/.test(t)) return Number(t);
    if (t.startsWith("$")) return variable(t.slice(1));
    if (t === "pi") return Math.PI;
    const fn = FUNCTIONS[t];
    if (fn) return call(t, fn);
    throw new Error(`"${t}" can't be used in arithmetic`);
  }

  function variable(name: string): number {
    const v = vars.get(name);
    if (typeof v !== "number") throw new Error(`$${name} isn't a number here`);
    return v;
  }

  function call(name: string, fn: (...a: number[]) => number): number {
    if (take() !== "(") throw new Error(`${name} needs brackets`);
    const args = [sum()];
    while (peek() === ",") {
      take();
      args.push(sum());
    }
    if (take() !== ")") throw new Error(`${name}'s bracket isn't closed`);
    return fn(...args);
  }

  function power(): number {
    const base = primary();
    if (peek() !== "^") return base;
    take();
    return base ** power();
  }

  function product(): number {
    let v = power();
    while (peek() === "*" || peek() === "/") {
      const op = take();
      const right = power();
      v = op === "*" ? v * right : v / right;
    }
    return v;
  }

  function sum(): number {
    let v = product();
    while (peek() === "+" || peek() === "-") {
      const op = take();
      const right = product();
      v = op === "+" ? v + right : v - right;
    }
    return v;
  }

  try {
    const v = sum();
    if (at < tokens.length) return `"${tokens[at]}" doesn't belong in arithmetic`;
    if (!Number.isFinite(v)) return "the arithmetic has no finite value";
    if (Math.abs(v) > LIMIT) return `a number is larger than ${LIMIT}`;
    return v;
  } catch (e) {
    return (e as Error).message;
  }
}
