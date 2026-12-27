import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { readBlock, Unreadable, type Asked } from "./block.ts";
import { namedLines, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import { stateOf } from "./picture.ts";
import type { Run, Step } from "./record.ts";
import { runOf } from "./runs.ts";

/**
 * Questions that count. Each is a figure at its start with a row `ask`: what the code will have done at some point, which
 * is read off the run itself. A question is kept for years: go on reading each name written here.
 */
export interface Question {
  ask: string;
  /** What the answer is put together from; without them it is a number. */
  tiles?: string[];
  /** Values with a space between them. */
  answer: string;
  /** Which values, in whatever order. */
  isSet?: boolean;
  hint: string;
  why: string;
}
const NONE = -1;
type Made = Omit<Question, "answer"> & { answer: readonly (string | number | null | undefined)[] };
interface Kind {
  name: string;
  /** The numbers worth asking it for, if it has one: after how many passes, of which slot. `NONE` leaves the number out. Only for making one: a question that was made is read whatever this says later. */
  numbers?(asked: Asked, run: Run): number[];
  make(asked: Asked, run: Run, n: number): Made;
}

const at = ({ steps }: Run, of: Algorithm, line: string): Step[] => {
  const place = namedLines(of).get(line);
  return steps.filter((step) => step.line === place);
};
const inOrder = <T extends string | number>(values: readonly T[]): T[] => [...values].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en", { numeric: true })));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const cells = ({ rows }: Step, i = 0) => rows[i]!.cells.filter((cell) => cell !== null);
const last = ({ steps }: Run) => steps.at(-1)!;
const putIn = (asked: Asked) => ("operations" in asked ? [...new Set(asked.operations.flatMap((each) => (each.does === "put" ? [String(each.key)] : [])))] : []);
const count = (run: Run, name: string) => last(run).counts[name];

/** The list a sort works on, after the `n`th time it is done with a part of it. */
const passes = (line: string, when: (n: number) => string, hint: string): Kind => ({
  name: "pass",
  // Not one that leaves it as it was, or sorted: that could be said without following the code.
  numbers: (asked, run) => {
    const states = [run.steps[0]!, ...at(run, asked.run, line)].map((step) => cells(step).join(" "));
    return upTo(states.length - 1).filter((n) => states[n] !== states[n - 1] && states[n] !== states[0] && states[n] !== run.result);
  },
  make: (asked, run, n) => {
    const step = at(run, asked.run, line)[n - 1]!;
    return { ask: `What is a ${when(n)}? Give its values from place 0 on.`, tiles: cells(run.steps[0]!).map(String), answer: cells(step), hint, why: step.say };
  },
});
const turns = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
/** What the code gives back, when that is a number. */
const result = (ask: string, hint: string, why: string): Kind => ({ name: "result", make: (_, run) => ({ ask, answer: [run.result], hint, why }) });
const visited = (hint: string, why: string): Kind => ({
  name: "order",
  make: (asked, run) => ({ ask: "In which order are the nodes visited? Neighbors are looked at in the order of their names.", tiles: "nodes" in asked ? asked.nodes : [], answer: run.result.split(" "), hint, why }),
});
const collected = (hint: string, why: string): Kind => ({
  name: "out",
  make: (_, run) => {
    const all = run.result.split(" ");
    return { ask: "Which four are the first to be put in out, in order?", tiles: [...all].sort((a, b) => (a === '""' ? 1 : b === '""' ? -1 : a.length - b.length || a.localeCompare(b, "en"))), answer: all.slice(0, 4), hint, why };
  },
});
const calls = (hint: string): Kind => ({
  name: "calls",
  numbers: (asked) => ("n" in asked ? [NONE, ...Array.from({ length: asked.n }, (_, k) => k)] : []),
  make: (_, run, n) => {
    const all = last(run).net!.nodes;
    return { ask: n === NONE ? "How many calls of fib are made in all, the first one counted too?" : `How many times is fib(${n}) called?`, answer: [n === NONE ? all.length : all.filter(({ value }) => Number(value) === n).length], hint, why: last(run).say };
  },
});

const KINDS: Record<Algorithm, Kind> = {
  insertion: passes("put", (n) => `after the outer loop has run ${turns(n)}`, "Each time round, the next value is put in its place among those before it. What comes after it hasn't moved."),
  selection: passes("swap", (n) => `after the outer loop has run ${turns(n)}`, "Each time round, the smallest value that is left swaps places with the first of those left."),
  bubble: passes("pass", (n) => `after the outer loop has run ${turns(n)}`, "Go through the neighbors from the left, and swap each pair that is in the wrong order. A large value is carried on."),
  merge: passes("back", (n) => `after out has been copied back to a ${turns(n)}`, "It sorts the left half to the end before it begins on the right one, and does the same within each half."),
  quick: passes("place", (n) => `after ${n === 1 ? "one pivot has" : `${n} pivots have`} been put in place`, "The pivot is the last value of the part. Follow each swap: what isn't less than the pivot can change its order too."),
  radix: passes("collect", (n) => `after the while loop has run ${turns(n)}`, "Go by one digit alone, the last one first. Values with the same digit keep the order they had."),
  counting: {
    name: "count",
    numbers: (asked, run) => inOrder([...new Set(cells(run.steps[0]!) as number[])]).slice(1),
    make: (asked, run, n) => ({ ask: `What is count[${n}] when the last loop begins?`, answer: [at(run, asked.run, "out")[0]!.rows[1]!.cells[n]], hint: "By then the count before it has been added to each.", why: `It is how many values are ${n} or less, once the counts have been added up.` }),
  },
  "binary-search": {
    name: "looked",
    make: (asked, run) => ({ ask: "Which values of a does it compare with the target, in order?", tiles: cells(run.steps[0]!).map(String), answer: at(run, asked.run, "middle").map(({ rows: [a] }) => a!.cells[a!.at!["mid"]!]), hint: "mid is halfway from lo to hi, rounded down.", why: "Each time it looks at the middle of what is left, rounded down, and leaves out the half where the target can't be." }),
  },
  "pair-sum": { name: "sums", make: (_, run) => ({ ask: "How many sums does it work out in all, the last one included?", answer: [count(run, "Sums")], hint: "Start with the first and the last value. A sum that is too small moves i up, one that is too large moves j down.", why: "Each sum either ends it or moves i or j by one place." }) },
  "window-sum": {
    name: "slide",
    numbers: (asked, run) => upTo(at(run, asked.run, "slide").length),
    make: (asked, run, n) => {
      const step = at(run, asked.run, "slide")[n - 1]!;
      return { ask: `What is total after the window has slid ${turns(n)}?`, answer: [step.rows[0]!.cells.reduce<number>((sum, x, i) => sum + (step.rows[0]!.marks[i] === "lit" ? Number(x) : 0), 0)], hint: "Each time it slides, one value comes in at the right and one goes out at the left.", why: step.say };
    },
  },
  "longest-unique": {
    name: "start",
    numbers: (asked, run) => at(run, asked.run, "measure").flatMap(({ rows: [s] }, end) => (s!.at!["start"]! > 0 ? [end] : [])),
    make: (asked, run, n) => {
      const step = at(run, asked.run, "measure")[n]!;
      return { ask: `What is start once the letter at place ${n} has been read?`, answer: [step.rows[0]!.at!["start"]], hint: "When a letter comes that is in the window already, the window starts just after that one.", why: step.say };
    },
  },
  "hash-chaining": {
    name: "slot",
    numbers: (_, run) => last(run).lists!.lists.flatMap((list, i) => (list.length > 1 ? [i] : [])),
    make: (asked, run, n) => ({ ask: `What is in the chain of slot ${n} when every operation is done? Start with the first one in the chain.`, tiles: inOrder(putIn(asked)), answer: last(run).lists!.lists[n]!, hint: "The slot of a key is what is left when it is divided by the number of slots.", why: `Those are the keys left whose slot is ${n}. A new one goes at the end of its chain.` }),
  },
  "hash-probing": {
    name: "key",
    // One that stands in its own slot could be found without going through the others.
    numbers: (_, run) => last(run).rows[0]!.cells.flatMap((key, i, { length }) => (typeof key === "number" && key % length !== i ? [key] : [])),
    make: (_, run, n) => ({ ask: `In which slot is ${n} when every operation is done?`, answer: [placeOf(last(run).rows[0]!.cells, n)], hint: "If its own slot is taken, a key goes on to the next one, round the end.", why: `Its own slot was taken when ${n} was put in, so it went on to the next one that was free.` }),
  },
  "linked-list": { name: "list", make: (asked, run) => ({ ask: "Which keys are in the list when every operation is done? Start at head.", tiles: inOrder(putIn(asked)), answer: last(run).net!.nodes.flatMap(({ value, mark }) => (mark === "dim" ? [] : [value])), hint: "A key is put in at the front.", why: "Each key goes in at the front, so the last one put in comes first. One that is deleted leaves the others in their order." }) },
  "reverse-list": {
    name: "turned",
    numbers: (asked) => ("a" in asked ? upTo(asked.a.length - 1).slice(1) : []),
    make: (asked, run, n) => ({ ask: `The loop has run ${turns(n)}. Which nodes are met by starting at before and following next?`, tiles: "a" in asked ? asked.a.map(String) : [], answer: "a" in asked ? asked.a.slice(0, n).reverse() : [], hint: "Each time round, one link is turned to point at the node before it.", why: at(run, asked.run, "on")[n - 1]!.say + " Every link that was turned points back." }),
  },
  brackets: {
    name: "stack",
    numbers: (asked, run) => ("s" in asked ? upTo(Math.min(asked.s.length, run.steps.length - 2)).filter((n) => cells(run.steps[n]!, 1).length > 1 && /[)\]}]/.test(asked.s.slice(0, n))) : []),
    make: (asked, run, n) => ({ ask: `What is on the stack once ${n} brackets have been read? Start at the bottom.`, tiles: "s" in asked ? [...asked.s].filter((each) => "([{".includes(each)) : [], answer: cells(run.steps[n]!, 1), hint: "An opening bracket goes on top. A closing one takes off the top.", why: run.steps[n]!.say }),
  },
  queue: {
    name: "key",
    // Only one that went round the end: the others stand where they are written.
    numbers: (asked, run) => {
      const keys = "operations" in asked ? asked.operations.flatMap((each) => (each.does === "put" ? [each.key] : [])) : [];
      return last(run).rows[0]!.cells.flatMap((key, i) => (typeof key === "number" && keys.indexOf(key) !== i ? [key] : []));
    },
    make: (_, run, n) => ({ ask: `In which slot is ${n} when every operation is done?`, answer: [placeOf(last(run).rows[0]!.cells, n)], hint: "A value goes in just after the last one, and after the last slot comes slot 0. A pop moves head on, and no value moves.", why: "Slots that were emptied by a pop are used again, from slot 0 on." }),
  },
  bst: { name: "path", make: (_, run) => ({ ask: "Which keys does the last operation look at, in order?", tiles: inOrder(last(run).net!.nodes.map(({ value }) => String(value))), answer: at(run, "bst", "compare").flatMap(({ doing, net }) => (doing === last(run).doing ? [net!.nodes.find(({ mark }) => mark === "lit")!.value] : [])), hint: "Draw the tree first: put each key in, one after another. Less goes left, more goes right.", why: "It starts at the top, and at each key goes left if what it looks for is less, right if it is more." }) },
  avl: { name: "levels", make: (asked, run) => ({ ask: "What does the tree look like when every key is in? Give its keys level by level from the top, each level from the left.", tiles: inOrder(putIn(asked)), answer: [...last(run).net!.nodes].sort((a, b) => a.y - b.y || a.x - b.x).map(({ value }) => value), hint: "After each key, look for the lowest node whose two sides differ in height by more than one: a rotation sets it right.", why: "After each key, the lowest node whose sides differ by more than one is rotated: that keeps the order of the keys and makes the higher side lower." }) },
  heap: { name: "list", make: (asked, run) => ({ ask: "What is heap when every operation is done? Give its values from place 0 on.", tiles: inOrder(putIn(asked)), answer: cells(last(run)), hint: "A value put in goes at the end and rises. At a pop the last value goes to the top, and swaps with its smaller child for as long as it is more than that.", why: "Every parent is at most its children, but the list as a whole isn't sorted." }) },
  bfs: visited("Keep the queue beside you: a node joins its end when it is seen for the first time.", "The nodes nearest to the start come first: those one edge away, then those two edges away."),
  dfs: visited("From each node it goes on at once to the first neighbor that is new, and sees to the others when it comes back.", "It goes as deep as it can, and comes back only when nothing next to a node is new."),
  dijkstra: { name: "taken", make: (asked, run) => ({ ask: "In which order are the nodes taken out of left?", tiles: "nodes" in asked ? asked.nodes : [], answer: at(run, asked.run, "nearest").map(({ net }) => net!.nodes.find(({ mark }) => mark === "lit")!.value), hint: "Write down the distance of each node, and lower it when a shorter way is found. The nearest one left is taken next.", why: `They go by their distance from the start: ${run.result}.` }) },
  "bellman-ford": {
    name: "distance",
    // Of the node at that place in the alphabet of the graph: one with more than one way to it.
    numbers: (asked) => ("edges" in asked ? asked.nodes.flatMap((node, i) => (node !== asked.start && asked.edges.filter(({ to }) => to === node).length > 1 ? [i] : [])) : []),
    make: (asked, run, n) => ({ ask: `What is the distance of ${"nodes" in asked ? asked.nodes[n] : ""} in the end?`, answer: [run.result.split(", ")[n]?.split(" ")[1]], hint: "Look at every way there, also those with more edges: a weight that is less than 0 makes a way shorter.", why: `The distances are ${run.result}.` }),
  },
  coins: result("What does it give back: the fewest coins that make the amount?", "Work up from 1: the fewest for an amount is one more than the fewest for what is left after some coin.", "Each amount is worked out from the smaller ones before it. Taking the largest coin first isn't always best."),
  rods: result("What does it give back: the most that the whole rod sells for, cut up or not? The price of a piece of length 1 stands first.", "Work up from length 1: try each first piece, with the best for what is left.", "For each length it takes the best first piece, together with the best for what is left."),
  lis: result("What does it give back: how long is the longest increasing subsequence?", "For each value, find how long the longest one that ends there is.", "The longest that ends at a value is one more than the longest that ends at a smaller value before it."),
  lcs: { name: "length", make: (_, run) => ({ ask: "How long is the string that it gives back?", answer: [run.result.length], hint: "Fill in the table: one more than up and to the left where the letters are the same, else the larger of the cell above and the one to the left.", why: last(run).say }) },
  "subset-sum": {
    name: "totals",
    numbers: (asked) => ("a" in asked ? upTo(asked.a.length).slice(1) : []),
    make: (asked, run, n) => ({ ask: `Which totals can be made with ${"a" in asked ? asked.a.slice(0, n).join(", ") : ""}, each used once at most? From 1 to ${last(run).grid!.across.at(-1)}.`, tiles: last(run).grid!.across.slice(1).map(String), answer: last(run).grid!.cells[n]!.flatMap((each, total) => (total && each === "T" ? [total] : [])), isSet: true, hint: "Start with none. Each number adds what could be made before it, with the number itself on top.", why: "That is the row of the last of those numbers: what could be made without it, and the same with it added." }),
  },
  fib: calls("Draw the calls as a tree. fib(n) makes two, unless n is less than 2."),
  "fib-memo": calls("A call whose n is in memo makes no calls of its own, but it is a call."),
  subsets: collected("Follow the first letter: it is taken, and everything after it is tried, before it is left out.", "Each letter is taken first and left out after that, so the last letters change soonest."),
  permutations: collected("The first letter stays while every order of the others is tried. The letters are tried in the order they have in s.", "The letters are tried in the order they have in s, so the last places change soonest."),
  queens: { name: "columns", make: (asked, run) => ({ ask: "In which columns do the queens stand in the end, from row 0 down?", tiles: Array.from({ length: "n" in asked ? asked.n : 0 }, (_, i) => String(i)), answer: run.result.split(" "), hint: "Take the first column that isn't attacked. In a row with none, go back and move the queen above it on.", why: "In each row it takes the first column that works, and comes back to move a queen only when a row has none." }) },
};

