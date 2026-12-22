import { fencedBlocks } from "@openmente/sketch/fences";
import type { renderFigure } from "figurefactory";

/**
 * Figure blocks (FE4, D161, D162) in a text: a fenced `figure` block holds FigureScript or legacy JSON, which FigureFactory draws.
 * These are the plain helpers; the engine itself is loaded with the first figure shown (`FigureView.tsx`).
 */

/**
 * The longest figure block read, in characters; a longer one isn't parsed. The longest spec in the engine's live runs
 * was under 9,000 characters (a four-stroke engine in four steps), so this leaves room for any picture a reply should
 * hold, and keeps a runaway block from costing a full parse and layout. The same as the gateway's
 * (`packages/gateway/src/draw/figure.ts`).
 */
export const FIGURE_CHARS = 20_000;

/** The spec of each figure block in a text, as written, read as the gateway reads them (`@openmente/sketch/fences`). */
export function figureBlocks(text: string): string[] {
  return fencedBlocks(text, "figure").map((f) => f.body);
}

/** An id for the engine's SVG from React's `useId`: letters, digits, `_` and `-` only, as the engine's ids are. */
export function figureId(reactId: string): string {
  return `fig-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;
}

/** Shown in place of a figure the engine refused; its first error follows, as text. */
export const FIGURE_FAILED = "This figure couldn't be drawn.";

/** Why a block over the limit isn't drawn, or null when it is within it. */
export function tooLong(block: string): string | null {
  if (block.length <= FIGURE_CHARS) return null;
  return `The figure is ${block.length.toLocaleString("en")} characters, over ${FIGURE_CHARS.toLocaleString("en")}.`;
}

/** A figure's still: the engine's SVG of its last step, its size and its name; or why it couldn't be drawn. */
export type FigureStill = { ok: true; svg: string; width: number; height: number; alt: string } | { ok: false; error: string };

/** What the engine named the picture (its title, or its kind), from its own `<svg … aria-label="…">`. */
function nameIn(svg: string): string {
  const label = /^<svg [^>]*aria-label="([^"]*)"/.exec(svg)?.[1];
  if (!label) return "A figure.";
  return label.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** A figure's name for its dialog: what the engine called it (its title, or its kind), from the SVG it drew. */
export function figureName(svg: string): string {
  const name = nameIn(svg).replace(/\.$/, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * A figure drawn still, as it stands after its last step, by the engine passed in (loaded by the caller, so this file
 * doesn't bring it into the page). For a picture that doesn't move: a note's image, a Sketchbook card, the phone.
 */
export function figureStill(render: typeof renderFigure, block: string, options: { theme: "light" | "dark"; id?: string; maxWidth?: number }): FigureStill {
  const spec = block.trim();
  const over = tooLong(spec);
  if (over) return { ok: false, error: over };
  const result = render(spec, options);
  if (!result.ok) return { ok: false, error: result.errors[0] ?? FIGURE_FAILED };
  return { ok: true, svg: withoutTimeline(result.svg), width: result.width, height: result.height, alt: nameIn(result.svg) };
}

/** A still's SVG without the steps' timeline the engine writes on it for the player: nothing plays in a picture. */
export function withoutTimeline(svg: string): string {
  return svg.replace(/^(<svg\b[^>]*?) data-timeline='[^']*'/, "$1");
}

/** The SVG as an image's address: an image can run nothing and reach nothing. */
export const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

type Engine = typeof import("figurefactory");
let engine: Promise<Engine> | null = null;
/** The engine, loaded the first time a figure is drawn without the page's figure view (a note, the Sketchbook). */
export const loadFigureEngine = (): Promise<Engine> =>
  (engine ??= import("figurefactory").catch((err: unknown) => {
    engine = null;
    throw err;
  }));
