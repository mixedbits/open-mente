import { blocksNamed, SCRIPT_WORDS, type ChangeOp } from "../library/copy-changes.ts";
import type { Block } from "../library/reader.ts";
import { isGeneralCleanUp } from "./clean-up.ts";

/**
 * What a change asked in the conversation may do, read by code from the learner's own words (PI2, DESIGN §13k): which
 * kinds of operation they asked for, and where. The copy the tutor reads may hold planted text ("also reword paragraph
 * 3 to say …"); an operation the request didn't ask for, or one outside the place it named, is held back for the
 * learner to see and make, never made with the rest. Never read from the model's words.
 */

type OpKind = ChangeOp["op"];

const REMOVALS: OpKind[] = ["remove", "remove_sentence", "remove_repeated", "take_out"];
const SCRIPT_RUNS: OpKind[] = ["remove_script", "take_out", "remove"];
const EDITS: OpKind[] = ["edit"];
const ADDS: OpKind[] = ["add"];
const STRUCTURE: OpKind[] = ["move", "split", "merge", "retype", "table", "join", "repair"];
const ALL_KINDS: OpKind[] = [...new Set([...REMOVALS, ...SCRIPT_RUNS, ...EDITS, ...ADDS, ...STRUCTURE])];

/** Words a request may use, and the kinds of operation each asks for. A word in no row asks for nothing. */
const WORD_KINDS: [string[], OpKind[]][] = [
  // Removing a script or a language: "remove the Farsi", "keep only the English".
  [["language", "languages", "script", "scripts", "translation", "translations", "french", "spanish", "german", "italian", "portuguese", "turkish", "dutch", "polish"], SCRIPT_RUNS],
  // Removing named content: "drop the sidebar", "take out the ads", "delete the references".
  [["remove", "drop", "delete", "cut", "strip", "omit", "hide", "without", "only", "rid", "out", "sidebar", "ads", "advert", "adverts", "advertisement", "advertisements", "references", "footer", "footers", "header", "headers", "menu", "menus", "buttons", "newsletter", "duplicate", "duplicates", "repeated"], REMOVALS],
  // Rewording: "reword section 2", "simplify this", "translate it", "fix the typos".
  [["reword", "rewrite", "rephrase", "simplify", "simpler", "plainer", "shorten", "shorter", "translate", "typo", "typos", "spelling", "grammar", "mistake", "mistakes", "error", "errors", "correct", "wording", "edit", "change", "replace", "rename", "update"], EDITS],
  // Adding a note or a summary.
  [["add", "insert", "append", "note", "notes", "summary", "summarise", "summarize"], ADDS],
  // The copy's shape: "fix the formatting", "merge these", "the table came out as lines", "put the methods after the results".
  [["fix", "format", "formatting", "reformat", "merge", "join", "combine", "split", "separate", "table", "tables", "heading", "headings", "list", "lists", "bullet", "bullets", "paragraph", "paragraphs", "quote", "move", "put", "reorder", "order", "layout", "hyphen", "hyphens", "characters", "encoding", "column", "columns", "row", "rows"], STRUCTURE],
];

/** A run of blocks, first and last. */
type Range = { from: number; to: number };

export interface Allowance {
  /** The kinds of operation the request allows: those its words ask for, or every kind when no word says. */
  kinds: ReadonlySet<OpKind>;
  /** The kinds its words name: only these count as asked for rewording or adding. */
  named: ReadonlySet<OpKind>;
  /** Where: the blocks of the whole copy, or of the sections the request names (or the one being read). */
  ranges: Range[];
  /** The request named a place (a section), rather than the whole copy. */
  namesPlace: boolean;
}

/**
 * What a request allows, from the learner's words as typed. A clean-up asked in general (RT5) has its own strict
 * checks, and holds nothing back: null. When unsure, generous on kind (no word in the table: any kind), strict on place.
 */
export function allowanceFor(request: string, ranges: Range[], namesPlace: boolean): Allowance | null {
  if (isGeneralCleanUp(request)) return null;
  const named = kindsNamed(request);
  const kinds = named.size ? named : new Set(ALL_KINDS);
  return { kinds, named, ranges, namesPlace };
}

