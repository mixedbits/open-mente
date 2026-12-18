import { z } from "zod";
import type { Block } from "./reader.ts";
import { tableText, type TableBlock, type TableCell } from "./tables.ts";

/**
 * Changes to a reader's copy (RT2, D138, DESIGN §13k): a small set of operations on the copy's blocks, each naming
 * blocks by their number in the copy as it was when the change was proposed. The tutor proposes them as data; code
 * applies them and checks every one, so that what stays is the author's sentences, whole and in their order, apart
 * from what an operation may change. An operation that fails a check is refused, with a plain reason.
 */

/** The kinds of block whose text is prose: they can be split, merged, retyped and repaired. */
export const TEXT_TYPES = ["paragraph", "heading", "item", "quote"] as const;
type TextType = (typeof TEXT_TYPES)[number];

const blockId = z.number().int().min(0).max(100_000);
const blockIds = z.array(blockId).min(1).max(200);

export const ChangeOpSchema = z.discriminatedUnion("op", [
  /** Take out a whole block. */
  z.strictObject({ op: z.literal("remove"), block: blockId }),
  /** Take out whole sentences of a block, copied exactly. */
  z.strictObject({ op: z.literal("remove_sentence"), block: blockId, sentence: z.string().min(2).max(4000) }),
  /** Take out a run inside a block, copied exactly: page text repeated on other pages, text in another script, or text between sentences. */
  z.strictObject({ op: z.literal("take_out"), block: blockId, text: z.string().min(2).max(1000) }),
  /** Move blocks that are next to each other to before or after another. */
  z.strictObject({ op: z.literal("move"), blocks: blockIds, after: blockId.optional(), before: blockId.optional() }),
  /**
   * Split a block in two between words: where its second part starts (`startsWith`, found in the block as it is then),
   * or at a character offset (`at`, what a change made keeps). The second part can't be named again.
   */
  z.strictObject({ op: z.literal("split"), block: blockId, at: z.number().int().min(1).max(1_000_000).optional(), startsWith: z.string().min(1).max(400).optional() }),
  /** One block from blocks next to each other. */
  z.strictObject({ op: z.literal("merge"), blocks: z.array(blockId).min(2).max(200) }),
  /** What a block is. */
  z.strictObject({ op: z.literal("retype"), block: blockId, to: z.enum(TEXT_TYPES) }),
  /** One table from blocks that hold a table's text: its caption and cells hold exactly those blocks' words. */
  z.strictObject({
    op: z.literal("table"),
    blocks: blockIds,
    caption: z.string().max(600).optional(),
    head: z.number().int().min(0).max(10),
    rows: z.array(z.array(z.string().max(2000)).min(2).max(50)).min(2).max(1000),
  }),
  /** Join a word split at a line end: "exam- ple" → "example"; with `hyphen`, "well- known" → "well-known". */
  z.strictObject({ op: z.literal("join"), block: blockId, word: z.string().min(3).max(200), hyphen: z.boolean().optional() }),
  /** Repair characters read wrongly from a PDF (a ligature, a broken encoding): code works out what they were. */
  z.strictObject({ op: z.literal("repair"), block: blockId, from: z.string().min(1).max(12) }),
]);
export type ChangeOp = z.infer<typeof ChangeOpSchema>;

/** An operation that fails a check. Its message is the plain reason, for the learner. */
export class ChangeRefused extends Error {}

/** A block of the copy being changed, with the number it was proposed against (null: made by a split). Its block always has its origin. */
type Placed = { id: number | null; block: Block & { origin: [number, number] } };

/** What a change did: its operations as made (a split at its offset), their lines in plain words, and the text it took out. */
export interface ChangeResult {
  blocks: Block[];
  applied: ChangeOp[];
  lines: string[];
  taken: string[];
}

/** The outcome of each operation when refused ones are left out (a proposal). */
export interface Outcome {
  op: ChangeOp;
  line: string;
  /** Why it was refused; null when it was made. */
  refused: string | null;
}

/** Make every operation, in order; the first that fails a check refuses the whole change. */
export function applyChange(blocks: Block[], ops: ChangeOp[]): ChangeResult {
  if (!ops.length) throw new ChangeRefused("There is nothing to change.");
  const start = placed(blocks);
  let list = start;
  const applied: ChangeOp[] = [];
  const lines: string[] = [];
  const taken: string[] = [];
  for (const op of ops) {
    const step = applyOp(list, op, start);
    list = step.list;
    applied.push(step.applied);
    lines.push(step.line);
    taken.push(...step.taken);
  }
  return { blocks: list.map((p) => p.block), applied, lines, taken };
}

