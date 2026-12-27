import { z } from "zod";
import { editedStyles, movedStyles, readInline, sliceStyles, withStyles, type Edit, type Style, type Styled } from "./markdown.ts";
import type { Block } from "./reader.ts";
import { isTable, tableText, type TableBlock, type TableCell } from "./tables.ts";

/**
 * Changes to a reader's copy (RT2, D138, DESIGN §13k): a small set of operations on the copy's blocks, each naming
 * blocks by their number in the copy as it was when the change was proposed. The tutor proposes them as data; code
 * applies them and checks every one, and an operation that fails a check is refused, with a plain reason. The copy is
 * the learner's to change through the tutor (RT8, D146): what they ask for may reword, add or take out, and a block
 * that holds anything but the author's own words, as they wrote them or with whole sentences or runs of page text or
 * another script taken out, is marked as the tutor's (`tutor`), and stays marked. A clean-up asked in general (`"clean_up"`) keeps RT2's stricter checks: what stays is
 * the author's sentences, whole and in their order, apart from what an operation may take out of how it was read.
 */

/** The kinds of block whose text is prose: they can be split, merged, retyped and repaired. */
export const TEXT_TYPES = ["paragraph", "heading", "item", "quote"] as const;
/** The kinds of block whose text can be changed in place: prose, and code. A table's cells and a figure's text are changed with "edit". */
const PLAIN_TYPES = [...TEXT_TYPES, "code"] as const;
type PlainType = (typeof PLAIN_TYPES)[number];

/**
 * How a change was asked: in the learner's own words (`"asked"`: their copy is theirs to change, RT8), or as a clean-up
 * in general (`"clean_up"`: only how the copy was read, RT5's fixed words), where the author's text stays word for word.
 */
export type ChangeMode = "asked" | "clean_up";

/** Scripts read together, as one: Chinese characters with Japanese kana, and Korean, which may have them too. */
const SCRIPT_GROUPS: [string, RegExp][] = [["Han", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}]/u]];
/** The other scripts letters are told apart by (Unicode's script property, so any language in them is covered). */
const SCRIPTS = [
  "Latin", "Greek", "Cyrillic", "Armenian", "Hebrew", "Arabic", "Syriac", "Thaana", "Nko", "Devanagari", "Bengali", "Gurmukhi", "Gujarati",
  "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Thai", "Lao", "Tibetan", "Myanmar", "Georgian", "Ethiopic", "Cherokee",
  "Canadian_Aboriginal", "Khmer", "Mongolian", "Tifinagh", "Javanese", "Balinese", "Yi", "Vai",
].map((name): [string, RegExp] => [name, new RegExp(`\\p{Script=${name}}`, "u")]);
const SCRIPT_NAMES = [...SCRIPT_GROUPS, ...SCRIPTS].map(([name]) => name) as [string, ...string[]];

/** Languages a model may name in place of their script: Persian is written in the Arabic script. */
const LANGUAGE_SCRIPTS: Record<string, string> = {
  persian: "Arabic", farsi: "Arabic", urdu: "Arabic", pashto: "Arabic", russian: "Cyrillic", ukrainian: "Cyrillic", english: "Latin",
  chinese: "Han", japanese: "Han", korean: "Han", hindi: "Devanagari", yiddish: "Hebrew", amharic: "Ethiopic",
  // As a learner may write them in another language (PI2).
  persa: "Arabic", persisch: "Arabic", persan: "Arabic", árabe: "Arabic", arabe: "Arabic", arabisch: "Arabic", "فارسی": "Arabic", "عربی": "Arabic",
  "عربي": "Arabic", inglés: "Latin", englisch: "Latin", anglais: "Latin", inglese: "Latin", "انگلیسی": "Latin",
};

/** The script a word names, lower case, itself or by a language written in it ("farsi": Arabic); null for any other word. */
export function scriptNamedBy(word: string): string | null {
  return LANGUAGE_SCRIPTS[word] ?? SCRIPT_NAMES.find((name) => name.toLowerCase() === word) ?? null;
}

/** A script by its name, any case, or by a language written in it. */
const scriptName = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const lower = value.trim().toLowerCase();
  return LANGUAGE_SCRIPTS[lower] ?? SCRIPT_NAMES.find((name) => name.toLowerCase() === lower) ?? value;
}, z.enum(SCRIPT_NAMES));

const blockId = z.number().int().min(0).max(100_000);
const blockIds = z.array(blockId).min(1).max(200);
/** How long a text an operation may hold: as long as a block of a copy can be, as changes kept are read again. */
const LONG_TEXT = 200_000;

/** A heading's level, an item's number and depth. */
const SHAPE = { level: z.number().int().min(1).max(6).optional(), number: z.number().int().min(0).max(100_000).optional(), depth: z.number().int().min(0).max(5).optional() };

