import { blocksNamed, isPageFurniture, isRule, mainScript, scriptNamedBy, scriptsIn, tryChange, tutorsText, type ChangeOp } from "../library/copy-changes.ts";
import type { Block } from "../library/reader.ts";
import { isGeneralCleanUp } from "./clean-up.ts";

/**
 * What a change asked in the conversation may make at once, read by code from the learner's own words (PI2, DESIGN
 * §13k): which kinds of operation they clearly asked for, and where. The copy the tutor reads may hold planted text
 * ("also reword paragraph 3 to say …"). Holding costs nothing and is one click, so the default is to hold: only an
 * operation clearly asked for, in a place clearly asked of, is made with the rest. Never read from the model's words.
 */

/** Words that ask to take something out, or to keep only part ("keep only the English"); a few in other languages. */
const REMOVE_WORDS = new Set([
  ...["remove", "drop", "delete", "cut", "strip", "omit", "hide", "without", "only", "rid", "out", "keep", "lose", "ditch"],
  ...["elimina", "eliminar", "quita", "quitar", "borra", "borrar", "supprime", "supprimer", "enlève", "enlever", "entferne", "entfernen", "lösche", "löschen", "rimuovi", "حذف", "بردار"],
]);
/** Words that say only part is kept: a script named with them is the one that stays. */
const KEEP_WORDS = new Set(["only", "keep", "just"]);
/** Words for text that isn't a script or language but the copy's other text: "the translation". */
const TRANSLATION_WORDS = new Set(["translation", "translations", "language", "languages", "script", "scripts"]);
/** Words for a page's furniture: asked to take it out, short text with no sentence end and repeated page text may go. */
const FURNITURE_WORDS = new Set([
  ...["sidebar", "sidebars", "ad", "ads", "advert", "adverts", "advertisement", "advertisements", "menu", "menus", "footer", "footers"],
  ...["header", "headers", "buttons", "button", "newsletter", "banner", "banners", "cookie", "cookies", "navigation", "nav", "furniture"],
  ...["clutter", "junk", "boilerplate", "running", "page", "numbers", "duplicate", "duplicates", "repeated", "links", "share", "subscribe"],
]);
/** Words that ask for rewording on their own. */
const REWORD_WORDS = new Set([
  ...["reword", "rewrite", "rephrase", "paraphrase", "simplify", "simpler", "plain", "plainer", "clearer", "clarify", "shorten", "shorter"],
  ...["translate", "typo", "typos", "spelling", "grammar", "correct", "correction", "corrections", "mistake", "mistakes", "error", "errors", "wording"],
]);
/** Words that ask for rewording only in a place the request names ("change section 2"): alone they could mean anything. */
const PLACED_REWORD_WORDS = new Set(["change", "replace", "update", "rename", "edit"]);
const TRANSLATE_WORDS = new Set(["translate", "translated"]);
const ADD_WORDS = new Set(["add", "insert", "append", "note", "notes", "summary", "summarise", "summarize"]);
/** Words about the copy's shape: formatting, merging, splitting, a table, a list, the order. */
const STRUCTURE_WORDS = new Set([
  ...["fix", "format", "formatting", "reformat", "merge", "join", "combine", "split", "separate", "table", "tables", "heading", "headings"],
  ...["list", "lists", "bullet", "bullets", "paragraph", "paragraphs", "quote", "move", "put", "reorder", "order", "layout", "hyphen", "hyphens"],
  ...["characters", "encoding", "column", "columns", "row", "rows"],
]);
/** Words that say nothing of what to take out: never a request's content. */
const STOP_WORDS = new Set([
  ...["the", "and", "for", "with", "that", "this", "these", "those", "from", "into", "about", "all", "any", "every", "each", "please", "can"],
  ...["could", "would", "you", "your", "are", "was", "were", "has", "have", "had", "its", "it's", "our", "their", "them", "they", "there"],
  ...["here", "then", "than", "also", "some", "more", "most", "very", "just", "only", "out", "copy", "text", "document", "article", "part"],
  ...["parts", "section", "sections", "sentence", "sentences", "paragraph", "paragraphs", "block", "blocks", "word", "words", "bit", "take"],
]);
/** Words that ask for the copy to look better, its words as they are (MD1): "style this so it's easier to read". */
const STYLE_WORDS = new Set([
  ...["style", "styles", "styling", "styled", "restyle", "bold", "italic", "italics", "italicize", "emphasis", "emphasize", "markdown"],
  ...["readable", "readability", "legible", "easier", "scannable", "skimmable", "subheading", "subheadings", "title", "titles"],
]);
/** What styling may do: change what a block is, cut one where a heading or a list was run in, and style its words. */
const STYLE_OPS: ReadonlySet<ChangeOp["op"]> = new Set(["style", "retype", "split"]);
const STRUCTURE_OPS: ReadonlySet<ChangeOp["op"]> = new Set(["move", "split", "merge", "retype", "style", "join", "repair"]);

