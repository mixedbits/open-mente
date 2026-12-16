import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The fonts of a worksheet's PDF. Two ship with the app, so a page is always typeset and looks the same everywhere:
 * Libertinus Serif (Latin, Greek and Cyrillic letters, arrows and math signs) and DejaVu Sans Mono for code. The
 * computer's own come in for a rounder face for younger learners, and for every script those two don't have.
 */

/** Where the app's fonts are: beside the desktop app's other resources, or in this package. */
const bundledDir = (): string => process.env.OPENMENTE_FONTS_DIR ?? fileURLToPath(new URL("../../fonts/", import.meta.url));

export interface TextStyle {
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  /** A plain face for the labels of a drawing. */
  sans?: boolean;
}

/** One font, as the layout uses it. */
export interface Face {
  /** Its name in the document. */
  name: string;
  /** The height of its capitals, in em: a line of text is as tall as these. */
  capHeight: number;
  /** The font has no bold or no italic of its own: the regular one is thickened or slanted. */
  thicken: boolean;
  slant: boolean;
  has(codePoint: number): boolean;
}

/** The part of fontkit's font that is used here. */
interface FontkitFont {
  capHeight: number;
  unitsPerEm: number;
  hasGlyphForCodePoint(codePoint: number): boolean;
  layout(text: string): { glyphs: { getImageForSize?(size: number): { data: Uint8Array } | null }[] };
}

/** A picture the document holds once, however often it is drawn. */
export type Picture = PDFKit.Mixins.ImageSrc;

/** A file, and the font's name in it when the file holds several. */
type Source = [file: string, name?: string];
/** Regular, then what there is of bold, italic and bold italic. */
interface Family {
  regular: Source;
  bold?: Source;
  italic?: Source;
  boldItalic?: Source;
}

const SYSTEM = "/System/Library/Fonts/";
const MORE = `${SYSTEM}Supplemental/`;
const fourStyles = (base: string): Family => ({ regular: [`${base}.ttf`], bold: [`${base} Bold.ttf`], italic: [`${base} Italic.ttf`], boldItalic: [`${base} Bold Italic.ttf`] });

/** Rounder faces for the young, in order of preference. */
const ROUNDED: Family[] = [fourStyles(`${MORE}Trebuchet MS`), fourStyles(`${MORE}Verdana`)];
const JAPANESE: Family = { regular: [`${SYSTEM}ヒラギノ角ゴシック W3.ttc`, "HiraginoSans-W3"], bold: [`${SYSTEM}ヒラギノ角ゴシック W6.ttc`, "HiraginoSans-W6"] };
const ARIAL = fourStyles(`${MORE}Arial`);
/** Other scripts (macOS): Arabic, Hebrew and more in Arial; Chinese and Japanese; Korean; then one font with most of the rest, and the ones it lacks. */
const OTHER_SCRIPTS: Family[] = [
  ARIAL,
  { regular: [`${SYSTEM}Hiragino Sans GB.ttc`, "HiraginoSansGB-W3"], bold: [`${SYSTEM}Hiragino Sans GB.ttc`, "HiraginoSansGB-W6"] },
  { regular: [`${SYSTEM}AppleSDGothicNeo.ttc`, "AppleSDGothicNeo-Regular"], bold: [`${SYSTEM}AppleSDGothicNeo.ttc`, "AppleSDGothicNeo-Bold"] },
  { regular: [`${MORE}Arial Unicode.ttf`] },
  { regular: [`${SYSTEM}Apple Symbols.ttf`] },
  JAPANESE,
  { regular: [`${SYSTEM}NotoSansMyanmar.ttc`, "NotoSansMyanmar-Regular"], bold: [`${SYSTEM}NotoSansMyanmar.ttc`, "NotoSansMyanmar-Bold"] },
  { regular: [`${MORE}Sinhala Sangam MN.ttc`, "SinhalaSangamMN"] },
  { regular: [`${MORE}Khmer Sangam MN.ttf`] },
  { regular: [`${MORE}KefaIII.ttf`] },
  { regular: [`${MORE}NotoSansMongolian-Regular.ttf`] },
  { regular: [`${MORE}PlantagenetCherokee.ttf`] },
];
const EMOJI: Source = [`${SYSTEM}Apple Color Emoji.ttc`, "AppleColorEmoji"];