export const ChangeOpSchema = z.discriminatedUnion("op", [
  /** Take out a whole block. */
  z.strictObject({ op: z.literal("remove"), block: blockId }),
  /** Take out whole sentences of a block, copied exactly. */
  z.strictObject({ op: z.literal("remove_sentence"), block: blockId, sentence: z.string().min(2).max(4000) }),
  /** Take out a run inside a block (or a table's cell), copied exactly. */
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
  /** What a block is: a heading with its level, a list item with its number or its depth in the list (MD1). */
  z.strictObject({ op: z.literal("retype"), block: blockId, to: z.enum(PLAIN_TYPES), ...SHAPE }),
  /** How a run of a block's words looks, copied exactly; "plain" takes its bold, italics and code off (MD1). */
  z.strictObject({ op: z.literal("style"), block: blockId, text: z.string().min(1).max(4000), as: z.enum(["bold", "italic", "code", "plain"]) }),
  /** One table from blocks (a table's text read as lines, or a table rebuilt): asked for, any cells; in a clean-up, exactly those blocks' words. */
  z.strictObject({
    op: z.literal("table"),
    blocks: blockIds,
    caption: z.string().max(LONG_TEXT).optional(),
    head: z.number().int().min(0).max(10),
    rows: z.array(z.array(z.string().max(LONG_TEXT)).min(1).max(200)).min(1).max(10_000),
  }),
  /** Join a word split at a line end: "exam- ple" → "example"; with `hyphen`, "well- known" → "well-known". */
  z.strictObject({ op: z.literal("join"), block: blockId, word: z.string().min(3).max(200), hyphen: z.boolean().optional() }),
  /** Repair characters read wrongly from a PDF (a ligature, a broken encoding): code works out what they were. */
  z.strictObject({ op: z.literal("repair"), block: blockId, from: z.string().min(1).max(12) }),
  /** A block's new text; for a table, a cell's (`cell`: row and column from 0, the header rows counted) or its caption (RT8). */
  z.strictObject({ op: z.literal("edit"), block: blockId, text: z.string().max(LONG_TEXT).optional(), cell: z.tuple([z.number().int().min(0).max(10_000), z.number().int().min(0).max(200)]).optional(), caption: z.string().max(LONG_TEXT).optional() }),
  /** A block of the tutor's, after another: a note the learner asked for (RT8). */
  z.strictObject({ op: z.literal("add"), after: blockId, type: z.enum(PLAIN_TYPES), text: z.string().min(1).max(20_000), ...SHAPE }),
  /**
   * A rule (RT8): every run of text in a script taken out, in paragraphs, headings, list items, quotes and table cells,
   * from blocks `from` to `to` (the whole copy without them). Applied by code, so the reply names it once.
   */
  z.strictObject({ op: z.literal("remove_script"), script: scriptName, from: blockId.optional(), to: blockId.optional() }),
  /** A rule (RT8): every block whose whole text is this, as running heads and page numbers are; with `anyNumber`, any digits stand for its digits. */
  z.strictObject({ op: z.literal("remove_repeated"), text: z.string().min(1).max(400), anyNumber: z.boolean().optional(), from: blockId.optional(), to: blockId.optional() }),
]);
export type ChangeOp = z.infer<typeof ChangeOpSchema>;
type RuleOp = Extract<ChangeOp, { op: "remove_script" | "remove_repeated" }>;

/** Whether an operation is a rule, applied to every block it fits rather than to blocks it names. */
export const isRule = (op: ChangeOp): op is RuleOp => op.op === "remove_script" || op.op === "remove_repeated";

/** An operation that fails a check. Its message is the plain reason, for the learner. */
export class ChangeRefused extends Error {}

/** A block of the copy being changed, with the number it was proposed against (null: made by a split, or added). Its block always has its origin. */
type Placed = { id: number | null; block: Block & { origin: [number, number] } };

/** What a change did: its operations as made (a split at its offset, a rule as the edits it made), their lines in plain words, and the text it took out. */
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
  /** A rule's: the blocks it changed. */
  touched?: number[];
}

/** Make every operation, in order; the first that fails a check refuses the whole change. */
export function applyChange(blocks: Block[], ops: ChangeOp[], mode: ChangeMode = "asked"): ChangeResult {
  if (!ops.length) throw new ChangeRefused("There is nothing to change.");
  const start = placed(blocks);
  let list = start;
  const applied: ChangeOp[] = [];
  const lines: string[] = [];
  const taken: string[] = [];
  for (const op of ops) {
    const step = applyOp(list, op, start, mode);
    list = step.list;
    applied.push(...step.applied);
    lines.push(step.line);
    taken.push(...step.taken);
  }
  return { blocks: list.map((p) => p.block), applied, lines, taken };
}

/**
 * Make the operations that pass their checks, in order, and say of each whether it was made or why not. `ids`: for
 * each block after it, the number it had before (null: made by a split, or added).
 */
export function tryChange(blocks: Block[], ops: ChangeOp[], mode: ChangeMode = "asked"): ChangeResult & { outcomes: Outcome[]; ids: (number | null)[] } {
  const start = placed(blocks);
  let list = start;
  const outcomes: Outcome[] = [];
  const applied: ChangeOp[] = [];
  const lines: string[] = [];
  const taken: string[] = [];
  for (const op of ops) {
    try {
      const step = applyOp(list, op, start, mode);
      list = step.list;
      applied.push(...step.applied);
      lines.push(step.line);
      taken.push(...step.taken);
      outcomes.push({ op, line: step.line, refused: null, ...(step.touched ? { touched: step.touched } : {}) });
    } catch (err) {
      if (!(err instanceof ChangeRefused)) throw err;
      outcomes.push({ op, line: describeOp(op), refused: err.message });
    }
  }
  return { blocks: list.map((p) => p.block), applied, lines, taken, outcomes, ids: list.map((p) => p.id) };
}

/** The blocks an operation names: a rule's are the first and last of its range, or none for the whole copy. */
export function blocksNamed(op: ChangeOp): number[] {
  if (isRule(op)) return op.from === undefined || op.to === undefined ? [] : [op.from, op.to];
  if (op.op === "add") return [op.after];
  if ("blocks" in op) return [...op.blocks, ...(op.op === "move" ? [op.after, op.before].filter((n) => n !== undefined) : [])];
  return [op.block];
}

/** The copy's blocks, numbered, each with where it began: a copy never changed is as it was read. */
const placed = (blocks: Block[]): Placed[] => blocks.map((block, id) => ({ id, block: { ...block, origin: block.origin ?? [id, 0] } }));

type Step = { list: Placed[]; line: string; taken: string[]; touched?: number[] };

/** One operation made: `start` is the copy as the change began. What it made, as operations kept (a rule as its edits). */
function applyOp(list: Placed[], op: ChangeOp, start: Placed[], mode: ChangeMode): Step & { applied: ChangeOp[] } {
  if (op.op === "split") {
    const { step, at } = splitBlock(list, op);
    return { ...step, applied: [{ op: "split", block: op.block, at }] };
  }
  if (isRule(op)) {
    return ruleStep(list, op, start, mode);
  }
  const step = otherStep(list, op, start, mode);
  return { ...step, applied: [op] };
}