const ASK = /^[ \t]*ask[ \t]*:[ \t]*([a-z]+)(?:[ \t]+(\d{1,4}))?[ \t]*$/im;
export const hasAsk = (block: string) => /^[ \t]*ask[ \t]*:/im.test(block);

/** One for a number that the run doesn't have is no question. */
function makeOr(make: () => Made): Made | null {
  try {
    return make();
  } catch {
    return null;
  }
}
const placeOf = (cells: readonly unknown[], key: number) => (cells.includes(key) ? cells.indexOf(key) : undefined);

/** What a figure's row `ask` asks, worked out from its run. */
export function questionIn(block: string): Question {
  const [, name, number] = ASK.exec(block) ?? [];
  const asked = readBlock(block);
  const kind = KINDS[asked.run];
  const run = runOf(asked);
  const n = Number(number ?? NONE);
  const { answer, ...made } = (kind.name === name && makeOr(() => kind.make(asked, run, n))) || { answer: [] };
  if (!answer.length || answer.some((each) => each === undefined || each === null) || !("ask" in made)) throw new Unreadable("The row ask is only for the plugin's own questions: leave it out.");
  return { ...made, answer: answer.join(" ") };
}

/** Not one that is seen at the start, that has one value where an order is asked, that a guess gets right, or that has no answer or two. */
function isGood({ answer, tiles }: Question, input: string, asked: Asked, run: Run): boolean {
  const values = answer.split(" ");
  if (!tiles) {
    // The whole rod sold as it is; the largest coin first.
    if (asked.run === "rods") return Number(answer) !== asked.a.at(-1);
    if (asked.run === "coins") return /^\d+$/.test(answer) && largestFirst(asked.a, asked.target) !== Number(answer);
    return /^-?\d+$/.test(answer);
  }
  if (values.length < 2 || values.some((each) => !tiles.includes(each)) || `${input} ${run.steps[0]!.say} ${stateOf(run, 0)} ${tiles.join(" ")}`.includes(answer)) return false;
  // Two that are as near: either could be taken first.
  return asked.run !== "dijkstra" || new Set(run.result.split(", ").map((each) => each.split(" ")[1])).size === values.length;
}

