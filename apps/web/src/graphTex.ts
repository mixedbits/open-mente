import { FN, WORDS } from "./graphMath.ts";

/** The text of a braced group (or a single token) at i, and where it ends. */
function readGroup(s: string, i: number): { text: string; end: number } {
  while (s[i] === " ") i++;
  if (s[i] === "{") {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) return { text: s.slice(i + 1, j), end: j + 1 };
    }
    return { text: s.slice(i + 1), end: s.length };
  }
  if (s[i] === "\\") {
    const m = /^\\[A-Za-z]+/.exec(s.slice(i));
    if (m) return { text: m[0], end: i + m[0].length };
  }
  return { text: s[i] ?? "", end: Math.min(i + 1, s.length) };
}

/** Fractions, roots, powers and subscripts, with groups read by their nesting (a fraction may hold a power or a root). */
function expand(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    const cmd = /^\\(d|t)?frac/.exec(rest);
    if (cmd) {
      const a = readGroup(s, i + cmd[0].length);
      const b = readGroup(s, a.end);
      out += `((${expand(a.text)})/(${expand(b.text)}))`;
      i = b.end;
      continue;
    }
    if (rest.startsWith("\\sqrt")) {
      let j = i + 5;
      let n: string | null = null;
      if (s[j] === "[") {
        const close = s.indexOf("]", j);
        n = s.slice(j + 1, close < 0 ? s.length : close);
        j = close < 0 ? s.length : close + 1;
      }
      const a = readGroup(s, j);
      out += n ? ` nthRoot(${expand(a.text)}, ${expand(n)})` : ` sqrt(${expand(a.text)})`;
      i = a.end;
      continue;
    }
    // \log_{b} x is log(x, b).
    const logBase = /^\\log\s*_/.exec(rest);
    if (logBase) {
      const base = readGroup(s, i + logBase[0].length);
      let j = base.end;
      while (s[j] === " ") j++;
      let arg: string;
      if (s[j] === "(" || s.startsWith("\\left(", j)) {
        const open = s.indexOf("(", j);
        let depth = 0;
        let k = open;
        for (; k < s.length; k++) {
          if (s[k] === "(") depth++;
          else if (s[k] === ")" && --depth === 0) break;
        }
        arg = s.slice(open + 1, k).replace(/\\right$/, "");
        j = k + 1;
      } else {
        const g = readGroup(s, j);
        const word = /^[0-9.]*[A-Za-z]?/.exec(s.slice(j))![0];
        arg = g.text.startsWith("\\") || s[j] === "{" ? g.text : word || g.text;
        j = g.text.startsWith("\\") || s[j] === "{" ? g.end : j + Math.max(word.length, 1);
      }
      out += ` log(${expand(arg)}, ${expand(base.text)}) `;
      i = j;
      continue;
    }
    if (s[i] === "^") {
      const a = readGroup(s, i + 1);
      out += `^(${expand(a.text)})`;
      i = a.end;
      continue;
    }
    // A subscript is part of the name: v_{0} is the variable v_0.
    if (s[i] === "_") {
      const a = readGroup(s, i + 1);
      out += `_${a.text.replace(/[^A-Za-z0-9]/g, "")}`;
      i = a.end;
      continue;
    }
    out += s[i];
    i++;
  }
  return out;
}