function otherStep(list: Placed[], op: Exclude<ChangeOp, { op: "split" } | RuleOp>, start: Placed[], mode: ChangeMode): Step {
  switch (op.op) {
    case "remove":
      return removeBlock(list, op.block);
    case "remove_sentence":
      return removeSentence(list, op.block, op.sentence);
    case "take_out":
      return takeOut(list, op.block, op.text, start, mode);
    case "move":
      return moveBlocks(list, op.blocks, op.after, op.before);
    case "merge":
      return mergeBlocks(list, op.blocks, mode);
    case "retype":
      return retypeBlock(list, op);
    case "style":
      return styleRun(list, op);
    case "table":
      return rebuildTable(list, op, mode);
    case "join":
      return joinWord(list, op.block, op.word, op.hyphen ?? false);
    case "repair":
      return repairCharacters(list, op.block, op.from);
    case "edit":
      return editBlock(list, op, mode);
    case "add":
      return addBlock(list, op, mode);
  }
}

/** A line for an operation that couldn't be made. */
export function describeOp(op: ChangeOp): string {
  if (op.op === "remove_script") return `Take out text in ${op.script} script${rangeText(op)}`;
  if (op.op === "remove_repeated") return `Take out the blocks that read ${shortly(op.text)}${rangeText(op)}`;
  const names: Record<Exclude<ChangeOp, RuleOp>["op"], string> = {
    remove: "Take out a block",
    remove_sentence: "Take out a sentence",
    take_out: "Take out a run of text",
    move: "Move blocks",
    split: "Split a block",
    merge: "Merge blocks",
    retype: "Change what a block is",
    style: "Style a run of text",
    table: "Rebuild a table",
    join: "Join a split word",
    repair: "Repair characters",
    edit: "Edit a block",
    add: "Add a block",
  };
  return `${names[op.op]} (block ${blocksNamed(op).join(", ")})`;
}

/** " (blocks 3 to 40)", or nothing for a rule on the whole copy. */
const rangeText = (op: RuleOp) => (op.from === undefined || op.to === undefined ? "" : ` (blocks ${op.from} to ${op.to})`);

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

/** A block whose text is changed in place: prose or code. A table's cells and a figure's text are changed with "edit". */
function plainBlock(list: Placed[], id: number): { at: number; block: Placed["block"] & { type: PlainType } } {
  const at = indexOf(list, id);
  const block = list[at]!.block;
  if (block.type === "table") throw new ChangeRefused(`Block ${id} is a table: change a cell with "edit" and "cell", or rebuild it with "table".`);
  if (!isPlain(block)) throw new ChangeRefused(`Block ${id} is a figure: change its text with "edit".`);
  return { at, block };
}

const isPlain = (block: Block): block is Block & { type: PlainType } => (PLAIN_TYPES as readonly string[]).includes(block.type);

const withBlock = (list: Placed[], at: number, block: Placed["block"]): Placed[] => list.map((p, i) => (i === at ? { id: p.id, block } : p));

/** Which of two origins comes first in what the author wrote. */
const compareOrigins = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

/**
 * Blocks to be made one (a merge, a table) must be in the order the author wrote them, with no block of the copy that
 * came between them left elsewhere: a move can't make a new sentence of two the author kept apart.
 */
function checkAuthorsOrder(list: Placed[], first: number, count: number): void {
  if (!inAuthorsOrder(list, first, count)) throw new ChangeRefused("Blocks can only be made one in the order the author wrote them, with nothing of the copy between them.");
}

/** Whether blocks to be made one are in the order the author wrote them, with nothing of the copy between them. */
function inAuthorsOrder(list: Placed[], first: number, count: number): boolean {
  const joined = list.slice(first, first + count);
  const others = [...list.slice(0, first), ...list.slice(first + count)];
  for (let i = 1; i < joined.length; i++) {
    const a = joined[i - 1]!.block.origin;
    const b = joined[i]!.block.origin;
    const between = others.some((p) => compareOrigins(a, p.block.origin) < 0 && compareOrigins(p.block.origin, b) < 0);
    if (compareOrigins(a, b) >= 0 || between) return false;
  }
  return true;
}

/**
 * A block marked as the tutor's when `theirs`: its text is no longer only the author's words. A block already marked
 * stays marked, whatever is done to it after (split, merged, moved, cut down).
 */
function asTutors<T extends Block>(block: T, theirs: boolean): T {
  if (!theirs || block.tutor) return block;
  return { ...block, tutor: true as const };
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
const without = (text: string, from: number, length: number): string => withoutPart(text, from, length).text;

function withoutPart(text: string, from: number, length: number): { text: string; edit: Edit } {
  const left = text.slice(0, from).trimEnd();
  const right = text.slice(from + length).trimStart();
  const gap = !left || !right || /^[.,;:!?)\]}”’]/.test(right) ? "" : " ";
  return { text: left + gap + right, edit: { from: left.length, to: text.length - right.length, length: gap.length, cut: true } };
}