function largestFirst(coins: readonly number[], amount: number): number {
  const coin = Math.max(...coins.filter((each) => each <= amount));
  return !amount ? 0 : coin > 0 ? 1 + largestFirst(coins, amount - coin) : Infinity;
}

/** The runs for each topic. A general one counts only when the title names nothing closer. */
const CLOSE: Record<string, Algorithm[]> = {
  "insertion sort": ["insertion"], "selection sort": ["selection"], "bubble sort": ["bubble"],
  "merge sort": ["merge"], mergesort: ["merge"], quicksort: ["quick"], "quick sort": ["quick"],
  "counting sort": ["counting"], "radix sort": ["radix"], "linear sorting": ["counting", "radix"], "linear time sorting": ["counting", "radix"],
  "binary search": ["binary-search"], "two pointers": ["pair-sum"], "sliding window": ["window-sum", "longest-unique"], "sliding windows": ["window-sum", "longest-unique"],
  hashing: ["hash-chaining", "hash-probing"], "hash table": ["hash-chaining", "hash-probing"], "hash tables": ["hash-chaining", "hash-probing"], "hash map": ["hash-chaining", "hash-probing"], "hash maps": ["hash-chaining", "hash-probing"],
  "separate chaining": ["hash-chaining"], "linear probing": ["hash-probing"], "open addressing": ["hash-probing"],
  "linked list": ["linked-list", "reverse-list"], "linked lists": ["linked-list", "reverse-list"],
  "stacks and queues": ["brackets", "queue"], "ring buffer": ["queue"], "circular queue": ["queue"],
  "binary tree": ["bst"], "binary trees": ["bst"], "binary search tree": ["bst"], "binary search trees": ["bst"], bst: ["bst"], bsts: ["bst"],
  avl: ["avl"], "tree rotations": ["avl"],
  "binary heap": ["heap"], "binary heaps": ["heap"], "min heap": ["heap"], "min heaps": ["heap"], heapsort: ["heap"], "heap sort": ["heap"], "priority queue": ["heap"], "priority queues": ["heap"],
  "breadth first": ["bfs"], bfs: ["bfs"], "depth first": ["dfs"],
  dijkstra: ["dijkstra"], "bellman ford": ["bellman-ford"],
  "coin change": ["coins"], coins: ["coins"], "rod cutting": ["rods"], rods: ["rods"],
  lis: ["lis"], "longest increasing subsequence": ["lis"], lcs: ["lcs"], "longest common subsequence": ["lcs"],
  "subset sum": ["subset-sum"], "subset sums": ["subset-sum"], subsetsum: ["subset-sum"], subsetsums: ["subset-sum"],
  fibonacci: ["fib", "fib-memo"], memoization: ["fib-memo", "fib"], "n queens": ["queens", "permutations", "subsets"],
};
const GENERAL: Record<string, Algorithm[]> = {
  sorting: ["insertion", "selection", "bubble", "merge", "quick"], "sorting algorithms": ["insertion", "selection", "bubble", "merge", "quick"],
  "data structures": ["linked-list", "brackets", "queue"],
  "shortest path": ["dijkstra", "bellman-ford"], "shortest paths": ["dijkstra", "bellman-ford"],
  "graph traversal": ["bfs", "dfs"], "graph search": ["bfs", "dfs"], "graph algorithms": ["bfs", "dfs", "dijkstra"],
  "dynamic programming": ["coins", "rods", "lis", "lcs", "subset-sum"],
  recursion: ["fib", "merge", "subsets"], backtracking: ["subsets", "permutations", "queens"],
};
export const TOPICS = [...Object.keys(CLOSE), ...Object.keys(GENERAL)];
function runsFor(topics: readonly string[]): Algorithm[] {
  // "Binary search trees" holds "binary search", and is about something else.
  const close = topics.filter((topic) => CLOSE[topic] && !topics.some((other) => other !== topic && other.includes(topic)));
  return [...new Set(close.length ? close.flatMap((topic) => CLOSE[topic]!) : topics.flatMap((topic) => GENERAL[topic] ?? []))];
}

