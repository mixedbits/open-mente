import { readBlock, type Asked } from "./block.ts";
import { codeOf, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import { arcsOf } from "./graphs.ts";
import { netInWords } from "./net.ts";
import { netsOf } from "./ownNet.ts";
import { HARNESS } from "./ownPython.ts";
import type { Grid, Mark, Moves, Net, Row } from "./record.ts";

/** What the learner writes for each algorithm: how each function starts and what it should do, and what is said before them. */
const inOrder = "Give back the numbers of a in order, smallest first.";
const TREE = "root is the node at the top, or None. Node(key) makes one, with .key, .left and .right.";
const OWN: Record<Algorithm, (string | [start: string, does: string])[]> = {
  insertion: [["insertion_sort(a)", inOrder]],
  selection: [["selection_sort(a)", inOrder]],
  bubble: [["bubble_sort(a)", inOrder]],
  merge: [["merge_sort(a)", inOrder]],
  quick: [["quick_sort(a)", inOrder]],
  counting: [["counting_sort(a)", `${inOrder} They are all from 0 to 9.`]],
  radix: [["radix_sort(a)", `${inOrder} None is below 0.`]],
  "binary-search": [["binary_search(a, target)", "a is in order. Give back a place where target stands, or -1 when it isn't there."]],
  "pair-sum": [["pair_sum(a, target)", "a is in order. Give back two places, as i, j, whose numbers add up to target, or None when there are none."]],
  "window-sum": [["best_window(a, size)", "Give back the greatest sum of size numbers next to each other."]],
  "longest-unique": [["longest_unique(s)", "Give back the length of the longest part of s that has no letter twice."]],
  brackets: [["matched(s)", "Give back True when every bracket of s is closed, in the right order, and False when not."]],
  coins: [["coins(values, amount)", "Give back the fewest coins that make amount, each value as often as you like, or None when none do."]],
  rods: [["rods(prices)", "A piece of length 1 brings prices[0], and so on. Give back the most that a rod of length len(prices) can bring, cut up or whole."]],
  lis: [["lis(a)", "Give back the length of the longest row of numbers that goes up. Numbers may be left out, but the order stays."]],
  lcs: [["lcs(s, t)", "Give back the longest word whose letters stand in s and in t, in the same order."]],
  "subset-sum": [["subset_sum(values, target)", "Give back True when some of the values add up to target, each used once at most, and False when none do."]],
  fib: [["fib(n)", "fib(0) is 0, fib(1) is 1, and each one after is the sum of the two before it."]],
  "fib-memo": [["fib(n)", "fib(0) is 0, fib(1) is 1, and each one after is the sum of the two before it. Try to work out each of them only once: only the result is checked."]],
  subsets: [["subsets(s)", "Give back a list of all the subsets of the letters of s, as words. The empty one counts too."]],
  permutations: [["permutations(s)", "Give back a list of the letters of s in every order, as words."]],
  queens: [["queens(n)", "Put a queen in each row of an n by n board, so that none attacks another. Give back their columns as a list, or None."]],
  "reverse-list": ["head is the first node, or None. A node has .key and .next.", ["reverse(head)", "Turn every link round. Give back the node that is first then."]],
  "linked-list": ["head is the first node, or None. Node(key, next) makes one, with .key and .next.", ["put(head, key)", "Put key in at the front. Give back the first node."], ["get(head, key)", "Give back True when key is there, or False."], ["delete(head, key)", "Take out the first node with key, if there is one. Give back the first node."]],
  bst: [TREE, ["put(root, key)", "Put key in, unless it is there. Give back the top."], ["get(root, key)", "Give back True when key is there, or False."], ["delete(root, key)", "Take key out, if it is there. Give back the top."]],
  avl: [`${TREE} It has .height too, 1 at first, for you to keep.`, ["put(root, key)", "Put key in, unless it is there, and keep the tree in balance: the two sides of a node differ by one level at most. Give back the top."]],
  "hash-chaining": ["table is a list of lists, empty at first. A key belongs in table[key % len(table)].", ["put(table, key)", "Put key in, unless it is there."], ["get(table, key)", "Give back True when key is there, or False."], ["delete(table, key)", "Take key out, if it is there."]],
  "hash-probing": ["table is a list of None at first. A key goes in place key % len(table), or the next that is free, round to the start.", ["put(table, key)", "Put key in, unless it is there or the table is full."], ["get(table, key)", "Give back True when key is there, or False."], ["delete(table, key)", "Take key out, if it is there. Keys that were put past it must still be found."]],
  queue: ["q.slots is a list that keeps its length, None in each place at first. q.head and q.count are 0.", ["put(q, x)", "Put x in at the end. When q is full, do nothing."], ["pop(q)", "Take out the one that has waited longest, and give it back, or None when q is empty."]],
  heap: ["heap is a list, empty at first. The least stands at the top, heap[0].", ["put(heap, x)", "Put x in."], ["pop(heap)", "Take out the least, and give it back."]],
  bfs: [["bfs(graph, start)", "graph[node] is a list of the nodes next to it. Give back a list of all that can be reached, the nearest first."]],
  dfs: [["dfs(graph, start)", "graph[node] is a list of the nodes next to it. Give back a list of all that can be reached, in the order depth-first search comes to them."]],
  dijkstra: [["dijkstra(graph, start)", "graph[node] is a list of (near, weight). Give back a dict with the distance from start to each node that can be reached."]],
  "bellman-ford": [["bellman_ford(nodes, edges, start)", "edges is a list of (a, b, weight), and a weight may be below 0. Give back a dict with the distance from start to each node that can be reached, or None when a circle on the way adds up to less than 0."]],
};
const SORTS = ["insertion", "selection", "bubble", "merge", "quick", "counting", "radix"];
const startsOf = (run: Algorithm) => OWN[run].flatMap((each) => (typeof each === "string" ? [] : [each[0]]));
export const namesIn = (run: Algorithm) => startsOf(run).map((start) => start.split("(")[0]!);
const paramsOf = (start: string) => start.slice(start.indexOf("(") + 1, -1).split(", ");
/** Lines short enough to be read whole beside the picture. */
const remark = (text: string, indent = "") => text.match(/.{1,36}(?:\s|$)/g)!.map((line) => `${indent}# ${line.trim()}`).join("\n");
export const stubOf = (run: Algorithm) => OWN[run].map((each) => (typeof each === "string" ? remark(each) : `def ${each[0]}:\n${remark(each[1], "    ")}\n    ${startsOf(run).length > 1 ? "pass" : ""}`)).join("\n\n");

/** What the function is called with. */
export function argsFor(asked: Asked): unknown[] {
  if ("operations" in asked) return ["size" in asked ? asked.size : 0, asked.operations.map((each) => (each.does === "pop" ? ["pop"] : [each.does, each.key]))];
  if ("edges" in asked) {
    const arcs = arcsOf(asked).map(({ from, to, weight }) => [from, to, weight] as const);
    if (asked.run === "bellman-ford") return [asked.nodes, arcs, asked.start];
    const near = (node: string) => asked.nodes.flatMap((to) => arcs.filter(([a, b]) => a === node && b === to).map(([, , weight]) => (asked.run === "dijkstra" ? [to, weight] : to)));
    return [Object.fromEntries(asked.nodes.map((node) => [node, near(node)])), asked.start];
  }
  if ("target" in asked) return [asked.a, asked.target];
  if (asked.run === "window-sum") return [asked.a, asked.size];
  if ("a" in asked) return [asked.a];
  if (asked.run === "lcs") return [asked.s, asked.t];
  if ("s" in asked) return [asked.s];
  return [(asked as { n: number }).n];
}

/** Inputs where code goes wrong that is right for most. */
const EDGES: Partial<Record<Algorithm, string[]>> = {
  "binary-search": ["input: 4\ntarget: 4", "input: 1 3 5\ntarget: 5", "input: 1 3 5\ntarget: 1", "input: 1 3\ntarget: 9"],
  "pair-sum": ["input: 1 2\ntarget: 3", "input: 4 6\ntarget: 8", "input: 1 2 9\ntarget: 4"],
  "window-sum": ["size: 1\ninput: -5", "size: 2\ninput: -4 -2 -7", "size: 3\ninput: 1 2 3", "size: 2\ninput: 1 2 9 8", "size: 2\ninput: 1 -5 3"],
  "longest-unique": ["input: a", "input: abba", "input: aaa", "input: abcd"],
  brackets: ["input: (", "input: )", "input: ([)]", "input: ()[]"],
  coins: ["input: 5\ntarget: 5", "input: 2 4\ntarget: 7", "input: 1 3 4\ntarget: 6"],
  rods: ["input: 5", "input: 0 0", "input: 1 5 8 9", "input: 3 5 8 9 10"],
  lis: ["input: 3", "input: 3 3 3", "input: 9 7 5", "input: 1 9 2 3"],
  lcs: ["input: A B", "input: AB AB", "input: ABBA BAB"],
  "subset-sum": ["input: 5\ntarget: 5", "input: 3\ntarget: 6", "input: 3 3\ntarget: 6", "input: 2 4\ntarget: 5"],
  fib: ["input: 0", "input: 1", "input: 2", "input: 3", "input: 4", "input: 5"],
  "fib-memo": ["input: 0", "input: 1", "input: 2", "input: 3", "input: 4", "input: 5", "input: 6"],
  subsets: ["input: a", "input: ab"],
  permutations: ["input: a", "input: ab"],
  queens: ["input: 2", "input: 3", "input: 4", "input: 5"],
  "reverse-list": ["input: 7", "input: 1 2", "input: 5 5 1"],
  "linked-list": ["input: 1 delete 1 get 1", "input: 1 2 3 delete 1 delete 3 get 2", "input: 4 5 4 delete 4 get 4", "input: delete 3 2 get 3"],
  bst: ["input: 5 delete 5 get 5 3", "input: 5 3 8 7 9 delete 5 get 7", "input: 5 2 9 1 3 delete 2 delete 9 delete 5", "input: 5 5 delete 5 get 5", "input: 1 2 3 delete 2 delete 7"],
  avl: ["input: 1 2 3", "input: 3 2 1", "input: 1 3 2", "input: 3 1 2", "input: 5 5 5", "input: 1 2 3 4 5 6 7"],
  "hash-chaining": ["size: 2\ninput: 1 3 5 delete 3 get 5 get 3", "size: 3\ninput: 4 4 delete 4 get 4", "size: 3\ninput: delete 1 get 1 0 get 0"],
  "hash-probing": ["size: 3\ninput: 1 4 7 delete 1 get 4 get 7", "size: 3\ninput: 1 4 delete 1 4 delete 4 get 4", "size: 2\ninput: 1 3 5 get 5 delete 1 5 get 5", "size: 3\ninput: 2 5 get 5 delete 2 get 5"],
  queue: ["size: 2\ninput: pop 1 2 3 pop pop pop", "size: 2\ninput: 1 pop 2 3 pop pop 4 pop", "size: 3\ninput: 1 2 pop 3 4 5 pop pop pop"],
  heap: ["input: 5 pop 3 pop", "input: 3 1 2 pop pop pop", "input: 5 4 3 2 1 pop pop pop pop pop", "input: 2 2 1 1 pop pop pop"],
  bfs: ["input: A>B", "input: B>A C-B\nstart: A", "input: A-B B-C C-A C-D", "input: A-B A-C B-D C-D D-E"],
  dfs: ["input: A>B", "input: B>A C-B\nstart: A", "input: A-B B-C C-A C-D", "input: A-B A-C A-D B-C C-D"],
  dijkstra: ["input: A>B:0", "input: B>A:1 C-B:2\nstart: A", "input: A-B:9 A-C:1 C-B:2 B-D:1", "input: A-B:5 A-C:2 C-D:1 D-B:1 B-E:4"],
  "bellman-ford": ["input: A>B:-1", "input: A>B:1 B>C:-3 C>A:1", "input: C>D:-1 B>C:-1 A>B:4 A>D:9", "input: B>C:-2 C>B:1 A>D:3\nstart: A"],
};
const sortEdges = ["input: 7", "input: 2 1", "input: 2 2 1 2", "input: 5 4 3 2 1", "input: 1 2 3"];
/** The first two numbers of fib are too little to draw, though not to try. */
const canWatch = (block: string) => !/^run: fib.*\ninput: [01]$/.test(block);
const argsIn = (block: string) => (canWatch(block) ? argsFor(readBlock(block)) : [Number(block.at(-1))]);
/** The input the figure stands at, then others the code is held to: blocks, so that each can be watched too. */
export function casesFor(run: Algorithm, block: string): string[] {
  const edges = EDGES[run] ?? [...sortEdges, ...(["counting", "radix"].includes(run) ? ["input: 0 9 0"] : ["input: 3 -4 0 -9"])];
  const fresh = edges.length > 3 && /fib|queens/.test(run) ? [] : Array.from({ length: 5 }, () => freshBlock(run));
  const isShown = (other: string) => JSON.stringify(argsIn(other)) === JSON.stringify(argsIn(block));
  return [block, ...[...edges.map((rows) => `run: ${run}\n${rows}`), ...fresh].filter((other) => !isShown(other))];
}
export function pythonFor(run: Algorithm, code: string, cases: string[]): string {
  // Sorts and structures are held to Python's own lists.
  const known = SORTS.includes(run) || typeof OWN[run][0] === "string" ? "" : codeOf(run === "fib-memo" ? "fib" : run).join("\n");
  const given = { kind: run, name: namesIn(run)[0]!, functions: namesIn(run), code, known, cases: cases.map(argsIn) };
  // Words, numbers and lists are the same in JSON and in Python.
  return `${HARNESS}\nresult = run(${JSON.stringify(given)})`;
}

export type Cell = number | string | null;
export type Shown = number | string | { row: Cell[] } | { grid: Cell[][] } | { dict: [Cell, Cell][] } | { set: Cell[] } | { node: number };
interface Ended { end: "done" | "error" | "long" | "syntax" | "missing"; error?: string; line?: number | null; gave?: string; should?: string; right?: boolean; verb?: string; /** Of operations: at which it went wrong. */ at?: string | null }
/** A node with what it links to: its next, or its left and its right. What isn't a node is in words. */
export type Linked = [id: number, key: Cell, links: (number | string | null)[], height: Cell];
/** What the harness gives back. */
export interface Told extends Ended {
  others?: { tried: number; bad?: Ended & { case: number } } | null;
  printed?: string;
  steps?: [line: number, frame: number, news: Record<string, Shown | null>, note?: ["on"] | ["call", ...string[]] | ["error" | "return" | "yield", string] | null, nodes?: Linked[]][];
  frames?: [name: string, depth: number, doing: number | null][];
  isCut?: boolean;
  looks?: Record<string, [list: string, name: string, more: number][]>;
  /** By line, the first and last line of what is done when it is true. */
  conditions?: Record<string, [number, number]>;
}

/** Those with more than one right answer for some inputs. */
const SEVERAL: Algorithm[] = ["pair-sum", "lcs", "subsets", "permutations", "queens", "bfs", "dfs"];
/** What came of it, in words; `bad` is the case to look at, when it is another than the one shown. */
export function outcomeOf(run: Algorithm, told: Told, cases: string[]): { isRight: boolean; say: string; bad?: string } {
  const went = ({ end, error, line, gave, should, verb = "gives", at }: Ended) => (at ? `at ${at}, ` : "") + (
    end === "error" ? (/^RecursionError/.test(error!) ? "it calls itself more than 200 times deep, so it probably never ends." : `it stops${line ? ` at line ${line}` : ""} with ${error!.replace(/\.$/, "")}.`)
    : end === "long" ? "it goes on for more than 100,000 lines, so it may never end."
    : `it ${verb} ${gave}, and ${SEVERAL.includes(run) && should !== "None" ? `one right answer is ${should}` : `should ${verb.replace(/s$/, "")} ${should}`}.${gave === "None" ? " Is a return missing?" : ""}`);
  const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
  if (told.end === "syntax") return { isRight: false, say: `Python can't read this${told.line ? `: line ${told.line}` : ""}. ${told.error}` };
  if (told.end === "missing") return { isRight: false, say: `There is no function ${told.error}. Keep its name, so that it can be called.` };
  // It went wrong before the function was called.
  if (!told.steps || !told.right) return { isRight: false, say: capital(went(told)) };
  const bad = told.others?.bad;
  if (!bad) return { isRight: true, say: `Right: ${told.gave ? `it ${told.verb ?? "gives"} ${told.gave}` : "each operation does what it should"}. It is right for ${told.others!.tried} other inputs too.` };
  const input = cases[bad.case]!.split("\n").slice(1).map((row) => row.replace(/^input: /, "")).join(", ");
  return { isRight: false, say: `Right for this input. For ${input}, ${went(bad)}`, ...(canWatch(cases[bad.case]!) ? { bad: cases[bad.case]! } : {}) };
}

export interface OwnStep {
  /** From 0. */
  line: number;
  say: string;
  /** In the order of `slots`; null for a list that isn't there now. */
  drawn: (Row | Grid | null)[];
  names: { name: string; value: string; isNew: boolean }[];
  /** Calls that haven't given back yet. */
  calls: number;
  moved: Moves;
  /** Nodes and what joins them, where there are any. */
  net?: Net;
  /** Which of the operations it is part of. */
  doing: number | null;
}
export interface OwnRun { steps: OwnStep[]; slots: Slot[]; most: { calls: number } }
/** A list's place in the picture, with room for what it holds at any step. */
export interface Slot { name: string; as: "row" | "grid"; down: number; across: number; deepest: number; hasBars: boolean }
/** Lists that are drawn; more are told in words. */
const MOST_SLOTS = 5;
const isRow = (value: Shown | undefined): value is { row: Cell[] } => typeof value === "object" && "row" in value;
const isGrid = (value: Shown | undefined): value is { grid: Cell[][] } => typeof value === "object" && "grid" in value;
const listed = (cells: Cell[]) => cells.map((each) => each ?? "None").join(" ") || "empty";
/** A node before the first often has None for its key. */
const nodeInWords = (key: Cell) => (key === "None" ? "a node with None" : String(key));
const inWords = (value: Shown, keyOf: (id: number) => Cell = String): string => (typeof value === "object" && "node" in value ? nodeInWords(keyOf(value.node)) : typeof value === "object" && "dict" in value ? `{${value.dict.map(([key, each]) => `${key ?? "None"}: ${each ?? "None"}`).join(", ")}}` : typeof value === "object" && "set" in value ? `{${value.set.join(", ")}}` : isRow(value) ? `[${value.row.map((each) => each ?? "None").join(", ")}]` : isGrid(value) ? `[${value.grid.map((row) => `[${row.map((each) => each ?? "None").join(", ")}]`).join(", ")}]` : String(value));

/** The steps to draw, from what was written down. */
export function ownRun(asked: Asked, told: Told): OwnRun {
  const { run } = asked;
  const { steps = [], frames = [], looks = {}, conditions = {} } = told;
  const pairs = Object.values(looks).flat();
  const params = paramsOf(startsOf(run)[0]!);
  const first = params[0]!;
  // The graph is drawn, not told.
  const hidden = "edges" in asked ? params.filter((name) => name !== "start") : [];
  if (run === "queue") pairs.push(...Object.keys(Object.assign({}, ...steps.map(([, , news]) => news))).flatMap((name): typeof pairs => (name.endsWith(".head") ? [[name.replace(/head$/, "slots"), name, 0]] : [])));
  const slots: Slot[] = [];
  for (const [, , news] of steps) for (const [name, value] of Object.entries(news)) {
    if (hidden.includes(name) || (!isRow(value ?? undefined) && !isGrid(value ?? undefined))) continue;
    let slot = slots.find((each) => each.name === name);
    if (!slot) {
      if (slots.length === MOST_SLOTS) continue;
      slots.push((slot = { name, as: "row", down: 1, across: 1, deepest: 0, hasBars: SORTS.includes(run) && name === first }));
    }
    if (isRow(value!)) slot.across = Math.max(slot.across, value.row.length);
    else if (isGrid(value!)) Object.assign(slot, { as: "grid", hasBars: false, down: Math.max(slot.down, value.grid.length), across: Math.max(slot.across, ...value.grid.map((row) => row.length)) });
  }
  const states: Record<string, Shown>[] = [];
  let nodes: Linked[] = [];
  const met = new Set<number>();
  const nets: Parameters<typeof netsOf>[1] = [];
  const all = steps.map(([line, frame, news, note, linked], index): OwnStep => {
    const old = nodes;
    nodes = linked ?? nodes;
    const keyOf = (id: number) => nodes.find((node) => node[0] === id)?.[1] ?? "?";
    const isFirst = !states[frame];
    const before = states[frame] ?? {};
    const now = { ...before };
    // What a function takes stands first, in its order.
    if (note?.[0] === "call") for (const name of note.slice(1)) if (news[name] !== undefined && news[name] !== null) now[name] = news[name];
    for (const [name, value] of Object.entries(news)) if (value === null) delete now[name]; else now[name] = value;
    states[frame] = now;
    const [fn, calls, doing] = frames[frame]!;
    const moved: Moves = {};
    const said: string[] = [];
    const isNews = !isFirst && note?.[0] !== "call";
    const drawn = slots.map((slot, s): Row | Grid | null => {
      const value = now[slot.name];
      const old = before[slot.name];
      if (slot.as === "grid") {
        const cells = isGrid(value) ? value.grid : isRow(value) && !value.row.length ? [] : null;
        const was = isGrid(old) ? old.grid : [];
        return cells && {
          name: slot.name, down: Array.from({ length: slot.down }, (_, i) => i), across: Array.from({ length: slot.across }, (_, i) => i),
          cells: Array.from({ length: slot.down }, (_, i) => cells[i] ?? []),
          marks: Array.from({ length: slot.down }, (_, i) => (cells[i] ?? []).map((each, j): Mark | undefined => (isNews && slot.name in news && was[i]?.[j] !== each ? "lit" : undefined))),
        };
      }
      if (!isRow(value)) return null;
      const changed = isNews && isRow(old) && slot.name in news ? value.row.flatMap((each, i) => (old.row[i] !== each ? [i] : [])) : [];
      const [a, b] = changed;
      if (changed.length === 2 && isRow(old) && old.row[a!] === value.row[b!] && old.row[b!] === value.row[a!]) Object.assign(moved, { [`r${s}:${a}`]: `r${s}:${b}`, [`r${s}:${b}`]: `r${s}:${a}` });
      // Where the line looked, with the names as they were, when it changes nothing here.
      const looked = changed.length ? [] : (looks[line] ?? []).flatMap(([list, name, more]) => (list === slot.name && typeof before[name] === "number" ? [(before[name] as number) + more] : []));
      const at = Object.fromEntries(pairs.flatMap(([list, name]) => { const place = now[name]; return list === slot.name && typeof place === "number" && place >= 0 && place < value.row.length ? [[name, place]] : []; }));
      slot.deepest = Math.max(slot.deepest, ...Object.values(at).map((place, _, places) => places.filter((each) => each === place).length));
      return { name: slot.name, cells: value.row, marks: value.row.map((_, i) => (changed.includes(i) || looked.includes(i) ? "lit" : undefined)), at, room: slot.across, hasBars: slot.hasBars };
    });
    for (const [name, value] of isNews ? Object.entries(news) : []) {
      const old = before[name];
      // A node being made is told of below.
      if (name === "self") continue;
      if (value === null) said.push(`${name} is gone.`);
      else if (isRow(value) && isRow(old) && value.row.length === old.row.length) {
        const changed = value.row.flatMap((each, i) => (old.row[i] !== each ? [i] : []));
        said.push(changed.length < 3 ? changed.map((i) => `${name}[${i}] is now ${value.row[i] ?? "None"}.`).join(" ") : `${name} is now ${listed(value.row)}.`);
      } else if (isRow(value) && isRow(old) && value.row.length === old.row.length + 1 && old.row.every((each, i) => each === value.row[i])) said.push(`${name} gets ${value.row.at(-1) ?? "None"} at its end.`);
      else {
        const rows = isGrid(value) && isGrid(old) ? value.grid.flatMap((row, i) => (JSON.stringify(row) === JSON.stringify(old.grid[i]) ? [] : [i])) : [];
        said.push(isGrid(value) ? (rows.length === 1 ? `${name}[${rows[0]}] is now ${listed(value.grid[rows[0]!]!)}.` : `${name} changes.`) : isRow(value) ? `${name} is now ${listed(value.row)}.` : `${name} is now ${inWords(value, keyOf)}.`);
      }
    }
    if (linked && run !== "heap") for (const [id, key, links, height] of nodes) {
      const was = old.find((node) => node[0] === id);
      if (!met.has(id) && index) said.push(`There is a new node, ${key === "None" ? "with None" : key}.`);
      met.add(id);
      const of = (what: string) => (key === "None" ? `The ${what} of the node with None` : `${key}.${what}`);
      if (was) {
        if (was[1] !== key) said.push(`The key ${was[1]} is now ${key}.`);
        links.forEach((to, i) => to !== was[2][i] && said.push(`${of(links.length === 1 ? "next" : i ? "right" : "left")} is now ${to === null ? "None" : typeof to === "string" ? `${to}, which isn't a node` : nodeInWords(keyOf(to))}.`));
        if (was[3] !== height && run === "avl") said.push(`${of("height")} is now ${height}.`);
      }
    }
    if (note?.[0] === "call") said.push(`${calls > 1 ? "Calls " : ""}${fn}(${note.slice(1).flatMap((name) => (hidden.includes(name) || `${name}.slots` in now ? [name] : name in now ? [`${name} = ${inWords(now[name]!, keyOf)}`] : [])).join(", ")})${calls > 1 ? "" : " is called"}.`);
    if (note?.[0] === "on") said.push(`${fn} goes on.`);
    if (note?.[0] === "yield") said.push(`${fn} yields ${note[1]}.`);
    if (note?.[0] === "return") said.push(`${fn} gives back ${note[1]}.`);
    if (note?.[0] === "error") said.push(`This stops with ${note[1].replace(/\.$/, "")}.`);
    const next = steps[index + 1];
    const body = conditions[line];
    if (!said.length && next && body) said.push(next[0] >= body[0] && next[0] <= body[1] ? "That is true." : "That is false.");
    const names = Object.entries(now).filter(([name]) => !hidden.includes(name) && !slots.some((slot, s) => slot.name === name && drawn[s])).map(([name, value]) => ({ name, value: inWords(value, keyOf), isNew: isNews && name in news }));
    nets.push({ now, nodes, marks: drawn.find((row): row is Row => row !== null && !("down" in row) && row.cells.join() === nodes.map(([, key]) => key).join())?.marks ?? [] });
    return { line: line - 1, say: said.join(" ") || "Nothing shown here changes.", drawn, names, calls, moved, doing };
  });
  netsOf(asked, nets)?.forEach((net, i) => (all[i]!.net = net));
  return { steps: all, slots, most: { calls: Math.max(1, ...all.map(({ calls }) => calls)) } };
}
/** What a step's picture shows, for who can't see it. */
export const ownInWords = ({ drawn, names, net }: OwnStep) => [
  ...(net ? [netInWords(net)] : []),
  ...drawn.flatMap((each) => (!each ? [] : "down" in each ? [`${each.name}: ${each.cells.map((row, i) => `${i}: ${listed(row)}`).join("; ")}.`] : [`${each.name}: ${listed(each.cells)}${Object.entries(each.at ?? {}).map(([name, at]) => `, ${name} = ${at}`).join("")}.`])),
  ...(names.length ? [`${names.map(({ name, value }) => `${name} = ${value}`).join(", ")}.`] : []),
].join(" ");

/** What there is to see before anything has run: the input. */
export function inputRun(asked: Asked): OwnRun {
  const args = argsFor(asked);
  const [start] = startsOf(asked.run);
  const keys = asked.run === "reverse-list" ? asked.a : [];
  const shown = (value: unknown): Shown => (Array.isArray(value) ? { row: value } : typeof value === "string" ? ("edges" in asked ? value : { row: [...value] }) : typeof value === "object" ? "" : (value as number));
  const news = "operations" in asked ? {} : Object.fromEntries(paramsOf(start!).map((name, i) => [name, keys.length ? { node: 0 } : shown(args[i])]));
  return ownRun(asked, { end: "done", frames: [[start!.split("(")[0]!, 1, null]], steps: [[1, 0, news, ["call", ...Object.keys(news)], keys.map((key, i) => [i, key, [i + 1 < keys.length ? i + 1 : null], null])]] });
}

/** Code the learner wrote, by algorithm, the latest last: as much as there is room to keep. */
export type Codes = [Algorithm, string][];
export const MOST_CODE = 4500;
const MOST_KEPT = 20_000;
export function codesIn(kept: unknown): Codes {
  return Array.isArray(kept) ? kept.filter((each): each is Codes[number] => Array.isArray(each) && typeof each[0] === "string" && Object.hasOwn(OWN, each[0]) && typeof each[1] === "string" && each[1].length <= MOST_CODE) : [];
}
export function withCode(codes: Codes, run: Algorithm, code: string): Codes {
  const all: Codes = [...codes.filter(([each]) => each !== run), ...(code === stubOf(run) ? [] : [[run, code] as Codes[number]])];
  while (JSON.stringify(all).length > MOST_KEPT) all.shift();
  return all;
}