/** A block or a cell with a part of its text taken out, the styles of the rest on their words. */
function cutDown<T extends Styled>(value: T, from: number, length: number): T {
  const { text, edit } = withoutPart(value.text, from, length);
  return withStyles({ ...value, text }, editedStyles(value.styles, [edit]));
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

/** The script a letter is written in; "Other" for a script not told apart here. */
function scriptOf(letter: string): string {
  const found = [...SCRIPT_GROUPS, ...SCRIPTS].find(([, pattern]) => pattern.test(letter));
  return found ? found[0] : "Other";
}

const scriptsOf = (text: string) => new Set((text.match(/\p{L}/gu) ?? []).map(scriptOf));

/** The scripts a text's letters are written in, by the names rules use ("Arabic", "Latin", "Han"). */
export const scriptsIn = scriptsOf;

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
function isRepeatedPageText(text: string, from: number, run: string, start: Block[]): boolean {
  if (tokens(run).length < 2 || !atStartOrEnd(text, run)) return false;
  if (start.filter((b) => atStartOrEnd(b.text, run)).length < 2) return false;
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
export function mainScript(blocks: Block[]): string | null {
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
  const removals = ops.flatMap((op) => (isRule(op) ? ruleRemovals(op, blocks) : [op]));
  return removals.map((op) => authorTextOf(op, blocks)).filter((text): text is string => text !== null);
}

/** The blocks a rule takes out whole, as removals: none when it can't be made. */
function ruleRemovals(op: RuleOp, blocks: Block[]): ChangeOp[] {
  const start = placed(blocks);
  try {
    return ruleStep(start, op, start, "asked").applied.filter((made) => made.op === "remove");
  } catch (err) {
    if (err instanceof ChangeRefused) return [];
    throw err;
  }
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
  const { at, block } = plainBlock(list, id);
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
  const left = cutDown(block, from, wanted.length);
  if (!left.text) throw new ChangeRefused(`That is all of block ${id}: take out the block instead.`);
  return { list: withBlock(list, at, left), line: `Takes out a sentence: ${shortly(wanted)}`, taken: [wanted] };
}

function takeOut(list: Placed[], id: number, run: string, start: Placed[], mode: ChangeMode): Step {
  const at = indexOf(list, id);
  const found = list[at]!.block;
  if (isTable(found) && found.rows) return takeOutOfCell(list, at, found, run, start, mode);
  const { block } = plainBlock(list, id);
  const wanted = run.trim();
  const places = wholePlaces(block.text, wanted);
  if (places.length !== 1) throw new ChangeRefused(places.length ? `“${wanted}” is in block ${id} more than once: it can't tell which.` : `Block ${id} doesn't have “${wanted}” as whole words.`);
  const from = places[0]!;
  const kind = runKind(block.text, from, wanted, start, mode);
  const left = cutDown(block, from, wanted.length);
  if (!left.text) throw new ChangeRefused(`That is all of block ${id}: take out the block instead.`);
  // A run that is only taken out because it was asked for ("not") changes what the author said: the tutor's.
  const next = asTutors(left, kind === ASKED_RUN);
  return { list: withBlock(list, at, next), line: `Takes out ${kind}: ${shortly(wanted)}`, taken: [wanted] };
}

/** A run taken out of the one cell of a table that has it (RT8): a column or row it leaves empty goes too. */
function takeOutOfCell(list: Placed[], at: number, table: TableBlock & Placed["block"], run: string, start: Placed[], mode: ChangeMode): Step {
  const id = list[at]!.id;
  const wanted = run.trim();
  const found = table.rows.flatMap((row, r) => row.flatMap((cell, c) => wholePlaces(cell.text, wanted).map((from) => ({ r, c, from }))));
  if (found.length !== 1) throw new ChangeRefused(found.length ? `“${wanted}” is in the cells of block ${id} more than once: it can't tell which.` : `No cell of block ${id} has “${wanted}” as whole words.`);
  const { r, c, from } = found[0]!;
  const cellText = table.rows[r]![c]!.text;
  const kind = runKind(cellText, from, wanted, start, mode);
  const rows = table.rows.map((row, i) => row.map((cell, j) => (i === r && j === c ? cutDown(cell, from, wanted.length) : cell)));
  const next = tableWith(table, rows, table.caption);
  if (!next) throw new ChangeRefused(`That is all of block ${id}: take out the block instead.`);
  return { list: withBlock(list, at, asTutors(next, kind === ASKED_RUN)), line: `Takes out ${kind}: ${shortly(wanted)}`, taken: [wanted] };
}

/**
 * What kind of run is taken out of a passage, in words for its line. In a clean-up only runs that aren't the author's
 * sentence may be (RT2); asked for in the learner's own words, any run may (RT8).
 */
function runKind(text: string, from: number, run: string, start: Placed[], mode: ChangeMode): string {
  if (isRepeatedPageText(text, from, run, start.map((p) => p.block))) return "page text repeated in the copy";
  if (isInAnotherScript(text, from, run)) return "text in another script";
  if (isBetweenSentences(text, from, run)) return "text between sentences";
  if (mode === "clean_up") throw new ChangeRefused(RUN_STAYS);
  return ASKED_RUN;
}

/** A run taken out only because the learner asked for it: what is left is no longer only the author's words. */
const ASKED_RUN = "text";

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
  const { at, block } = plainBlock(list, id);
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
    { id, block: withStyles({ ...block, text: first }, sliceStyles(block.styles, 0, first.length)) },
    { id: null, block: { ...withStyles<Block>({ type, text: second }, sliceStyles(block.styles, block.text.length - second.length, block.text.length)), ...shapeOf({ ...block, number: undefined }), ...(math ? { math } : {}), ...(block.tutor ? { tutor: true as const } : {}), origin: [origin[0], origin[1] + offset] } },
  ];
  const step = { list: [...list.slice(0, at), ...parts, ...list.slice(at + 1)], line: `Splits a ${type} before ${shortly(second)}`, taken: [] };
  return { step, at: offset };
}

function mergeBlocks(list: Placed[], ids: number[], mode: ChangeMode): Step {
  const first = runOf(list, ids);
  const merging = list.slice(first, first + ids.length).map((p) => p.block);
  const other = merging.find((b) => !isPlain(b));
  if (other) throw new ChangeRefused(other.type === "table" ? "A table isn't merged with text: rebuild it with \"table\", or change its cells with \"edit\"." : "A figure isn't merged with text: change its text with \"edit\".");
  if (mode === "clean_up") checkAuthorsOrder(list, first, ids.length);
  const math = merging.some((b) => b.math);
  // Blocks the author didn't write together, made one, are a passage of the tutor's making.
  const tutor = merging.some((b) => b.tutor) || !inAuthorsOrder(list, first, ids.length);
  let length = 0;
  const styles = merging.flatMap((b) => {
    const own = sliceStyles(b.styles, 0, b.text.length, length);
    length += b.text.length + 1;
    return own;
  });
  const joined: Placed["block"] = { ...withStyles<Block>({ type: merging[0]!.type, text: merging.map((b) => b.text).join(" ") }, styles), ...shapeOf(merging[0]!), ...(math ? { math: true as const } : {}), origin: merging[0]!.origin };
  const block = asTutors(joined, tutor);
  const next = [...list.slice(0, first), { id: ids[0]!, block }, ...list.slice(first + ids.length)];
  return { list: next, line: `Merges ${ids.length} blocks into one ${block.type}: ${shortly(block.text)}`, taken: [] };
}