/** An input to ask about, harder where there is more to go through. */
function inputFor(run: Algorithm, difficulty: number, chance: () => number): string {
  const block = freshBlock(run, chance);
  const words = /^input: (.*)$/m.exec(block)?.[1]!.split(" ") ?? [];
  // Room for as many passes that change something.
  if (["insertion", "selection", "bubble", "merge", "quick"].includes(run) && difficulty > 2) return `${block} ${1 + Math.floor(chance() * 20)} ${1 + Math.floor(chance() * 20)}`;
  // The last operation of these is what is asked about, or its end is.
  if (run === "bst") return `run: bst\ninput: ${words.slice(0, difficulty > 2 ? 11 : 7).join(" ")} get ${words[2 + Math.floor(chance() * 5)]}`;
  if (run === "avl") return `run: avl\ninput: ${words.slice(0, 4 + difficulty).join(" ")}`;
  if (run === "heap") return `run: heap\ninput: ${words.slice(0, 3 + difficulty).join(" ")} pop${difficulty > 2 ? " pop" : ""}`;
  if (run === "queue") {
    // Never more pops than there are values in it, and enough of both to go round the end.
    const size = 3 + Math.floor(chance() * 2);
    const keys = Array.from({ length: 12 }, (_, i) => 1 + 8 * i + Math.floor(chance() * 8)).sort(() => chance() - 0.5);
    let left = 0;
    const next = (_: unknown, i: number) => {
      const isPut = left < 1 || (left < size && chance() < (i < 3 ? 0.9 : 0.55));
      left += isPut ? 1 : -1;
      return isPut ? keys.pop() : "pop";
    };
    return `run: queue\nsize: ${size}\ninput: ${Array.from({ length: 9 + difficulty }, next).join(" ")}`;
  }
  if (run === "brackets") {
    const [pairs, open] = [["()", "[]", "{}"], [] as string[]];
    const next = () => {
      if (open.length > 1 && chance() < 0.4) return open.pop()![1]!;
      open.push(pairs[Math.floor(chance() * 3)]!);
      return open.at(-1)![0]!;
    };
    return `run: brackets\ninput: ${Array.from({ length: 6 + difficulty }, next).join("")}`;
  }
  return block;
}
/** How hard one is by itself, where its size doesn't say. */
const HARD: Partial<Record<Algorithm, number>> = { "binary-search": 1, "pair-sum": 1, "linked-list": 1, queue: 1, bfs: 2, dfs: 2, dijkstra: 3, "bellman-ford": 3, "hash-chaining": 2, "hash-probing": 2, coins: 2, rods: 2, lis: 2, lcs: 3, fib: 2, "fib-memo": 2, subsets: 2, permutations: 2, queens: 3, "longest-unique": 2, counting: 2 };