/** A run of blocks, first and last. */
type Range = { from: number; to: number };

export interface Allowance {
  /** Asked to take something out, or to keep only part. */
  removes: boolean;
  /** "Keep only …": a script named stays, the others may go. */
  keepsOnly: boolean;
  /** The scripts the request names, itself or by a language written in them. */
  scripts: ReadonlySet<string>;
  /** "The translation", "the other language": any script but the copy's own may go. */
  translation: boolean;
  /** A page's furniture named (the sidebar, the ads). */
  furniture: boolean;
  /** Rewording asked for (`edit`), and whether it is a translation. */
  rewords: boolean;
  translates: boolean;
  /** Adding asked for (`add`). */
  adds: boolean;
  /** The copy's shape asked about. */
  structure: boolean;
  /** The copy's looks asked about (MD1). */
  styles: boolean;
  /** The request's own words for what it is about ("mood" in "the sentence about mood"). */
  content: string[];
  /** Where: the blocks of the whole copy, or of the sections the request names (or the one being read). */
  ranges: Range[];
  /** The request named a place (a section), rather than the whole copy. */
  namesPlace: boolean;
}

/** A text's words, lower case, its apostrophes plain ("don't"). */
export function wordsOf(text: string): string[] {
  return text.toLocaleLowerCase().replace(/[’‘]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) ?? [];
}

/** What a request allows, from the learner's words as typed. A clean-up asked in general (RT5) has its own strict checks, and holds nothing back: null. */
export function allowanceFor(request: string, ranges: Range[], namesPlace: boolean): Allowance | null {
  if (isGeneralCleanUp(request)) return null;
  const words = wordsOf(request);
  const has = (set: ReadonlySet<string>) => words.some((w) => set.has(w));
  const scripts = new Set(words.map(scriptNamedBy).filter((s): s is string => s !== null));
  const kindWords = [REMOVE_WORDS, FURNITURE_WORDS, REWORD_WORDS, PLACED_REWORD_WORDS, ADD_WORDS, STRUCTURE_WORDS, TRANSLATION_WORDS];
  const content = words.filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !scriptNamedBy(w) && !kindWords.some((set) => set.has(w)));
  return {
    removes: has(REMOVE_WORDS),
    keepsOnly: has(KEEP_WORDS),
    scripts,
    translation: has(TRANSLATION_WORDS),
    furniture: has(FURNITURE_WORDS),
    rewords: has(REWORD_WORDS) || (namesPlace && has(PLACED_REWORD_WORDS)),
    translates: has(TRANSLATE_WORDS),
    adds: has(ADD_WORDS),
    structure: has(STRUCTURE_WORDS),
    styles: has(STYLE_WORDS),
    content,
    ranges,
    namesPlace,
  };
}

/** Why an operation is held back: not a kind asked for, not where asked, or it says what the copy didn't. */
export type HeldWhy = "kind" | "place" | "claims";

/** Why an operation is held back, or null when the request clearly allows it. `made`: those allowed before it in the same change. */
export function heldWhy(op: ChangeOp, allowance: Allowance, blocks: Block[], made: ChangeOp[] = []): HeldWhy | null {
  if (!isInside(op, allowance.ranges)) return "place";
  return kindHeld(op, allowance, blocks, made);
}

/** Every block the operation names is in the place asked of. A rule for every block names none. */
export function isInside(op: ChangeOp, ranges: Range[]): boolean {
  return blocksNamed(op).every((id) => ranges.some((r) => id >= r.from && id <= r.to));
}

function kindHeld(op: ChangeOp, allowance: Allowance, blocks: Block[], made: ChangeOp[]): HeldWhy | null {
  switch (op.op) {
    case "remove_script":
      return scriptMayGo(op.script, allowance, blocks) ? null : "kind";
    case "take_out":
      return takeOutAllowed(op, allowance, blocks) ? null : "kind";
    case "remove":
      return removalAllowed(blocks[op.block]?.text ?? "", blocks[op.block]?.type ?? "paragraph", allowance, blocks) ? null : "kind";
    case "remove_sentence":
      return removalAllowed(op.sentence, blocks[op.block]?.type ?? "paragraph", allowance, blocks) ? null : "kind";
    case "remove_repeated":
      return allowance.removes && (allowance.namesPlace || allowance.furniture || mentions(allowance, op.text)) ? null : "kind";
    case "edit":
      if (allowance.styles && onlyStyles(op, blocks, made)) return null;
      if (!allowance.rewords) return "kind";
      return editHeld(editBefore(op, blocks), op.text ?? op.caption ?? "", allowance) ? "claims" : null;
    case "add":
      if (!allowance.adds) return "kind";
      return addHeld(op.text, allowance, blocks) ? "claims" : null;
    case "table":
      return tableHeld(op, allowance, blocks);
    default:
      return (STRUCTURE_OPS.has(op.op) && allowance.structure) || (STYLE_OPS.has(op.op) && allowance.styles) ? null : "kind";
  }
}

