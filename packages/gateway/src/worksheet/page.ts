import type { Face, Fonts, Picture, TextStyle } from "./fonts.ts";

/** US Letter, in points, with the margins of every sheet. */
const CM = 72 / 2.54;
export const cm = (n: number): number => n * CM;
const PAGE = { width: 612, height: 792, side: cm(1.9), top: cm(1.8), bottom: cm(2) };
export const LEFT = PAGE.side;
export const TEXT_WIDTH = PAGE.width - 2 * PAGE.side;

/** A grey, from 0 (black) to 255 (white). */
export const grey = (n: number): string => `#${n.toString(16).padStart(2, "0").repeat(3)}`;
export const INK = "#000000";

/**
 * A strip across the page that is never split: a line of text, a rule, a box to work in. `gap` is the room above it,
 * which is dropped at the top of a page; `draw` is told how much of it there was.
 */
export interface Row {
  gap: number;
  height: number;
  draw(x: number, y: number, gap: number): void;
}

export const heightOf = (rows: readonly Row[]): number => rows.reduce((sum, r, i) => sum + r.height + (i ? r.gap : 0), 0);

/** Put rows one under the other, as one that isn't split. */
export function drawRows(rows: readonly Row[], x: number, y: number): void {
  let at = y;
  for (const [i, row] of rows.entries()) {
    const gap = i ? row.gap : 0;
    at += gap;
    row.draw(x, at, gap);
    at += row.height;
  }
}

/**
 * The document being made: where on the page we are, and the few things that can be drawn. Everything drawn is either
 * content, under an element that says what it is (for screen readers), or decoration, which they skip.
 * In a right-to-left language the page is laid out from its right edge: `x` is mirrored here, and only here.
 */
export class Page {
  readonly doc: PDFKit.PDFDocument;
  readonly fonts: Fonts;
  readonly rightToLeft: boolean;
  readonly root: PDFKit.PDFStructureElement;
  #y = PAGE.top;

  constructor(doc: PDFKit.PDFDocument, fonts: Fonts, rightToLeft: boolean) {
    this.doc = doc;
    this.fonts = fonts;
    this.rightToLeft = rightToLeft;
    this.root = doc.struct("Document");
    doc.addStructure(this.root);
  }

  /** Where something `width` wide starts from the left, given where it starts from the side the language reads from. */
  across(x: number, width: number): number {
    return this.rightToLeft ? PAGE.width - x - width : x;
  }

  element(type: string, parent: PDFKit.PDFStructureElement = this.root, options: PDFKit.Mixins.StructureElementOptions = {}): PDFKit.PDFStructureElement {
    const element = this.doc.struct(type, options);
    parent.add(element);
    return element;
  }

  tagged(element: PDFKit.PDFStructureElement, tag: string, draw: () => void): void {
    const content = this.doc.markStructureContent(tag);
    draw();
    this.doc.endMarkedContent();
    element.add(content);
  }

  decoration(draw: () => void): void {
    this.doc.markContent("Artifact", { type: "Layout" });
    draw();
    this.doc.endMarkedContent();
  }

  textWidth(text: string, face: Face, style: TextStyle): number {
    return this.doc.font(face.name).fontSize(style.size).widthOfString(text);
  }

  text(text: string, x: number, baseline: number, face: Face, style: TextStyle): void {
    this.doc.font(face.name).fontSize(style.size).fillColor(style.color);
    if (face.thicken) this.doc.lineWidth(style.size * 0.035).undash().strokeColor(style.color);
    // (Code holds its spaces with ones that don't break; in the document they are plain, so copied code runs.)
    this.doc.text(text.replace(/\u00a0/g, " "), x, baseline, { lineBreak: false, baseline: "alphabetic", oblique: face.slant, ...(face.thicken ? { fill: true, stroke: true } : {}) });
  }

  line(x: number, y: number, width: number, thickness: number, color: string): void {
    const left = this.across(x, width);
    this.doc.moveTo(left, y).lineTo(left + width, y).lineWidth(thickness).undash().stroke(color);
  }

  picture(picture: Picture, x: number, y: number, side: number): void {
    this.doc.image(picture, x, y, { fit: [side, side] });
  }

  /** Put rows on the page, one after the other. What is kept together starts a new page rather than be split, if a page can hold it. */
  place(rows: readonly Row[], together: boolean): void {
    const first = rows[0];
    if (!first) return;
    const fitsOnePage = heightOf(rows) <= PAGE.height - PAGE.top - PAGE.bottom;
    if (together && fitsOnePage && !this.#fits(first.gap + heightOf(rows))) this.newPage();
    for (const row of rows) {
      if (!this.#fits(row.gap + row.height)) this.newPage();
      const gap = this.#atTop ? 0 : row.gap;
      this.#y += gap;
      row.draw(LEFT, this.#y, gap);
      this.#y += row.height;
    }
  }

  get #atTop(): boolean {
    return this.#y === PAGE.top;
  }

  #fits(height: number): boolean {
    return this.#atTop || this.#y + height <= PAGE.height - PAGE.bottom;
  }

  newPage(): void {
    this.doc.addPage();
    this.#y = PAGE.top;
  }
}

/** Where a page's footer stands. */
export const FOOTER_BASELINE = PAGE.height - PAGE.bottom + 22.5;