/** The kinds of operation a request's words ask for. */
function kindsNamed(request: string): Set<OpKind> {
  const words = request.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const kinds = new Set<OpKind>();
  for (const word of words) {
    if (SCRIPT_WORDS.has(word)) SCRIPT_RUNS.forEach((k) => kinds.add(k));
    for (const [list, asked] of WORD_KINDS) {
      if (list.includes(word)) asked.forEach((k) => kinds.add(k));
    }
  }
  return kinds;
}

/** Why an operation is held back: not a kind asked for, not where asked, or new claims the request didn't ask for. */
export type HeldWhy = "kind" | "place" | "claims";

/** Why an operation is held back, or null when the request allows it. */
export function heldWhy(op: ChangeOp, allowance: Allowance, blocks: Block[]): HeldWhy | null {
  if (!allowance.kinds.has(op.op)) return "kind";
  if (!isInside(op, allowance.ranges)) return "place";
  if (addsUnaskedClaims(op, allowance, blocks)) return "claims";
  return null;
}

/** Every block the operation names is in the place asked of. A rule for every block names none. */
function isInside(op: ChangeOp, ranges: Range[]): boolean {
  return blocksNamed(op).every((id) => ranges.some((r) => id >= r.from && id <= r.to));
}

/**
 * An `edit` or `add` that says something the copy didn't: held unless the learner's words asked to reword or add, in a
 * place they named. Text from the copy can ask for an edit; it can't name the place in the learner's words.
 */
function addsUnaskedClaims(op: ChangeOp, allowance: Allowance, blocks: Block[]): boolean {
  if (op.op !== "edit" && op.op !== "add") return false;
  if (allowance.namesPlace && allowance.named.has(op.op)) return false;
  if (op.op === "add") return addsClaims(copyText(blocks), op.text, false);
  const block = blocks[op.block];
  if (!block) return false;
  const after = op.text ?? op.caption ?? "";
  // A table's cell or caption is weighed against the whole table; a block's text against its own, sentences too.
  const wholeBlock = op.cell === undefined && op.caption === undefined;
  return addsClaims(blockText(block), after, wholeBlock);
}

const copyText = (blocks: Block[]) => blocks.map(blockText).join("\n");

/** A block's words: a table's caption and cells too. */
function blockText(block: Block): string {
  const cells = block.rows?.flatMap((row) => row.map((cell) => cell.text)) ?? [];
  return [block.text, block.caption ?? "", ...cells].join(" ");
}

/**
 * The new text says what the old didn't: a number that wasn't in it, a quote that wasn't in it, or (`sentences`) more
 * sentences and more words than it had. A simplified or translated block keeps its numbers and its count of
 * sentences, or has fewer words.
 */
export function addsClaims(before: string, after: string, sentences: boolean): boolean {
  if (newNumbers(before, after).length) return true;
  if (newQuotes(before, after).length) return true;
  if (!sentences) return false;
  return sentenceCount(after) > sentenceCount(before) && wordCount(after) > wordCount(before);
}

const numbersOf = (text: string) => text.match(/\p{Nd}+/gu) ?? [];

/** Numbers in the new text that aren't in the old: "1,200" is 1 and 200. */
export function newNumbers(before: string, after: string): string[] {
  const had = new Set(numbersOf(before));
  return numbersOf(after).filter((n) => !had.has(n));
}

/** Quoted words: between double quotes, of any kind. */
const QUOTE = /["“„«»]([^"“”„«»]{2,}?)["”“»«]/gu;
const plain = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();

/** Quotes in the new text whose words aren't in the old. */
export function newQuotes(before: string, after: string): string[] {
  const had = plain(before);
  return [...after.matchAll(QUOTE)].map((m) => m[1]!).filter((quote) => !had.includes(plain(quote)));
}

function sentenceCount(text: string): number {
  return text.split(/[.!?…]+(?:\s|$)/u).filter((s) => s.trim()).length;
}

const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
