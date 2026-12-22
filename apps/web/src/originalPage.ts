import type { SnapshotBlock } from "./api.ts";
import { bare } from "./marks.ts";
import type { FrameRect, FromFrame } from "./originalMessages.ts";

/**
 * What the app makes of what a saved page's frame says (OV3, D135). The frame holds a page anyone can have written, so
 * each message is checked and copied field by field, and a selection counts only as the saved copy's own words.
 */

const MAX_TEXT = 4000;
const MAX_HREF = 2000;
/** No page is this large: a place beyond it is made up. */
const MAX_PLACE = 10_000_000;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isPlace = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= MAX_PLACE;
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

function readRect(x: unknown): FrameRect | null {
  if (!isObject(x)) return null;
  const { left, top, right, bottom } = x;
  if (!isPlace(left) || !isPlace(top) || !isPlace(right) || !isPlace(bottom)) return null;
  return right >= left && bottom >= top ? { left, top, right, bottom } : null;
}

/**
 * A web address, or null for anything else (a script, a file, a place in the page). Without a name and password: they
 * come before the host, and can be written to be taken for it.
 */
function readAddress(x: unknown): string | null {
  if (typeof x !== "string" || x.length > MAX_HREF) return null;
  try {
    const url = new URL(x);
    url.username = "";
    url.password = "";
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** How much of an address is shown after its host: its start and its end. */
const SHOWN_START = 60;
const SHOWN_END = 30;

/** An address to be read before it is opened: the host it goes to, whole, then the rest, cut in the middle when it is long. */
export function addressToRead(href: string): { host: string; rest: string } {
  const url = new URL(href);
  const rest = `${url.pathname}${url.search}${url.hash}`;
  if (rest === "/") return { host: url.host, rest: "" };
  const isLong = rest.length > SHOWN_START + SHOWN_END + 10;
  return { host: url.host, rest: isLong ? `${rest.slice(0, SHOWN_START)} … ${rest.slice(-SHOWN_END)}` : rest };
}

/** A message from the frame, or null when it isn't one it may send. */
export function readMessage(data: unknown): FromFrame | null {
  if (!isObject(data) || data.om !== 1) return null;
  switch (data.type) {
    case "ready":
    case "scrolled":
      return { om: 1, type: data.type };
    case "selection": {
      if (typeof data.text !== "string") return null;
      const rect = readRect(data.rect);
      return { om: 1, type: "selection", text: rect ? data.text.slice(0, MAX_TEXT) : "", rect };
    }
    case "link": {
      const href = readAddress(data.href);
      return href ? { om: 1, type: "link", href } : null;
    }
    case "mark": {
      const rect = readRect(data.rect);
      if (data.id === null) return { om: 1, type: "mark", id: null, rect: null, click: false };
      return isCount(data.id) && rect ? { om: 1, type: "mark", id: data.id, rect, click: data.click === true } : null;
    }
    case "place": {
      const { seq, words, before, after } = data;
      if (!isCount(seq) || typeof words !== "string" || words.length > 200 ||
          typeof before !== "string" || before.length > 48 || typeof after !== "string" || after.length > 48) return null;
      return { om: 1, type: "place", seq, words: bare(words), before: bare(before), after: bare(after) };
    }
    case "found":
      return isCount(data.seq) ? { om: 1, type: "found", seq: data.seq, seen: data.seen === true } : null;
    case "key":
      return data.key === "Escape" || data.key === "find" ? { om: 1, type: "key", key: data.key } : null;
    default:
      return null;
  }
}

/** A place on screen, as the buttons by a selection use it. */
export interface WindowPlace {
  x: number;
  top: number;
  bottom: number;
}

/** Where in the window a place in the frame is: the part of it the frame shows, or null when it shows none. */
export function placeInWindow(rect: FrameRect, frame: FrameRect, windowHeight: number): WindowPlace | null {
  const left = Math.max(frame.left + rect.left, frame.left);
  const right = Math.min(frame.left + rect.right, frame.right);
  const top = Math.max(frame.top + rect.top, frame.top, 0);
  const bottom = Math.min(frame.top + rect.bottom, frame.bottom, windowHeight);
  return right >= left && bottom >= top ? { x: (left + right) / 2, top, bottom } : null;
}

/** A block's text in the order it is read. A table's is its caption and cells, as a selection of it in the reader gives them. */
function textOf(block: SnapshotBlock): string {
  if (block.type !== "table") return block.text;
  const rows = (block.rows ?? []).map((cells) => cells.map((cell) => cell.text).join(" | "));
  return [block.caption, ...rows].filter(Boolean).join("\n");
}

/** The saved copy's letters and digits in a row, and where each block's begin. */
export interface CopyLetters {
  blocks: readonly SnapshotBlock[];
  letters: string;
  starts: number[];
}
export function lettersOfCopy(blocks: readonly SnapshotBlock[]): CopyLetters {
  const starts: number[] = [];
  const parts: string[] = [];
  let length = 0;
  for (const block of blocks) {
    const letters = bare(textOf(block));
    starts.push(length);
    parts.push(letters);
    length += letters.length;
  }
  return { blocks, letters: parts.join(""), starts };
}

/** Formulas in a block's text, as the reader finds them ("\$" is a dollar sign). */
const FORMULA = /(\\\$)|(\$\$[^$]+\$\$|\$(?:\\.|[^$\\\n])+\$)/g;

/** A block's text as the reader shows it, and so as a selection there gives it. */
const asShown = (block: SnapshotBlock, text: string) => (block.math ? text.replaceAll("\\$", "$") : text);

/** A block's words from one of its letters to another (not included), whole formulas only. */
function wordsBetween(block: SnapshotBlock, first: number, end: number): string {
  const text = textOf(block);
  let from = -1;
  let to = 0;
  let letter = 0;
  let at = 0;
  for (const char of text) {
    const inside = letter >= first && letter < end && bare(char) !== "";
    if (inside && from < 0) from = at;
    letter += bare(char).length;
    at += char.length;
    if (inside) to = at;
  }
  if (!block.math) return text.slice(from, to);
  for (const formula of text.matchAll(FORMULA)) {
    const formulaEnd = formula.index + formula[0].length;
    if (formula[1] || formulaEnd <= from || formula.index >= to) continue;
    from = Math.min(from, formula.index);
    to = Math.max(to, formulaEnd);
  }
  return asShown(block, text.slice(from, to));
}

/** The marks a text opens and closes with: what isn't a letter, a digit or a space. */
const opening = (text: string) => /^[^\p{L}\p{N}\s$]+/u.exec(text)?.[0] ?? "";
const closing = (text: string) => /[^\p{L}\p{N}\s$]+$/u.exec(text)?.[0] ?? "";

/**
 * The saved copy's own words for a text taken from the page as it looks: one piece for each block it runs through, or
 * null when the copy doesn't have it. Compared by letters and digits, as quotes are.
 */
export function wordsInCopy(copy: CopyLetters, text: string): string[] | null {
  const letters = bare(text);
  const start = letters.length >= 3 ? copy.letters.indexOf(letters) : -1;
  if (start < 0) return null;
  const end = start + letters.length;
  const pieces: string[] = [];
  copy.blocks.forEach((block, i) => {
    const blockStart = copy.starts[i]!;
    const blockEnd = copy.starts[i + 1] ?? copy.letters.length;
    if (blockEnd <= start || blockStart >= end || blockEnd === blockStart) return;
    pieces.push(wordsBetween(block, Math.max(start, blockStart) - blockStart, Math.min(end, blockEnd) - blockStart));
  });
  // The full stop or the quotation marks that were selected with it.
  const last = pieces.length - 1;
  const source = copy.blocks.map((b) => asShown(b, textOf(b)));
  const before = opening(text);
  const after = closing(text);
  if (before && source.some((t) => t.includes(before + pieces[0]!))) pieces[0] = before + pieces[0]!;
  if (after && source.some((t) => t.includes(pieces[last]! + after))) pieces[last] = pieces[last]! + after;
  return pieces;
}

/** A quote as the frame looks for it: a line for each block of the copy it runs through, as a page has more between them. */
export const quoteForFrame = (copy: CopyLetters, quote: string): string => wordsInCopy(copy, quote)?.join("\n") ?? quote;

/**
 * What to look for in the page to get to a section of the copy: its heading with the words that follow (a heading alone
 * may be in the page's menu too), then its heading alone.
 */
export function sectionQuotes(blocks: readonly SnapshotBlock[], at: number): string[] {
  const [first, second] = blocks.slice(at, at + 2);
  const heading = first ? textOf(first) : "";
  const next = second ? textOf(second).slice(0, 60) : "";
  return next ? [`${heading} ${next}`, heading] : [heading];
}

/** Reader or Original: which a saved page opens in, kept for the window's life. */
const SHOWN_AS = "openmente.savedPage";
export function opensAsOriginal(): boolean {
  try {
    // The original is the default: a page opens in the reader only once Reader was picked.
    return sessionStorage.getItem(SHOWN_AS) !== "reader";
  } catch {
    return true;
  }
}
export function keepOpeningAs(original: boolean): void {
  try {
    sessionStorage.setItem(SHOWN_AS, original ? "original" : "reader");
  } catch {
    // No storage: each page opens as the original.
  }
}

/** Whether the original is shown across the window's full width, kept for the window's life as Reader or Original is. */
const FULL_WIDTH = "openmente.savedPageFullWidth";
export function opensFullWidth(): boolean {
  try {
    return sessionStorage.getItem(FULL_WIDTH) === "yes";
  } catch {
    return false;
  }
}
export function keepFullWidth(full: boolean): void {
  try {
    sessionStorage.setItem(FULL_WIDTH, full ? "yes" : "no");
  } catch {
    // No storage: each page opens at the column's width.
  }
}
