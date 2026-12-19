/**
 * A function of `x` written as text (`sin(x) + x^2 / 4`), read into a tree of closures. It is never evaluated as
 * code: the reader knows numbers, `x`, `pi`, `e`, five operators and a fixed list of functions, and nothing else.
 * Length is capped by the spec's limits and nesting here, so reading and evaluating are both bounded.
 */

export type Fn = (x: number) => number;

const FUNCTIONS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  log2: Math.log2,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
};

const MAX_DEPTH = 40;

interface Reader {
  text: string;
  at: number;
  depth: number;
}

class ExprError extends Error {}

function skipSpaces(reader: Reader): void {
  while (reader.text[reader.at] === " ") reader.at += 1;
}

function peek(reader: Reader): string {
  skipSpaces(reader);
  return reader.text[reader.at] ?? "";
}

function take(reader: Reader, ch: string): boolean {
  if (peek(reader) !== ch) return false;
  reader.at += 1;
  return true;
}

function readSum(reader: Reader): Fn {
  let left = readProduct(reader);
  for (;;) {
    if (take(reader, "+")) {
      const a = left;
      const b = readProduct(reader);
      left = (x) => a(x) + b(x);
    } else if (take(reader, "-")) {
      const a = left;
      const b = readProduct(reader);
      left = (x) => a(x) - b(x);
    } else {
      return left;
    }
  }
}

function startsValue(ch: string): boolean {
  return /[a-zA-Z(]/.test(ch);
}

function readProduct(reader: Reader): Fn {
  let left = readSigned(reader);
  for (;;) {
    if (take(reader, "*")) {
      const a = left;
      const b = readSigned(reader);
      left = (x) => a(x) * b(x);
    } else if (take(reader, "/")) {
      const a = left;
      const b = readSigned(reader);
      left = (x) => a(x) / b(x);
    } else if (startsValue(peek(reader))) {
      // `2x` and `3(x + 1)` multiply, as they do on paper.
      const a = left;
      const b = readPower(reader);
      left = (x) => a(x) * b(x);
    } else {
      return left;
    }
  }
}

function readSigned(reader: Reader): Fn {
  if (take(reader, "-")) {
    const inner = readSigned(reader);
    return (x) => -inner(x);
  }
  take(reader, "+");
  return readPower(reader);
}

function readPower(reader: Reader): Fn {
  const base = readAtom(reader);
  skipSpaces(reader);
  const doubled = reader.text.startsWith("**", reader.at);
  if (doubled) reader.at += 2;
  if (!doubled && !take(reader, "^")) return base;
  const exponent = readSigned(reader);
  return (x) => Math.pow(base(x), exponent(x));
}

function readAtom(reader: Reader): Fn {
  reader.depth += 1;
  if (reader.depth > MAX_DEPTH) throw new ExprError("nested too deep");
  const ch = peek(reader);
  let result: Fn;
  if (take(reader, "(")) {
    result = readSum(reader);
    if (!take(reader, ")")) throw new ExprError("a `)` is missing");
  } else if (/[0-9.]/.test(ch)) {
    const match = /^[0-9]*\.?[0-9]+(e[-+]?[0-9]+)?|^[0-9]+\./i.exec(reader.text.slice(reader.at));
    if (match === null) throw new ExprError("a number is not written right");
    reader.at += match[0].length;
    const value = Number(match[0]);
    result = () => value;
  } else if (/[a-zA-Z]/.test(ch)) {
    const match = /^[a-zA-Z][a-zA-Z0-9]*/.exec(reader.text.slice(reader.at));
    const name = (match?.[0] ?? "").toLowerCase();
    reader.at += name.length;
    result = readNamed(reader, name);
  } else {
    throw new ExprError(ch === "" ? "it ends too soon" : `"${ch}" is not understood`);
  }
  reader.depth -= 1;
  return result;
}

function readNamed(reader: Reader, name: string): Fn {
  if (name === "x") return (x) => x;
  if (name === "pi") return () => Math.PI;
  if (name === "e") return () => Math.E;
  const fn = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
  if (fn === undefined) throw new ExprError(`"${name}" is not a function this plots`);
  if (!take(reader, "(")) throw new ExprError(`${name} needs brackets: ${name}(x)`);
  const inner = readSum(reader);
  if (!take(reader, ")")) throw new ExprError("a `)` is missing");
  return (x) => fn(inner(x));
}

/** Reads `text` into a function of x, or says why it cannot be read. */
export function compile(text: string): { fn: Fn | undefined; error: string } {
  const reader: Reader = { text, at: 0, depth: 0 };
  try {
    const fn = readSum(reader);
    if (peek(reader) !== "") return { fn: undefined, error: `"${peek(reader)}" is not understood` };
    return { fn, error: "" };
  } catch (error) {
    if (error instanceof ExprError) return { fn: undefined, error: error.message };
    throw error;
  }
}
