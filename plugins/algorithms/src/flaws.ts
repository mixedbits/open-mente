import { readBlock, Unreadable, type Edge } from "./block.ts";
import { codeOf } from "./code.ts";
import { runOf } from "./runs.ts";

/** Code that is wrong for some inputs, or slow: the learner finds one. What it gives is worked out here, by the same steps as the Python shown. */
export type Value = number | string | boolean | null | Value[] | { [name: string]: number };
type Reads = "numbers" | "number" | "letters" | "brackets" | "spans" | "arrows" | "weighted" | "keys";
export interface Flaw {
  id: string;
  /** What the code should do. */
  say: string;
  code: string;
  fields: { name: string; reads: Reads; least?: number; most?: number; atMost?: number; isSorted?: boolean }[];
  /** An input it is right for, to start from; and one that breaks it. */
  works: string[];
  breaks: string[];
  why: string;
  hint: string;
  gives(...args: any[]): Value;
  should?(...args: any[]): Value;
  /** For code that is right but slow: what is counted, and how many it takes. */
  slow?: { what: string; from: number };
}
export const ENDLESS = "never ends";
const wrong = (why: string): never => {
  throw new Unreadable(why);
};

function read(typed: string, { name, reads, least = -99, most = 99, atMost = 10, isSorted }: Flaw["fields"][number]): unknown {
  // As they come from a phone's keyboard, or from the Python shown.
  let text = typed.replace(/[−–—]/g, "-").replace(/["'“”‘’]/g, "");
  if (reads === "spans") text = text.replace(/(\d)\s*[-,]\s*(\d+)\s*\)/g, "$1-$2 ").replace(/(\d)\s*-\s*(?=\d)/g, "$1-");
  if (reads === "arrows" || reads === "weighted") text = text.replace(/\s*(?:->|→|>)\s*/g, ">").replace(/\s*:\s*/g, ":");
  const words = text.replace(/[[\](),;]/g, reads === "brackets" ? "$&" : " ").trim().split(/\s+/).filter(Boolean);
  const whole = (word: string) => {
    const value = /^[-+]?\d{1,4}$/.test(word) ? Number(word) : NaN;
    return value >= least && value <= most ? value : wrong(`${name} takes whole numbers from ${least} to ${most}, not "${word.slice(0, 12)}".`);
  };
  const some = <T,>(all: T[]): T[] => (all.length && all.length <= atMost ? all : wrong(`${name} needs 1 to ${atMost}, not ${all.length}.`));
  switch (reads) {
    case "numbers":
    case "keys": {
      const all = some(words).map(whole);
      if (isSorted && all.some((x, i) => i > 0 && x < all[i - 1]!)) wrong(`${name} must be in order, smallest first: the code may count on that.`);
      if (reads === "keys" && new Set(all).size < all.length) wrong(`${name} takes each number once.`);
      return all;
    }
    case "number":
      return words.length === 1 ? whole(words[0]!) : wrong(`${name} is one number.`);
    case "letters":
      return /^[a-z]{1,12}$/i.test(text.trim()) ? text.trim() : wrong(`${name} takes 1 to 12 letters, with nothing between them.`);
    case "brackets": {
      const s = text.replace(/\s/g, "");
      return /^[()[\]{}]{1,12}$/.test(s) ? s : wrong(`${name} takes 1 to 12 brackets: ( ) [ ] { }.`);
    }
    case "spans":
      return some(words).map((word) => {
        const [, from, to] = /^(\d{1,2})-(\d{1,2})$/.exec(word) ?? wrong(`"${word.slice(0, 12)}" isn't a meeting such as 9-11.`);
        return Number(from) < Number(to) ? [Number(from), Number(to)] : wrong(`${word} must end after it starts.`);
      });
    case "arrows":
    case "weighted": {
      if (!words.length || words.length > 12) wrong(`${name} needs 1 to 12, not ${words.length}.`);
      const names = words.flatMap((word) => {
        const [, a, b, cost] = /^([a-z0-9]{1,3})>([a-z0-9]{1,3})(?::(.+))?$/i.exec(word) ?? wrong(`"${word.slice(0, 12)}" isn't an arrow such as ${reads === "arrows" ? "A>B" : "A>B:4"}.`);
        if (a === b) wrong(`${word}: an arrow from a node to itself isn't taken here.`);
        if (cost !== undefined) reads === "weighted" ? whole(cost) : wrong(`These arrows have no costs: write ${a}>${b}.`);
        return [a, b];
      });
      if (new Set(names).size > 8) wrong(`${name} takes 8 nodes at most, not ${new Set(names).size}.`);
      const { edges, nodes } = readBlock(`run: bellman-ford\ninput: ${words.join(" ")}`) as { edges: Edge[]; nodes: string[] };
      return { edges, nodes, start: edges[0]!.from };
    }
  }
}
export const argsOf = (flaw: Flaw, texts: string[]): unknown[] => flaw.fields.map((field, i) => read(texts[i] ?? "", field));

const same = (one: Value, other: Value) => JSON.stringify(one) === JSON.stringify(other);
export function said(value: Value): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) return `[${value.map(said).join(", ")}]`;
  if (typeof value === "object") return Object.entries(value).map(([name, n]) => `${name}: ${n}`).join(", ");
  return String(value);
}
export interface Outcome { isBroken: boolean; gives: string; should: string }
/** What the code does with an input; throws `Unreadable` with what is wrong with the input. */
export function tryIt(flaw: Flaw, texts: string[]): Outcome {
  const args = argsOf(flaw, texts);
  const gives = flaw.gives(...args);
  if (flaw.slow) return { isBroken: (gives as number) >= flaw.slow.from, gives: `${said(gives)} ${flaw.slow.what}`, should: `${flaw.slow.from} or more` };
  const should = flaw.should!(...args);
  return { isBroken: !same(gives, should), gives: gives === ENDLESS ? "nothing: it never ends" : said(gives), should: said(should) };
}

