/**
 * Text the engine can lay out without a browser: an estimate of how wide a string is drawn, wrapping to a width,
 * and escaping. The widths are those of a common sans-serif, taken a little wide so a label's box is never smaller
 * than its text.
 */

export const FONT_FAMILY = 'Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';

/** Advance widths of the printable ASCII characters, in thousandths of the font size, from space to tilde. */
const WIDTHS: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

const FIRST_CODE = 32;
const OTHER_WIDTH = 600;
const WIDE_WIDTH = 1000;
/** Fonts differ; the estimate errs wide so text stays inside the box measured for it. */
const SAFETY = 1.07;
const BOLD_FACTOR = 1.06;

function characterWidth(code: number): number {
  const known = WIDTHS[code - FIRST_CODE];
  if (known !== undefined) return known;
  // East Asian scripts and emoji are drawn about a full square wide.
  if (code >= 0x2e80) return WIDE_WIDTH;
  return OTHER_WIDTH;
}

/** The width a string is most likely drawn at, for setting something right beside it. */
export function likelyWidth(text: string, fontSize: number, bold: boolean = false): number {
  let total = 0;
  for (const character of text) total += characterWidth(character.codePointAt(0) ?? 0);
  const weight = bold ? BOLD_FACTOR : 1;
  return (total / 1000) * fontSize * weight;
}

/** The width to leave for a string: its likely width and a margin, so no font overruns the box measured for it. */
export function textWidth(text: string, fontSize: number, bold: boolean = false): number {
  return likelyWidth(text, fontSize, bold) * SAFETY;
}

function breakLongWord(word: string, maxWidth: number, fontSize: number, bold: boolean): string[] {
  const pieces: string[] = [];
  let piece = "";
  for (const character of word) {
    if (piece && textWidth(piece + character, fontSize, bold) > maxWidth) {
      pieces.push(piece);
      piece = "";
    }
    piece += character;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/** The text as lines no wider than `maxWidth`, at most `maxLines` of them (the last ends in an ellipsis if cut). */
export function wrapText(text: string, maxWidth: number, fontSize: number, bold: boolean, maxLines: number): string[] {
  const words: string[] = [];
  for (const word of text.split(" ")) {
    if (!word) continue;
    if (textWidth(word, fontSize, bold) > maxWidth) words.push(...breakLongWord(word, maxWidth, fontSize, bold));
    else words.push(word);
  }
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && textWidth(candidate, fontSize, bold) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1]!;
  // Cut by whole characters, so a character made of two code units is never split.
  while (last && textWidth(`${last}…`, fontSize, bold) > maxWidth) last = Array.from(last).slice(0, -1).join("");
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return kept;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text made safe to sit in SVG content or in an attribute. */
export function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character]!);
}

/**
 * A string from a spec as it will be shown: control characters and the characters that reorder or hide text are
 * dropped, runs of white space become one space, and it is cut to `limit` characters.
 */
export function cleanText(raw: string, limit: number): string {
  const visible = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/g, " ");
  const collapsed = visible.replace(/\s+/g, " ").trim();
  const characters = Array.from(collapsed);
  if (characters.length <= limit) return collapsed;
  return `${characters.slice(0, limit - 1).join("").trimEnd()}…`;
}
