import type { Drawn } from "../draw/drawings.ts";

/** The widest a drawing is set on paper, in points. */
const WIDEST_DRAWING = 460;

/**
 * The tallest a drawing is set, in points: a page holds about 680 below its margins, so a tall one (a figure laid out
 * top-down, FE4) fits on a page with its question's first line instead of running past the foot. One that would be too
 * small to read at that height may take a page of its own.
 */
const TALLEST_DRAWING = 520;
const PAGE_DRAWING = 640;

/**
 * The width a drawing is set at on paper: three quarters of its own size, within the widest, the tallest (a page's
 * height, with `wholePage`) and the room.
 */
export function drawingWidth(drawing: Pick<Drawn, "width" | "height">, room: number, wholePage = false): number {
  const tallest = wholePage ? PAGE_DRAWING : TALLEST_DRAWING;
  return Math.min(WIDEST_DRAWING, Math.round(drawing.width * 0.75), room, Math.floor((tallest * drawing.width) / drawing.height));
}
