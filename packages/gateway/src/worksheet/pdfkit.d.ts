/** PDFKit's build that needs no files beside it (its own package doesn't name it; see `pdf.ts`). */
declare module "*/pdfkit.standalone.js" {
  const PDFDocument: typeof import("pdfkit");
  export default PDFDocument;
}
declare module "svg-to-pdfkit" {
  const draw: (doc: PDFKit.PDFDocument, svg: string, x: number, y: number, options: Record<string, unknown>) => void;
  export default draw;
}
declare module "bidi-js" {
  interface Levels {
    levels: Uint8Array;
  }
  interface Bidi {
    getEmbeddingLevels(text: string, direction?: "ltr" | "rtl"): Levels;
    getMirroredCharacter(char: string): string | null;
    getBidiCharTypeName(char: string): string;
  }
  const bidiFactory: () => Bidi;
  export default bidiFactory;
}
