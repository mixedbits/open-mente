import { createHash } from "node:crypto";
import type { Drawn } from "../draw/drawings.ts";
import { geometryIn } from "../draw/geometry.ts";
import { geometryBlocks } from "../draw/geometry-blocks.ts";
import { figureBlocks, figureIn } from "../draw/figure.ts";
import { sketchBlocks, sketchIn } from "../draw/sketch.ts";

/**
 * A figure of a question, drawn for the phone, with the statements it was drawn from (how the page finds it). `sketch`:
 * it is a sketch's still (SK2), not a geometry figure; `figure`: a figure block's still (FE4).
 */
export type PhoneFigure = Drawn & { block: string; sketch?: true; figure?: true; /** Names the still, so the phone needn't be sent it again (FE4). */ id: string };

/** A still the phone already has, named only: it keeps the pictures it was sent and shows that one again. */
export type KeptFigure = { id: string; kept: true };

/** The width a figure is laid out to for the phone: under 560 its labels go in a numbered key, readable on a narrow screen. */
const PHONE_FIGURE_WIDTH = 480;

/**
 * The largest figure still sent to the phone, in characters of SVG: a typical one is under 60,000; a very large one
 * (a forest of trees, solids turned from many profiles) is 2,000,000, which every poll would carry again. The phone
 * says such a figure is shown on the computer.
 */
export const PHONE_FIGURE_CHARS = 400_000;

/** A short name for a still: the same picture has the same name, poll after poll. */
const idOf = (kind: string, block: string) => createHash("sha256").update(`${kind}\n${block}`).digest("hex").slice(0, 16);

/** The most figures a question sends: a problem gives one; the rest are shown as written. */
export const FIGURES_MAX = 3;
/** How many questions' figures are kept drawn: the phone asks for its questions every few seconds. */
const CACHE_MAX = 50;
const drawnFor = new Map<string, PhoneFigure[]>();

function drawFigures(prompt: string): PhoneFigure[] {
  const figures: PhoneFigure[] = [];
  for (const written of geometryBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block)) continue;
    const drawn = geometryIn(block);
    if (drawn) figures.push({ block, ...drawn, id: idOf("geometry", block) });
  }
  // Sketches (SK2) as they end: nothing moves on the phone.
  for (const written of sketchBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block && f.sketch)) continue;
    const drawn = sketchIn(block);
    if (drawn) figures.push({ block, ...drawn, sketch: true, id: idOf("sketch", block) });
  }
  // Figures (FE4) as they end, light, as the page around them is.
  for (const written of figureBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block && f.figure)) continue;
    const drawn = figureIn(block, { maxWidth: PHONE_FIGURE_WIDTH });
    if (drawn && drawn.svg.length <= PHONE_FIGURE_CHARS) figures.push({ block, ...drawn, figure: true, id: idOf("figure", block) });
  }
  return figures;
}

/**
 * The geometry figures, sketches and figure blocks in a question's prompt, drawn here (GM2, SK2, FE4): the phone page has no gateway to
 * ask, so they go to it with the question, encrypted like the rest of it. A block that can't be drawn is left out, and
 * the phone shows it as written. The SVG is the gateway's own drawing: nothing of the block is in it but cleaned,
 * escaped labels. Kept by prompt, the oldest forgotten first, so the phone's asking again doesn't draw them again.
 */
export function phoneFigures(prompt: string): PhoneFigure[] {
  const kept = drawnFor.get(prompt);
  if (kept) return kept;
  const figures = drawFigures(prompt);
  if (drawnFor.size >= CACHE_MAX) {
    const oldest = drawnFor.keys().next().value;
    if (oldest !== undefined) drawnFor.delete(oldest);
  }
  drawnFor.set(prompt, figures);
  return figures;
}

/**
 * A question's figures as sent to the phone this time: each it already has (`has`, the names it says it keeps) is
 * named only, so an unchanged still isn't sent again with every poll.
 */
export function figuresFor(prompt: string, has: ReadonlySet<string>): (PhoneFigure | KeptFigure)[] {
  return phoneFigures(prompt).map((f) => (has.has(f.id) ? { id: f.id, kept: true as const } : f));
}
