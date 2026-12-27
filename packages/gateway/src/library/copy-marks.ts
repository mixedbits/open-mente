import { repaired, type ChangeOp } from "./copy-changes.ts";
import type { PastChange } from "./copy-history.ts";
import type { Block } from "./reader.ts";

/**
 * What a changed copy shows of its changes (RT3, D138, DESIGN §13k): which of its blocks were changed, and what they
 * read before (the margin marks); and where a highlight made on an earlier reading is now (found again by its words,
 * or taken out with its passage). Worked out from the changes as kept: each one's copy before it and its operations.
 */

/** Where a block of a copy came from: blocks of an earlier copy (by number), and whether a change touched it on the way. */
interface Lineage {
  from: number[];
  changed: boolean;
}

/** A block being followed through one change: the number it was proposed against (null: made by a split). */
type Followed = Lineage & { id: number | null };

function find(list: Followed[], id: number): number {
  const at = list.findIndex((f) => f.id === id);
  if (at < 0) throw new Error(`block ${id} isn't there`);
  return at;
}

/** Blocks named together, next to each other in that order: where the first is. */
function runAt(list: Followed[], ids: number[]): number {
  const first = find(list, ids[0]!);
  ids.forEach((id, i) => {
    if (list[first + i]?.id !== id) throw new Error("blocks aren't next to each other");
  });
  return first;
}

/** One operation, as `applyChange` makes it, on where blocks came from (its checks passed when it was made). */
function followOp(list: Followed[], op: ChangeOp): Followed[] {
  switch (op.op) {
    case "remove":
      return list.filter((_, i) => i !== find(list, op.block));
    case "split": {
      const at = find(list, op.block);
      const whole = list[at]!;
      const parts: Followed[] = [
        { id: whole.id, from: whole.from, changed: true },
        { id: null, from: whole.from, changed: true },
      ];
      return [...list.slice(0, at), ...parts, ...list.slice(at + 1)];
    }
    case "merge":
    case "table": {
      const first = runAt(list, op.blocks);
      const joined = list.slice(first, first + op.blocks.length);
      const one: Followed = { id: op.blocks[0]!, from: joined.flatMap((f) => f.from), changed: true };
      return [...list.slice(0, first), one, ...list.slice(first + op.blocks.length)];
    }
    case "move": {
      const first = runAt(list, op.blocks);
      const moving = list.slice(first, first + op.blocks.length);
      const rest = list.filter((_, i) => i < first || i >= first + op.blocks.length);
      const target = (op.after ?? op.before)!;
      const to = find(rest, target) + (op.after !== undefined ? 1 : 0);
      return [...rest.slice(0, to), ...moving, ...rest.slice(to)];
    }
    case "add": {
      // A block of the tutor's: it came from nothing the author wrote.
      const at = find(list, op.after);
      return [...list.slice(0, at + 1), { id: null, from: [], changed: true }, ...list.slice(at + 1)];
    }
    case "remove_script":
    case "remove_repeated": {
      // Kept as the rule on each block it changed (and a removal for each it took out whole).
      if (op.from === undefined) return list;
      const changed = new Set(Array.from({ length: op.to! - op.from + 1 }, (_, k) => op.from! + k));
      return list.map((f) => (f.id !== null && changed.has(f.id) ? { ...f, changed: true } : f));
    }
    case "style":
      // Its words are as they were.
      return list;
    default: {
      // Its text or kind changed in place: a run, a sentence, a join, a repair, a retype.
      const at = find(list, op.block);
      return list.map((f, i) => (i === at ? { ...f, changed: true } : f));
    }
  }
}

/** Where each block after a change came from in the copy before it. */
function lineageOf(change: PastChange): Lineage[] {
  let list: Followed[] = change.before.map((_, id) => ({ id, from: [id], changed: false }));
  for (const op of change.ops) list = followOp(list, op);
  return list.map(({ from, changed }) => ({ from, changed }));
}

/**
 * Where each block of the current copy came from in the copy before change `start` (0: as first read), through every
 * change since. Null when the changes kept don't lead to the copy as it is (they always should).
 */
function traceFrom(history: PastChange[], start: number, current: Block[]): Lineage[] | null {
  let trace: Lineage[] = history[start]!.before.map((_, i) => ({ from: [i], changed: false }));
  try {
    for (const change of history.slice(start)) {
      const before = trace;
      trace = lineageOf(change).map((step) => ({
        from: step.from.flatMap((f) => before[f]!.from),
        changed: step.changed || step.from.some((f) => before[f]!.changed),
      }));
    }
  } catch {
    return null;
  }
  return trace.length === current.length ? trace : null;
}

