import { layOutDocument, readDocument, type PrintDocument } from "./document.ts";
import { Fonts } from "./fonts.ts";
import { layOut, lookOf, lookOfBand, readSheet } from "./layout.ts";
import { PaperFigures } from "./markdown.ts";
import { drawAll, type DrawMath, type DrawnMath, type MathRequest } from "./math.ts";
import { Page } from "./page.ts";
import type { Sheet } from "./sheet.ts";

/**
 * PDFKit, loaded when a PDF is first asked for. Its "standalone" build is the one that needs no files beside it: the
 * others read their Unicode tables from disk, which aren't there in the desktop app's single-file gateway. The package
 * doesn't name that build, so it is imported by its path.
 */
const loadPdfKit = async () => (await import("../../node_modules/pdfkit/js/pdfkit.standalone.js")).default;

/** The language as a PDF names it (two or three letters), else English. */
const languageOf = (language: string): string => {
  const primary = language.split("-")[0] ?? "";
  return /^[a-z]{2,3}$/i.test(primary) ? primary.toLowerCase() : "en";
};
const RIGHT_TO_LEFT = new Set(["ar", "he", "fa", "ur", "ps", "yi", "dv", "syr", "ckb", "sd", "ug", "ks"]);

/** What a PDF is made with besides its pages: its title, its language and whether its type is rounded (the youngest's). */
interface PdfSetup {
  title: string;
  language: string;
  rounded: boolean;
}

async function pdfOf(setup: PdfSetup, lay: (page: Page) => void): Promise<Buffer> {
  const PDFDocument = await loadPdfKit();
  const chunks: Uint8Array[] = [];
  let finish = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  // What is written is taken as it comes. (Left in the library's own queue while a sheet is laid out, it takes time that grows with the square of its length.)
  class Collected extends PDFDocument {
    push(chunk: Uint8Array | null): boolean {
      if (chunk) chunks.push(chunk);
      else finish();
      return true;
    }
  }
  const lang = languageOf(setup.language);
  // Pages are kept until the end, for their footers. No font to start with: the sheet brings its own.
  const doc = new Collected({ size: "LETTER", margin: 0, bufferPages: true, pdfVersion: "1.7", tagged: true, lang, displayTitle: true, font: null as unknown as string, info: { Title: setup.title, Creator: "OpenMente", Producer: "OpenMente" } });
  const fonts = new Fonts(doc, { rounded: setup.rounded, language: lang });
  lay(new Page(doc, fonts, RIGHT_TO_LEFT.has(lang)));
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

/** How much drawing a sheet may hold, counting a formula each time it stands there: past it, formulas are shown as typed. */
const SHEET_USES = 2500;
const SHEET_DRAWN = 6_000_000;

const keyOf = (tex: string, display: boolean): string => `${display ? "D" : "I"}${tex}`;

type Draw = (requests: readonly MathRequest[]) => Promise<(DrawnMath | null)[]>;

/**
 * A PDF with its formulas drawn: its text is read once to see which formulas it holds (`read`, told of each), they
 * are drawn together (in a worker with a time limit, `math.ts`), and it is read again with them and made (`make`). A
 * formula that couldn't be drawn, or wasn't reached in time, is shown as it was typed. If the PDF can't be made with
 * its drawings, it is made again with every formula as typed, so it always comes out. `plainMath` says that happened.
 */
async function withFormulas<R>(read: (draw: DrawMath) => R, make: (read: R) => Promise<Buffer>, draw: Draw, what: string): Promise<{ pdf: Buffer; plainMath: boolean }> {
  const asked: MathRequest[] = [];
  const index = new Map<string, number>();
  const collect: DrawMath = (tex, display) => {
    const key = keyOf(tex, display);
    if (!index.has(key)) index.set(key, asked.push({ tex, display }) - 1);
    return null;
  };
  const plain = read(collect);
  const drawn = await draw(asked);
  let uses = 0;
  let size = 0;
  const lookup: DrawMath = (tex, display) => {
    const found = drawn[index.get(keyOf(tex, display)) ?? -1];
    if (!found || uses >= SHEET_USES || size + found.svg.length > SHEET_DRAWN) return null;
    uses += 1;
    size += found.svg.length;
    return found;
  };
  try {
    return { pdf: await make(read(lookup)), plainMath: false };
  } catch (err) {
    console.error(`[gateway] ${what} PDF: made again with its formulas as typed`, err);
    return { pdf: await make(plain), plainMath: true };
  }
}

/** A worksheet's PDF (D103): the sheet's problems laid out by the app (`layout.ts`), its formulas drawn. */
export function worksheetPdf(sheet: Sheet, draw: Draw = drawAll): Promise<{ pdf: Buffer; plainMath: boolean }> {
  const setup = { title: sheet.title, language: sheet.language, rounded: lookOf(sheet).rounded };
  const figures = new PaperFigures();
  return withFormulas((d) => readSheet(sheet, d, figures), (read) => pdfOf(setup, (page) => layOut(page, read)), draw, "worksheet");
}

/** A document of the app's own (a milestone's report card, GI6), laid out as a worksheet is (`document.ts`), its formulas drawn. */
export function documentPdf(document: PrintDocument, draw: Draw = drawAll): Promise<{ pdf: Buffer; plainMath: boolean }> {
  const setup = { title: document.title, language: document.language, rounded: lookOfBand(document.band).rounded };
  return withFormulas((d) => readDocument(document, d), (read) => pdfOf(setup, (page) => layOutDocument(page, read)), draw, "document");
}