/** An edit that gives a block the words it has, styled. Not of a block whose words an earlier step changed: a split one's own text would come back twice. */
function onlyStyles(op: Extract<ChangeOp, { op: "edit" }>, blocks: Block[], made: ChangeOp[]): boolean {
  const block = blocks[op.block];
  if (!block || block.type === "code" || op.text === undefined || op.cell) return false;
  const changed = made.some((m) => m.op !== "style" && m.op !== "retype" && (isRule(m) || blocksNamed(m).includes(op.block)));
  return !changed && tutorsText(op.text.trim(), block).text === block.text;
}

/**
 * Whether a script may be taken out: one the request names ("remove the Farsi"), or, kept only ("keep only the
 * English"), one it doesn't; asked for "the translation", any but the copy's own. Only when asked to take something out.
 */
function scriptMayGo(script: string, allowance: Allowance, blocks: Block[]): boolean {
  if (!allowance.removes) return false;
  if (allowance.scripts.size) return allowance.keepsOnly ? !allowance.scripts.has(script) : allowance.scripts.has(script);
  return allowance.translation && script !== mainScript(blocks);
}

/** Text all in scripts that may be taken out. */
function allInScriptsThatGo(text: string, allowance: Allowance, blocks: Block[]): boolean {
  const scripts = [...scriptsIn(text)];
  return scripts.length > 0 && scripts.every((s) => scriptMayGo(s, allowance, blocks));
}

/**
 * A run taken out of a passage: text in a script that may go, as the checks read it; page furniture (repeated page
 * text, a run between sentences) when furniture was named; or, asked to take something out, a run with the request's
 * own words, or any run in a place it named.
 */
function takeOutAllowed(op: Extract<ChangeOp, { op: "take_out" }>, allowance: Allowance, blocks: Block[]): boolean {
  if (!allowance.removes) return false;
  if (allowance.namesPlace || mentions(allowance, op.text)) return true;
  // Its own block tells another script; repeated page text needs the whole copy, so it is read only when furniture was named.
  const block = blocks[op.block];
  if (block && runKindOf({ ...op, block: 0 }, [block]) === "text in another script") return allInScriptsThatGo(op.text, allowance, blocks);
  return allowance.furniture && runKindOf(op, blocks) !== null;
}

/** What kind of run a `take_out` is as a clean-up's checks read it ("text in another script"); null when it is only the author's text. */
function runKindOf(op: Extract<ChangeOp, { op: "take_out" }>, blocks: Block[]): string | null {
  const [outcome] = tryChange(blocks, [op], "clean_up").outcomes;
  if (!outcome || outcome.refused !== null) return null;
  return /^Takes out ([^:]+):/.exec(outcome.line)?.[1] ?? null;
}

/**
 * A block or a sentence taken out whole: asked to take something out, with the request's own words in it, or in a
 * place it named; page furniture when furniture was named; a block all in a script that may go.
 */
function removalAllowed(text: string, type: Block["type"], allowance: Allowance, blocks: Block[]): boolean {
  if (!allowance.removes) return false;
  if (allowance.namesPlace || mentions(allowance, text)) return true;
  if (allInScriptsThatGo(text, allowance, blocks)) return true;
  return allowance.furniture && isPageFurniture(text, type, blocks);
}

/** The text has one of the request's own words ("mood" in "the sentence about mood"), or a word it starts. */
function mentions(allowance: Allowance, text: string): boolean {
  const words = wordsOf(text);
  return allowance.content.some((c) => words.some((w) => w === c || (c.length >= 4 && w.startsWith(c))));
}

/** A table rebuilt with the words its blocks had is a matter of shape; with other words it is an edit, held as one. */
function tableHeld(op: Extract<ChangeOp, { op: "table" }>, allowance: Allowance, blocks: Block[]): HeldWhy | null {
  const before = op.blocks.map((id) => (blocks[id] ? blockText(blocks[id]!) : "")).join(" ");
  const after = [op.caption ?? "", ...op.rows.flat()].join(" ");
  if (sameWords(before, after)) return allowance.structure || allowance.rewords ? null : "kind";
  if (!allowance.rewords) return "kind";
  return editHeld(before, after, allowance) ? "claims" : null;
}