/** Typeset math (TeX) as mathjs reads it: enough for the formulas a lesson writes. */
export function fromTex(tex: string): string {
  let s = tex.trim().replace(/(?<!\\)\$/g, "");
  s = s
    // Braces written as braces (\{ \}: a restriction, a piecewise function, GC3) are kept as braces: others are groups.
    .replace(/\\left\s*\\\{|\\\{/g, "\u0001")
    .replace(/\\right\s*\\\}|\\\}/g, "\u0002")
    // Comparisons by name (GC3): \le, \leq, \ge, \geq, \lt, \gt, \ne.
    .replace(/\\leq?(?![A-Za-z])/g, " <= ")
    .replace(/\\geq?(?![A-Za-z])/g, " >= ")
    .replace(/\\lt(?![A-Za-z])/g, " < ")
    .replace(/\\gt(?![A-Za-z])/g, " > ")
    .replace(/\\neq?(?![A-Za-z])/g, " != ")
    .replace(/\\left|\\right/g, "")
    .replace(/\\(lvert|rvert|vert|mid)\b/g, "|")
    .replace(/\\(quad|qquad)\b/g, " ")
    .replace(/\\[,;:! ]/g, " ")
    .replace(/\\(text|mathrm|operatorname)\s*\{([^{}]*)\}/g, "$2");
  s = expand(s)
    .replace(/\\cdot|\\times/g, "*")
    .replace(/\\div/g, "/")
    .replace(/\\(arcsin|arccos|arctan|ln|sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|exp|log)\b/g, (_m, f: string) => ` ${f === "ln" ? "log" : f.startsWith("arc") ? `a${f.slice(3)}` : f} `)
    .replace(/\\([A-Za-z]+)/g, "$1")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\\/g, "")
    .replace(/\u0001/g, "{")
    .replace(/\u0002/g, "}");
  // In typeset math a run of letters is a product (mx is m times x), unless it is a function or a Greek letter.
  s = s.replace(/[A-Za-z][A-Za-z0-9_]*/g, (w) => (w.length > 1 && /^[A-Za-z]+$/.test(w) && !WORDS.has(w) ? w.split("").join("*") : w));
  return s.replace(/\s+/g, " ").trim();
}

/** A function written without brackets before a root or an absolute value ("sin sqrt(x)", "ln abs(x)", as typeset math reads) takes the whole of it: sin(sqrt(x)). */
function rootArguments(line: string): string {
  const before = new RegExp(`\\b(${FN})\\s+(?=(sqrt|nthRoot|abs)\\()`, "g");
  let out = line;
  for (let m = before.exec(out); m; m = before.exec(out)) {
    const open = out.indexOf("(", m.index + m[0].length);
    let depth = 0;
    let k = open;
    for (; k < out.length; k++) {
      if (out[k] === "(") depth++;
      else if (out[k] === ")" && --depth === 0) break;
    }
    if (k >= out.length) break;
    out = `${out.slice(0, m.index)}${m[1]}(${out.slice(m.index + m[0].length, k + 1)})${out.slice(k + 1)}`;
    before.lastIndex = m.index + m[1]!.length + 1;
  }
  return out;
}

/** What is written by hand, as mathjs reads it: ln, sin^2 x, sin x, f(x) = …, and a letter before brackets as a product. */
export function normalize(line: string): string {
  return (
    // Bars are an absolute value: |x|, 2|x - 1|. (Not the "or" between two comparisons.)
    rootArguments(line.replace(/\bln\b/g, "log").replace(/\|([^|<>=]+)\|/g, " abs($1)"))
      .replace(/\bln\b/g, "log")
      // sin^2 x and sin^(2)(x) are (sin x)^2.
      .replace(new RegExp(`\\b(${FN})\\s*\\^\\s*(\\([^()]*\\)|[0-9.]+)\\s*(\\([^()]*\\)|[0-9.]*[A-Za-z_]\\w*|[0-9.]+)`, "g"), (_m, f: string, p: string, a: string) => `${f}(${a.replace(/^\((.*)\)$/, "$1")})^${p}`)
      // A function written without brackets (sin x, log 2x) takes the next letter or number.
      .replace(new RegExp(`\\b(${FN})\\s+([0-9.]*[A-Za-z_]\\w*|[0-9.]+)`, "g"), "$1($2)")
      // f(x) = … is y = …; r(θ) = … is r = …; x(t) = … is x = ….
      .replace(/^([A-Za-z])\s*\(\s*([A-Za-z]\w*)\s*\)\s*=/, (_m, f: string) => (/[fghFGH]/.test(f) ? "y =" : `${f} =`))
      // A single letter before brackets is a product, as written by hand: x(x + 1), 2x(x + 1). (Not the last
      // letter of a name: sin(, log1p(.)
      .replace(/([A-Za-z_]?)([0-9.]*)([A-Za-z])\s*\(/g, (m, name: string, n: string, letter: string) => (name ? m : `${n}${letter}*(`))
  );
}

/** Is this written as typeset math (TeX)? */
export const isTex = (text: string): boolean => /\\[A-Za-z]|\\\(|\$/.test(text);

/** What was typed, typeset or by hand, as mathjs reads it. */
export const asMath = (text: string): string => normalize(isTex(text) ? fromTex(text) : text);
