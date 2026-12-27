import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { answer } from "./answer.ts";
import { NAMES, readBlock, type Asked, type Edge } from "./block.ts";
import type { Algorithm } from "./code.ts";
import { exercises, grade, questionIn, TOPICS } from "./questions.ts";

const { manifest } = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
/** The same numbers every time. */
function chanceFrom(seed: number): () => number {
  let state = seed;
  return () => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 8) / 2 ** 24;
}
const ask = (topics: string[], more: Partial<Extract<PluginRequest, { method: "exercises" }>> = {}, seed = 1) =>
  exercises({ id: 1, method: "exercises", kind: "run", task: "predict", topics, count: 1, difficulty: 2, avoid: [], ...more }, chanceFrom(seed));

/** Every question found on many inputs, by its algorithm. */
const found = new Map<Algorithm, Exercise[]>();
for (const topic of TOPICS) for (const difficulty of [1, 2, 3]) for (let seed = 1; seed <= 3; seed++) for (const each of ask([topic], { count: 5, difficulty }, seed * 7919)) {
  const { run } = readBlock(each.block);
  found.set(run, [...(found.get(run) ?? []), each]);
}

/** The answers worked out another way, with nothing of the plugin's: plain code for each question. */
const swap = (a: number[], i: number, j: number) => ([a[i], a[j]] = [a[j]!, a[i]!]);
const nextTo = ({ edges }: { edges: Edge[] }, node: string) => edges.flatMap(({ from, to, isOneWay, weight }) => (from === node ? [{ to, weight }] : to === node && !isOneWay ? [{ to: from, weight }] : [])).sort((x, y) => (x.to < y.to ? -1 : 1));
const puts = (operations: { does: string; key?: number }[]) => operations as { does: string; key: number }[];
const strings = (s: string) => (s.length ? s : '""');
function reference(asked: Asked, n: number): (string | number)[] {
  switch (asked.run) {
    case "insertion": return [...asked.a.slice(0, n + 1).sort((x, y) => x - y), ...asked.a.slice(n + 1)];
    case "selection": {
      const a = [...asked.a];
      for (let i = 0; i < n; i++) swap(a, i, a.indexOf(Math.min(...a.slice(i)), i));
      return a;
    }
    case "bubble": {
      const a = [...asked.a];
      for (let k = 0; k < n; k++) for (let i = 0; i + 1 < a.length - k; i++) if (a[i]! > a[i + 1]!) swap(a, i, i + 1);
      return a;
    }
    case "merge": {
      const a = [...asked.a];
      let done = 0;
      const sort = (lo: number, hi: number) => {
        if (hi - lo < 2) return;
        const mid = Math.floor((lo + hi) / 2);
        sort(lo, mid);
        sort(mid, hi);
        if (done < n) a.splice(lo, hi - lo, ...a.slice(lo, hi).sort((x, y) => x - y));
        done++;
      };
      sort(0, a.length);
      return a;
    }
    case "quick": {
      const a = [...asked.a];
      let done = 0;
      const sort = (lo: number, hi: number) => {
        if (lo >= hi || done === n) return;
        let i = lo;
        for (let j = lo; j < hi; j++) if (a[j]! < a[hi]!) swap(a, i++, j);
        swap(a, i, hi);
        done++;
        sort(lo, i - 1);
        sort(i + 1, hi);
      };
      sort(0, a.length - 1);
      return a;
    }
    case "radix": return [...asked.a].sort((x, y) => (x % 10 ** n) - (y % 10 ** n));
    case "counting": return [asked.a.filter((x) => x <= n).length];
    case "binary-search": {
      const seen: number[] = [];
      for (let [lo, hi] = [0, asked.a.length - 1]; lo <= hi;) {
        const mid = Math.floor((lo + hi) / 2);
        seen.push(asked.a[mid]!);
        if (asked.a[mid] === asked.target) break;
        if (asked.a[mid]! < asked.target) lo = mid + 1;
        else hi = mid - 1;
      }
      return seen;
    }
    case "pair-sum": {
      let sums = 0;
      for (let [i, j] = [0, asked.a.length - 1]; i < j;) {
        sums++;
        const off = asked.a[i]! + asked.a[j]! - asked.target;
        if (!off) break;
        if (off < 0) i++;
        else j--;
      }
      return [sums];
    }
    case "window-sum": return [asked.a.slice(n, n + asked.size).reduce((x, y) => x + y)];
    case "longest-unique": {
      let start = n;
      while (start && !asked.s.slice(start, n + 1).includes(asked.s[start - 1]!)) start--;
      return [start];
    }
    case "hash-chaining": {
      const left: number[] = [];
      for (const { does, key } of asked.operations) {
        if (does === "put" && !left.includes(key)) left.push(key);
        if (does === "delete" && left.includes(key)) left.splice(left.indexOf(key), 1);
      }
      return left.filter((key) => key % asked.size === n);
    }
    case "hash-probing": {
      const table: (number | "gone" | undefined)[] = Array(asked.size).fill(undefined);
      for (const { does, key } of asked.operations) {
        const way = table.map((_, k) => (key + k) % asked.size);
        const there = way.slice(0, (way.findIndex((i) => table[i] === undefined) + asked.size + 1) % (asked.size + 1) || asked.size).find((i) => table[i] === key);
        if (does === "put" && there === undefined) table[way.find((i) => typeof table[i] !== "number")!] = key;
        if (does === "delete" && there !== undefined) table[there] = "gone";
      }
      return [table.indexOf(n)];
    }
    case "linked-list": {
      const list: number[] = [];
      for (const { does, key } of asked.operations) {
        if (does === "put") list.unshift(key);
        if (does === "delete" && list.includes(key)) list.splice(list.indexOf(key), 1);
      }
      return list;
    }
    case "reverse-list": return asked.a.slice(0, n).reverse();
    case "brackets": {
      let s = asked.s.slice(0, n);
      for (let before = ""; before !== s;) [before, s] = [s, s.replace(/\(\)|\[\]|\{\}/g, "")];
      return [...s];
    }
    case "queue": {
      // Everything that ever went in, with how many of them came out: the slot is what is left by the size.
      const all: number[] = [];
      let out = 0;
      for (const { does, key } of puts(asked.operations)) {
        if (does === "pop") out = Math.min(out + 1, all.length);
        else if (all.length - out < asked.size) all.push(key);
      }
      return [all.indexOf(n) % asked.size];
    }
    case "bst": {
      // A tree by the order of its keys: a deleted key with two children is taken over by the next larger one.
      let order: number[] = [];
      for (const { does, key } of asked.operations.slice(0, -1)) {
        if (does === "put" && !order.includes(key)) order.push(key);
        if (does !== "delete" || !order.includes(key)) continue;
        const under = subtree(order, key);
        const [low, high] = [under.filter((x) => x < key), under.filter((x) => x > key)];
        if (low.length && high.length) {
          const next = Math.min(...high);
          order = order.flatMap((x) => (x === next ? [] : x === key ? [next] : [x]));
        } else order = order.filter((x) => x !== key);
      }
      return pathTo(order, asked.operations.at(-1)!.key);
    }
    case "avl": {
      type Tree = { key: number; low: Tree; high: Tree } | null;
      const high = (tree: Tree): number => (tree ? 1 + Math.max(high(tree.low), high(tree.high)) : 0);
      const right = (tree: NonNullable<Tree>) => ({ ...tree.low!, high: { ...tree, low: tree.low!.high } });
      const left = (tree: NonNullable<Tree>) => ({ ...tree.high!, low: { ...tree, high: tree.high!.low } });
      const put = (tree: Tree, key: number): NonNullable<Tree> => {
        if (!tree) return { key, low: null, high: null };
        const now = key < tree.key ? { ...tree, low: put(tree.low, key) } : key > tree.key ? { ...tree, high: put(tree.high, key) } : tree;
        const tilt = high(now.low) - high(now.high);
        if (tilt > 1) return right(high(now.low!.low) >= high(now.low!.high) ? now : { ...now, low: left(now.low!) });
        if (tilt < -1) return left(high(now.high!.high) >= high(now.high!.low) ? now : { ...now, high: right(now.high!) });
        return now;
      };
      const root = asked.operations.reduce<Tree>((tree, { key }) => put(tree, key), null);
      const out: number[] = [];
      for (let level = [root]; level.some(Boolean); level = level.flatMap((tree) => (tree ? [tree.low, tree.high] : []))) out.push(...level.flatMap((tree) => (tree ? [tree.key] : [])));
      return out;
    }
    case "heap": {
      const a: number[] = [];
      for (const { does, key } of puts(asked.operations)) {
        if (does === "put") {
          let i = a.push(key) - 1;
          for (; i && a[i]! < a[(i - 1) >> 1]!; i = (i - 1) >> 1) swap(a, i, (i - 1) >> 1);
          continue;
        }
        const end = a.pop()!;
        if (!a.length) continue;
        a[0] = end;
        for (let i = 0; ;) {
          const least = [i, 2 * i + 1, 2 * i + 2].filter((k) => k < a.length).reduce((x, y) => (a[y]! < a[x]! ? y : x));
          if (least === i) break;
          swap(a, i, least);
          i = least;
        }
      }
      return a;
    }
    case "bfs": {
      const order = [asked.start];
      for (const node of order) for (const { to } of nextTo(asked, node)) if (!order.includes(to)) order.push(to);
      return order;
    }
    case "dfs": {
      const order: string[] = [];
      const stack = [asked.start];
      while (stack.length) {
        const node = stack.pop()!;
        if (order.includes(node)) continue;
        order.push(node);
        stack.push(...nextTo(asked, node).map(({ to }) => to).reverse());
      }
      return order;
    }
    case "dijkstra": return Object.entries(shortest(asked)).filter(([, far]) => far < Infinity).sort((x, y) => x[1] - y[1]).map(([node]) => node);
    case "bellman-ford": return [shortest(asked)[asked.nodes[n]!]!];
    case "coins": {
      const fewest = (amount: number): number => (amount ? Math.min(Infinity, ...asked.a.filter((coin) => coin <= amount).map((coin) => 1 + fewest(amount - coin))) : 0);
      return [fewest(asked.target)];
    }
    case "rods": {
      const most = (length: number): number => (length ? Math.max(...asked.a.slice(0, length).map((price, i) => price + most(length - i - 1))) : 0);
      return [most(asked.a.length)];
    }
    case "lis": return [Math.max(...parts(asked.a).filter((part) => part.every((x, i) => !i || x > part[i - 1]!)).map(({ length }) => length))];
    case "lcs": {
      const others = new Set(parts([...asked.t]).map((part) => part.join("")));
      return [Math.max(...parts([...asked.s]).map((part) => part.join("")).filter((part) => others.has(part)).map(({ length }) => length))];
    }
    case "subset-sum": return [...new Set(parts(asked.a.slice(0, n)).map((part) => part.reduce((x, y) => x + y, 0)))].filter((sum) => sum && sum <= asked.target).sort((x, y) => x - y);
    case "fib": {
      const made = (m: number): number[] => (m < 2 ? [m] : [m, ...made(m - 1), ...made(m - 2)]);
      return [made(asked.n).filter((m) => n < 0 || m === n).length];
    }
    // Down to 1, then one more for each number that is looked up on the way back.
    case "fib-memo": return [n < 0 ? 2 * asked.n - 1 : n === 0 || n >= asked.n - 1 ? 1 : 2];
    case "subsets": {
      const [x, y, z] = asked.s;
      return [`${x}${y}${z}`, `${x}${y}`, `${x}${z}`, x!].map(strings);
    }
    case "permutations": {
      const [x, y, z] = asked.s;
      return [`${x}${y}${z}`, `${x}${z}${y}`, `${y}${x}${z}`, `${y}${z}${x}`];
    }
    case "queens": return ({ 4: [1, 3, 0, 2], 5: [0, 2, 4, 1, 3] } as Record<number, number[]>)[asked.n]!;
  }
}
const parts = <T>(all: readonly T[]): T[][] => all.reduce<T[][]>((found, each) => [...found, ...found.map((part) => [...part, each])], [[]]);
/** A search tree is told by the order its keys went in: what lies under a key are those between the keys on its way. */
function pathTo(order: number[], key: number): number[] {
  const path: number[] = [];
  let [low, high] = [-Infinity, Infinity];
  for (const each of order) {
    if (each <= low || each >= high) continue;
    path.push(each);
    if (each === key) break;
    if (key < each) high = each;
    else low = each;
  }
  return path;
}
const subtree = (order: number[], key: number) => order.filter((each) => pathTo(order, each).includes(key));
function shortest({ nodes, edges, start }: Extract<Asked, { nodes: string[] }>): Record<string, number> {
  const far = Object.fromEntries(nodes.map((node) => [node, node === start ? 0 : Infinity]));
  for (const _ of nodes) for (const node of nodes) for (const { to, weight } of nextTo({ edges }, node)) far[to] = Math.min(far[to]!, far[node]! + weight);
  return far;
}