/** What tells a question from another: its input alone, but for fib, which has few. */
const inputOf = (block: string) => block.split(/\r?\n/).map((row) => row.trim()).filter((row) => /^(run|input|target|size|start)\s*:/i.test(row) || (/^ask\s*:/i.test(row) && /^run: fib/m.test(block))).join("\n");

type Asks = Extract<PluginRequest, { method: "exercises" }>;
export function exercises({ kind, task, topics, count, difficulty, avoid }: Asks, chance: () => number = Math.random): Exercise[] {
  if (kind !== "run" || task !== "predict") return [];
  const wanted = Math.min(3, Math.max(1, Math.round(difficulty) || 2));
  const had = new Set(avoid.map(inputOf));
  let runs = runsFor(topics).map((run) => [chance(), run] as const).sort((a, b) => a[0] - b[0]).map(([, run]) => run);
  const made: Exercise[] = [];
  // One after another of the topic's, so that a set isn't all about the same.
  while (made.length < Math.min(count, 20) && runs.length) {
    const run = runs.shift()!;
    const next = one(run, wanted, had, chance);
    if (!next) continue;
    had.add(inputOf(next.block));
    made.push(next);
    runs = [...runs, run];
  }
  // Everything was asked: again is better than nothing to practice on.
  return made.length || !had.size ? made : exercises({ kind, task, topics, count, difficulty, avoid: [] } as unknown as Asks, chance);
}
function one(name: Algorithm, wanted: number, had: ReadonlySet<string>, chance: () => number): Exercise | null {
  for (let tries = 0; tries < 60; tries++) {
    const input = inputFor(name, wanted, chance);
    const asked = readBlock(input);
    const run = runOf(asked);
    const kind = KINDS[name];
    const numbers = kind.numbers?.(asked, run);
    if (numbers && !numbers.length) continue;
    // The first ones are the soonest over; for those that name a key or a slot any will do.
    const isSized = ["pass", "slide", "turned", "totals"].includes(kind.name);
    // Most inputs have one as hard as was asked for.
    if (isSized && numbers!.length < wanted && tries < 40) continue;
    const at = !numbers ? 0 : isSized ? Math.min(wanted, numbers.length) - 1 : Math.floor(chance() * numbers.length);
    const block = `kind: algorithms.run\ntitle: Work out what it does\n${input}\nask: ${kind.name}${numbers && numbers[at] !== NONE ? ` ${numbers[at]}` : ""}`;
    if (had.has(inputOf(block))) continue;
    const { ask, answer, isSet, hint, why, ...question } = questionIn(block);
    if (!isGood({ ask, answer, hint, why, ...question }, input, asked, run)) continue;
    return {
      ask, block, answer, key: { version: 1, answer, ...(isSet ? { isSet } : {}), why },
      solution: `${why} Watch it go through the steps here.`, solved: `kind: algorithms.run\ntitle: Step by step\n${input}`,
      hints: [hint], difficulty: HARD[name] ?? (isSized ? at + 1 : wanted),
    };
  }
  return null;
}