/** Make the operations that pass their checks, in order, and say of each whether it was made or why not. */
export function tryChange(blocks: Block[], ops: ChangeOp[]): ChangeResult & { outcomes: Outcome[] } {
  const start = placed(blocks);
  let list = start;
  const outcomes: Outcome[] = [];
  const applied: ChangeOp[] = [];
  const lines: string[] = [];
  const taken: string[] = [];
  for (const op of ops) {
    try {
      const step = applyOp(list, op, start);
      list = step.list;
      applied.push(step.applied);
      lines.push(step.line);
      taken.push(...step.taken);
      outcomes.push({ op, line: step.line, refused: null });
    } catch (err) {
      if (!(err instanceof ChangeRefused)) throw err;
      outcomes.push({ op, line: describeOp(op), refused: err.message });
    }
  }
  return { blocks: list.map((p) => p.block), applied, lines, taken, outcomes };
}

/** The blocks an operation names. */
export function blocksNamed(op: ChangeOp): number[] {
  if ("blocks" in op) return [...op.blocks, ...(op.op === "move" ? [op.after, op.before].filter((n) => n !== undefined) : [])];
  return [op.block];
}

/** The copy's blocks, numbered, each with where it began: a copy never changed is as it was read. */
const placed = (blocks: Block[]): Placed[] => blocks.map((block, id) => ({ id, block: { ...block, origin: block.origin ?? [id, 0] } }));

type Step = { list: Placed[]; line: string; taken: string[] };

/** One operation made: `start` is the copy as the change began. */
function applyOp(list: Placed[], op: ChangeOp, start: Placed[]): Step & { applied: ChangeOp } {
  if (op.op === "split") {
    const { step, at } = splitBlock(list, op);
    return { ...step, applied: { op: "split", block: op.block, at } };
  }
  return { ...otherStep(list, op, start), applied: op };
}

function otherStep(list: Placed[], op: Exclude<ChangeOp, { op: "split" }>, start: Placed[]): Step {
  switch (op.op) {
    case "remove":
      return removeBlock(list, op.block);
    case "remove_sentence":
      return removeSentence(list, op.block, op.sentence);
    case "take_out":
      return takeOut(list, op.block, op.text, start);
    case "move":
      return moveBlocks(list, op.blocks, op.after, op.before);
    case "merge":
      return mergeBlocks(list, op.blocks);
    case "retype":
      return retypeBlock(list, op.block, op.to);
    case "table":
      return rebuildTable(list, op);
    case "join":
      return joinWord(list, op.block, op.word, op.hyphen ?? false);
    case "repair":
      return repairCharacters(list, op.block, op.from);
  }
}

/** A line for an operation that couldn't be made. */
export function describeOp(op: ChangeOp): string {
  const names: Record<ChangeOp["op"], string> = {
    remove: "Take out a block",
    remove_sentence: "Take out a sentence",
    take_out: "Take out a run of text",
    move: "Move blocks",
    split: "Split a block",
    merge: "Merge blocks",
    retype: "Change what a block is",
    table: "Rebuild a table",
    join: "Join a split word",
    repair: "Repair characters",
  };
  return `${names[op.op]} (block ${blocksNamed(op).join(", ")})`;
}

// ---------- finding blocks ----------

function indexOf(list: Placed[], id: number): number {
  const at = list.findIndex((p) => p.id === id);
  if (at < 0) throw new ChangeRefused(`Block ${id} isn't in the copy (or an earlier step took it out).`);
  return at;
}

/** Where blocks are in the copy: they must be next to each other, in the order given, and named once each. */
function runOf(list: Placed[], ids: number[]): number {
  if (new Set(ids).size !== ids.length) throw new ChangeRefused("A block is named twice.");
  const first = indexOf(list, ids[0]!);
  ids.forEach((id, i) => {
    if (indexOf(list, id) !== first + i) throw new ChangeRefused(`Blocks ${ids.join(", ")} aren't next to each other in that order.`);
  });
  return first;
}

function textBlock(list: Placed[], id: number): { at: number; block: Placed["block"] & { type: TextType } } {
  const at = indexOf(list, id);
  const block = list[at]!.block;
  if (!isText(block)) throw new ChangeRefused(`Block ${id} is a ${block.type}: only paragraphs, headings, list items and quotes can be changed that way.`);
  return { at, block };
}

