import bidiFactory from "bidi-js";
import type { Face, Picture, TextStyle } from "./fonts.ts";
import type { Page } from "./page.ts";

/**
 * Text set in lines: words of any script, and the boxes that stand among them (a formula, an emoji, a blank to fill
 * in). A line is as tall as its capitals or its tallest box, and everything on it stands on one baseline.
 */

/** Something that stands in a line of text and isn't text. */
export interface Box {
  kind: "box";
  width: number;
  /** How far it reaches above the baseline, and below it. */
  up: number;
  down: number;
  /** What it says, for a screen reader; without one it is only decoration. */
  alt?: string;
  tag?: "Formula" | "Figure";
  /** Nothing but room: a line may break here. */
  space?: boolean;
  draw(x: number, baseline: number): void;
}
export interface TextSpan {
  kind: "text";
  text: string;
  style: TextStyle;
}
export type Span = TextSpan | Box;

/** A stretch of text in one font and one direction, or a box. */
interface Atom {
  text: string;
  face: Face | null;
  style: TextStyle | null;
  box: Box | null;
  /** Its direction (Unicode's embedding level): odd is right to left. */
  level: number;
  space: boolean;
  /** A line may start here. */
  opens: boolean;
  width: number;
}

export interface Line {
  up: number;
  down: number;
  width: number;
  draw(x: number, baseline: number, paragraph: PDFKit.PDFStructureElement): void;
}

const bidi = bidiFactory();
/** What stands for a box in the text when its direction is worked out. */
const BOX = "￼";
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
const words = new Intl.Segmenter("und", { granularity: "word" });
const graphemesOf = (text: string): string[] => Array.from(graphemes.segment(text), (s) => s.segment);

/** Characters with no shape that only steer a line's breaks or direction. */
const UNSEEN = /[\u00ad\u200b\u200e\u200f\u2060\ufeff]/g;
/** Every kind of space as the plain one, but for the one that doesn't break (code keeps its indent with it). Each stays one character long. */
const plainSpaces = (text: string): string => text.replace(/[^\S\u00a0]/g, " ");