/** Null for what is no answer: nothing is counted then. */
export function grade(key: unknown, given: unknown): { score: number; feedback: string } | null {
  const { version, answer, isSet, why } = (key ?? {}) as { version?: unknown; answer?: unknown; isSet?: unknown; why?: unknown };
  if (version !== 1 || typeof answer !== "string" || typeof why !== "string" || typeof given !== "string" || !given.trim() || given.length > 200) return null;
  const read = (text: string) => text.trim().replaceAll("−", "-").split(/[\s,]+/).filter(Boolean).map((each) => (/^[-+]?\d+$/.test(each) ? String(Number(each)) : each));
  const [right, said] = [read(answer), read(given)];
  if (right.length === 1) return !/^-?\d+$/.test(said.join(" ")) ? null : said[0] === right[0] ? { score: 1, feedback: `Right. ${why}` } : { score: 0, feedback: `It is ${right[0]}, not ${said[0]}. ${why}` };
  if (isSet) {
    const [missing, wrong] = [right.filter((each) => !said.includes(each)), said.filter((each) => !right.includes(each))];
    if (!missing.length && !wrong.length) return { score: 1, feedback: `Right. ${why}` };
    return { score: 0, feedback: `${[...(missing.length ? [`Left out: ${missing.join(", ")}.`] : []), ...(wrong.length ? [`Not among them: ${wrong.join(", ").slice(0, 120)}.`] : [])].join(" ")} ${why}` };
  }
  const off = Array.from({ length: Math.max(right.length, said.length) }, (_, i) => i).find((i) => right[i] !== said[i]);
  if (off === undefined) return { score: 1, feedback: `Right. ${why}` };
  const next = right[off] === undefined ? "it ends" : `it is ${right[off]}`;
  return { score: 0, feedback: `${off ? `The first ${off === 1 ? "one is" : `${off} are`} right. Then ${next}` : `The first one is ${right[0]}`}${said[off] === undefined ? "" : `, not ${said[off]!.slice(0, 20)}`}. ${why}` };
}
