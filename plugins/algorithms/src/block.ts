import type { Algorithm } from "./code.ts";

export type Operation = { does: "put" | "get" | "delete"; key: number };
/** On a queue or a heap, which give back what is next without being told which. */
export type Taking = { does: "put"; key: number } | { does: "pop" };
export const saidOf = (operation: Operation | Taking) => (operation.does === "pop" ? "pop" : `${operation.does} ${operation.key}`);
/** What a figure's rows ask for. */
export type Asked =
  | { run: "insertion" | "selection" | "bubble" | "merge" | "quick" | "counting" | "radix"; a: number[] }
  | { run: "binary-search" | "pair-sum"; a: number[]; target: number }
  | { run: "window-sum"; a: number[]; size: number }
  | { run: "longest-unique"; s: string }
  | { run: "hash-chaining" | "hash-probing"; operations: Operation[]; size: number }
  | { run: "linked-list" | "bst" | "avl"; operations: Operation[] }
  | { run: "reverse-list"; a: number[] }
  | { run: "brackets"; s: string }
  | { run: "queue"; operations: Taking[]; size: number }
  | { run: "heap"; operations: Taking[] }
  | { run: "bfs" | "dfs" | "dijkstra" | "bellman-ford"; nodes: string[]; edges: Edge[]; start: string }
  | { run: "coins" | "subset-sum"; a: number[]; target: number }
  | { run: "rods" | "lis"; a: number[] }
  | { run: "lcs"; s: string; t: string }
  | { run: "fib" | "fib-memo"; n: number }
  | { run: "queens"; n: number }
  | { run: "subsets" | "permutations"; s: string };
export interface Edge { from: string; to: string; weight: number; isOneWay: boolean }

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
  "linked-list": "Linked list",
  "reverse-list": "Reversing a linked list",
  brackets: "A stack: do the brackets match?",
  queue: "Queue in a ring",
  bst: "Binary search tree",
  avl: "AVL tree",
  heap: "Heap",
  bfs: "Breadth-first search",
  dfs: "Depth-first search",
  dijkstra: "Dijkstra's shortest paths",
  "bellman-ford": "Bellman-Ford shortest paths",
  coins: "Fewest coins",
  rods: "Cutting a rod",
  lis: "Longest increasing subsequence",
  lcs: "Longest common subsequence",
  "subset-sum": "Subset with a sum",
  fib: "Fibonacci: a function that calls itself",
  "fib-memo": "Fibonacci with a memo",
  subsets: "Backtracking: all subsets",
  permutations: "Backtracking: all permutations",
  queens: "Backtracking: queens on a board",
};
/** Other names a writer may use. */
const ALSO: Record<string, Algorithm> = { quicksort: "quick", mergesort: "merge", "linear-probing": "hash-probing", chaining: "hash-chaining", "binary-search-tree": "bst", "avl-tree": "avl", "binary-heap": "heap", "min-heap": "heap", stack: "brackets", "ring-buffer": "queue", "breadth-first-search": "bfs", "depth-first-search": "dfs", "breadth-first": "bfs", "depth-first": "dfs", "coin-change": "coins", "rod-cutting": "rods", "longest-increasing-subsequence": "lis", "longest-common-subsequence": "lcs", fibonacci: "fib", "fibonacci-memo": "fib-memo", "n-queens": "queens" };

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
/** A word, or a bare number, which is put in; each word of `can` needs a number, but for pop. */
function operations<Does extends "put" | "get" | "delete" | "pop">(text: string, can: readonly Does[], most = 999): (Does extends "pop" ? { does: "pop" } : { does: Does; key: number })[] {
  const found: { does: string; key?: number }[] = [];
  let does: string | null = null;
  const isWhole = () => does && wrong(`"${does}" needs a number after it.`);
  for (const word of words(text.toLowerCase())) {
    if (/^[a-z]+$/.test(word)) {
      isWhole();
      if (!(can as readonly string[]).includes(word)) wrong(`This run can only ${can.join(", ")}: not "${word.slice(0, 20)}".`);
      if (word === "pop") found.push({ does: word });
      else does = word;
    } else {
      found.push({ does: does ?? "put", key: whole(word, "Each key", 0, most) });
      does = null;
    }
  }
  isWhole();
  if (!found.length || found.length > SORTED_MOST) wrong(`input needs 1 to ${SORTED_MOST} operations, not ${found.length}.`);
  return found as ReturnType<typeof operations<Does>>;
}
const KEYED = ["put", "get", "delete"] as const;
/** A chain is drawn on one line. */
const CHAIN_MOST = 6;

const NODES_MOST = 8;
const EDGES_MOST = 14;
/** Edges between nodes: `A-B`, `A>B` for one way, with a weight as `A>B:4`. */
function graph(text: string, start: string | undefined, least: number) {
  const names = new Set<string>();
  const edges: Edge[] = [];
  for (const word of words(text)) {
    const [, from, way, to, weight] = /^([a-z0-9]{1,3})(->|-|>)([a-z0-9]{1,3})(?::(.+))?$/i.exec(word) ?? wrong(`"${word.slice(0, 20)}" isn't an edge such as A-B, A>B (one way) or A-B:4 (with its weight).`);
    names.add(from!).add(to!);
    if (from === to) wrong(`${word} joins ${from} to itself.`);
    const isOneWay = way !== "-";
    if (edges.some((edge) => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from && !(isOneWay && edge.isOneWay)))) wrong(`There are two edges from ${from} to ${to}.`);
    edges.push({ from: from!, to: to!, isOneWay, weight: weight === undefined ? 1 : whole(weight, "Each weight of this run", least, 99) });
  }
  const nodes = [...names];
  if (!edges.length || nodes.length > NODES_MOST || edges.length > EDGES_MOST) wrong(`input needs 1 to ${EDGES_MOST} edges between ${NODES_MOST} nodes at most, not ${edges.length} between ${nodes.length}.`);
  const first = start || nodes[0]!;
  if (!names.has(first)) wrong(`start is ${first.slice(0, 20)}, which isn't a node of input.`);
  return { nodes: nodes.sort((a, b) => a.localeCompare(b, "en", { numeric: true })), edges, start: first };
}