/** A changed block of the copy, and what it read before the copy was first changed. */
export interface ChangeMark {
  block: number;
  before: string;
}

/** How much of what a passage read before a margin mark shows. */
const BEFORE_CHARS = 1500;

/** The blocks of the current copy that changes touched (not those only moved), each with what it read as first read. */
export function changeMarks(history: PastChange[], current: Block[]): ChangeMark[] {
  if (!history.length) return [];
  const trace = traceFrom(history, 0, current);
  if (!trace) return [];
  const first = history[0]!.before;
  const marks: ChangeMark[] = [];
  trace.forEach((t, block) => {
    if (!t.changed) return;
    const before = [...new Set(t.from)].sort((a, b) => a - b).map((i) => first[i]!.text).join("\n\n");
    marks.push({ block, before: before.length > BEFORE_CHARS ? `${before.slice(0, BEFORE_CHARS - 1)}…` : before });
  });
  return marks;
}

// ---------- highlights found again ----------

/** A word as passages are compared: letters and digits, in lower case, with where it is in its text. */
interface Word {
  word: string;
  from: number;
  to: number;
}

function wordsIn(text: string): Word[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));
}

/** Letters and digits only, in lower case: how a highlight is looked for in the reader. */
const bare = (text: string) => wordsIn(text).map((w) => w.word).join("");

/** A run of a block's words that are the quote's words in its order, with some left out (taken out by a change). */
interface Run {
  /** How many of the quote's words it holds (a joined word counts as its two halves). */
  held: number;
  /** Whether it holds the quote's first word, or its last. */
  atAnEnd: boolean;
  from: number;
  to: number;
}

/** Where the quote's words are, from `from` on: the next that is `word`, or the next two that join into it. */
function nextHeld(quote: string[], from: number, word: string): { at: number; size: number } | null {
  for (let k = from; k < quote.length; k++) {
    if (quote[k] === word) return { at: k, size: 1 };
    if (k + 1 < quote.length && quote[k]! + quote[k + 1]! === word) return { at: k, size: 2 };
  }
  return null;
}

/** The run starting at each of a block's words, as long as its words go on being the quote's. */
function runsIn(words: Word[], quote: string[]): Run[] {
  const runs: Run[] = [];
  for (let start = 0; start < words.length; start++) {
    let next = 0;
    let held = 0;
    let first = -1;
    let end = start;
    for (let i = start; i < words.length; i++) {
      const found = nextHeld(quote, next, words[i]!.word);
      if (!found) break;
      if (first < 0) first = found.at;
      next = found.at + found.size;
      held += found.size;
      end = i;
    }
    if (held > 0) runs.push({ held, atAnEnd: first === 0 || next === quote.length, from: words[start]!.from, to: words[end]!.to });
  }
  return runs;
}

/**
 * A run is the passage's place when it holds more than half of the quote's words (all of a quote of three words or
 * fewer) and its first word or its last: a few of its words elsewhere in what its block became are not it.
 */
function isThePassage(run: Run, quote: string[]): boolean {
  if (quote.length <= 3) return run.held === quote.length;
  return run.held * 2 > quote.length && run.atAnEnd;
}

/** Where a highlight is in the current copy: the words of it that are there now, or null when its passage was taken out. */
export type FoundAgain = { quote: string } | { quote: null };

/** A highlight to find again: its words, where it was (the letters around it), and when it was made. */
export interface Highlighted {
  quote: string;
  anchor?: { before: string; after: string } | null;
  /** When it was made: the reading it was made on is the copy before the first change made after it. Absent: the copy as first read. */
  madeAt?: string;
}

/**
 * A highlight made on an earlier reading of a changed copy, found again. The reading it was made on is known by when
 * it was made; the block it was in there (by its letters, the place whose surroundings fit its anchor best) is followed
 * through the changes since, by where each block came from. In what that block became: its words as they were, or the
 * run of its words that is its place (`isThePassage`). A passage whose block was taken out, that was inside a text a
 * change took out, or of which too little is left, was taken out, wherever else the same words are. Undefined when it
 * needs no finding (made on the copy as it is, or its words are still in what its block became) or can't be followed.
 */
