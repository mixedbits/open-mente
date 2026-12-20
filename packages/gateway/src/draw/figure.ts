import { renderFigure } from "figurefactory";
import type { Drawn } from "./drawings.ts";

/**
 * Figures (FE4, D161, D162): a fenced `figure` block holds a JSON spec, which FigureFactory reads and draws. Nothing of
 * the spec becomes markup but what the engine wrote: it parses the spec as JSON, validates it against closed lists
 * and escapes all text. Here only the still (the last step, light) is made, for paper, the phone and the Sketchbook's
 * name; the page mounts the engine's result with its player.
 */

/**
 * The longest figure block read, in characters; a longer one isn't parsed and shows that it couldn't be drawn. The
 * engine takes up to 200,000, but the longest spec written in its live runs was under 9,000 (a four-stroke engine in
 * four steps), so 20,000 leaves room for any picture a reply should hold while keeping a runaway reply's block from
 * costing a full parse and layout wherever the text is shown.
 */
export const FIGURE_CHARS = 20_000;

/**
 * A figure block in Markdown. Its closing fence is looked for at the start of a line first: JSON can't hold a raw line
 * break inside a string, so a "```" within a label never ends the block. When there is no such fence before the next
 * line that starts with one, the first "```" anywhere ends it, as for other blocks. (The page reads it the same way:
 * `apps/web/src/figureBlock.ts`.)
 */
const FIGURE_BLOCK = /```figure[ \t]*\n(?:((?:(?!\n```)[\s\S])*)\n```(?=[ \t]*(?:\n|$))|([\s\S]*?)```)/gi;

/** The spec of each figure block in a text, as written, with where its fence starts. */
export function figureBlocksAt(text: string): { block: string; at: number }[] {
  return [...text.matchAll(FIGURE_BLOCK)].map((m) => ({ block: m[1] ?? m[2] ?? "", at: m.index }));
}

/** The spec of each figure block in a text, as written. */
export function figureBlocks(text: string): string[] {
  return figureBlocksAt(text).map((f) => f.block);
}

/** The text with its figure blocks taken out, and one left open at the end (cut off) too. */
export function withoutFigureBlocks(text: string): string {
  return text.replace(FIGURE_BLOCK, "").replace(/```figure[ \t]*\n[\s\S]*$/i, "");
}

/** Whether a text has a figure fence on a line of its own (closed or not). */
export function hasFigureFence(text: string): boolean {
  return /```figure[ \t]*\n/i.test(text);
}

/** The engine's result for a block, or its first error; a block over the limit isn't parsed. */
export function drawFigure(block: string, options: { print?: boolean; maxWidth?: number } = {}): { ok: true; svg: string; width: number; height: number } | { ok: false; error: string } {
  const spec = block.trim();
  if (spec.length > FIGURE_CHARS) return { ok: false, error: `The figure is ${spec.length} characters, over ${FIGURE_CHARS}.` };
  const result = renderFigure(spec, { theme: "light", ...options });
  if (!result.ok) return { ok: false, error: result.errors[0] ?? "The figure couldn't be drawn." };
  return { ok: true, svg: result.svg, width: result.width, height: result.height };
}

/** What the engine named the picture (its title, from the spec), from its own `<svg … aria-label="…">`. */
function nameIn(svg: string): string | null {
  const label = /^<svg [^>]*aria-label="([^"]*)"/.exec(svg)?.[1];
  if (!label) return null;
  return label.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim() || null;
}

/**
 * A figure as a still picture (its last step, light), with its name for alt text: for the phone and paper, where
 * nothing moves. `print`: drawn with nothing a PDF converter drops (no filter). Null when the engine refused it.
 */
export function figureIn(block: string, options: { print?: boolean; maxWidth?: number } = {}): Drawn | null {
  const drawn = drawFigure(block, options);
  if (!drawn.ok) return null;
  return { svg: drawn.svg, width: drawn.width, height: drawn.height, alt: nameIn(drawn.svg) ?? "A figure." };
}

/** A figure's name for the Sketchbook: its title, or what the engine calls it ("Flow diagram"). Null when it can't be drawn. */
export function figureName(block: string): string | null {
  const drawn = figureIn(block);
  if (!drawn) return null;
  const name = drawn.alt.replace(/\.$/, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}