const TYPE_NAMES: Record<PlainType, string> = { paragraph: "a paragraph", heading: "a heading", item: "a list item", quote: "a quote", code: "code" };

type Shape = Pick<Block, "level" | "number" | "depth">;
/** What of a shape goes with a kind of block: a heading's level, an item's number and depth. */
function shapeOf({ type, level, number, depth }: Pick<Block, "type"> & Shape): Shape {
  if (type === "heading") return level === undefined ? {} : { level };
  if (type === "item") return { ...(number === undefined ? {} : { number }), ...(depth ? { depth } : {}) };
  return {};
}

function retypeBlock(list: Placed[], op: Extract<ChangeOp, { op: "retype" }>): Step {
  const { at, block } = plainBlock(list, op.block);
  const { level, number, depth, lang, ...rest } = block;
  const shape = shapeOf({ type: op.to, level: op.level, number: op.number, depth: op.depth });
  const same = block.type === op.to;
  // Said to be what it is, with no more: nothing to do.
  if (same && (!Object.keys(shape).length || JSON.stringify(shape) === JSON.stringify(shapeOf(block)))) throw new ChangeRefused(`Block ${op.block} is already ${TYPE_NAMES[op.to]}${op.level ? ` of level ${op.level}` : ""}.`);
  // Code has no styles of its own.
  const styled = op.to === "code" ? withStyles(rest, []) : rest;
  const to = `${TYPE_NAMES[op.to]}${op.to === "heading" && op.level ? ` of level ${op.level}` : ""}`;
  return { list: withBlock(list, at, { ...styled, type: op.to, ...shape }), line: `Makes ${TYPE_NAMES[block.type]} ${to}: ${shortly(block.text)}`, taken: [] };
}

/** A run of a block's words made bold, italic or code, or plain again (MD1): the words stay the author's. */
function styleRun(list: Placed[], op: Extract<ChangeOp, { op: "style" }>): Step {
  const { at, block } = plainBlock(list, op.block);
  if (block.type === "code") throw new ChangeRefused(`Block ${op.block} is code: its text isn't styled.`);
  const wanted = op.text.trim();
  const from = wanted ? (wholePlaces(block.text, wanted)[0] ?? -1) : -1;
  if (from < 0) throw new ChangeRefused(`Block ${op.block} doesn't have “${wanted}” as whole words.`);
  const to = from + wanted.length;
  const had = block.styles ?? [];
  // Plain: what each run (a link apart) holds outside these words stays.
  const outside = (s: Style) => [{ ...s, to: Math.min(s.to, from) }, { ...s, from: Math.max(s.from, to) }].filter((part) => part.from < part.to);
  const styles = op.as === "plain" ? had.flatMap((s) => (s.as === "link" ? [s] : outside(s))) : [...had, { from, to, as: op.as }];
  const next = withStyles(block, styles);
  if (JSON.stringify(next.styles) === JSON.stringify(withStyles(block, had).styles)) throw new ChangeRefused(`“${wanted}” in block ${op.block} already looks that way.`);
  return { list: withBlock(list, at, next), line: `Makes words ${op.as}: ${shortly(wanted)}`, taken: [] };
}

/** The words a block holds as a table is made of them: a table's own caption and cells, not its Markdown bars. */
function wordsForTable(block: Block): string[] {
  if (block.type === "table" && block.rows) return [...tokens(block.caption ?? ""), ...block.rows.flatMap((row) => row.flatMap((cell) => tokens(cell.text)))];
  return tokens(block.text);
}

/**
 * One table from blocks. Asked for in the learner's words (RT8) it may hold any cells, and is the tutor's where its
 * words aren't those blocks'; in a clean-up it holds exactly their words, in the author's order, with no empty cell
 * that wasn't there.
 */
function rebuildTable(list: Placed[], op: Extract<ChangeOp, { op: "table" }>, mode: ChangeMode): Step {
  const first = runOf(list, op.blocks);
  const from = list.slice(first, first + op.blocks.length).map((p) => p.block);
  if (mode === "clean_up") checkAuthorsOrder(list, first, op.blocks.length);
  // Every body row has as many cells as the header (or the first row, with no header).
  const width = op.rows[0]!.length;
  if (op.rows.some((row) => row.length !== width)) throw new ChangeRefused("Every row of the table needs as many cells as its header.");
  if (op.head >= op.rows.length) throw new ChangeRefused("A table needs at least one row that isn't a header.");
  const caption = (op.caption ?? "").replace(/\s+/g, " ").trim();
  const cells = op.rows.map((row) => row.map((text) => text.replace(/\s+/g, " ").trim()));
  const had = from.flatMap(wordsForTable);
  const has = [...tokens(caption), ...cells.flat().flatMap(tokens)];
  if (mode === "clean_up") {
    if (cells.flat().some((text) => !text) && !from.some(hasEmptyCell)) throw new ChangeRefused("A table made from text can't have empty cells: they would move its values to other columns.");
    if (had.join(" ") !== has.join(" ")) throw new ChangeRefused(`The table's caption and cells must hold exactly the words of blocks ${op.blocks.join(", ")}, in their order: ${firstDifference(had, has)}`);
  }
  if (!has.length) throw new ChangeRefused("A table needs some text: to take one out, use \"remove\".");
  const rows: TableCell[][] = cells.map((row, r) => row.map((text) => (r < op.head ? { text, header: true } : { text })));
  const math = from.some((b) => b.math);
  // The author's only when it holds exactly their words, in the order they wrote them.
  const tutor = from.some((b) => b.tutor) || had.join(" ") !== has.join(" ") || !inAuthorsOrder(list, first, op.blocks.length);
  const table: TableBlock = { type: "table", text: "", ...(math ? { math: true } : {}), ...(caption ? { caption } : {}), head: op.head, rows, ...(tutor ? { tutor: true as const } : {}) };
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
  const { at, block } = plainBlock(list, id);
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
  const edits = places.map((from): Edit => ({ from, to: from + split.length, length: joined.length }));
  return { list: withBlock(list, at, withStyles({ ...block, text }, editedStyles(block.styles, edits))), line: `Joins “${split}” into “${joined}”`, taken: [] };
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
  const { at, block } = plainBlock(list, id);
  // Only characters a reading gets wrong: never a digit, a space, or a letter of plain English text.
  if (/[\x00-\x7f]/.test(from) || /\p{N}/u.test(from)) throw new ChangeRefused("A repair only touches characters read wrongly: no digits, spaces or plain letters.");
  const to = repaired(from);
  if (to === null) throw new ChangeRefused(`“${from}” isn't characters read wrongly that the app can work out.`);
  if (/\p{N}/u.test(to)) throw new ChangeRefused("A repair never makes a digit.");
  if (!block.text.includes(from)) throw new ChangeRefused(`Block ${id} doesn't have “${from}”.`);
  if (isPartOfLonger(block.text, from)) throw new ChangeRefused(`“${from}” is part of longer characters read wrongly in block ${id}: repair those whole.`);
  const kept = block.text.split(from);
  let end = 0;
  const edits = kept.slice(1).map((_, i): Edit => {
    const start = end + kept[i]!.length;
    end = start + from.length;
    return { from: start, to: end, length: to.length };
  });
  return { list: withBlock(list, at, withStyles({ ...block, text: kept.join(to) }, editedStyles(block.styles, edits))), line: `Repairs “${from}” to “${to}”`, taken: [] };
}