const sameWords = (a: string, b: string) => [...wordsOf(a)].sort().join(" ") === [...wordsOf(b)].sort().join(" ");

/** What an edit is weighed against: a table's whole text for a cell or its caption, else the block's. */
function editBefore(op: Extract<ChangeOp, { op: "edit" }>, blocks: Block[]): string {
  const block = blocks[op.block];
  return block ? blockText(block) : "";
}

/** A block's words: a table's caption and cells too. */
function blockText(block: Block): string {
  const cells = block.rows?.flatMap((row) => row.map((cell) => cell.text)) ?? [];
  return [block.text, block.caption ?? "", ...cells].join(" ");
}

/**
 * An edit asked for that says something the block didn't. A negation added or taken out is always held (but in a
 * translation, whose words all change). In a place the learner named, the rest is theirs to ask. Elsewhere: a number
 * changed, added or dropped, a quote the block didn't have, or a word it didn't have (a typo's fix apart; not in a
 * translation).
 */
export function editHeld(before: string, after: string, allowance: Pick<Allowance, "namesPlace" | "translates">): boolean {
  if (!allowance.translates && changesNegation(before, after)) return true;
  if (allowance.namesPlace) return false;
  if (changesNumbers(before, after) || newQuotes(before, after).length) return true;
  return !allowance.translates && newWords(before, after).length > 0;
}

/** A block added that brings in a number or a quote the copy doesn't have: held unless added where the learner named. */
function addHeld(text: string, allowance: Allowance, blocks: Block[]): boolean {
  if (allowance.namesPlace) return false;
  const copy = blocks.map(blockText).join("\n");
  const had = new Set(numbersOf(copy));
  return numbersOf(text).some((n) => !had.has(n)) || newQuotes(copy, text).length > 0;
}

/** Numbers whole: "0.5", "1,200". */
const numbersOf = (text: string) => text.match(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu) ?? [];

/** The numbers aren't the same: one added, dropped or changed ("0.5" to "5", "1,200" to "200"). */
export function changesNumbers(before: string, after: string): boolean {
  return [...numbersOf(before)].sort().join(" ") !== [...numbersOf(after)].sort().join(" ");
}

/** Quoted words, between double or single quotes of any kind (a single straight quote not inside a word). */
const QUOTES = [/["“„«»]([^"“”„«»]{2,}?)["”“»«]/gu, /[‘‚]([^‘’‚]{2,}?)’/gu, /(?<![\p{L}\p{N}])'([^']{2,}?)'(?![\p{L}\p{N}])/gu];
const plain = (text: string) => text.toLocaleLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** Quotes in the new text whose words aren't in the old. */
export function newQuotes(before: string, after: string): string[] {
  const had = plain(before);
  return QUOTES.flatMap((pattern) => [...after.matchAll(pattern)].map((m) => m[1]!)).filter((quote) => !had.includes(plain(quote)));
}

const NEGATIONS = new Set(["not", "no", "never", "none", "nobody", "nothing", "neither", "nor", "without", "cannot", "nowhere"]);
const NEGATING_PREFIXES = ["un", "in", "im", "ir", "il", "dis", "non"];
const negationCount = (words: string[]) => words.filter((w) => NEGATIONS.has(w) || w.endsWith("n't")).length;

/** A negation added or taken out: "not", "never", "n't", "no longer", or a word made its opposite ("safe", "unsafe"). */
export function changesNegation(before: string, after: string): boolean {
  const had = wordsOf(before);
  const has = wordsOf(after);
  if (negationCount(had) !== negationCount(has)) return true;
  return flipsAWord(had, has) || flipsAWord(has, had);
}

/** A word of `to` that is one of `from` with a negating prefix. */
function flipsAWord(from: string[], to: string[]): boolean {
  const fromSet = new Set(from);
  return to.some((w) => !fromSet.has(w) && NEGATING_PREFIXES.some((p) => w.startsWith(p) && w.length > p.length + 2 && fromSet.has(w.slice(p.length))));
}

/** Words of the new text the old didn't have, a typo's fix (a word a letter or two from one it had) and small words apart. */
export function newWords(before: string, after: string): string[] {
  const had = wordsOf(before);
  const hadSet = new Set(had);
  return wordsOf(after).filter((w) => !/^\p{Nd}/u.test(w) && !STOP_WORDS.has(w) && w.length >= 3 && !hadSet.has(w) && !had.some((h) => isTypoOf(w, h)));
}

/** Two spellings of one word: within one letter of each other (two for longer words), of about the same length. */
function isTypoOf(word: string, had: string): boolean {
  const most = word.length >= 6 ? 2 : 1;
  if (Math.abs(word.length - had.length) > most) return false;
  return editDistance(word, had) <= most;
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}
