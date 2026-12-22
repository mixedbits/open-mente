import { fencedBlocks, withoutFencedBlocks } from "@openmente/sketch/fences";
import { formatSpec, normalise, renderFigure } from "figurefactory";
import type { Drawn } from "./drawings.ts";

/**
 * Figures (FE4, D161, D162): a fenced `figure` block holds FigureScript or legacy JSON, which FigureFactory reads and draws. Nothing of
 * the spec becomes markup but what the engine wrote: it parses the spec as data, validates it against closed lists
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

/** The spec of each figure block in a text, as written, with where its fence starts (`@openmente/sketch/fences`: the page reads them the same way). */
export function figureBlocksAt(text: string): { block: string; at: number }[] {
  return fencedBlocks(text, "figure").map((f) => ({ block: f.body, at: f.at }));
}

/** The spec of each figure block in a text, as written. */
export function figureBlocks(text: string): string[] {
  return figureBlocksAt(text).map((f) => f.block);
}

/** The text with its figure blocks taken out, and one left open at the end (cut off) too. */
export function withoutFigureBlocks(text: string): string {
  return withoutFencedBlocks(text, "figure");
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
  return { svg: withoutTimeline(drawn.svg), width: drawn.width, height: drawn.height, alt: nameIn(drawn.svg) ?? "A figure." };
}

/** A still's SVG without the steps' timeline the engine writes on it for the player: nothing plays in a still. */
export function withoutTimeline(svg: string): string {
  return svg.replace(/^(<svg\b[^>]*?) data-timeline='[^']*'/, "$1");
}

/**
 * A figure's name for the Sketchbook: its title, or "A figure". Read from the spec, not drawn: the engine's reader
 * takes a moment where drawing a large figure takes a long one. Null when the reader refuses the spec, or it is over
 * the limit.
 */
export function figureName(block: string): string | null {
  const spec = block.trim();
  if (!spec || spec.length > FIGURE_CHARS) return null;
  const read = normalise(spec);
  if (!read.ok) return null;
  const title = typeof read.spec.title === "string" ? read.spec.title.trim() : "";
  return title || "A figure";
}

/** Only engine-written rows may cross from a structured field or correction into Markdown. */
export function safeScript(input: string): string | null {
  if (input.length > FIGURE_CHARS || /^[^\S\n\r]*(?:```|~~~)/m.test(input)) return null;
  const result = formatSpec(input);
  if (!result.ok || result.warnings.length || result.text.length > FIGURE_CHARS) return null;
  return /^[^\S\n\r]*(?:```|~~~)/m.test(result.text) ? null : result.text;
}