// ---------- the learner's own edits (RT8) ----------

/** Why a clean-up asked in general doesn't write or reword: only what the learner asks for by name does. */
export const WORDS_STAY = "A clean-up leaves the author's words as they are: to reword or add, ask for it by name (“simplify the paragraph about …”).";

/** A block with new text the tutor wrote: marked as the tutor's. */
function rewritten(block: Placed["block"], text: string): Placed["block"] {
  return asTutors({ ...block, text }, true);
}

/**
 * What the tutor wrote for a block, its Markdown read (MD1). Without marks of its own, the words that stay keep the
 * styles they had. A link is never the tutor's: only those the block had stay.
 */
export function tutorsText(written: string, block: Styled & Pick<Block, "type" | "math">): Styled & { styles: Style[] } {
  if (block.type === "code") return { text: written, styles: [] };
  const { text, styles = [] } = readInline(written, { had: block.text, math: block.math });
  const kept = movedStyles(block, text);
  const own = styles.filter((s) => s.as !== "link");
  return { text, styles: own.length ? [...kept.filter((s) => s.as === "link"), ...own] : kept };
}

function editBlock(list: Placed[], op: Extract<ChangeOp, { op: "edit" }>, mode: ChangeMode): Step {
  if (mode === "clean_up") throw new ChangeRefused(WORDS_STAY);
  const at = indexOf(list, op.block);
  const block = list[at]!.block;
  if (isTable(block)) return editTable(list, at, block, op);
  if (op.cell || op.caption !== undefined) throw new ChangeRefused(`Block ${op.block} is a ${block.type}: only a table has cells and a caption.`);
  const { text, styles } = tutorsText((op.text ?? "").trim(), block);
  if (!text) throw new ChangeRefused(`An edit gives the block's new text: to take block ${op.block} out, use "remove".`);
  if (text === block.text) {
    // Only how its words look: they are still the author's.
    const next = withStyles(block, styles);
    if (JSON.stringify(next.styles) === JSON.stringify(block.styles)) throw new ChangeRefused(`Block ${op.block} already reads that way.`);
    return { list: withBlock(list, at, next), line: `Styles ${articled(block.type)}: ${shortly(text)}`, taken: [] };
  }
  return { list: withBlock(list, at, withStyles(rewritten(block, text), styles)), line: `Changes ${articled(block.type)}: ${shortly(text)}`, taken: [] };
}

/** A table's cell or caption with new text: a cell may be left empty, and a column or row left wholly empty goes. */
function editTable(list: Placed[], at: number, table: TableBlock & Placed["block"], op: Extract<ChangeOp, { op: "edit" }>): Step {
  const id = op.block;
  if (!table.rows) throw new ChangeRefused(`Block ${id} has no cells the app can change: rebuild it with "table".`);
  const text = (op.text ?? "").replace(/\s+/g, " ").trim();
  let rows = table.rows;
  let caption = table.caption;
  let line: string;
  if (op.caption !== undefined && !op.cell) {
    caption = op.caption.replace(/\s+/g, " ").trim();
    line = `Changes a table's caption: ${shortly(caption || "(none)")}`;
  } else if (op.cell && op.caption === undefined && op.text !== undefined) {
    const [r, c] = op.cell;
    if (!rows?.[r]?.[c]) throw new ChangeRefused(`Block ${id} has no cell in row ${r}, column ${c} (counted from 0, the header rows too).`);
    const said = tutorsText(text, { ...rows[r]![c]!, type: "paragraph" });
    rows = rows.map((row, i) => row.map((cell, j) => (i === r && j === c ? withStyles({ ...cell, text: said.text }, said.styles) : cell)));
    line = `Changes a table's cell: ${shortly(said.text || "(empty)")}`;
  } else {
    throw new ChangeRefused(`Block ${id} is a table: an edit gives a cell ("cell": [row, column], from 0) and its "text", or the "caption".`);
  }
  const before = [table.caption ?? "", ...(table.rows ?? []).flat().map((cell) => cell.text)].join(" ");
  const after = [caption ?? "", ...(rows ?? []).flat().map((cell) => cell.text)].join(" ");
  if (before === after) throw new ChangeRefused(`Block ${id} already reads that way.`);
  const next = tableWith(table, rows ?? [], caption);
  if (!next) throw new ChangeRefused(`That would leave block ${id} empty: take out the block instead.`);
  return { list: withBlock(list, at, asTutors(next, true)), line, taken: [] };
}

