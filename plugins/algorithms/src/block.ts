import type { Algorithm } from "./code.ts";

export type Operation = { does: "put" | "get" | "delete"; key: number };
/** What a figure's rows ask for. */
export type Asked =
  | { run: "insertion" | "selection" | "bubble" | "merge" | "quick" | "counting" | "radix"; a: number[] }
  | { run: "binary-search" | "pair-sum"; a: number[]; target: number }
  | { run: "window-sum"; a: number[]; size: number }
  | { run: "longest-unique"; s: string }
  | { run: "hash-chaining" | "hash-probing"; operations: Operation[]; size: number };

export const NAMES: Record<Algorithm, string> = {
  insertion: "Insertion sort",
  selection: "Selection sort",
  bubble: "Bubble sort",
  merge: "Merge sort",
  quick: "Quicksort",
  counting: "Counting sort",
  radix: "Radix sort",
  "binary-search": "Binary search",
  "pair-sum": "Two pointers: a pair with a sum",
  "window-sum": "Sliding window: the best sum",
  "longest-unique": "Sliding window: the longest part with no letter twice",
  "hash-chaining": "Hash table with chaining",
  "hash-probing": "Hash table with linear probing",
};
/** Other names a writer may use. */
const ALSO: Record<string, Algorithm> = { quicksort: "quick", mergesort: "merge", "linear-probing": "hash-probing", chaining: "hash-chaining" };

const SORTED_MOST = 12;
const MOST = 16;
/** What a row that is wrong is answered with: said to the model that wrote it. */
export class Unreadable extends Error {}
const wrong = (why: string): never => {
  throw new Unreadable(why);
};

function whole(text: string, what: string, least: number, most: number): number {
  const value = /^[-+]?\d{1,6}$/.test(text) ? Number(text) : NaN;
  return value >= least && value <= most ? value : wrong(`${what} must be a whole number from ${least} to ${most}, not "${text.slice(0, 20)}".`);
}
const words = (text: string) => text.replace(/[[\](),;]/g, " ").split(/\s+/).filter(Boolean);

function numbers(text: string, count: number, least = -99, most = 999): number[] {
  const all = words(text);
  if (!all.length || all.length > count) wrong(`input needs 1 to ${count} numbers, not ${all.length}.`);
  return all.map((each) => whole(each, "Each number of this input", least, most));
}
function sorted(text: string): number[] {
  const a = numbers(text, MOST);
  if (a.some((x, i) => i > 0 && x < a[i - 1]!)) wrong("This algorithm needs its input sorted, smallest first.");
  return a;
}
function operations(text: string): Operation[] {
  const found: Operation[] = [];
  let does: Operation["does"] | null = null;
  for (const word of words(text.toLowerCase())) {
    if (word === "put" || word === "get" || word === "delete") {
      if (does) wrong(`"${does}" needs a number after it.`);
      does = word;
    } else {
      found.push({ does: does ?? "put", key: whole(word, "Each key", 0, 999) });
      does = null;
    }
  }
  if (does) wrong(`"${does}" needs a number after it.`);
  if (!found.length || found.length > SORTED_MOST) wrong(`input needs 1 to ${SORTED_MOST} operations, not ${found.length}.`);
  return found;
}

export function readBlock(block: string): Asked {
  const rows = new Map<string, string>();
  for (const line of block.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [, name, value] = /^\s*(kind|title|run|input|target|size|mode)\s*:\s*(.*?)\s*$/i.exec(line) ?? wrong(`This row isn't one of run, input, target, size or mode: "${line.trim().slice(0, 40)}".`);
    if (rows.has(name!.toLowerCase())) wrong(`${name} is there twice.`);
    rows.set(name!.toLowerCase(), value!);
  }
  if (!/^(play|watch)?$/i.test(rows.get("mode") ?? "")) wrong("mode can only be play, for the learner to make the moves.");
  const row = (name: string) => rows.get(name) || wrong(`The row ${name}: is missing.`);
  const named = row("run").toLowerCase().replace(/[\s_]+/g, "-").replace(/-sort$/, "");
  const run = Object.hasOwn(ALSO, named) ? ALSO[named]! : named;
  switch (run) {
    case "insertion":
    case "selection":
    case "bubble":
    case "merge":
    case "quick":
      return { run, a: numbers(row("input"), SORTED_MOST) };
    case "counting":
      return { run, a: numbers(row("input"), SORTED_MOST, 0, 9) };
    case "radix":
      return { run, a: numbers(row("input"), SORTED_MOST, 0) };
    case "binary-search":
    case "pair-sum":
      return { run, a: sorted(row("input")), target: whole(row("target"), "target", -999, 9999) };
    case "window-sum": {
      const a = numbers(row("input"), MOST);
      return { run, a, size: whole(row("size"), "size", 1, a.length) };
    }
    case "longest-unique": {
      const s = row("input").replace(/^(["'])(.*)\1$/, "$2");
      return /^[a-z0-9]{1,16}$/i.test(s) ? { run, s } : wrong(`input must be 1 to ${MOST} letters or digits with no spaces.`);
    }
    case "hash-chaining":
    case "hash-probing":
      return { run, operations: operations(row("input")), size: whole(row("size"), "size", 2, 11) };
    default:
      return wrong(`There is no run "${run.slice(0, 30)}". There are: ${Object.keys(NAMES).join(", ")}.`);
  }
}
/** Whether a figure opens with the learner making the moves. */
export const isPlayed = (block: string) => /^[ \t]*mode[ \t]*:[ \t]*play[ \t]*$/im.test(block);
