import type { Drawn } from "../draw/drawings.ts";
import { geometryIn } from "../draw/geometry.ts";
import { geometryBlocks } from "../draw/geometry-blocks.ts";

/** A geometry figure of a question, drawn for the phone, with the statements it was drawn from (how the page finds it). */
export type PhoneFigure = Drawn & { block: string };

/**
 * The geometry figures in a question's prompt, drawn here (GM2): the phone page has no gateway to ask, so they go to it
 * with the question, encrypted like the rest of it. A block that can't be drawn is left out, and the phone shows it as
 * written. The SVG is the gateway's own drawing: nothing of the block is in it but cleaned, escaped labels.
 */
export function phoneFigures(prompt: string): PhoneFigure[] {
  const figures: PhoneFigure[] = [];
  for (const written of geometryBlocks(prompt)) {
    const block = written.trim();
    if (figures.some((f) => f.block === block)) continue;
    const drawn = geometryIn(block);
    if (drawn) figures.push({ block, ...drawn });
  }
  return figures;
}