/** "a paragraph", "a table", "code". */
const articled = (type: Block["type"]) => (type === "code" ? "code" : type === "item" ? "a list item" : `a ${type}`);

function addBlock(list: Placed[], op: Extract<ChangeOp, { op: "add" }>, mode: ChangeMode): Step {
  if (mode === "clean_up") throw new ChangeRefused(WORDS_STAY);
  const at = indexOf(list, op.after);
  const { text, styles } = tutorsText(op.text.trim(), { type: op.type, text: "" });
  if (!text) throw new ChangeRefused("An added block needs its text.");
  // It stands where the block before it began: it has no place of its own in what the author wrote.
  const block: Placed["block"] = { ...withStyles<Block>({ type: op.type, text }, styles), ...shapeOf(op), tutor: true, origin: list[at]!.block.origin };
  const next = [...list.slice(0, at + 1), { id: null, block }, ...list.slice(at + 1)];
  return { list: next, line: `Adds ${articled(op.type)} after block ${op.after}: ${shortly(text)}`, taken: [] };
}

/**
 * A table with new cells and caption, its text worked out again: a column or row left wholly empty by the change
 * goes (where no cell spans others), and null when nothing is left in it.
 */
function tableWith(table: TableBlock & Placed["block"], rows: TableCell[][], caption: string | undefined): (TableBlock & Placed["block"]) | null {
  let kept = rows;
  if (!rows.flat().some((cell) => (cell.columns ?? 1) > 1 || (cell.rows ?? 1) > 1)) {
    const wasEmpty = (cells: TableCell[]) => cells.every((cell) => !cell.text.trim());
    const left = rows.map((_, r) => r).filter((r) => !wasEmpty(rows[r]!) || wasEmpty(table.rows[r] ?? []));
    const rowsLeft = left.map((r) => rows[r]!);
    const head = left.filter((r) => r < table.head).length;
    const width = Math.max(0, ...rowsLeft.map((row) => row.length));
    const columnEmpty = (cells: TableCell[][], c: number) => cells.every((row) => !row[c]?.text.trim());
    const columns = Array.from({ length: width }, (_, c) => c).filter((c) => !columnEmpty(rowsLeft, c) || columnEmpty(table.rows, c));
    kept = rowsLeft.map((row) => columns.map((c) => row[c]).filter((cell): cell is TableCell => cell !== undefined));
    if (!kept.some((row) => row.length)) kept = [];
    const next = { ...table, rows: kept, head: Math.min(head, Math.max(0, kept.length - 1)), ...(caption ? { caption } : {}) };
    if (!caption) delete next.caption;
    return finishTable(next);
  }
  const next = { ...table, rows, ...(caption ? { caption } : {}) };
  if (!caption) delete next.caption;
  return finishTable(next);
}

/** A table with its text worked out again; null when it holds no text. */
function finishTable(table: TableBlock & Placed["block"]): (TableBlock & Placed["block"]) | null {
  const hasText = !!table.caption?.trim() || table.rows.some((row) => row.some((cell) => cell.text.trim()));
  if (!hasText) return null;
  return { ...table, text: tableText(table) };
}

// ---------- rules (RT8): one operation, applied by code to every block it fits ----------

/** What a rule makes of one block: the block changed, null when nothing is left of it, or the same block when it isn't touched. */
type RuleEffect = { block: Placed["block"] | null; taken: string[] };

function ruleStep(list: Placed[], op: RuleOp, start: Placed[], mode: ChangeMode): Step & { applied: ChangeOp[] } {
  if ((op.from === undefined) !== (op.to === undefined)) throw new ChangeRefused("A rule's range gives both its first and last block.");
  const startBlocks = start.map((p) => p.block);
  const effect = ruleEffect(op, startBlocks, mode);
  const inRange = (p: Placed) => p.id !== null && (op.from === undefined || (p.id >= op.from && p.id <= op.to!));
  const next: Placed[] = [];
  const applied: ChangeOp[] = [];
  const taken: string[] = [];
  const touched: number[] = [];
  for (const p of list) {
    const result = inRange(p) ? effect(p.block) : { block: p.block, taken: [] };
    if (result.block === p.block) {
      next.push(p);
      continue;
    }
    touched.push(p.id!);
    taken.push(...result.taken);
    // Kept as what it did to each block: a block taken out, or the rule on that block alone, so a new copy can apply
    // it again as code (a table keeps its merged cells), and the copy's versions and marks read it as any other change.
    if (result.block === null) {
      if (mode === "clean_up" && !isPageFurniture(p.block.text, p.block.type, startBlocks)) throw new ChangeRefused(PROSE_STAYS);
      applied.push({ op: "remove", block: p.id! });
    } else {
      applied.push({ ...op, from: p.id!, to: p.id! });
      next.push({ id: p.id, block: result.block });
    }
  }
  if (!touched.length) throw new ChangeRefused(`${describeOp(op)}: nothing in the copy${op.from === undefined ? "" : " there"} fits it.`);
  if (list.some(isProse) && !next.some(isProse)) throw new ChangeRefused("It would leave the copy with no text to read.");
  return { list: next, applied, line: `${ruleLine(op)} from ${touched.length === 1 ? "1 block" : `${touched.length} blocks`}`, taken, touched };
}

/** A block of prose with text: what a copy is read for. */
const isProse = (p: Placed) => (TEXT_TYPES as readonly string[]).includes(p.block.type) && p.block.text.trim() !== "";

/** A rule's line, before what it was made on: "Takes out text in Arabic script". */
export function ruleLine(op: RuleOp): string {
  if (op.op === "remove_script") return `Takes out text in ${op.script} script`;
  return `Takes out the blocks that read ${shortly(op.text)}`;
}

/** What a rule does to each block. */
function ruleEffect(op: RuleOp, start: Block[], mode: ChangeMode): (block: Placed["block"]) => RuleEffect {
  if (op.op === "remove_repeated") return repeatedEffect(op, start, mode);
  if (mode === "clean_up" && op.script === mainScript(start)) {
    throw new ChangeRefused(`${op.script} is the script most of the copy is in: a clean-up doesn't take it out. Ask for it by name.`);
  }
  return (block) => withoutScript(block, op.script);
}

