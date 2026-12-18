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

/** The longest run of a block's words that are the quote's words in its order, with some left out (taken out by a change). */
interface Run {
  /** How many of the quote's words it holds (a joined word counts as its two halves). */
  held: number;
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

function longestRun(words: Word[], quote: string[]): Run | null {
  let best: Run | null = null;
  for (let start = 0; start < words.length; start++) {
    let next = 0;
    let held = 0;
    let end = start;
    for (let i = start; i < words.length; i++) {
      const found = nextHeld(quote, next, words[i]!.word);
      if (!found) break;
      next = found.at + found.size;
      held += found.size;
      end = i;
    }
    if (held > 0 && (!best || held > best.held)) best = { held, from: words[start]!.from, to: words[end]!.to };
  }
  return best;
}

/** Where a highlight is in the current copy: the words of it that are there now, or null when its passage was taken out. */
export type FoundAgain = { quote: string } | { quote: null };

/**
 * A highlight made on an earlier reading of a changed copy, found again: the block it was in is followed through the
 * changes since (by where each block came from), and in what that block became, the longest run of its words in their
 * order is its place now, when it holds at least half of them (all of a quote of three words or fewer). A passage whose
 * block was taken out, or of which too little is left, was taken out. Undefined when the highlight needs no finding
 * (its words are in the copy as they were) or can't be followed (not in any reading of the copy).
 */
export function findAgain(history: PastChange[], current: Block[], quote: string): FoundAgain | undefined {
  return highlightFinder(history, current)(quote);
}

/**
 * `findAgain` for the highlights of one copy: the copy's text and each earlier reading's blocks, by their letters and
 * digits, are worked out once for them all.
 */
export function highlightFinder(history: PastChange[], current: Block[]): (quote: string) => FoundAgain | undefined {
  const now = bare(current.map((b) => b.text).join(" "));
  const readings: (string[] | undefined)[] = history.map(() => undefined);
  const reading = (v: number) => (readings[v] ??= history[v]!.before.map((b) => bare(b.text)));
  return (quote) => {
    const wanted = bare(quote);
    if (wanted.length < 3 || now.includes(wanted)) return undefined;
    // The latest reading that had it: the block it was highlighted in.
    for (let v = history.length - 1; v >= 0; v--) {
      const block = reading(v).findIndex((text) => text.includes(wanted));
      if (block < 0) continue;
      const trace = traceFrom(history, v, current);
      if (!trace) return undefined;
      return foundIn(current, trace, block, wordsIn(asRepaired(quote, history.slice(v))).map((w) => w.word));
    }
    return undefined;
  };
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

function foundIn(current: Block[], trace: Lineage[], block: number, quote: string[]): FoundAgain {
  const needed = Math.max(Math.ceil(quote.length / 2), Math.min(quote.length, 3));
  let best: (Run & { block: number }) | null = null;
  for (const [i, t] of trace.entries()) {
    if (!t.from.includes(block)) continue;
    const run = longestRun(wordsIn(current[i]!.text), quote);
    if (run && (!best || run.held > best.held)) best = { ...run, block: i };
  }
  if (!best || best.held < needed) return { quote: null };
  return { quote: current[best.block]!.text.slice(best.from, best.to) };
}