/** Characters that only change how the one before them looks or joins: no font needs a shape for them. */
const JOINERS = new Set([0x200c, 0x200d, 0xfe0e, 0xfe0f]);
/** Characters shown as little pictures. (A digit or ✓ isn't; ❤ followed by U+FE0F is.) */
const EMOJI_TEXT = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3/u;
/** Sharp enough for print at the size of the text (about 270 dots an inch for the youngest, whose type is largest). */
const EMOJI_PIXELS = 64;
/** The most different emoji of one sheet drawn as pictures: each takes a moment to read. */
const EMOJI_MAX = 150;

export class Fonts {
  readonly #doc: PDFKit.PDFDocument;
  readonly #families: Family[];
  readonly #mono: Family;
  readonly #faces = new Map<string, Face | null>();
  readonly #emoji = new Map<string, Picture | null>();

  constructor(doc: PDFKit.PDFDocument, options: { rounded: boolean; language: string }) {
    this.#doc = doc;
    const dir = bundledDir();
    const serif = (style: string): Source => [join(dir, `LibertinusSerif-${style}.ttf`)];
    const libertinus: Family = { regular: serif("Regular"), bold: serif("Bold"), italic: serif("Italic"), boldItalic: serif("BoldItalic") };
    this.#mono = { regular: [join(dir, "DejaVuSansMono.ttf")] };
    this.#families = [...(options.rounded ? ROUNDED : []), libertinus, ...(/^ja\b/i.test(options.language) ? [JAPANESE] : []), ...OTHER_SCRIPTS];
  }

  /** The font a character is set in: the first that has it. One no font has is set in the last resort, which shows an empty box. */
  faceFor(character: string, style: TextStyle): Face {
    const codePoints = Array.from(character, (c) => c.codePointAt(0)!).filter((c) => !JOINERS.has(c));
    const own = style.mono ? [this.#mono] : style.sans ? [ARIAL] : [];
    const families = [...own, ...this.#families];
    let first: Face | null = null;
    for (const family of families) {
      const face = this.#face(family, style);
      if (!face) continue;
      first ??= face;
      if (codePoints.every((c) => face.has(c))) return face;
    }
    if (!first) throw new Error("No font could be loaded for the worksheet.");
    return first;
  }

  /** An emoji as a picture, or null when this isn't one or the computer has no picture for it. */
  emoji(character: string): Picture | null {
    if (!EMOJI_TEXT.test(character)) return null;
    const known = this.#emoji.get(character);
    if (known !== undefined) return known;
    const picture = this.#emoji.size < EMOJI_MAX ? this.#emojiPicture(character) : null;
    this.#emoji.set(character, picture);
    return picture;
  }

  #emojiPicture(character: string): Picture | null {
    const font = this.#open("emoji", EMOJI);
    if (!font) return null;
    try {
      const glyphs = font.layout(character).glyphs;
      // One picture for the whole: a family or a flag the font doesn't join would come out in pieces.
      const image = glyphs.length === 1 ? glyphs[0]!.getImageForSize?.(EMOJI_PIXELS) : null;
      // (Opened here: given as bytes, it would be read and stored again each time it is drawn.)
      return image ? (this.#doc as unknown as { openImage(png: Buffer): Picture }).openImage(Buffer.from(image.data)) : null;
    } catch {
      return null;
    }
  }

  #face(family: Family, style: TextStyle): Face | null {
    const both = style.bold && style.italic ? family.boldItalic : undefined;
    const source = both ?? (style.bold ? family.bold : undefined) ?? (style.italic ? family.italic : undefined) ?? family.regular;
    const thicken = !!style.bold && source !== family.bold && source !== family.boldItalic;
    const slant = !!style.italic && source !== family.italic && source !== family.boldItalic;
    const key = `${source.join("#")}${thicken ? "+bold" : ""}${slant ? "+italic" : ""}`;
    const known = this.#faces.get(key);
    if (known !== undefined) return known;
    const name = source.join("#");
    const font = this.#open(name, source);
    const face: Face | null = font && { name, capHeight: (font.capHeight || font.unitsPerEm * 0.7) / font.unitsPerEm, thicken, slant, has: (c) => font.hasGlyphForCodePoint(c) };
    this.#faces.set(key, face);
    return face;
  }

  /** Load a font into the document. Null when this computer doesn't have it. */
  #open(name: string, [file, inFile]: Source): FontkitFont | null {
    try {
      this.#doc.registerFont(name, readFileSync(file), inFile);
      this.#doc.font(name);
      return (this.#doc as unknown as { _font: { font: FontkitFont } })._font.font;
    } catch {
      return null;
    }
  }
}