/** Whitespace made one space, and, with `anyNumber`, every run of digits one sign: "Page 12" and "Page 13" read the same. */
function sameText(text: string, anyNumber: boolean): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return anyNumber ? flat.replace(/\p{N}+/gu, "#") : flat;
}

/** Every block whose whole text is the rule's: only when the copy has it as a whole block twice or more, as page text is. */
function repeatedEffect(op: Extract<RuleOp, { op: "remove_repeated" }>, start: Block[], mode: ChangeMode): (block: Placed["block"]) => RuleEffect {
  const anyNumber = op.anyNumber === true;
  const wanted = sameText(op.text, anyNumber);
  if (!wanted) throw new ChangeRefused("A repeated block's text is needed.");
  const same = (block: Block) => block.type !== "table" && block.type !== "figure" && sameText(block.text, anyNumber) === wanted;
  const matched = start.filter(same);
  if (matched.length < 2) throw new ChangeRefused(`No two blocks of the copy read ${shortly(op.text)}: take out one block with "remove".`);
  // In a clean-up, "Chapter 1" and "Chapter 2" aren't page numbers: headings told apart by their numbers stay.
  if (mode === "clean_up" && anyNumber && matched.some((block) => block.type === "heading")) throw new ChangeRefused(PROSE_STAYS);
  return (block) => (same(block) ? { block: null, taken: [block.text] } : { block, taken: [] });
}

/** Styles after edits made one after the other, each to the text the one before left. */
const afterEach = (styles: Style[] | undefined, edits: Edit[]) => edits.reduce((now: Style[] | undefined, edit) => editedStyles(now, [edit]), styles) ?? [];

/** A block with every run of text in `script` taken out: prose, and a table's cells and caption. */
function withoutScript(block: Placed["block"], script: string): RuleEffect {
  if ((TEXT_TYPES as readonly string[]).includes(block.type)) {
    const { text, runs, edits } = stripScript(block.text, script);
    if (!runs.length) return { block, taken: [] };
    return { block: text ? withStyles({ ...block, text }, afterEach(block.styles, edits)) : null, taken: runs };
  }
  if (!isTable(block) || !block.rows) return { block, taken: [] };
  const taken: string[] = [];
  const strip = (text: string) => {
    const done = stripScript(text, script);
    taken.push(...done.runs);
    return done.text;
  };
  const rows = block.rows.map((row) =>
    row.map((cell) => {
      const done = stripScript(cell.text, script);
      taken.push(...done.runs);
      return done.runs.length ? withStyles({ ...cell, text: done.text }, afterEach(cell.styles, done.edits)) : cell;
    }),
  );
  const caption = block.caption === undefined ? undefined : strip(block.caption);
  if (!taken.length) return { block, taken: [] };
  return { block: tableWith(block, rows, caption), taken };
}

/** Punctuation that closes what is before it: a run's own full stop or comma goes with it. */
const CLOSING = /[\p{Po}]/u;
const OPENS = /[\p{Ps}\p{Pi}]/u;
const SHUTS = /[\p{Pe}\p{Pf}]/u;
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/**
 * Every run of `script` in a text, taken out: from a letter or digit of that script to the last before a letter of
 * any other, with its own closing punctuation (and brackets around it). A run inside a word of another script (letters
 * of it on both sides: a look-alike letter, "pаypal") stays, as does a run of one letter (a symbol, "angle θ"); a run
 * against a word of another script on one side only (a page read with a word of each run together, "یک شبFour") goes
 * when it is more than one word or three letters.
 */
function stripScript(text: string, script: string): { text: string; runs: string[]; edits: Edit[] } {
  const chars = [...text];
  // A digit has a script too: Unicode gives the Arabic-Indic digits the Arabic script.
  const ours = (ch: string) => scriptOf(ch) === script;
  const blocks = (ch: string) => /\p{L}/u.test(ch) && scriptOf(ch) !== script;
  const spans: [number, number][] = [];
  let i = 0;
  while (i < chars.length) {
    if (!ours(chars[i]!)) {
      i++;
      continue;
    }
    let end = i + 1;
    for (let j = i + 1; j < chars.length && !blocks(chars[j]!); j++) if (ours(chars[j]!)) end = j + 1;
    spans.push(widened(chars, i, end));
    i = end;
  }
  const runs: string[] = [];
  const edits: Edit[] = [];
  let out = text;
  // From the last run to the first: what is before a run stays where it was. (Offsets in characters, as `without` takes.)
  for (const [from, to] of spans.reverse()) {
    if (!mayTakeOut(chars, from, to, script)) continue;
    const at = chars.slice(0, from).join("").length;
    const run = chars.slice(from, to).join("");
    runs.unshift(run);
    const cut = withoutPart(out, at, run.length);
    out = cut.text;
    edits.push(cut.edit);
  }
  return { text: out.trim(), runs, edits };
}

/** A run with its closing punctuation after it, and the brackets or quotes around it when it has both. */
function widened(chars: string[], from: number, to: number): [number, number] {
  let end = to;
  while (end < chars.length && CLOSING.test(chars[end]!)) end++;
  if (from > 0 && end < chars.length && OPENS.test(chars[from - 1]!) && SHUTS.test(chars[end]!)) return [from - 1, end + 1];
  return [from, end];
}

/** A run may go unless it is inside a word of another script, or one letter, or one short word set against another. */
function mayTakeOut(chars: string[], from: number, to: number, script: string): boolean {
  const run = chars.slice(from, to).join("");
  const letters = [...run].filter((ch) => /\p{L}/u.test(ch) && scriptOf(ch) === script).length;
  if (letters < 2) return false;
  const gluedLeft = from > 0 && WORD_CHAR.test(chars[from - 1]!);
  const gluedRight = to < chars.length && WORD_CHAR.test(chars[to]!);
  if (gluedLeft && gluedRight) return false;
  if (gluedLeft || gluedRight) return /\s/.test(run.trim()) || letters >= 3;
  return true;
}