const isText = (block: Block): block is Block & { type: TextType } => (TEXT_TYPES as readonly string[]).includes(block.type);

const withBlock = (list: Placed[], at: number, block: Placed["block"]): Placed[] => list.map((p, i) => (i === at ? { id: p.id, block } : p));

/** Which of two origins comes first in what the author wrote. */
const compareOrigins = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

/**
 * Blocks to be made one (a merge, a table) must be in the order the author wrote them, with no block of the copy that
 * came between them left elsewhere: a move can't make a new sentence of two the author kept apart.
 */
function checkAuthorsOrder(list: Placed[], first: number, count: number): void {
  const joined = list.slice(first, first + count);
  const others = [...list.slice(0, first), ...list.slice(first + count)];
  for (let i = 1; i < joined.length; i++) {
    const a = joined[i - 1]!.block.origin;
    const b = joined[i]!.block.origin;
    const between = others.some((p) => compareOrigins(a, p.block.origin) < 0 && compareOrigins(p.block.origin, b) < 0);
    if (compareOrigins(a, b) >= 0 || between) throw new ChangeRefused("Blocks can only be made one in the order the author wrote them, with nothing of the copy between them.");
  }
}

/** Words as written, spaces apart: the unit the checks compare. */
const tokens = (text: string): string[] => text.match(/\S+/g) ?? [];

/** A short quote of a text, for a line. */
const shortly = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `“${flat.slice(0, 77)}…”` : `“${flat}”`;
};

/** Every place `part` is in `text`, where it doesn't start or end inside a word. */
function wholePlaces(text: string, part: string): number[] {
  const places: number[] = [];
  let from = text.indexOf(part);
  while (from >= 0) {
    const before = text.slice(0, from);
    const after = text.slice(from + part.length);
    if (!inOneWord(lastChar(before), firstChar(part)) && !inOneWord(lastChar(part), firstChar(after))) places.push(from);
    from = text.indexOf(part, from + 1);
  }
  return places;
}

const firstChar = (text: string) => /^./su.exec(text)?.[0];
const lastChar = (text: string) => /.$/su.exec(text)?.[0];

/**
 * Whether two characters side by side are inside one word: both letters or digits, and not letters of two scripts. A
 * page in two languages is often read with a word of each run together ("شبFour"): that is two words.
 */
function inOneWord(left: string | undefined, right: string | undefined): boolean {
  const wordChar = /[\p{L}\p{N}]/u;
  if (!left || !right || !wordChar.test(left) || !wordChar.test(right)) return false;
  const bothLetters = /\p{L}/u.test(left) && /\p{L}/u.test(right);
  return !bothLetters || scriptOf(left) === scriptOf(right);
}

/** A text with a part taken out at `from`: the two sides joined by one space, or none before punctuation. */
function without(text: string, from: number, length: number): string {
  const left = text.slice(0, from).trimEnd();
  const right = text.slice(from + length).trimStart();
  if (!left || !right) return left + right;
  return /^[.,;:!?)\]}”’]/.test(right) ? left + right : `${left} ${right}`;
}

// ---------- sentences ----------

