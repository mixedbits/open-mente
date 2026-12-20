import { mathEnd } from "./inlineMath.ts";

/**
 * Formulas written between `$…$` (or `$$…$$`) in a note's own text: typed, pasted, or saved before they were
 * turned into the note's formulas. They are read as the tutor's replies are (`textToDoc`), so a price's "$" stays text.
 */

/** A formula in a line of text: where it starts, where it ends (just past its closing "$"), and its LaTeX. */
export interface FormulaSpan {
  from: number;
  to: number;
  tex: string;
}

/** Where a `$$…$$` opened at `i` closes on the same line (the index of its first closing "$"), or -1. */
function displayEnd(text: string, i: number): number {
  if (!text.startsWith("$$", i)) return -1;
  const close = text.indexOf("$$", i + 2);
  if (close < 0) return -1;
  const body = text.slice(i + 2, close);
  return body.trim() && !/[$\n]/.test(body) ? close : -1;
}

/** The formulas in a text, in order. */
export function formulaSpans(text: string): FormulaSpan[] {
  const spans: FormulaSpan[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "$") continue;
    const display = displayEnd(text, i);
    if (display >= 0) {
      spans.push({ from: i, to: display + 2, tex: tidy(text.slice(i + 2, display)) });
      i = display + 1;
      continue;
    }
    const end = mathEnd(text, i);
    if (end < 0) continue;
    spans.push({ from: i, to: end + 1, tex: tidy(text.slice(i + 1, end)) });
    i = end;
  }
  return spans;
}

/** A formula's LaTeX on one line, without the spaces around it. */
const tidy = (tex: string) => tex.replace(/\s+/g, " ").trim();

/**
 * The formula just closed by the "$" typed last, at the end of `before` (the text of the line up to the caret), or
 * null. A `$$` being typed waits for its second closing "$". One that starts with a digit waits too: whether it is a
 * price ("$5-$10") depends on what comes after its "$", not typed yet; it becomes a formula when the note is opened again.
 */
export function typedFormula(before: string): { index: number; text: string; tex: string } | null {
  if (!before.endsWith("$")) return null;
  const last = formulaSpans(before).at(-1);
  if (!last || last.to !== before.length) return null;
  if (/^\$?\.?\d/.test(before.slice(last.from + 1))) return null;
  // "$$x$" is a display formula half closed, not "$" and then "$x$"; a formula just before ("$a$$x$") closed its own "$".
  const previous = formulaSpans(before.slice(0, last.from)).at(-1);
  if (before[last.from - 1] === "$" && previous?.to !== last.from) return null;
  return { index: last.from, text: before.slice(last.from), tex: last.tex };
}

type Node = { type?: string; text?: string; marks?: { type: string }[]; content?: Node[]; [k: string]: unknown };

/** A text node as its text and formulas, each piece keeping the node's marks. */
function splitText(node: Node): Node[] {
  const text = node.text ?? "";
  const spans = formulaSpans(text);
  if (!spans.length) return [node];
  const out: Node[] = [];
  const piece = (s: string) => s && out.push({ ...node, text: s });
  let at = 0;
  for (const s of spans) {
    piece(text.slice(at, s.from));
    if (s.tex) out.push({ type: "math", attrs: { tex: s.tex } });
    at = s.to;
  }
  piece(text.slice(at));
  return out;
}

/**
 * A note's document with every `$…$` left in its text as a formula, so it is shown typeset. Code (a code block, or
 * text marked as code) is kept as written. The same document comes back when there is nothing to change.
 */
export function withFormulas<T extends Record<string, unknown>>(doc: T): T {
  let changed = false;
  const walk = (node: Node): Node => {
    if (node.type === "codeBlock" || !Array.isArray(node.content)) return node;
    const content = node.content.flatMap((child) => {
      if (child.type !== "text") return [walk(child)];
      if (child.marks?.some((m) => m.type === "code")) return [child];
      const parts = splitText(child);
      if (parts.length !== 1 || parts[0] !== child) changed = true;
      return parts;
    });
    return { ...node, content };
  };
  const next = walk(doc as Node);
  return changed ? (next as T) : doc;
}
