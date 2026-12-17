import type { BandId } from "../learner/band.ts";
import type { TextStyle } from "./fonts.ts";
import { BETWEEN, blocksToRows, footers, HINT, lookOfBand, paragraph, spansOf, styled } from "./layout.ts";
import { readInline, type Block, type Inline } from "./markdown.ts";
import type { DrawMath } from "./math.ts";
import { INK, TEXT_WIDTH, type Page, type Row } from "./page.ts";

/**
 * A document of the app's own on paper (a milestone's report card, GI6), laid out as a worksheet is (SZ1): a title
 * and a line under it, then headings, paragraphs, lists and tables, with a line at the foot of every page. Its text
 * may hold formulas ($…$), drawn as a worksheet's are; anything else in it is set as text, never read as markup.
 */

export type DocumentBlock =
  | { kind: "heading"; text: string }
  /** `muted`: said in a smaller, grey type (a note). */
  | { kind: "paragraph"; text: string; muted?: boolean | undefined }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

export interface PrintDocument {
  title: string;
  /** Under the title: who and what it is about. */
  byline: string | null;
  /** At the foot of every page, beside its number. */
  footer: string;
  /** The type and colours of the learner's age band, as on their worksheets; null for the plain ones. */
  band: BandId | null;
  language: string;
  blocks: DocumentBlock[];
}

type ReadBlock = { kind: "heading"; text: Inline[] } | { kind: "body"; blocks: Block[]; muted: boolean };

export interface ReadDocument {
  document: PrintDocument;
  blocks: ReadBlock[];
}

/** Read every text of the document; `draw` is asked for each formula. */
export function readDocument(document: PrintDocument, draw: DrawMath): ReadDocument {
  const inline = (text: string) => readInline(text, draw);
  const blocks = document.blocks.map((block): ReadBlock => {
    switch (block.kind) {
      case "heading":
        return { kind: "heading", text: inline(block.text) };
      case "paragraph":
        return { kind: "body", blocks: [{ kind: "paragraph", text: inline(block.text) }], muted: !!block.muted };
      case "list":
        return { kind: "body", blocks: [{ kind: "list", ordered: false, items: block.items.map(inline) }], muted: false };
      case "table":
        return { kind: "body", blocks: [{ kind: "table", aligns: block.head.map(() => "left"), head: block.head.map(inline), rows: block.rows.map((r) => r.map(inline)) }], muted: false };
    }
  });
  return { document, blocks };
}

/** The title, the line under it, and a rule in the band's colour. */
function headerRows(page: Page, document: PrintDocument): Row[] {
  const look = lookOfBand(document.band);
  const { size } = look;
  const title = paragraph(page, [styled(document.title, { size: size * 1.6, color: look.accent, bold: true })], TEXT_WIDTH, size * 1.6, page.root, { type: "H1" });
  const byline = document.byline ? paragraph(page, [styled(document.byline, { size: size * 0.9, color: INK })], TEXT_WIDTH, size, page.root, { gap: 0.7 * size }) : [];
  const rule: Row = { gap: BETWEEN * size, height: 1.5, draw: (x, y) => page.decoration(() => page.line(x, y + 0.75, TEXT_WIDTH, 1.5, look.accent)) };
  return [...title, ...byline, rule];
}

/** A heading, in the band's main colour. */
function headingRows(page: Page, text: Inline[], size: number, color: string): Row[] {
  const style: TextStyle = { size: size * 1.15, color, bold: true };
  return paragraph(page, spansOf(page, text, style, TEXT_WIDTH), TEXT_WIDTH, style.size, page.root, { type: "H2", gap: BETWEEN * size * 1.4 });
}

/** Lay the whole document out. A heading is kept on the page with the first line of what follows it. */
export function layOutDocument(page: Page, { document, blocks }: ReadDocument): void {
  const look = lookOfBand(document.band);
  const { size } = look;
  page.place(headerRows(page, document), true);
  let heading: Row[] = [];
  for (const block of blocks) {
    if (block.kind === "heading") {
      heading = headingRows(page, block.text, size, look.main);
      continue;
    }
    const style: TextStyle = block.muted ? { size: size * 0.85, color: HINT } : { size, color: INK };
    const [first, ...rest] = blocksToRows(page, block.blocks, TEXT_WIDTH, style, page.root);
    // A heading goes on with the first line of what it heads, however long that is.
    page.place([...heading, ...(first ? [first] : [])], true);
    page.place(rest, false);
    heading = [];
  }
  if (heading.length) page.place(heading, true);
  footers(page, document.footer);
  page.root.end();
}