/** Sentence ends: a full stop, question or exclamation mark, and any closing quote or bracket after it. */
const SENTENCE_END = /[.!?…]["'”’)\]]*$/u;
/** How a sentence starts: a capital or a digit, after any opening quote or bracket. */
const STARTS_SENTENCE = /^["'“‘(\[]*[\p{Lu}\p{N}]/u;

/** A word with a full stop that is likely an abbreviation, not the end of a sentence ("Dr.", "e.g.", "U.S.", "p."). */
function isAbbreviation(word: string): boolean {
  const bare = word.replace(/["'”’)\]]+$/u, "");
  return /^\p{L}\.$/u.test(bare) || /^\p{Lu}\p{Ll}{0,2}\.$/u.test(bare) || /^(\p{L}\.){2,}$/u.test(bare) || /^(etc|al|vs|cf|fig|figs|eq|eqs|no|vol|pp|ch|sec|approx|ca)\.$/i.test(bare);
}

// ---------- what may be taken out of a passage ----------

/** The plain reason a run inside a block is refused. */
export const RUN_STAYS = "Only whole sentences, repeated page text or text in another script can be taken out of a passage.";

/** Scripts read together, as one: Chinese characters with Japanese kana, and Korean, which may have them too. */
const SCRIPT_GROUPS: [string, RegExp][] = [["Han", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}]/u]];
/** The other scripts letters are told apart by (Unicode's script property, so any language in them is covered). */
const SCRIPTS = [
  "Latin", "Greek", "Cyrillic", "Armenian", "Hebrew", "Arabic", "Syriac", "Thaana", "Nko", "Devanagari", "Bengali", "Gurmukhi", "Gujarati",
  "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Thai", "Lao", "Tibetan", "Myanmar", "Georgian", "Ethiopic", "Cherokee",
  "Canadian_Aboriginal", "Khmer", "Mongolian", "Tifinagh", "Javanese", "Balinese", "Yi", "Vai",
].map((name): [string, RegExp] => [name, new RegExp(`\\p{Script=${name}}`, "u")]);

/** The script a letter is written in; "Other" for a script not told apart here. */
function scriptOf(letter: string): string {
  const found = [...SCRIPT_GROUPS, ...SCRIPTS].find(([, pattern]) => pattern.test(letter));
  return found ? found[0] : "Other";
}

const scriptsOf = (text: string) => new Set((text.match(/\p{L}/gu) ?? []).map(scriptOf));

/** Whether a run stands at the start or the end of a block's text (or is all of it), as whole words. */
function atStartOrEnd(text: string, run: string): boolean {
  const places = wholePlaces(text, run);
  const startsAt = text.length - text.trimStart().length;
  const endsAt = text.trimEnd().length - run.length;
  return places.includes(startsAt) || places.includes(endsAt);
}

/**
 * The run is page text repeated, as running heads and feet are: at the start or the end of at least two blocks of the
 * copy, numbers and all, and here at the start or the end of the block too. Where it is taken out it continues no
 * sentence: what is before it ends one (or there is nothing), and what follows starts one (or there is nothing).
 */
function isRepeatedPageText(text: string, from: number, run: string, start: Placed[]): boolean {
  if (tokens(run).length < 2 || !atStartOrEnd(text, run)) return false;
  if (start.filter((p) => atStartOrEnd(p.block.text, run)).length < 2) return false;
  const before = text.slice(0, from).trimEnd();
  const after = text.slice(from + run.length).trimStart();
  const endsBefore = before === "" || (SENTENCE_END.test(before) && !isAbbreviation(tokens(before).at(-1) ?? ""));
  return endsBefore && (after === "" || STARTS_SENTENCE.test(after));
}

/** The run is in another script than the words around it (a translation set in the text): none of its letters' scripts is theirs. */
function isInAnotherScript(text: string, from: number, run: string): boolean {
  const letters = (run.match(/\p{L}/gu) ?? []).length;
  if (tokens(run).length < 2 || letters < 4) return false;
  const around = [...tokens(text.slice(0, from)).slice(-3), ...tokens(text.slice(from + run.length)).slice(0, 3)].join(" ");
  const theirs = scriptsOf(around);
  if (!theirs.size) return false;
  return [...scriptsOf(run)].every((script) => !theirs.has(script));
}

/** The run stands outside the author's sentences: after a sentence's end (or at the start), up to one starting, with no number and no sentence end of its own. */
function isBetweenSentences(text: string, from: number, run: string): boolean {
  if (/[.!?…]/.test(run) || /\p{N}/u.test(run)) return false;
  const before = text.slice(0, from).trimEnd();
  const after = text.slice(from + run.length).trimStart();
  const afterEnd = before === "" || (SENTENCE_END.test(before) && !isAbbreviation(tokens(before).at(-1) ?? ""));
  return afterEnd && STARTS_SENTENCE.test(after);
}

// ---------- the author's own text, taken out whole ----------

/** Why a clean-up asked in general refuses to take out the author's text (RT4). */
export const PROSE_STAYS = "A clean-up leaves the author's own text: to take this out, ask for it by name (“take out the paragraph about …”).";

/** Furniture is short: fewer words than this, and no sentence end of its own ("Advertisement", "Share this", "Figure 3"). */
const FURNITURE_WORDS = 8;

/** The script most of the copy's letters are written in. */
function mainScript(blocks: Block[]): string | null {
  const counts = new Map<string, number>();
  for (const block of blocks) {
    for (const letter of block.text.match(/\p{L}/gu) ?? []) {
      const script = scriptOf(letter);
      counts.set(script, (counts.get(script) ?? 0) + 1);
    }
  }
  let main: string | null = null;
  for (const [script, n] of counts) if (main === null || n > counts.get(main)!) main = script;
  return main;
}

/**
 * Whether text taken out whole (a block, or a sentence of one) isn't the author's: page text repeated at the start or
 * end of two blocks of the copy or more (RT2's rule), text all in other scripts than the copy's main one, or, in a
 * paragraph, list item or quote, short furniture with no sentence end. A heading, table, figure or block of code is the
 * author's unless repeated or in another script.
 */
export function isPageFurniture(text: string, type: Block["type"], blocks: Block[]): boolean {
  const run = text.trim();
  if (tokens(run).length >= 2 && blocks.filter((b) => atStartOrEnd(b.text, run)).length >= 2) return true;
  const scripts = scriptsOf(run);
  const main = mainScript(blocks);
  if (scripts.size && main !== null && !scripts.has(main)) return true;
  const prose = type === "paragraph" || type === "item" || type === "quote";
  return prose && run !== "" && tokens(run).length < FURNITURE_WORDS && !SENTENCE_END.test(run);
}

/** The author's own text an operation takes out whole: a sentence, or a block of text, that isn't page furniture. Null for any other. */
export function authorTextOf(op: ChangeOp, blocks: Block[]): string | null {
  if (op.op === "remove_sentence") {
    const block = blocks[op.block];
    if (!block || isPageFurniture(op.sentence, block.type, blocks)) return null;
    return op.sentence.trim();
  }
  if (op.op !== "remove") return null;
  const block = blocks[op.block];
  if (!block || !(TEXT_TYPES as readonly string[]).includes(block.type)) return null;
  if (isPageFurniture(block.text, block.type, blocks)) return null;
  return block.text;
}

/** Whether an operation takes out something of the author's whole: a sentence or a block that isn't page furniture. A clean-up asked in general refuses it (RT4). */
export function takesOutAuthorText(op: ChangeOp, blocks: Block[]): boolean {
  if (op.op !== "remove" && op.op !== "remove_sentence") return false;
  const block = blocks[op.block];
  if (!block) return false;
  const text = op.op === "remove" ? block.text : op.sentence;
  return !isPageFurniture(text, block.type, blocks);
}

/** What a change takes out of the author's own text, each whole sentence or block: shown above the rest of a proposal. */
export function authorTextTaken(ops: ChangeOp[], blocks: Block[]): string[] {
  return ops.map((op) => authorTextOf(op, blocks)).filter((text): text is string => text !== null);
}

// ---------- the operations ----------

function removeBlock(list: Placed[], id: number): Step {
  const at = indexOf(list, id);
  const block = list[at]!.block;
  const what = block.type === "figure" ? "a figure" : `a ${block.type}`;
  const taken = block.type === "table" ? block.text : block.text || "(a figure)";
  return { list: list.filter((_, i) => i !== at), line: `Takes out ${what}: ${shortly(taken)}`, taken: [taken] };
}


function removeSentence(list: Placed[], id: number, sentence: string): Step {
  const { at, block } = textBlock(list, id);
  const wanted = sentence.trim();
  const places = block.text.split(wanted).length - 1;
  if (places !== 1) throw new ChangeRefused(places ? `That sentence is in block ${id} more than once.` : `Block ${id} doesn't have that sentence, word for word.`);
  const from = block.text.indexOf(wanted);
  const before = block.text.slice(0, from);
  const after = block.text.slice(from + wanted.length);
  const startsSentence = before.trim() === "" || (SENTENCE_END.test(before.trimEnd()) && /\s$/.test(before) && !isAbbreviation(tokens(before).at(-1) ?? ""));
  const startsWell = STARTS_SENTENCE.test(wanted);
  // Its full stop ends it: not an abbreviation's, and what follows starts a sentence of its own.
  const endsWell = SENTENCE_END.test(wanted) && !isAbbreviation(tokens(wanted).at(-1) ?? "");
  const endsSentence = endsWell && (after === "" || (/^\s/.test(after) && STARTS_SENTENCE.test(after.trimStart())));
  if (!startsSentence || !startsWell || !endsSentence) throw new ChangeRefused("Only whole sentences can be taken out that way: from the start of one to its full stop.");
  const text = without(block.text, from, wanted.length);
  if (!text) throw new ChangeRefused(`That is all of block ${id}: take out the block instead.`);
  return { list: withBlock(list, at, { ...block, text }), line: `Takes out a sentence: ${shortly(wanted)}`, taken: [wanted] };
}

function takeOut(list: Placed[], id: number, run: string, start: Placed[]): Step {
  const { at, block } = textBlock(list, id);
  const wanted = run.trim();
  const places = wholePlaces(block.text, wanted);
  if (places.length !== 1) throw new ChangeRefused(places.length ? `“${wanted}” is in block ${id} more than once: it can't tell which.` : `Block ${id} doesn't have “${wanted}” as whole words.`);
  const from = places[0]!;
  const kind = runKind(block.text, from, wanted, start);
  if (!kind) throw new ChangeRefused(RUN_STAYS);
  const text = without(block.text, from, wanted.length);
  if (!text) throw new ChangeRefused(`That is all of block ${id}: take out the block instead.`);
  return { list: withBlock(list, at, { ...block, text }), line: `Takes out ${kind}: ${shortly(wanted)}`, taken: [wanted] };
}

/** What kind of run may be taken out of a passage, in words for its line; null when none. */
function runKind(text: string, from: number, run: string, start: Placed[]): string | null {
  if (isRepeatedPageText(text, from, run, start)) return "page text repeated in the copy";
  if (isInAnotherScript(text, from, run)) return "text in another script";
  if (isBetweenSentences(text, from, run)) return "text between sentences";
  return null;
}

function moveBlocks(list: Placed[], ids: number[], after: number | undefined, before: number | undefined): Step {
  if ((after === undefined) === (before === undefined)) throw new ChangeRefused("A move says where to: after one block or before one.");
  const target = (after ?? before)!;
  if (ids.includes(target)) throw new ChangeRefused("Blocks can't be moved next to themselves.");
  const first = runOf(list, ids);
  const moving = list.slice(first, first + ids.length);
  const rest = list.filter((_, i) => i < first || i >= first + ids.length);
  const to = indexOf(rest, target) + (after !== undefined ? 1 : 0);
  const next = [...rest.slice(0, to), ...moving, ...rest.slice(to)];
  const count = ids.length === 1 ? "a block" : `${ids.length} blocks`;
  return { list: next, line: `Moves ${count} ${after !== undefined ? "after" : "before"} block ${target}: ${shortly(moving[0]!.block.text)}`, taken: [] };
}

/** Where a split falls in the block as it is now: at its offset, or where the words it names start (once in the block). */
function splitOffset(text: string, op: Extract<ChangeOp, { op: "split" }>): number {
  if ((op.at === undefined) === (op.startsWith === undefined)) throw new ChangeRefused("A split says where: the words its second part starts with.");
  if (op.at !== undefined) return op.at;
  const start = op.startsWith!.trim();
  const found = text.indexOf(start);
  if (!start || found <= 0 || text.indexOf(start, found + 1) >= 0) throw new ChangeRefused(`The start of the split's second part isn't once in block ${op.block}.`);
  return found;
}

function splitBlock(list: Placed[], op: Extract<ChangeOp, { op: "split" }>): { step: Step; at: number } {
  const id = op.block;
  const { at, block } = textBlock(list, id);
  const offset = splitOffset(block.text, op);
  const left = block.text.slice(0, offset);
  const right = block.text.slice(offset);
  if (!/\s$/.test(left) && !/^\s/.test(right)) throw new ChangeRefused(`Block ${id} can only be split between words.`);
  const first = left.trimEnd();
  const second = right.trimStart();
  if (!first || !second) throw new ChangeRefused(`Splitting block ${id} there would leave one part empty.`);
  const { math, type, origin } = block;
  // The second part began further into the same block of the author's.
  const parts: Placed[] = [
    { id, block: { ...block, text: first } },
    { id: null, block: { type, text: second, ...(math ? { math } : {}), origin: [origin[0], origin[1] + offset] } },
  ];
  const step = { list: [...list.slice(0, at), ...parts, ...list.slice(at + 1)], line: `Splits a ${type} before ${shortly(second)}`, taken: [] };
  return { step, at: offset };
}

function mergeBlocks(list: Placed[], ids: number[]): Step {
  const first = runOf(list, ids);
  const merging = list.slice(first, first + ids.length).map((p) => p.block);
  if (!merging.every(isText)) throw new ChangeRefused("Only paragraphs, headings, list items and quotes can be merged.");
  checkAuthorsOrder(list, first, ids.length);
  const math = merging.some((b) => b.math);
  const block: Placed["block"] = { type: merging[0]!.type, text: merging.map((b) => b.text).join(" "), ...(math ? { math: true as const } : {}), origin: merging[0]!.origin };
  const next = [...list.slice(0, first), { id: ids[0]!, block }, ...list.slice(first + ids.length)];
  return { list: next, line: `Merges ${ids.length} blocks into one ${block.type}: ${shortly(block.text)}`, taken: [] };
}

const TYPE_NAMES: Record<TextType, string> = { paragraph: "a paragraph", heading: "a heading", item: "a list item", quote: "a quote" };

function retypeBlock(list: Placed[], id: number, to: TextType): Step {
  const { at, block } = textBlock(list, id);
  if (block.type === to) throw new ChangeRefused(`Block ${id} is already ${TYPE_NAMES[to]}.`);
  return { list: withBlock(list, at, { ...block, type: to }), line: `Makes ${TYPE_NAMES[block.type]} ${TYPE_NAMES[to]}: ${shortly(block.text)}`, taken: [] };
}

/** The words a block holds as a table is made of them: a table's own caption and cells, not its Markdown bars. */
function wordsForTable(block: Block): string[] {
  if (block.type === "table" && block.rows) return [...tokens(block.caption ?? ""), ...block.rows.flatMap((row) => row.flatMap((cell) => tokens(cell.text)))];
  return tokens(block.text);
}

function rebuildTable(list: Placed[], op: Extract<ChangeOp, { op: "table" }>): Step {
  const first = runOf(list, op.blocks);
  const from = list.slice(first, first + op.blocks.length).map((p) => p.block);
  if (from.some((b) => !isText(b) && b.type !== "table")) throw new ChangeRefused("A table can only be made from paragraphs, list items, quotes, headings or a table.");
  checkAuthorsOrder(list, first, op.blocks.length);
  // Every body row has as many cells as the header (or the first row, with no header).
  const width = op.rows[0]!.length;
  if (op.rows.some((row) => row.length !== width)) throw new ChangeRefused("Every row of the table needs as many cells as its header.");
  if (op.head >= op.rows.length) throw new ChangeRefused("A table needs at least one row that isn't a header.");
  const caption = (op.caption ?? "").replace(/\s+/g, " ").trim();
  const cells = op.rows.map((row) => row.map((text) => text.replace(/\s+/g, " ").trim()));
  if (cells.flat().some((text) => !text) && !from.some(hasEmptyCell)) throw new ChangeRefused("A table made from text can't have empty cells: they would move its values to other columns.");
  const had = from.flatMap(wordsForTable);
  const has = [...tokens(caption), ...cells.flat().flatMap(tokens)];
  if (had.join(" ") !== has.join(" ")) throw new ChangeRefused(`The table's caption and cells must hold exactly the words of blocks ${op.blocks.join(", ")}, in their order: ${firstDifference(had, has)}`);
  const rows: TableCell[][] = cells.map((row, r) => row.map((text) => (r < op.head ? { text, header: true } : { text })));
  const math = from.some((b) => b.math);
  const table: TableBlock = { type: "table", text: "", ...(math ? { math: true } : {}), ...(caption ? { caption } : {}), head: op.head, rows };
  const block: Placed["block"] = { ...table, text: tableText(table), origin: list[first]!.block.origin };
  const next = [...list.slice(0, first), { id: op.blocks[0]!, block }, ...list.slice(first + op.blocks.length)];
  return { list: next, line: `Rebuilds ${op.blocks.length === 1 ? "a block" : `${op.blocks.length} blocks`} as a table of ${rows.length} rows and ${width} columns`, taken: [] };
}

/** A table that already had an empty cell: its rebuilt cells may have one too. */
const hasEmptyCell = (block: Block) => block.type === "table" && !!block.rows?.some((row) => row.some((cell) => !cell.text.trim()));

/** Where two lists of words first differ, in plain words. */
function firstDifference(had: string[], has: string[]): string {
  const at = had.findIndex((word, i) => has[i] !== word);
  const i = at < 0 ? had.length : at;
  if (i >= has.length) return `the words from “${had[i] ?? ""}” on are missing.`;
  if (i >= had.length) return `“${has[i]}” isn't in the text.`;
  return `the text has “${had[i]}” where the table has “${has[i]}”.`;
}

/**
 * Words that follow a hyphen left open ("pre- and post-war", "first- through third-grade") or a dash between words
 * ("effective- not harmful"): such a hyphen isn't a line end, and joining would change what is said.
 */
const AFTER_OPEN_HYPHEN = new Set([
  "and", "or", "nor", "to", "but", "vs", "versus", "through", "as", "than", "till", "until", "via", "with", "not", "no", "never", "non",
  "und", "oder", "et", "ou", "y", "o", "e",
]);

function joinWord(list: Placed[], id: number, word: string, hyphen: boolean): Step {
  const { at, block } = textBlock(list, id);
  const parts = /^(\p{L}+)-\s+(\p{L}+)$/u.exec(word.trim());
  if (!parts) throw new ChangeRefused("A join takes a word split by a hyphen and a space, as “exam- ple”: letters on both sides, nothing else.");
  const [split, left, right] = parts as unknown as [string, string, string];
  if (AFTER_OPEN_HYPHEN.has(right.toLocaleLowerCase())) throw new ChangeRefused(`“${split}” is a hyphen left open before “${right}”, not a split word.`);
  const places = wholePlaces(block.text, split);
  if (!places.length) throw new ChangeRefused(`Block ${id} doesn't have “${split}” as a whole word.`);
  const joined = `${left}${hyphen ? "-" : ""}${right}`;
  let text = block.text;
  // From the last place to the first, so the earlier places stay where they were.
  for (const from of [...places].reverse()) text = text.slice(0, from) + joined + text.slice(from + split.length);
  return { list: withBlock(list, at, { ...block, text }), line: `Joins “${split}” into “${joined}”`, taken: [] };
}

/** Characters of Windows-1252 whose byte isn't their code point: how UTF-8 read as that encoding shows them. */
const CP1252: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** Ligatures a PDF's text often keeps as one character. */
const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };

/** A ligature's UTF-8 read wrongly with its last byte lost: almost always "fi". */
const KNOWN: Record<string, string> = { "ï¬": "fi" };

/**
 * What characters read wrongly were: a ligature spelled out, or UTF-8 read as Windows-1252 or Latin-1 decoded again
 * ("â€™" → "’", "Ã©" → "é", "ï¬\u0081" → "fi"). Null when they aren't either.
 */
export function repaired(from: string): string | null {
  if (KNOWN[from]) return KNOWN[from];
  if ([...from].every((ch) => LIGATURES[ch])) return [...from].map((ch) => LIGATURES[ch]).join("");
  const bytes: number[] = [];
  for (const ch of from) {
    const code = ch.codePointAt(0)!;
    const byte = CP1252[ch] ?? (code <= 0xff ? code : -1);
    if (byte < 0) return null;
    bytes.push(byte);
  }
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
  const text = [...decoded].map((ch) => LIGATURES[ch] ?? ch).join("");
  return text === from ? null : text;
}

/** Whether, somewhere in the text, the characters go on into a longer run that reads as something else ("ï¬" in "ï¬‚", which is "fl"). */
function isPartOfLonger(text: string, from: string): boolean {
  let at = text.indexOf(from);
  while (at >= 0) {
    const next = String.fromCodePoint(text.codePointAt(at + from.length) ?? 0x20);
    if (!/[\x00-\x7f]/.test(next) && repaired(from + next) !== null) return true;
    at = text.indexOf(from, at + 1);
  }
  return false;
}

function repairCharacters(list: Placed[], id: number, from: string): Step {
  const { at, block } = textBlock(list, id);
  // Only characters a reading gets wrong: never a digit, a space, or a letter of plain English text.
  if (/[\x00-\x7f]/.test(from) || /\p{N}/u.test(from)) throw new ChangeRefused("A repair only touches characters read wrongly: no digits, spaces or plain letters.");
  const to = repaired(from);
  if (to === null) throw new ChangeRefused(`“${from}” isn't characters read wrongly that the app can work out.`);
  if (/\p{N}/u.test(to)) throw new ChangeRefused("A repair never makes a digit.");
  if (!block.text.includes(from)) throw new ChangeRefused(`Block ${id} doesn't have “${from}”.`);
  if (isPartOfLonger(block.text, from)) throw new ChangeRefused(`“${from}” is part of longer characters read wrongly in block ${id}: repair those whole.`);
  const text = block.text.split(from).join(to);
  return { list: withBlock(list, at, { ...block, text }), line: `Repairs “${from}” to “${to}”`, taken: [] };
}
