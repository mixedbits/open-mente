import { figureDisagreements, parseGeometry } from "./geometry.ts";

/**
 * Figures that agree with their words (GM3): the geometry blocks in a text, and what code finds wrong with each.
 * A block is only ever read by the geometry grammar.
 */

/** A fenced geometry block, as the page and the worksheet find one. */
export const GEOMETRY_FENCE = /```geometry[ \t]*\n([\s\S]*?)```/gi;

/** What the geometry blocks in a text hold, in order. */
export function geometryBlocks(text: string): string[] {
  return [...text.matchAll(GEOMETRY_FENCE)].map((m) => m[1]!);
}

/** Where one block's drawing disagrees with what it states (empty when it agrees), or null when nothing in it can be drawn. */
export function blockProblems(block: string): string[] | null {
  const fig = parseGeometry(block);
  return fig ? figureDisagreements(fig) : null;
}

/**
 * Why a practice problem's figure can't be shown, or null when every figure in its text agrees (or it has none). For a
 * pack's verification: a problem whose figure disagrees fails, as one whose answer isn't proved does.
 */
export function figureFault(text: string): string | null {
  for (const block of geometryBlocks(text)) {
    const problems = blockProblems(block);
    if (!problems) return "its figure can't be drawn";
    if (problems.length) return `its figure isn't drawn as it is labelled: ${problems.join("; ")}`;
  }
  return null;
}