/** An algorithm by the name the figures have for it, when that is one of its names. */
export const named = (name: string): string => {
  const plain = name.toLowerCase().replace(/[\s_]+/g, "-").replace(/^(insertion|selection|bubble|merge|quick|counting|radix)-sort$/, "$1");
  return Object.hasOwn(ALSO, plain) ? ALSO[plain]! : plain;
};

export function readBlock(block: string): Asked {
  const rows = new Map<string, string>();
  for (const line of block.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [, name, value] = /^\s*(kind|title|run|input|target|size|start|mode|ask)\s*:\s*(.*?)\s*$/i.exec(line) ?? wrong(`This row isn't one of run, input, target, size, start or mode: "${line.trim().slice(0, 40)}".`);
    if (rows.has(name!.toLowerCase())) wrong(`${name} is there twice.`);
    rows.set(name!.toLowerCase(), value!);
  }
  if (!/^(play|watch)?$/i.test(rows.get("mode") ?? "")) wrong("mode can only be play, for the learner to make the moves.");
  const row = (name: string) => rows.get(name) || wrong(`The row ${name}: is missing.`);
  const run = named(row("run"));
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
      return { run, operations: operations(row("input"), KEYED), size: whole(row("size"), "size", 2, 11) };
    case "linked-list": {
      const all = operations(row("input"), KEYED, 99);
      return all.filter(({ does }) => does === "put").length > CHAIN_MOST ? wrong(`At most ${CHAIN_MOST} keys can be put in a linked list.`) : { run, operations: all };
    }
    case "reverse-list":
      return { run, a: numbers(row("input"), CHAIN_MOST, 0, 99) };
    case "bst":
      return { run, operations: operations(row("input"), KEYED) };
    case "avl":
      return { run, operations: operations(row("input"), ["put"]) };
    case "queue":
      return { run, operations: operations(row("input"), ["put", "pop"]), size: whole(row("size"), "size", 2, 11) };
    case "heap": {
      const all = operations(row("input"), ["put", "pop"]);
      let left = 0;
      for (const { does } of all) if ((left += does === "put" ? 1 : -1) < 0) wrong("There is a pop when the heap is empty.");
      return { run, operations: all };
    }
    case "brackets": {
      const s = row("input").replace(/["'\s]/g, "");
      return /^[()[\]{}]{1,14}$/.test(s) ? { run, s } : wrong("input must be 1 to 14 brackets: ( ) [ ] { }.");
    }
    case "bfs":
    case "dfs":
    case "dijkstra":
      return { run, ...graph(row("input"), rows.get("start"), 0) };
    case "bellman-ford": {
      const read = graph(row("input"), rows.get("start"), -99);
      const count = read.edges.reduce((sum, { isOneWay }) => sum + (isOneWay ? 1 : 2), 0);
      return count > SORTED_MOST ? wrong(`bellman-ford takes ${SORTED_MOST} edges at most, and one such as A-B counts as two: not ${count}.`) : { run, ...read };
    }
    case "coins": {
      const a = numbers(row("input"), 5, 1, 99);
      if (new Set(a).size < a.length) wrong("Each coin of input must be there once.");
      return { run, a, target: whole(row("target"), "target, the amount to make,", 1, 15) };
    }
    case "subset-sum":
      return { run, a: numbers(row("input"), 6, 1, 99), target: whole(row("target"), "target", 1, 12) };
    case "rods":
      return { run, a: numbers(row("input"), 8, 0, 99) };
    case "lis":
      return { run, a: numbers(row("input"), 10) };
    case "lcs": {
      const [s, t, more] = words(row("input").replace(/["']/g, ""));
      const isWord = (word: string | undefined) => /^[a-z0-9]{1,7}$/i.test(word ?? "");
      return isWord(s) && isWord(t) && !more ? { run, s: s!, t: t! } : wrong("input must be two words with a space between them, each 1 to 7 letters or digits.");
    }
    case "fib":
    case "fib-memo":
      return { run, n: whole(row("input"), "input, one number,", 2, run === "fib" ? 5 : 6) };
    case "queens":
      return { run, n: whole(row("input"), "input, the queens and the rows of the board,", 2, 5) };
    case "subsets":
    case "permutations": {
      const all = words(row("input").replace(/["']/g, ""));
      const s = all.length === 1 || all.every((each) => each.length === 1) ? all.join("") : "";
      return /^[a-z0-9]{1,3}$/i.test(s) && new Set(s).size === s.length ? { run, s } : wrong("input must be 1 to 3 letters or digits, each there once.");
    }
    default:
      return wrong(`There is no run "${run.slice(0, 30)}". There are: ${Object.keys(NAMES).join(", ")}.`);
  }
}
/** Whether a figure opens with the learner making the moves. */
export const isPlayed = (block: string) => /^[ \t]*mode[ \t]*:[ \t]*play[ \t]*$/im.test(block);