/** Scripts written without spaces between words: a line may break between their words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Marks that stay with what is before them, and marks that stay with what is after them. */
const CLOSING = /^[\p{Pe}\p{Pf}\p{Po}\p{M}ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/u;
const OPENING = /[\p{Ps}\p{Pi}]$/u;
/** Letters and digits of the Arabic script: a font sets them from right to left, its digits too. */
const ARABIC = /\p{Script_Extensions=Arabic}/u;
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** The places in a text where a new line may start. */
function breakPlaces(text: string): Set<number> {
  const places = new Set<number>();
  for (const m of text.matchAll(/ +(?=[^ ])/g)) places.add(m.index + m[0].length);
  // After the hyphen of "well-known" (not of "-3" or "x-1").
  for (const m of text.matchAll(/\p{L}{2}-(?=\p{L}{2})/gu)) places.add(m.index + m[0].length);
  if (!UNSPACED.test(text)) return places;
  for (const { index, segment } of words.segment(text)) {
    const before = text.slice(0, index);
    const touches = UNSPACED.test(segment) || UNSPACED.test(before.slice(-1));
    if (index > 0 && touches && !CLOSING.test(segment) && !OPENING.test(before)) places.add(index);
  }
  return places;
}

/**
 * A stretch as it is handed to the font, which sets right-to-left letters from the right by itself, and nothing else.
 * So in a right-to-left stretch brackets are turned round, and signs with no letters put in the order they are seen;
 * and a number in Arabic digits, which reads from left to right, is turned so that the font turns it back.
 */
function forFont({ text, level }: Atom): string {
  if (level % 2 === 0) return ARABIC.test(text) ? graphemesOf(text).reverse().join("") : text;
  const mirrored = Array.from(text, (c) => bidi.getMirroredCharacter(c) ?? c);
  return RIGHT_TO_LEFT.test(text) ? mirrored.join("") : mirrored.reverse().join("");
}

function emojiBox(page: Page, picture: Picture, character: string, size: number): Box {
  const side = size * 1.05;
  const down = size * 0.2;
  return { kind: "box", width: side + size * 0.06, up: side - down, down, alt: character, tag: "Figure", draw: (x, baseline) => page.picture(picture, x, baseline + down - side, side) };
}

/** The spans cut into atoms: at every change of style, font or direction, at spaces, and where a line may break. */
function atomsOf(page: Page, given: readonly Span[], rightToLeft: boolean): Atom[] {
  const spans = given.map((s) => (s.kind === "text" ? { ...s, text: plainSpaces(s.text.replace(UNSEEN, "")) } : s));
  const text = spans.map((s) => (s.kind === "text" ? s.text : s.space ? " " : BOX)).join("");
  const { levels } = bidi.getEmbeddingLevels(text, rightToLeft ? "rtl" : undefined);
  const places = breakPlaces(text);
  const atoms: Atom[] = [];
  let at = 0;
  let cut = true;
  for (const span of spans) {
    if (span.kind === "box") {
      atoms.push({ text: "", face: null, style: null, box: span, level: levels[at]!, space: !!span.space, opens: places.has(at), width: span.width });
      at += 1;
      cut = true;
      continue;
    }
    cut = true;
    for (const character of graphemesOf(span.text)) {
      const level = levels[at]!;
      const opens = places.has(at);
      const space = character === " ";
      const picture = page.fonts.emoji(character);
      if (picture) {
        const box = emojiBox(page, picture, character, span.style.size);
        atoms.push({ text: "", face: null, style: null, box, level, space: false, opens, width: box.width });
        cut = true;
      } else {
        const last = atoms.at(-1);
        const face = page.fonts.faceFor(character, span.style);
        const goesOn = !cut && last && !opens && last.face === face && last.level === level && last.space === space;
        if (goesOn) last.text += character;
        else atoms.push({ text: character, face, style: span.style, box: null, level, space, opens, width: 0 });
        cut = false;
      }
      at += character.length;
    }
  }
  for (const atom of atoms) if (atom.face) atom.width = page.textWidth(atom.text, atom.face, atom.style!);
  return atoms;
}

/** Atoms no line may break between. */
interface Unit {
  atoms: Atom[];
  width: number;
}
const unitOf = (atoms: Atom[]): Unit => ({ atoms, width: atoms.reduce((sum, a) => sum + a.width, 0) });

function unitsOf(atoms: Atom[]): Unit[] {
  const units: Atom[][] = [];
  for (const atom of atoms) {
    const last = units.at(-1);
    if (last && !atom.opens && last.at(-1)!.space === atom.space) last.push(atom);
    else units.push([atom]);
  }
  return units.map(unitOf);
}

/** A word wider than the line, cut where it has to be, so none of it runs off the page. */
function cutToFit(page: Page, unit: Unit, width: number): Unit[] {
  const pieces: Unit[] = [];
  let current: Atom[] = [];
  let used = 0;
  const close = () => {
    if (current.length) pieces.push(unitOf(current));
    current = [];
    used = 0;
  };
  for (const atom of unit.atoms) {
    const parts = atom.face ? graphemesOf(atom.text).map((text) => ({ ...atom, text, width: page.textWidth(text, atom.face!, atom.style!) })) : [atom];
    for (const part of parts) {
      const last = current.at(-1);
      // (What has no width always fits: nothing to measure.)
      if (last?.face && part.face && part.width === 0) {
        last.text += part.text;
        continue;
      }
      const grows = !!last?.face && last.face === part.face && last.level === part.level && last.style === part.style;
      // (Letters together may be wider than each alone: measured as they will be drawn.)
      const grown = grows ? page.textWidth(last.text + part.text, last.face!, last.style!) : 0;
      const added = grows ? grown - last.width : part.width;
      if (used > 0 && used + added > width) {
        close();
        current.push({ ...part });
        used = part.width;
        continue;
      }
      if (grows) {
        last.text += part.text;
        last.width = grown;
      } else current.push({ ...part });
      used += added;
    }
  }
  close();
  return pieces;
}

/** The order a line's atoms are seen in, left to right (rule L2 of Unicode's bidirectional text). */
function seenOrder(atoms: Atom[]): Atom[] {
  const order = [...atoms];
  const highest = Math.max(0, ...atoms.map((a) => a.level));
  for (let level = highest; level >= 1; level--) {
    let i = 0;
    while (i < order.length) {
      let end = i;
      while (end < order.length && order[end]!.level >= level) end++;
      if (end > i) order.splice(i, end - i, ...order.slice(i, end).reverse());
      i = Math.max(end, i + 1);
    }
  }
  return order;
}

/** Neighbours in the same font, size and left-to-right direction drawn as one stretch, so that copied text keeps its spaces. */
function joined(atoms: Atom[]): Atom[] {
  const out: Atom[] = [];
  for (const atom of atoms) {
    const last = out.at(-1);
    const plain = atom.level % 2 === 0 && !ARABIC.test(atom.text);
    if (plain && last?.face && last.face === atom.face && last.style === atom.style && last.level === atom.level && !ARABIC.test(last.text)) {
      out[out.length - 1] = { ...last, text: last.text + atom.text, width: last.width + atom.width };
    } else out.push(atom);
  }
  return out;
}

function lineOf(page: Page, atoms: Atom[]): Line {
  const seen = joined(seenOrder(atoms));
  const places = new Map<Atom, number>();
  let width = 0;
  for (const atom of seen) {
    places.set(atom, width);
    width += atom.width;
  }
  const up = Math.max(0, ...atoms.map((a) => a.box?.up ?? a.face!.capHeight * a.style!.size));
  const down = Math.max(0, ...atoms.map((a) => a.box?.down ?? 0));
  return {
    up,
    down,
    width,
    draw(x, baseline, paragraph) {
      for (const atom of seen) {
        const left = x + places.get(atom)!;
        const { box } = atom;
        if (!box) {
          page.tagged(paragraph, "Span", () => page.text(forFont(atom), left, baseline, atom.face!, atom.style!));
        } else if (box.alt) {
          const element = page.element(box.tag ?? "Figure", paragraph, { alt: box.alt });
          page.tagged(element, "Span", () => box.draw(left, baseline));
        } else page.decoration(() => box.draw(left, baseline));
      }
    },
  };
}

/** Text and boxes set in lines no wider than `width`, read from the side the sheet's language is, or as `rightToLeft` says. */
export function setLines(page: Page, spans: readonly Span[], width: number, rightToLeft = page.rightToLeft): Line[] {
  const lines: Atom[][] = [];
  let line: Atom[] = [];
  let used = 0;
  let space: Unit | null = null;
  const close = () => {
    if (line.length) lines.push(line);
    line = [];
    used = 0;
    space = null;
  };
  for (const unit of unitsOf(atomsOf(page, spans, rightToLeft))) {
    if (unit.atoms[0]!.space) {
      space = unit;
      continue;
    }
    const before: Unit | null = space;
    const gap = before ? (before as Unit).width : 0;
    if (line.length && used + gap + unit.width > width) close();
    // (A space at the start of a line is dropped, as one at its end is.)
    if (line.length && before) line.push(...(before as Unit).atoms);
    used += line.length ? gap : 0;
    space = null;
    const pieces = unit.width > width ? cutToFit(page, unit, width) : [unit];
    for (const [i, piece] of pieces.entries()) {
      if (i > 0) close();
      line.push(...piece.atoms);
      used += piece.width;
    }
  }
  close();
  return lines.map((atoms) => lineOf(page, atoms));
}

/** How wide spans are on one line. */
export const naturalWidth = (page: Page, spans: readonly Span[]): number => setLines(page, spans, Infinity)[0]?.width ?? 0;
