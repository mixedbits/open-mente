import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NAMES, readBlock, type Asked } from "./block.ts";
import { codeOf, namedLines, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import type { Net, Step } from "./record.ts";
import { NAMES_AT_ONE, runOf } from "./runs.ts";

/** The same numbers each time. */
let seed = 7;
const below = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
const some = (most: number, least: number, to: number) => Array.from({ length: 1 + below(most) }, () => least + below(to - least + 1));
const inOrder = (a: number[]) => a.sort((x, y) => x - y);

const make: Record<Algorithm, () => string> = {
  // Few values, so that many are equal.
  insertion: () => `input: ${some(12, -3, 5).join(" ")}`,
  selection: () => `input: ${some(12, -3, 5).join(" ")}`,
  bubble: () => `input: ${some(12, -3, 5).join(" ")}`,
  merge: () => `input: ${some(12, -3, 5).join(" ")}`,
  quick: () => `input: ${some(12, -3, 5).join(" ")}`,
  counting: () => `input: ${some(12, 0, 9).join(" ")}`,
  radix: () => `input: ${some(12, 0, [9, 120, 999][below(3)]!).join(" ")}`,
  "binary-search": () => `input: ${inOrder(some(16, -9, 20)).join(" ")}\ntarget: ${below(32) - 10}`,
  "pair-sum": () => `input: ${inOrder(some(16, -9, 20)).join(" ")}\ntarget: ${below(50) - 15}`,
  "window-sum": () => { const a = some(16, -9, 20); return `input: ${a.join(" ")}\nsize: ${1 + below(a.length)}`; },
  "longest-unique": () => `input: ${some(16, 0, 4).map((i) => "abcde"[i]).join("")}`,
  "hash-chaining": () => hashed(),
  "hash-probing": () => hashed(),
  "linked-list": () => { const all = words(["", "", "get ", "delete ", "delete "], 5).split(" "); return `input: ${all.slice(0, 11).join(" ")}`.replace(/ (get|delete)$/, ""); },
  "reverse-list": () => `input: ${some(6, 0, 9).join(" ")}`,
  brackets: () => below(2) ? freshBlock("brackets", () => below(1000) / 1000).split("input: ")[1]!.replace(/^/, "input: ") : `input: ${some(5, 0, 5).map((i) => "()[]{}"[i]).join("")}`,
  queue: () => `size: ${2 + below(3)}\ninput: ${some(12, 0, 99).map((key) => (below(5) < 2 ? "pop" : key)).join(" ")}`,
  bst: () => below(2) ? `input: ${words(["", "", "get ", "delete "], 9)}` : freshBlock("bst", () => below(1000) / 1000).replace(/^.*\n/, ""),
  avl: () => `input: ${some(12, 0, 30).join(" ")}`,
  heap: () => { let left = 0; return `input: ${some(12, 0, 12).map((key) => (left && below(5) < 2 ? (left--, "pop") : (left++, key))).join(" ")}`; },
  bfs: () => graph("-"),
  dfs: () => graph("-"),
  dijkstra: () => graph("-", 0),
  "bellman-ford": () => (below(2) ? freshBlock("bellman-ford", () => below(1000) / 1000).replace(/^.*\n/, "") : graph(">", -5)),
  coins: () => `input: ${[...new Set(some(5, 1, 9))].join(" ")}\ntarget: ${1 + below(15)}`,
  rods: () => `input: ${some(8, 0, 20).join(" ")}`,
  lis: () => `input: ${some(10, -4, 9).join(" ")}`,
  lcs: () => `input: ${[1, 2].map(() => some(7, 0, 3).map((i) => "ABCD"[i]).join("")).join(" ")}`,
  "subset-sum": () => `input: ${some(6, 1, 14).join(" ")}\ntarget: ${1 + below(12)}`,
  fib: () => `input: ${2 + below(4)}`,
  "fib-memo": () => `input: ${2 + below(5)}`,
  subsets: () => `input: ${"xyz".slice(0, 1 + below(3))}`,
  permutations: () => `input: ${["b", "ab", "cab", "abc"][below(4)]}`,
  queens: () => `input: ${2 + below(4)}`,
};
/** Small enough that some nodes can't be reached, and that some cycles add up to less than 0. */
const graph = (way: string, least = 1) => {
  const all = new Map<string, string>();
  for (const pair of some(11, 0, 48)) {
    const [a, b] = ["ABCDEFG"[pair % 7]!, "ABCDEFG"[Math.floor(pair / 7)]!];
    if (a !== b && !all.has(a + b) && !all.has(b + a)) all.set(a + b, `${a}${below(3) ? way : ">"}${b}:${least + below(8)}`);
  }
  return `input: ${[...all.values(), "A>H:2"].join(" ")}\nstart: A`;
};
const words = (does: string[], to: number) => some(12, 0, to).map((key) => `${does[below(does.length)]}${key}`).join(" ");
const hashed = () => `size: ${2 + below(6)}\ninput: ${some(12, 0, 14).map((key) => `${["", "put ", "get ", "delete "][below(4)]}${key}`).join(" ")}`;

const algorithms = Object.keys(NAMES) as Algorithm[];
const runs = (n: Algorithm) => Array.from({ length: 60 }, () => readBlock(`run: ${n}\n${make[n]()}`));

interface Ran { result: string; lines: number[]; seen: unknown[] | null; writes: number | null; compared: number; after: unknown[] | null }
function python(cases: Asked[]): Ran[] {
  const { stdout, stderr, status } = spawnSync("python3", ["-I", fileURLToPath(new URL("check.py", import.meta.url))], { input: JSON.stringify(cases.map((asked) => ({ asked, code: codeOf(asked.run).join("\n") }))), encoding: "utf8", maxBuffer: 1e8 });
  if (status !== 0) throw new Error(stderr || "python3 is needed for this test");
  return JSON.parse(stdout) as Ran[];
}
/** Whether all of `part` is in `whole`, in its order. */
function isWithin(part: unknown[], whole: unknown[]): boolean {
  let at = 0;
  const wanted = part.map((each) => JSON.stringify(each));
  for (const each of whole) if (JSON.stringify(each) === wanted[at]) at++;
  return at === wanted.length;
}
/** What a picture of nodes shows, as check.py tells it. */
function shapeOf({ as, nodes, links, at }: Net): unknown {
  const to = (id: number) => links.filter(({ from }) => from === id).map((link) => nodes.find((node) => node.id === link.to));
  if (as === "chain") {
    const keys: unknown[] = [];
    for (let node = nodes.find(({ id }) => id === at!["head"]); node; node = to(node.id)[0]) keys.push(node.value);
    return keys;
  }
  const under = (node: Net["nodes"][number] | undefined): unknown => node ? [node.value, under(to(node.id).find((each) => each!.x < node.x)), under(to(node.id).find((each) => each!.x > node.x)), node.note ? Number(node.note) : null] : null;
  return under(nodes.find(({ y }) => y === 0));
}
const withoutRepeats = (all: unknown[]) => all.filter((each, i) => i === 0 || JSON.stringify(each) !== JSON.stringify(all[i - 1]));

describe.each(algorithms)("%s, against the Python shown beside it", (name) => {
  const cases = runs(name);
  const ran = python(cases);
  it("gives the same result, through the same lines, with the same counts", () => {
    cases.forEach((asked, i) => {
      const { steps, result } = runOf(asked);
      const real = ran[i]!;
      const about = JSON.stringify(asked);
      expect(result, about).toBe(real.result);
      // The first step may stand at `def`, and quicksort's last says that it is over.
      const lines = steps.map(({ line }) => line).filter((line, k) => !(k === 0 && codeOf(name)[line]!.startsWith("def")));
      // Python 3.14 names no line for bubble sort's `return` after a loop that ran out: its result shows that it was there.
      if ((name === "quick" && steps.length > 1) || name === "bubble") lines.pop();
      expect(isWithin(lines, real.lines), `the lines of ${about}`).toBe(true);
      const counts = steps.at(-1)!.counts;
      if (name === "heap") expect(counts["Comparisons"], about).toBe(real.compared);
      else if (real.writes !== null) expect([counts["Comparisons"], counts["Writes to a"]], about).toEqual([real.compared, real.writes]);
      const often = (line: string) => real.lines.filter((each) => each === namedLines(name).get(line)).length;
      if (name === "binary-search") expect(counts["Values looked at"]).toBe(often("middle"));
      if (name === "pair-sum") expect(counts["Sums"]).toBe(often("add"));
      if (name === "hash-chaining") expect(counts["Keys compared"], about).toBe(often("compare"));
      if (name === "hash-probing") expect(counts["Slots looked at"], about).toBe(often("slot"));
      if (name === "window-sum") expect(counts["Additions and subtractions"]).toBe((asked as { size: number }).size - 1 + 2 * often("slide"));
      if (name === "radix") expect(counts["Put in buckets"]).toBe(often("drop"));
      if (name === "counting") expect(counts["Writes to out"]).toBe(often("place"));
      const together = (...named: string[]) => named.reduce((sum, line) => sum + often(line), 0);
      if (name === "linked-list") expect(counts["Nodes looked at"], about).toBe(together("compare", "check"));
      if (name === "reverse-list") expect(counts["Links turned"]).toBe(often("turn"));
      if (name === "brackets") expect(counts["Brackets read"]).toBe(together("push", "pop", "wrong"));
      if (name === "queue") expect([counts["Put in"], counts["Taken out"]], about).toEqual([often("add"), often("take")]);
      if (name === "bst" || name === "avl") expect(counts["Keys looked at"], about).toBe(often("compare"));
      if (name === "avl") expect(counts["Rotations"], about).toBe(together("left", "right"));
      if (["bfs", "dfs", "dijkstra", "bellman-ford"].includes(name)) expect(counts["Edges looked at"], about).toBe(together(...(name === "bfs" || name === "dfs" ? ["look"] : ["compare"])));
      if (name === "coins" || name === "rods" || name === "lis") expect(Object.values(counts), about).toEqual([often("compare")]);
      if (name === "lcs") expect(counts["Cells filled in"]).toBe(together("same", "most"));
      if (name === "subset-sum") expect(counts["Cells worked out"]).toBe(often("cell"));
      if (name === "fib" || name === "fib-memo") expect(counts["Calls"]).toBe(often("call"));
      if (name === "subsets" || name === "permutations") expect(counts["Choices made"]).toBe(together(...(name === "subsets" ? ["with", "without"] : ["put"])));
      if (name === "queens") expect(counts["Squares tried"]).toBe(often("check"));
      if (name === "bellman-ford") expect(counts["Passes"]).toBe(often("pass"));
      if (name === "heap") expect(counts["Swaps"], about).toBe(together("rise", "sink"));
      if (real.after) expect(real.after.map((_, k) => shapeOf(steps.findLast(({ doing }) => doing === k)!.net!)), `what each operation leaves of ${about}`).toEqual(real.after);
      // Each picture is of a state the code was in.
      const cells = ({ rows }: Step) => rows.map((row) => row.cells.filter((cell) => cell !== null));
      const open = ({ net }: Step) => net!.nodes.filter(({ mark }) => mark !== "done").map(({ value }) => value);
      if (name === "fib" || name === "fib-memo") expect(isWithin(withoutRepeats(steps.map((step) => [open(step), cells(step).flat()])), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "queens") expect(isWithin(withoutRepeats(steps.map(({ grid }) => grid!.cells.flatMap((row) => (row.includes("Q") ? [row.indexOf("Q")] : [])))), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "bfs" || name === "dfs" || name === "subsets" || name === "permutations") expect(isWithin(withoutRepeats(steps.slice(1).map(cells)), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "coins" || name === "rods" || name === "lis") expect(isWithin(withoutRepeats(steps.map(({ rows }) => rows[1]!.cells)), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "lcs") expect(isWithin(withoutRepeats(steps.map(({ grid, rows }) => [grid!.cells, rows[0]!.cells.join("")])), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "subset-sum") expect(isWithin(withoutRepeats(steps.map(({ grid }) => grid!.cells.filter(([cell]) => cell !== null))), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "dijkstra" || name === "bellman-ford") expect(isWithin(withoutRepeats(steps.map(({ net }) => net!.nodes.map(({ note }) => note))), withoutRepeats(real.seen!)), `the pictures of ${about}`).toBe(true);
      else if (name === "hash-chaining") expect(steps.at(-1)!.lists!.lists).toEqual(real.seen![0]);
      else if (real.seen) expect(isWithin(withoutRepeats(steps.map(({ rows }) => (name === "heap" ? rows[0]!.cells.filter((cell) => cell !== null) : rows[0]!.cells))), withoutRepeats(real.seen)), `the pictures of ${about}`).toBe(true);
    });
  });
  it("never has more names at one place than there is room for", () => {
    const most = Math.max(...cases.flatMap((asked) => runOf(asked).steps.flatMap(({ rows }) => rows.flatMap(({ at = {} }, r) => Object.values(at).map((place, _, all) => (r ? 99 : all.filter((each) => each === place).length))))), 0);
    expect(most).toBe(NAMES_AT_ONE[name]);
  });
  it("has a step at every line that is named", () => {
    const shown = new Set(cases.flatMap((asked) => runOf(asked).steps.map(({ line }) => line)));
    expect([...namedLines(name)].filter(([, line]) => !shown.has(line)).map(([line]) => line)).toEqual([]);
  });
});