type Graph = { edges: Edge[]; nodes: string[]; start: string };
const from = ({ edges }: Graph, node: string) => edges.filter((edge) => edge.from === node);
const inOrderOf = (dist: Map<string, number>) => Object.fromEntries([...dist].sort(([a], [b]) => (a < b ? -1 : 1)));
const count = (block: string) => Object.values(runOf(readBlock(block)).steps.at(-1)!.counts)[0]!;

export const FLAWS: Flaw[] = [
  {
    id: "search-end", say: "Says whether x is in the list a, which is in order.",
    code: `def is_there(a, x):
    lo, hi = 0, len(a) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] == x:
            return True
        if a[mid] < x:
            lo = mid + 1
        else:
            hi = mid - 1
    return False`,
    fields: [{ name: "a", reads: "numbers", isSorted: true }, { name: "x", reads: "number" }],
    works: ["1 3 5 7 9", "5"], breaks: ["4", "4"],
    hint: "What happens when only one place is left?", why: "With lo < hi it stops when one place is left, and never looks at it. It needs lo <= hi.",
    gives(a: number[], x: number) {
      let [lo, hi] = [0, a.length - 1];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (a[mid] === x) return true;
        if (a[mid]! < x) lo = mid + 1;
        else hi = mid - 1;
      }
      return false;
    },
    should: (a: number[], x: number) => a.includes(x),
  },
  {
    id: "best-part", say: "Gives the greatest sum of one or more numbers next to each other in a.",
    code: `def best_part(a):
    best = now = 0
    for x in a:
        now = max(now + x, 0)
        best = max(best, now)
    return best`,
    fields: [{ name: "a", reads: "numbers" }],
    works: ["2 -5 4 3"], breaks: ["-3 -1 -2"],
    hint: "What is the least it can ever give back?", why: "It starts from 0, which is the sum of no numbers at all. When every number is below 0, the best is the greatest of them. It should start from a[0], and take the greater of now + x and x.",
    gives(a: number[]) {
      let [best, now] = [0, 0];
      for (const x of a) best = Math.max(best, (now = Math.max(now + x, 0)));
      return best;
    },
    should: (a: number[]) => Math.max(...a.flatMap((_, i) => a.slice(i).map((_, j) => a.slice(i, i + j + 1).reduce((x, y) => x + y)))),
  },
  {
    id: "same-twice", say: "Says whether two of the numbers in a, at different places, add up to target.",
    code: `def has_pair(a, target):
    seen = set()
    for x in a:
        seen.add(x)
        if target - x in seen:
            return True
    return False`,
    fields: [{ name: "a", reads: "numbers" }, { name: "target", reads: "number", least: -198, most: 198 }],
    works: ["3 8 5", "13"], breaks: ["3 8 5", "6"],
    hint: "When it looks for the other number, what is already in seen?", why: "It puts x in before it looks, so a number can be paired with itself. It should look first.",
    gives(a: number[], target: number) {
      const seen = new Set<number>();
      return a.some((x) => seen.add(x).has(target - x));
    },
    should: (a: number[], target: number) => a.some((x, i) => a.some((y, j) => i !== j && x + y === target)),
  },
  {
    id: "greedy-coins", say: "Gives the fewest coins that make the amount, or None when they can't. There are as many of each coin as you like.",
    code: `def fewest(coins, amount):
    count = 0
    for coin in sorted(coins, reverse=True):
        count += amount // coin
        amount = amount % coin
    return count if amount == 0 else None`,
    fields: [{ name: "coins", reads: "keys", least: 1, atMost: 5 }, { name: "amount", reads: "number", least: 1 }],
    works: ["1 5 10", "18"], breaks: ["1 3 4", "6"],
    hint: "It always takes the largest coin that fits. When does that leave something awkward?", why: "Taking the largest first can leave an amount that needs many small coins, or that can't be made at all. The fewest for each smaller amount must be known.",
    gives(coins: number[], amount: number) {
      let count = 0;
      for (const coin of [...coins].sort((x, y) => y - x)) {
        count += Math.floor(amount / coin);
        amount %= coin;
      }
      return amount === 0 ? count : null;
    },
    should(coins: number[], amount: number) {
      const least = [0];
      for (let each = 1; each <= amount; each++) least[each] = 1 + Math.min(...coins.map((coin) => (coin > each ? Infinity : least[each - coin]!)));
      return Number.isFinite(least[amount]!) ? least[amount]! : null;
    },
  },
  {
    id: "bracket-count", say: "Says whether every bracket in s is closed, and in the right order.",
    code: `def matches(s):
    for open, close in ["()", "[]", "{}"]:
        if s.count(open) != s.count(close):
            return False
    return True`,
    fields: [{ name: "s", reads: "brackets" }],
    works: ["([]){}"], breaks: ["([)]"],
    hint: "It counts. What does a count not tell you?", why: "As many may open as close and still be in the wrong order, as in )( or ([)]. A stack remembers which was opened last.",
    gives: (s: string) => ["()", "[]", "{}"].every((pair) => s.split(pair[0]!).length === s.split(pair[1]!).length),
    should(s: string) {
      let left = s;
      for (let before = ""; left !== before; ) left = (before = left).replace(/\(\)|\[\]|\{\}/g, "");
      return left === "";
    },
  },
  {
    id: "neighbors", say: "Gives how many different numbers there are in a.",
    code: `def different(a):
    count = 1
    for i in range(1, len(a)):
        if a[i] != a[i - 1]:
            count += 1
    return count`,
    fields: [{ name: "a", reads: "numbers" }],
    works: ["2 2 5 7 7"], breaks: ["2 5 2"],
    hint: "Which numbers does it hold against each other?", why: "It only sees numbers next to each other, so it counts one again when it comes back later. It is right for a list in order; a set is right for any.",
    gives: (a: number[]) => a.filter((x, i) => i === 0 || x !== a[i - 1]).length,
    should: (a: number[]) => new Set(a).size,
  },
  {
    id: "merge-rest", say: "Makes one list in order out of two that are each in order.",
    code: `def merge(a, b):
    out, i, j = [], 0, 0
    while i < len(a) and j < len(b):
        if a[i] <= b[j]:
            out.append(a[i])
            i += 1
        else:
            out.append(b[j])
            j += 1
    return out + a[i:]`,
    fields: [{ name: "a", reads: "numbers", isSorted: true, atMost: 6 }, { name: "b", reads: "numbers", isSorted: true, atMost: 6 }],
    works: ["2 5 9", "1 4"], breaks: ["1 2", "3 4"],
    hint: "The loop stops when one list is used up. What is left then?", why: "What is left of a is added at the end, and what is left of b is lost. It needs + b[j:] too.",
    gives(a: number[], b: number[]) {
      const out: number[] = [];
      let [i, j] = [0, 0];
      while (i < a.length && j < b.length) out.push(a[i]! <= b[j]! ? a[i++]! : b[j++]!);
      return [...out, ...a.slice(i)];
    },
    should: (a: number[], b: number[]) => [...a, ...b].sort((x, y) => x - y),
  },
  {
    id: "no-base", say: "Counts the ways up a stair of n steps, one or two at a time. There is one way up no steps: to stay.",
    code: `def ways(n):
    if n == 1:
        return 1
    if n == 2:
        return 2
    return ways(n - 1) + ways(n - 2)`,
    fields: [{ name: "n", reads: "number", least: 0, most: 20 }],
    works: ["5"], breaks: ["0"],
    hint: "Follow the calls for each small n. Do they all come to a line that returns?", why: "ways(0) calls ways(-1) and ways(-2), and those go on down for ever: Python stops it with an error. The case n == 0 is left out.",
    gives: (n: number) => (n === 0 ? ENDLESS : climb(n)),
    should: (n: number) => climb(n),
  },
  {
    id: "start-back", say: "Gives the length of the longest part of s with no letter twice.",
    code: `def longest(s):
    last, start, best = {}, 0, 0
    for i, letter in enumerate(s):
        if letter in last:
            start = last[letter] + 1
        last[letter] = i
        best = max(best, i - start + 1)
    return best`,
    fields: [{ name: "s", reads: "letters" }],
    works: ["abcab"], breaks: ["abba"],
    hint: "Can start ever go back?", why: "A letter seen long ago, before the window, pulls start back to it, and letters that are there twice are counted. It should be max(start, last[letter] + 1).",
    gives(s: string) {
      const last = new Map<string, number>();
      let [start, best] = [0, 0];
      [...s].forEach((letter, i) => {
        if (last.has(letter)) start = last.get(letter)! + 1;
        last.set(letter, i);
        best = Math.max(best, i - start + 1);
      });
      return best;
    },
    should: (s: string) => Math.max(...[...s].flatMap((_, i) => [...s.slice(i)].map((_, j) => s.slice(i, i + j + 1))).filter((part) => new Set(part).size === part.length).map((part) => part.length)),
  },
  {
    id: "no-seen", say: "Counts the nodes that can be reached from start, the first node you write, along the arrows.",
    code: `def reached(graph, start):
    queue, found = [start], set()
    while queue:
        node = queue.pop(0)
        found.add(node)
        for other in graph[node]:
            queue.append(other)
    return len(found)`,
    fields: [{ name: "arrows", reads: "arrows" }],
    works: ["A>B A>C B>D C>D"], breaks: ["A>B B>A"],
    hint: "What keeps a node from being put in the queue again?", why: "Nothing keeps out a node that was found before. Where the arrows lead round in a circle, the queue is never empty.",
    gives(graph: Graph) {
      const [queue, found] = [[graph.start], new Set<string>()];
      for (let steps = 0; queue.length; steps++) {
        // Without a circle, at most 12 arrows make far fewer ways than this.
        if (steps > 5000) return ENDLESS;
        const node = queue.shift()!;
        found.add(node);
        queue.push(...from(graph, node).map(({ to }) => to));
      }
      return found.size;
    },
    should(graph: Graph) {
      const found = new Set([graph.start]);
      for (const node of found) for (const { to } of from(graph, node)) found.add(to);
      return found.size;
    },
  },
  {
    id: "below-zero", say: "Gives the least cost from start, the first node you write, to every node that can be reached. An arrow may cost less than 0.",
    code: `def costs(graph, start):
    cost, done = {start: 0}, set()
    while len(done) < len(cost):
        left = [node for node in cost if node not in done]
        node = min(left, key=cost.get)
        done.add(node)
        for other, more in graph[node]:
            if other not in done:
                least = cost.get(other, float("inf"))
                cost[other] = min(least, cost[node] + more)
    return cost`,
    fields: [{ name: "arrows", reads: "weighted" }],
    works: ["A>B:1 A>C:4 B>C:2"], breaks: ["A>B:2 A>C:5 C>B:-4"],
    hint: "Once a node is done, its cost is never looked at again. When could it still get less?", why: "It counts a node as done as soon as it is the cheapest left. An arrow below 0 can make a cheaper way to it later. Bellman-Ford looks at every arrow again.",
    gives(graph: Graph) {
      const [cost, done] = [new Map([[graph.start, 0]]), new Set<string>()];
      while (done.size < cost.size) {
        const node = [...cost.keys()].filter((node) => !done.has(node)).reduce((best, node) => (cost.get(node)! < cost.get(best)! ? node : best));
        done.add(node);
        for (const { to, weight } of from(graph, node)) if (!done.has(to)) cost.set(to, Math.min(cost.get(to) ?? Infinity, cost.get(node)! + weight));
      }
      return inOrderOf(cost);
    },
    should(graph: Graph) {
      const cost = new Map([[graph.start, 0]]);
      for (let round = 0; round <= graph.nodes.length; round++) {
        let isChanged = false;
        for (const { from, to, weight } of graph.edges) {
          if (!cost.has(from) || cost.get(from)! + weight >= (cost.get(to) ?? Infinity)) continue;
          cost.set(to, cost.get(from)! + weight);
          isChanged = true;
        }
        if (!isChanged) return inOrderOf(cost);
      }
      return wrong("Going round one of these circles costs less each time, so there is no least cost. Try another.");
    },
  },
  {
    id: "first-up", say: "Gives the length of the longest rising row of numbers in a: some may be left out, but the order stays.",
    code: `def longest_rising(a):
    count, last = 1, a[0]
    for x in a[1:]:
        if x > last:
            count += 1
            last = x
    return count`,
    fields: [{ name: "a", reads: "numbers" }],
    works: ["2 5 3 8"], breaks: ["9 1 2"],
    hint: "It always takes the first number. When is that a bad start?", why: "It takes every number that is greater than the last one taken. One great number early on shuts out all that come after. The best row that ends at each place must be known.",
    gives(a: number[]) {
      let [count, last] = [1, a[0]!];
      for (const x of a.slice(1)) if (x > last) [count, last] = [count + 1, x];
      return count;
    },
    should(a: number[]) {
      const best: number[] = [];
      a.forEach((x, i) => (best[i] = 1 + Math.max(0, ...best.filter((_, j) => a[j]! < x))));
      return Math.max(...best);
    },
  },
  {
    id: "first-start", say: "Gives the most meetings one person can go to, whole. One may start when another ends.",
    code: `def most_meetings(meetings):
    count, free = 0, 0
    for start, end in sorted(meetings):
        if start >= free:
            count += 1
            free = end
    return count`,
    fields: [{ name: "meetings", reads: "spans", atMost: 8 }],
    works: ["9-10 10-12 11-13"], breaks: ["8-18 9-10 11-12"],
    hint: "It takes the meeting that starts first. What if that one is long?", why: "One that starts first may last all day and shut out several short ones. Taking the one that ends first is right.",
    gives: (all: number[][]) => taken([...all].sort(([a, b], [c, d]) => a! - c! || b! - d!)),
    should: (all: number[][]) => taken([...all].sort(([, b], [, d]) => b! - d!)),
  },
  {
    id: "slow-quick", say: "Sorts a. It is right for any list, but not always fast.",
    code: codeOf("quick").join("\n"),
    fields: [{ name: "a", reads: "numbers", atMost: 12 }],
    works: ["5 2 9 1 7 3 8 4 6 0 11 10"], breaks: ["1 2 3 4 5 6 7 8 9 10 11 12"],
    slow: { what: "comparisons", from: 60 },
    hint: "The last value is the pivot. When does a pivot split off almost nothing?", why: "When the pivot is the least or the greatest of its part, one side is empty and the other only one shorter. A list that is in order already does that every time: 11 + 10 + … + 1 = 66 comparisons.",
    gives: (a: number[]) => count(`run: quick\ninput: ${a.join(" ")}`),
  },
  {
    id: "slow-hash", say: "Puts keys in a hash table with 7 slots, where key % 7 is the slot. Each key is held against those in its slot.",
    code: `def put_all(keys):
    table = [[] for _ in range(7)]
    for key in keys:
        chain = table[key % 7]
        if key not in chain:
            chain.append(key)
    return table`,
    fields: [{ name: "keys", reads: "keys", least: 0, most: 999, atMost: 6 }],
    works: ["1 2 3 4 5 6"], breaks: ["7 14 21 28 35 42"],
    slow: { what: "keys compared", from: 15 },
    hint: "Which keys end up in the same slot?", why: "Keys with the same remainder by 7 share a slot, and each new one is held against all of them: 0 + 1 + 2 + 3 + 4 + 5 = 15. The table is then no better than a list.",
    gives: (keys: number[]) => count(`run: hash-chaining\nsize: 7\ninput: ${keys.join(" ")}`),
  },
  {
    id: "slow-tree", say: "Puts keys in a search tree, less to the left and more to the right, and never moves a key once it is in.",
    code: `def put(root, key):
    if root is None:
        return Node(key)
    if key < root.key:
        root.left = put(root.left, key)
    elif key > root.key:
        root.right = put(root.right, key)
    return root`,
    fields: [{ name: "keys", reads: "keys", least: 0, most: 999, atMost: 8 }],
    works: ["50 30 70 20 40 60 80 10"], breaks: ["1 2 3 4 5 6 7 8"],
    slow: { what: "keys looked at", from: 28 },
    hint: "How deep can a tree of 8 keys get?", why: "When each key goes below the last one, the tree is one long line, and putting in the next goes past every key before: 0 + 1 + … + 7 = 28. An AVL tree turns itself to stay low.",
    gives: (keys: number[]) => count(`run: bst\ninput: ${keys.join(" ")}`),
  },
];
function climb(n: number): number {
  let [ways, next] = [1, 1];
  for (let i = 0; i < n; i++) [ways, next] = [next, ways + next];
  return ways;
}
function taken(meetings: number[][]): number {
  let [count, free] = [0, 0];
  for (const [start, end] of meetings) if (start! >= free) [count, free] = [count + 1, end!];
  return count;
}
