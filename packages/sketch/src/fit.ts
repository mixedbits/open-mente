/**
 * How a picture is fitted to the card it is shown in (D160, DW2): scaled up or down until it reaches the card's width
 * or its greatest height, never so small that any of its text is under 11 px. Its shapes grow with it; its text and
 * strokes grow only a little (to the page's own text size), so a small sketch shown large isn't drawn with thick lines
 * and huge letters. The same rule for any sketch, wherever it is shown: the app's styles and the worksheet both use
 * these numbers.
 */

/** The tallest a picture is made in a card, in px: with a 664 px card, the proportions of the default canvas. */
export const CARD_HEIGHT = 400;
/** The smallest any of a picture's text is shown, in px. */
export const LEAST_TEXT = 11;
/** How much larger than written a picture's shapes are drawn at most: a lone dot doesn't fill its card. */
export const GROW_AT_MOST = 4;
/** How much larger than written a picture's text and strokes are drawn at most: its text is then the page's size. */
export const INK_AT_MOST = 1.25;
/** The text size a picture with no text is taken to have, so its least size is still decided. */
const USUAL_TEXT = 12;

/** A picture's own size, and the size of its smallest text. */
export interface PictureSize {
  width: number;
  height: number;
  smallestText: number;
}

function positive(value: number, otherwise: number): number {
  return Number.isFinite(value) && value > 0 ? value : otherwise;
}

/** The size the package wrote on a still's `<svg …>`, and its smallest text. */
export function sizeOfStill(svg: string): PictureSize {
  const width = Number(/^<svg [^>]*\bwidth="([\d.]+)"/.exec(svg)?.[1]);
  const height = Number(/^<svg [^>]*\bheight="([\d.]+)"/.exec(svg)?.[1]);
  let smallestText = Number.POSITIVE_INFINITY;
  for (const found of svg.matchAll(/ font-size="([\d.]+)"/g)) smallestText = Math.min(smallestText, Number(found[1]));
  return { width: positive(width, 200), height: positive(height, 120), smallestText: positive(smallestText, USUAL_TEXT) };
}

/** The least a picture is scaled: its smallest text is then 11 px. Never above 1: a picture can always be its own size. */
export function leastScale(size: PictureSize): number {
  return Math.min(1, LEAST_TEXT / positive(size.smallestText, USUAL_TEXT));
}

/**
 * How much a picture is scaled in a card `cardWidth` px wide: to the card's width or its greatest height, whichever it
 * reaches first, at most `grow` times its own size and no less than its least (it then scrolls across).
 */
export function fitScale(size: PictureSize, cardWidth: number, grow = GROW_AT_MOST): number {
  const across = positive(cardWidth, 0) / positive(size.width, 200);
  const down = CARD_HEIGHT / positive(size.height, 120);
  const fitted = Math.min(across, down, grow);
  return Math.max(fitted, leastScale(size));
}

/**
 * What a picture shown at `scale` times its own size is drawn with (the renderer's `ink`): 1 while its text and
 * strokes may grow with it, and under 1 past `most`, so that on the page they are `most` times their written size.
 * To two places, so a card a pixel wider doesn't draw it again.
 */
export function inkFor(scale: number, most = INK_AT_MOST): number {
  if (!(scale > most)) return 1;
  return Math.round((most / scale) * 100) / 100;
}
