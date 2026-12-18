import { evaluate, evaluateValue, type Vars } from "./expr.ts";
import type { Pt } from "./types.ts";

/** One piece of a sketch's line. */
export type Token =
  | { t: "word"; v: string }
  | { t: "num"; v: number; unit?: "s" | "ms" }
  | { t: "str"; v: string }
  | { t: "pt"; v: Pt }
  /** Three to eight numbers: a 3D point, or a mesh's face. */
  | { t: "tup"; v: number[] }
  | { t: "op"; v: string };

/** What `$name` stands for: a `repeat`'s counter or a `def`'s argument. */
export type Bindings = ReadonlyMap<string, Token>;

const OPS = ["<->", "-->", "->", "<-", "--", "&", "=", ":"];
const LABEL_MAX = 80;

/** Splits a line at `;` and drops a `#` comment, leaving quoted text alone. */
export function splitStatements(line: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote = "";
  for (const ch of line) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "“") {
      quote = ch === "“" ? "”" : '"';
      current += ch;
    } else if (ch === "#") {
      break;
    } else if (ch === ";") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * The values arithmetic can read. `leftOut`: a def's inputs the line using it left out; arithmetic reads each as empty
 * text, so `len($label)` is 0 (a name no def has is still an error).
 */
function numbersOf(bindings: Bindings, leftOut: ReadonlySet<string> = NONE): Map<string, number | string | Pt> {
  const out = new Map<string, number | string | Pt>();
  for (const name of leftOut) out.set(name, "");
  for (const [k, tok] of bindings) out.set(k, tok.t === "num" || tok.t === "pt" ? tok.v : String(tok.v));
  return out;
}

const NONE: ReadonlySet<string> = new Set();

function textOf(tok: Token): string {
  if (tok.t === "num") return String(round(tok.v));
  if (tok.t === "pt") return `(${round(tok.v[0])}, ${round(tok.v[1])})`;
  if (tok.t === "tup") return `(${tok.v.map(round).join(", ")})`;
  return tok.v;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * `$name` in a word or a label, replaced by what it is bound to. `leftOut`: a def's inputs the line using it left out,
 * read as nothing in a label (SK11), so a text with only one draws nothing.
 */
function interpolate(text: string, bindings: Bindings, leftOut: ReadonlySet<string> = NONE): string {
  return text.replace(/\$([A-Za-z_]\w*)/g, (whole, name: string) => {
    const tok = bindings.get(name);
    if (tok) return textOf(tok);
    if (leftOut.has(name)) return "";
    return whole;
  });
}

/** A label as drawn: control characters out, short, never markup (it is escaped when drawn). */
export function cleanLabel(text: string): string {
  const plain = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim();
  return plain.length > LABEL_MAX ? plain.slice(0, LABEL_MAX - 1) + "…" : plain;
}

/** The index of the bracket that closes the one at `open`, or -1. */
function closing(text: string, open: number, left: string, right: string): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === left) depth++;
    else if (text[i] === right && --depth === 0) return i;
  }
  return -1;
}

function number(text: string, vars: Vars): number {
  const v = evaluate(text, vars);
  if (typeof v === "string") throw new Error(v);
  return v;
}

function valueToken(text: string, vars: Vars): Token {
  const v = evaluateValue(text, vars);
  if (typeof v === "string") throw new Error(v);
  if (Array.isArray(v)) return { t: "pt", v };
  return { t: "num", v };
}

/** What a `let` works out to: a number, or a point from the geometry helpers. */
export function computed(text: string, bindings: Bindings, leftOut?: ReadonlySet<string>): Token {
  return valueToken(text, numbersOf(bindings, leftOut));
}

function point(inner: string, vars: Vars): number[] {
  const depthSplit: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      depthSplit.push(current);
      current = "";
    } else current += ch;
  }
  depthSplit.push(current);
  if (depthSplit.length < 2 || depthSplit.length > 8) throw new Error("a point is two numbers: (x, y), or three in 3D: (x, y, z)");
  return depthSplit.map((part) => number(part, vars));
}

/** The tokens of one statement, or an error message. */
export function lex(text: string, bindings: Bindings, leftOut?: ReadonlySet<string>): Token[] | string {
  const tokens: Token[] = [];
  // The numbers and points arithmetic can read, made once for the whole line.
  const vars = numbersOf(bindings, leftOut);
  let i = 0;
  try {
    while (i < text.length) {
      const rest = text.slice(i);
      const space = /^\s+/.exec(rest);
      if (space) {
        i += space[0].length;
        continue;
      }
      const ch = rest[0]!;
      if (ch === '"' || ch === "“") {
        const end = text.indexOf(ch === "“" ? "”" : '"', i + 1);
        if (end < 0) return "a label's quote isn't closed";
        tokens.push({ t: "str", v: interpolate(text.slice(i + 1, end), bindings, leftOut) });
        i = end + 1;
        continue;
      }
      if (ch === "(") {
        const end = closing(text, i, "(", ")");
        if (end < 0) return "a bracket isn't closed";
        const v = point(text.slice(i + 1, end), vars);
        tokens.push(v.length === 2 ? { t: "pt", v: [v[0]!, v[1]!] } : { t: "tup", v });
        i = end + 1;
        continue;
      }
      if (ch === "{") {
        const end = closing(text, i, "{", "}");
        if (end < 0) return "a { isn't closed";
        tokens.push(valueToken(text.slice(i + 1, end), vars));
        i = end + 1;
        continue;
      }
      const op = OPS.find((o) => rest.startsWith(o));
      if (op) {
        tokens.push({ t: "op", v: op });
        i += op.length;
        continue;
      }
      const num = /^-?(?:\d+(?:\.\d+)?|\.\d+)(ms|s)?(?![\w.])/.exec(rest);
      if (num) {
        const unit = num[1] as "s" | "ms" | undefined;
        tokens.push(unit ? { t: "num", v: number(num[0].slice(0, -unit.length), vars), unit } : { t: "num", v: number(num[0], vars) });
        i += num[0].length;
        continue;
      }
      const word = /^(?:3d\b|[A-Za-z_$][\w.$]*\*?)/.exec(rest);
      if (word) {
        tokens.push(wordToken(word[0], bindings));
        i += word[0].length;
        continue;
      }
      return `"${ch}" can't be read here`;
    }
  } catch (e) {
    return (e as Error).message;
  }
  return tokens;
}

/** A word, or what a lone `$name` stands for. */
function wordToken(raw: string, bindings: Bindings): Token {
  const lone = /^\$([A-Za-z_]\w*)$/.exec(raw);
  if (lone) {
    const bound = bindings.get(lone[1]!);
    if (bound) return bound;
  }
  return { t: "word", v: interpolate(raw, bindings) };
}