export function findAgain(history: PastChange[], current: Block[], highlight: Highlighted): FoundAgain | undefined {
  return highlightFinder(history, current)(highlight);
}

/** `findAgain` for the highlights of one copy: each reading's letters and the way from it to the copy are worked out once for them all. */
export function highlightFinder(history: PastChange[], current: Block[]): (highlight: Highlighted) => FoundAgain | undefined {
  const readings: (string[] | undefined)[] = history.map(() => undefined);
  const traces: (Lineage[] | null | undefined)[] = history.map(() => undefined);
  const reading = (v: number) => (readings[v] ??= history[v]!.before.map((b) => bare(b.text)));
  const trace = (v: number) => (traces[v] === undefined ? (traces[v] = traceFrom(history, v, current)) : traces[v]);
  return ({ quote, anchor, madeAt }) => {
    const wanted = bare(quote);
    // Made on the copy as it is: found as it is, by the reader.
    const v = madeAt === undefined ? 0 : history.findIndex((c) => c.madeAt >= madeAt);
    if (wanted.length < 3 || v < 0 || v >= history.length) return undefined;
    const block = blockHighlighted(reading(v), wanted, anchor ?? null);
    const lineage = block === null ? null : trace(v);
    if (block === null || !lineage) return undefined;
    const became = lineage.flatMap((t, i) => (t.from.includes(block) ? [i] : []));
    if (!became.length) return { quote: null };
    if (bare(became.map((i) => current[i]!.text).join(" ")).includes(wanted)) return undefined;
    const since = history.slice(v);
    if (wasTakenOut(wanted, since)) return { quote: null };
    return foundIn(current, became, wordsIn(asRepaired(quote, since)).map((w) => w.word));
  };
}

/** How many letters two texts share, at the end of one and the start of the other. */
function sharedEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** The block of a reading (its blocks' letters) a highlight was in: where its letters are, the place that fits its anchor best, or the first. */
function blockHighlighted(blocks: string[], wanted: string, anchor: Highlighted["anchor"]): number | null {
  const all = blocks.join("");
  let best: number | null = null;
  let bestScore = -1;
  for (let at = all.indexOf(wanted); at >= 0; at = all.indexOf(wanted, at + 1)) {
    const block = blockAt(blocks, at, wanted.length);
    if (block === null) continue;
    const score = anchor ? sharedEnd(all.slice(0, at), anchor.before) + sharedStart(all.slice(at + wanted.length), anchor.after) : 0;
    if (score > bestScore) {
      bestScore = score;
      best = block;
    }
    if (!anchor) break;
  }
  return best;
}

/** The block letters `from` to `from + length` of a reading are in, when they are all in one. */
function blockAt(blocks: string[], from: number, length: number): number | null {
  let start = 0;
  for (const [i, text] of blocks.entries()) {
    if (from < start + text.length) return from + length <= start + text.length ? i : null;
    start += text.length;
  }
  return null;
}

/** The text an operation takes out of a passage: a run or a sentence. */
function textTakenBy(op: ChangeOp): string | null {
  if (op.op === "take_out") return op.text;
  if (op.op === "remove_sentence") return op.sentence;
  return null;
}

/** Whether a highlight was inside a sentence or a run a change since took out. */
function wasTakenOut(wanted: string, changes: PastChange[]): boolean {
  for (const op of changes.flatMap((c) => c.ops)) {
    const taken = textTakenBy(op);
    if (taken !== null && bare(taken).includes(wanted)) return true;
  }
  return false;
}

/** A quote with the characters the changes since repaired as they repaired them ("ï¬rst" → "first"). */
function asRepaired(quote: string, changes: PastChange[]): string {
  let text = quote;
  for (const op of changes.flatMap((c) => c.ops)) {
    if (op.op !== "repair") continue;
    const to = repaired(op.from);
    if (to !== null) text = text.split(op.from).join(to);
  }
  return text;
}

/** In the blocks a highlight's block became, the run that is its passage, or none: taken out. */
function foundIn(current: Block[], became: number[], quote: string[]): FoundAgain {
  let best: (Run & { block: number }) | null = null;
  for (const i of became) {
    for (const run of runsIn(wordsIn(current[i]!.text), quote)) {
      if (isThePassage(run, quote) && (!best || run.held > best.held)) best = { ...run, block: i };
    }
  }
  if (!best) return { quote: null };
  return { quote: current[best.block]!.text.slice(best.from, best.to) };
}