describe("questions that count", () => {
  it("there are some for every algorithm, and for every topic at each difficulty", () => {
    expect([...found.keys()].sort()).toEqual(Object.keys(NAMES).sort());
    for (const topic of TOPICS) for (const difficulty of [1, 2, 3]) expect(ask([topic], { difficulty }), `${topic}, ${difficulty}`).toHaveLength(1);
  });

  it.each(Object.keys(NAMES) as Algorithm[])("%s: the answer is what plain code gives, and is graded so", (name) => {
    const all = found.get(name)!;
    for (const { block, answer: right, key } of all) {
      const n = Number(/^ask: [a-z]+ (\d+)$/m.exec(block)?.[1] ?? -1);
      expect(right, block).toBe(reference(readBlock(block), n).join(" "));
      expect(grade(key, right), block).toMatchObject({ score: 1 });
      const { tiles, isSet } = questionIn(block);
      const values = right.split(" ");
      if (tiles) for (const each of new Set(values)) expect(tiles.filter((tile) => tile === each).length, block).toBeGreaterThanOrEqual(values.filter((value) => value === each).length);
      const wrong = tiles ? [[...values].reverse().join(" "), values.slice(1).join(" "), `${right} ${values[0]}`] : [String(Number(right) + 1), "-99"];
      for (const other of wrong) if (other !== right) expect(grade(key, other)!.score, `${other} for ${block}`).toBe(isSet && new Set(other.split(" ")).size === values.length ? 1 : 0);
    }
  });

  it("nothing shown before it is answered says the answer", () => {
    for (const { block, answer: right, ask, hints } of [...found.values()].flat()) {
      const read = answer({ id: 1, method: "read", kind: "run", text: block });
      const still = answer({ id: 1, method: "still", kind: "run", description: read } as PluginRequest);
      expect(still).toMatchObject({ svg: expect.stringContaining("<svg") });
      const { svg, words } = still as { svg: string; words: string };
      const seen = [block, words, ask, ...hints, questionIn(block).tiles?.join(" "), svg.replace(/<[^>]*>/g, "|")].join("\n");
      if (right.includes(" ")) expect(seen, block).not.toContain(right);
    }
  });

  it("a set goes through the algorithms of its topic, and never asks about an input the learner had", () => {
    const set = ask(["sorting"], { count: 5 });
    expect(new Set(set.map(({ block }) => readBlock(block).run)).size).toBe(5);
    const had: string[] = [];
    for (let i = 0; i < 6; i++) for (const { block } of ask(["fibonacci"], { avoid: had, difficulty: 1 + (i % 3) }, i + 1)) had.push(block);
    expect(new Set(had).size).toBe(had.length);
    // When everything was asked, it is asked again.
    for (let i = 0; i < 40; i++) had.push(...ask(["fibonacci"], { avoid: had, count: 5 }, i + 9).map(({ block }) => block));
    expect(ask(["fibonacci"], { avoid: had })).toHaveLength(1);
  });

  it("can't be guessed from the kind of question", () => {
    for (const [topic, run] of [["ring buffer", "queue"], ["linear probing", "hash-probing"], ["two pointers", "pair-sum"], ["coins", "coins"]]) {
      const answers = Array.from({ length: 60 }, (_, i) => ask([topic!], {}, 31 * i + 5)[0]!.answer);
      const most = Math.max(...answers.map((each) => answers.filter((other) => other === each).length));
      expect(most, run).toBeLessThan(40);
    }
  });

  it("a harder one goes further, and says how hard it is", () => {
    for (const topic of ["quicksort", "merge sort", "insertion sort"]) for (const difficulty of [1, 2, 3]) for (let seed = 1; seed < 20; seed++) {
      const [{ block, difficulty: hard }] = ask([topic], { difficulty }, seed) as [Exercise];
      expect(hard, block).toBe(difficulty);
      expect(Number(/^ask: pass (\d+)$/m.exec(block)![1])).toBeGreaterThanOrEqual(difficulty);
    }
  });

  it("goes by the closest topic of a title", () => {
    const runs = (...topics: string[]) => new Set(ask(topics, { count: 8 }).map(({ block }) => readBlock(block).run));
    expect(runs("binary search", "binary search tree")).toEqual(new Set(["bst"]));
    expect(runs("dynamic programming", "lcs", "lis", "coins")).toEqual(new Set(["lcs", "lis", "coins"]));
    expect(runs("sorting", "linear sorting")).toEqual(new Set(["counting", "radix"]));
    expect(ask(["chess"])).toEqual([]);
  });

  it("an answer it can't read counts for nothing, and one that is wrong is told where", () => {
    const key = { version: 1, answer: "1 2 3", why: "So it goes." };
    for (const nothing of ["", "  ", null, 5, "9 ".repeat(200)]) expect(grade(key, nothing)).toBeNull();
    for (const odd of [null, {}, { ...key, version: 2 }, "x"]) expect(grade(odd, "1 2 3")).toBeNull();
    expect(grade(key, "1, 2, 3")).toEqual({ score: 1, feedback: "Right. So it goes." });
    expect(grade(key, "1 3 2")!.feedback).toBe("The first one is right. Then it is 2, not 3. So it goes.");
    expect(grade(key, "1 2")!.feedback).toBe("The first 2 are right. Then it is 3. So it goes.");
    expect(grade(key, "1 2 3 4")!.feedback).toBe("The first 3 are right. Then it ends, not 4. So it goes.");
    expect(grade({ ...key, isSet: true }, "3 1 2")!.score).toBe(1);
    expect(grade({ ...key, isSet: true }, "3 5")!.feedback).toBe("Left out: 1, 2. Not among them: 5. So it goes.");
    expect(grade({ ...key, answer: "7" }, "seven")).toBeNull();
    expect(grade({ ...key, answer: "7" }, "07")!.score).toBe(1);
  });

  it("only the plugin writes them", () => {
    const [{ block }] = ask(["binary heap"]) as [Exercise];
    const text = `\`\`\`interactive\n${block}\n\`\`\``;
    expect(answer({ id: 1, method: "check", place: "lesson", text } as PluginRequest)).toMatchObject({ ok: false, notes: [expect.stringContaining("leave it out")] });
    expect(answer({ id: 1, method: "read", kind: "run", text: block.replace(/^ask: .*$/m, "ask: order") })).toBeNull();
  });

  it("the manifest names every topic there is", () => {
    expect([...manifest.exercises.topics].sort()).toEqual([...TOPICS].sort());
    expect(TOPICS.length).toBeLessThanOrEqual(120);
  });
});
