/**
 * Whether the figure being drawn is for paper. A figure for paper uses nothing a converter to PDF commonly drops:
 * no filter, and no `paint-order`, without which the outline round a piece of text is painted over its letters.
 * It is set for the length of one draw, like the marks of a figure with steps.
 */
let forPaper = false;

export function setPrinting(on: boolean): void {
  forPaper = on;
}

export function printing(): boolean {
  return forPaper;
}

/**
 * Something outlined in the colour of the page so that what is behind it stops short: its outline first and the
 * thing itself over it. On screen that is one element with `paint-order`; on paper it is two, in that order.
 * `open` is the element up to its paint (`<text x="…"`), `close` what follows (`>label</text>`).
 */
export function outlined(open: string, outline: string, fill: string, close: string): string {
  if (!forPaper) return `${open}${outline} paint-order="stroke" fill="${fill}"${close}`;
  return `${open}${outline} fill="none"${close}${open} fill="${fill}"${close}`;
}
