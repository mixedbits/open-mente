import { read, SKETCH_HELP, still } from "@openmente/sketch";
import type { Drawn } from "./drawings.ts";

/**
 * The sketchbook in the tutors (SK2, D139). A tutor is told the drawing language only in a turn that asks for a
 * picture, after the learner's words: its instructions stay the same from one turn to the next, so a provider's cache
 * of them (and of a research space's copies, RT1) still holds.
 */

/**
 * Words that ask for a picture: draw, sketch, visualize, diagram, "show me", and the same in Spanish, Portuguese,
 * French, German and Italian. "Show" alone is too common to count ("show that x = 2"). A word only counts whole:
 * "drawback" and "withdraw" don't.
 */
const DRAW_WORDS = [
  // English
  "draw(?:s|n|ing)?",
  "drew",
  "sketch\\p{L}*",
  "visuali[sz]\\p{L}*",
  "diagram\\p{L}*",
  "show (?:me|us)",
  // Spanish, Portuguese, French, German, Italian: draw, sketch, show me
  "dib[uú]j\\p{L}*",
  "desenh\\p{L}*",
  "dessin\\p{L}*",
  "zeichn\\p{L}*",
  "skizz\\p{L}*",
  "disegn\\p{L}*",
  "mu[eé]strame",
  "mostra(?:-me|mi)",
  "montre[- ]moi",
  "zeig(?:e)? mir",
];
const ASKS_TO_DRAW = new RegExp(`(?<![\\p{L}\\p{N}])(?:${DRAW_WORDS.join("|")})(?![\\p{L}\\p{N}])`, "iu");

/** Whether a learner's turn asks for something to be drawn. */
export function asksToDraw(text: string): boolean {
  return ASKS_TO_DRAW.test(text);
}

/** What a turn that asks for a picture carries after the learner's words. */
function sketchNote(placement: string): string {
  const where = placement ? ` ${placement}` : "";
  return `\n\n(The learner asks for a picture. ${SKETCH_HELP}${where})`;
}

/**
 * The sketch help for a turn, to add after the learner's words: empty unless they ask for a picture. `placement`: where
 * a tutor that replies in JSON puts the block.
 */
export function sketchHelpFor(asked: string, placement = ""): string {
  if (!asksToDraw(asked)) return "";
  return sketchNote(placement);
}

/**
 * The help's tokens, at about four characters a token (with the longest placement): what a turn that asks for a
 * picture adds to its input, counted at the high end of a tutor's estimate.
 */
export const SKETCH_HELP_TOKENS = Math.ceil((sketchNote("").length + 300) / 4);

/** A sketch block in Markdown: its fence, on a line of its own, and its lines up to the closing fence. */
const SKETCH_BLOCK = /```sketch[ \t]*\n([\s\S]*?)```/gi;

/** The lines of each sketch block in a text, as written. */
export function sketchBlocks(text: string): string[] {
  return [...text.matchAll(SKETCH_BLOCK)].map((m) => m[1] ?? "");
}

/** The size the package gives the picture, from its own `<svg …>` (written by code, so always there). */
function sizeOf(svg: string): { width: number; height: number } {
  const size = /^<svg [^>]*width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  return { width: Number(size?.[1] ?? 200), height: Number(size?.[2] ?? 120) };
}

/**
 * A sketch as a still picture, as it ends, with its words: for the phone and paper, where nothing moves. Null when
 * nothing in it could be drawn. The SVG is built by the package from numbers and escaped labels only.
 */
export function sketchIn(block: string): Drawn | null {
  const scene = read(block);
  if (scene.items.length === 0) return null;
  const { svg, words } = still(scene);
  return { svg, ...sizeOf(svg), alt: words || "A sketch." };
}
