import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { NAMES, readBlock } from "./block.ts";
import { codeOf, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import { casesFor, codesIn, inputRun, MOST_CODE, namesIn, outcomeOf, ownInWords, ownRun, pythonFor, stubOf, withCode, type Codes, type Told } from "./own.ts";

const can = Object.keys(NAMES) as Algorithm[];
/** As the app runs it: what the code leaves in `result`, as JSON. */
const RUN = "import json, sys\nout = []\nfor code in json.load(sys.stdin):\n    ns = {}\n    exec(code, ns)\n    out.append(ns['result'])\nprint(json.dumps(out, allow_nan=False))";
function python(all: string[]): Told[] {
  const { stdout, stderr } = spawnSync("python3", ["-I", "-c", RUN], { input: JSON.stringify(all), encoding: "utf8", maxBuffer: 1e8 });
  expect(stderr).toBe("");
  return JSON.parse(stdout) as Told[];
}
const blockOf = (run: Algorithm, rows?: string) => (rows ? `run: ${run}\n${rows}` : freshBlock(run));
function tried(run: Algorithm, code: string, rows?: string) {
  const block = blockOf(run, rows);
  const cases = casesFor(run, block);
  const [told] = python([pythonFor(run, code, cases)]);
  return { told: told!, outcome: outcomeOf(run, told!, cases), ...ownRun(readBlock(block), told!) };
}
/** The Python the plugin shows, as the learner could have written it. */
const known = (run: Algorithm) => {
  const code = codeOf(run === "fib-memo" ? "fib" : run).join("\n");
  if (run === "merge") return code.replaceAll("merge_sort(", "part(").concat("\n\ndef merge_sort(a):\n    part(a, 0, len(a))\n    return a");
  if (run === "quick") return code.replaceAll("quick_sort(", "part(").concat("\n\ndef quick_sort(a):\n    part(a, 0, len(a) - 1)");
  if (run === "dfs") return code.replaceAll("dfs(", "go(").concat("\n\ndef dfs(graph, start):\n    return go(graph, start, [])");
  return code;
};

describe("the learner's own code", () => {
  it("is right when it is the code that is shown, for every algorithm it can be written for", () => {
    expect(can).toHaveLength(34);
    const cases = can.map((run) => casesFor(run, blockOf(run)));
    python(can.map((run, i) => pythonFor(run, known(run), cases[i]!))).forEach((told, i) => {
      const run = can[i]!;
      expect(outcomeOf(run, told, cases[i]!), run).toMatchObject({ isRight: true });
      const { steps, slots } = ownRun(readBlock(cases[i]![0]!), told);
      expect(steps.length, run).toBeGreaterThan(3);
      expect(steps[0]!.say).toMatch(new RegExp(`^(${namesIn(run).join("|")})\\(.*\\) is called\\.$`));
      if (!told.isCut) expect(steps.at(-1)!.say, run).toMatch(new RegExp(`(${namesIn(run).join("|")}) gives back `));
      expect(JSON.stringify(told).length, run).toBeLessThan(58_000);
      for (const { drawn } of steps) expect(drawn).toHaveLength(slots.length);
      for (const step of steps) expect(step.line).toBeLessThan(known(run).split("\n").length);
    });
  });

  const SORTED: Partial<Record<Algorithm, string>> = Object.fromEntries(["insertion", "selection", "bubble", "merge", "quick", "counting", "radix"].map((run) => [run, "input: 2 1"]));
  it("is wrong as it starts out, with a hint that nothing is given back", () => {
    const cases = can.map((run) => casesFor(run, run === "pair-sum" ? "run: pair-sum\ninput: 1 2\ntarget: 3" : run === "queens" ? "run: queens\ninput: 4" : run === "coins" ? "run: coins\ninput: 1\ntarget: 2" : blockOf(run, SORTED[run])));
    python(can.map((run, i) => pythonFor(run, stubOf(run).replace(/ $/, " pass"), cases[i]!))).forEach((told, i) => expect(outcomeOf(can[i]!, told, cases[i]!), can[i]!).toMatchObject({ isRight: false, say: expect.stringMatching(/^h/.test(can[i]!) ? /leaves .* and should leave/ : /gives None.*Is a return missing\?/) }));
  });
  it("draws its lists as they change, with its own names for places", () => {
    const { steps, slots } = tried("bubble", "def bubble_sort(a):\n    for i in range(len(a) - 1):\n        for j in range(len(a) - 1):\n            if a[j] > a[j + 1]:\n                a[j], a[j + 1] = a[j + 1], a[j]\n    return a", "input: 3 1 2");
    expect(slots).toEqual([{ name: "a", as: "row", down: 1, across: 3, deepest: 1, hasBars: true }]);
    expect(steps.slice(0, 5).map(({ line, say }) => [line, say])).toEqual([
      [0, "bubble_sort(a = [3, 1, 2]) is called."], [1, "i is now 0."], [2, "j is now 0."], [3, "That is true."], [4, "a[0] is now 1. a[1] is now 3."],
    ]);
    expect(steps[3]!.drawn[0]).toMatchObject({ cells: [3, 1, 2], at: { j: 0 }, marks: ["lit", "lit", undefined] });
    expect(steps[4]).toMatchObject({ moved: { "r0:0": "r0:1", "r0:1": "r0:0" }, names: [{ name: "i", value: "0", isNew: false }, { name: "j", value: "0", isNew: false }] });
    expect(ownInWords(steps[4]!)).toBe("a: 1 3 2, j = 0. i = 0, j = 0.");
    expect(steps.at(-1)!.say).toBe("bubble_sort gives back [1, 2, 3].");
  });

  it("follows calls in calls, and comes back to the line they were made from", () => {
    const { steps, most } = tried("fib", "def fib(n):\n    if n < 2:\n        return n\n    a = fib(n - 1)\n    return a + fib(n - 2)", "input: 2");
    expect(steps.map(({ line, calls, say }) => `${line} ${calls} ${say}`)).toEqual([
      "0 1 fib(n = 2) is called.", "1 1 That is false.", "3 2 Calls fib(n = 1).", "1 2 That is true.", "2 2 fib gives back 1.", "3 1 a is now 1.", "4 2 Calls fib(n = 0).", "1 2 That is true.", "2 2 fib gives back 0.", "4 1 fib gives back 1.",
    ]);
    expect(most.calls).toBe(2);
  });

  it.each<[string, Algorithm, string, string, RegExp]>([
    ["a wrong result", "insertion", "def insertion_sort(a):\n    return a[::-1]", "input: 1 2 3", /^It gives \[3, 2, 1\], and should give \[1, 2, 3\]\.$/],
    ["right here only", "insertion", "def insertion_sort(a):\n    return list(set(a))", "input: 3 1 2", /^Right for this input\. For 2 2 1 2, it gives \[1, 2\], and should give \[1, 2, 2, 2\]\.$/],
    ["an error, at its line", "bubble", "def bubble_sort(a):\n    for i in range(len(a)):\n        if a[i] > a[i + 1]:\n            pass", "input: 1 2", /^It stops at line 3 with IndexError: list index out of range\.$/],
    ["no end", "binary-search", "def binary_search(a, target):\n    while True:\n        lo = 0", "input: 1 2\ntarget: 2", /^It goes on for more than 100,000 lines, so it may never end\.$/],
    ["calls without an end", "fib", "def fib(n):\n    return fib(n - 1) + fib(n - 2)", "input: 3", /^It calls itself more than 200 times deep, so it probably never ends\.$/],
    ["what isn't Python", "fib", "def fib(n):\n    return n +", "input: 3", /^Python can't read this: line 2\. SyntaxError: invalid syntax$/],
    ["another name", "fib", "def f(n):\n    return n", "input: 3", /^There is no function fib\./],
    ["an error before it is called", "fib", "import nothing_there\ndef fib(n):\n    return n", "input: 3", /^It stops at line 1 with ModuleNotFoundError/],
    ["no end before it is called", "fib", "while True:\n    pass", "input: 3", /^It goes on for more than 100,000 lines/],
    ["leaving", "fib", "def fib(n):\n    exit()", "input: 3", /^It stops at line 2 with/],
    ["a number for True", "brackets", "def matched(s):\n    return 1", "input: ()", /^It gives 1, and should give True\.$/],
    ["the same place twice", "pair-sum", "def pair_sum(a, target):\n    for i in range(len(a)):\n        for j in range(len(a)):\n            if a[i] + a[j] == target:\n                return i, j", "input: 1 5\ntarget: 6", /^Right for this input\. For 4 6, target: 8, it gives \(0, 0\), and should give None\.$/],
    ["nothing at the end of a list", "binary-search", "def binary_search(a, target):\n    lo, hi = 0, len(a) - 1\n    while lo < hi:\n        mid = (lo + hi) // 2\n        if a[mid] == target:\n            return mid\n        if a[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1", "input: 1 2 3\ntarget: 2", /^Right for this input\. For 4, target: 4, it gives -1, and should give 0\.$/],
  ])("tells %s", (_, run, code, rows, say) => {
    const { outcome, told, steps } = tried(run, code, rows);
    expect(outcome.say).toMatch(say);
    expect(outcome.isRight).toBe(false);
    if (outcome.bad) expect(() => readBlock(outcome.bad!)).not.toThrow();
    if (told.end === "error" && told.steps?.length && !/Recursion/.test(told.error!)) expect(steps.at(-1)!.line).toBe(told.line! - 1);
  });

  it.each<[string, Algorithm, string, string]>([
    ["another pair", "pair-sum", "def pair_sum(a, target):\n    for i in range(len(a)):\n        for j in range(i):\n            if a[i] + a[j] == target:\n                return [i, j]", "input: 1 2 3 4\ntarget: 5"],
    ["-1 for no coins", "coins", "def coins(values, amount):\n    def go(left):\n        return min([0] if left == 0 else [1 + go(left - v) for v in values if v <= left], default=1000)\n    n = go(amount)\n    return n if n < 1000 else -1", "input: 4 5\ntarget: 7"],
    ["subsets in another order", "subsets", "def subsets(s):\n    out = ['']\n    for ch in s:\n        out += [ch + each for each in out]\n    return out", "input: abc"],
    ["sorted by Python itself, where it is", "quick", "def quick_sort(a):\n    a.sort()", "input: 3 1 2"],
  ])("takes %s as right", (_, run, code, rows) => expect(tried(run, code, rows).outcome).toMatchObject({ isRight: true }));

  /** What is said at each line that ran. */
  const saidOf = (run: Algorithm, code: string, rows: string) => tried(run, code, rows).steps.map(({ line, say }) => `${line + 1} ${say}`);
  it("tells whether a condition was true by what is done next, with or without an else", () => {
    const said = saidOf("binary-search", "def binary_search(a, target):\n    lo, hi = 0, len(a) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if a[mid] == target:\n            return mid\n        elif a[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1", "input: 1 3 5 7 9\ntarget: 3");
    expect(said.filter((each) => /^[357] /.test(each))).toEqual(["3 That is true.", "5 That is false.", "7 That is false.", "3 That is true.", "5 That is false.", "7 That is true.", "3 That is true.", "5 That is true."]);
  });
  it("tells what the names outside the function stand for, and starts them afresh for each input", () => {
    const { outcome, steps } = tried("fib-memo", "memo = {0: 0, 1: 1}\ndef fib(n):\n    if n not in memo:\n        memo[n] = fib(n - 1) + fib(n - 2)\n    return memo[n]", "input: 3");
    expect(outcome.isRight).toBe(true);
    expect(steps.some(({ say }) => say.includes("memo is now {0: 0, 1: 1, 2: 1}."))).toBe(true);
    expect(steps[0]!.say).toBe("fib(n = 3) is called.");
    expect(tried("subsets", "out = ['']\ndef subsets(s):\n    for ch in s:\n        out.extend([each + ch for each in out])\n    return out", "input: abc").outcome.isRight).toBe(true);
  });
  it("doesn't say that nothing changes when it can't show what did", () => {
    expect(saidOf("fib", "class Held:\n    def __init__(self): self.all = []\ndef fib(n):\n    held = Held()\n    held.all.append(n)\n    return [0, 1, 1, 2, 3, 5][n]", "input: 3")).toEqual(["3 fib(n = 3) is called.", "4 Calls __init__(self = a Held).", "2 __init__ gives back None.", "4 held is now a Held.", "5 Nothing shown here changes.", "6 fib gives back 2."]);
  });
  it("follows generators, and errors through a finally", () => {
    expect(saidOf("fib", "def upto(n, a=0):\n    while a < n:\n        yield a\n        a += 1\ndef fib(n):\n    for i in upto(2):\n        pass\n    return [0, 1, 1, 2, 3, 5][n]", "input: 3").filter((each) => /upto/.test(each))).toEqual([
      "6 Calls upto(n = 2, a = 0).", "3 upto yields 0.", "6 upto goes on.", "3 upto yields 1.", "6 upto goes on.", "2 upto gives back None.",
    ]);
    const { outcome, steps } = tried("fib", "def part(n):\n    try:\n        return n // 0\n    finally:\n        n = 1\ndef fib(n):\n    return part(n)", "input: 3");
    expect(outcome.say).toMatch(/^It stops at line 3 with ZeroDivisionError/);
    expect(steps.map(({ say }) => say)).toEqual(["fib(n = 3) is called.", "Calls part(n = 3).", expect.stringContaining("Nothing shown"), expect.stringMatching(/^This stops with ZeroDivisionError/), "n is now 1."]);
    expect(tried("subsets", "def subsets(s):\n    if not s:\n        yield ''\n        return\n    for each in subsets(s[1:]):\n        yield each\n        yield s[0] + each", "input: ab").outcome.say).toBe("Right: it gives ['', 'a', 'b', 'ab']. It is right for 6 other inputs too.");
  });
  it("tells what a list became that was sorted where it is", () => {
    const { outcome } = tried("bubble", "def bubble_sort(a):\n    for i in range(len(a) - 1):\n        if a[i] > a[i + 1]:\n            a[i], a[i + 1] = a[i + 1], a[i]", "input: 1 3 2");
    expect(outcome.say).toBe("Right for this input. For 2 2 1 2, it leaves [2, 1, 2, 2], and should leave [1, 2, 2, 2].");
  });
  it("lights the place a line looked at, not the one it leads to", () => {
    const { steps } = tried("insertion", "def insertion_sort(a):\n    i = 0\n    i = a[i]\n    return sorted(a)", "input: 2 1 3");
    expect(steps[2]!.drawn[0]).toMatchObject({ marks: ["lit", undefined, undefined], at: { i: 2 } });
  });
  it.each<[string, Algorithm, string, string, RegExp]>([
    ["fib(0)", "fib", "def fib(n):\n    return 1 if n <= 2 else fib(n - 1) + fib(n - 2)", "input: 5", /^Right for this input\. For 0, it gives 1, and should give 0\.$/],
    ["windows that stick out", "window-sum", "def best_window(a, size):\n    return max(sum(a[i:i + size]) for i in range(len(a)))", "size: 2\ninput: 3 4", /and should give/],
  ])("holds code to %s", (_, run, code, rows, say) => {
    const { outcome } = tried(run, code, rows);
    expect(outcome).toMatchObject({ isRight: false, say: expect.stringMatching(say) });
    expect("bad" in outcome).toBe(run !== "fib");
  });
  it("lets slow code that is right come to its end", () => {
    const code = "def coins(values, amount):\n    if amount == 0:\n        return 0\n    best = None\n    for v in values:\n        if v <= amount:\n            n = coins(values, amount - v)\n            if n is not None and (best is None or n + 1 < best):\n                best = n + 1\n    return best";
    expect(tried("coins", code, "input: 1 2 3\ntarget: 13").outcome.isRight).toBe(true);
  });
  it("shows small numbers and halves of characters", () => {
    const { steps } = tried("insertion", "def insertion_sort(a):\n    b = [0.001, 0.0, 2.345]\n    c = [chr(0xd83d)]\n    return sorted(a)", "input: 2 1");
    expect(steps.at(-1)!.drawn.slice(1)).toMatchObject([{ cells: ["0.001", "0.0", "2.35"] }, { cells: ["?"] }]);
  });
  it("doesn't count the input that is shown among the others", () => {
    expect(casesFor("fib", "run: fib\ninput: 3")).toHaveLength(6);
    expect(casesFor("queens", "title: Four\nrun: queens\ninput: 4")).toHaveLength(4);
  });

  it("shows how it began when there is too much to show, and what it printed", () => {
    const { told, steps } = tried("bubble", "def bubble_sort(a):\n    print('at the start', a)\n    seen = []\n    for i in range(3000):\n        seen.append(i % 7)\n    return sorted(a)", "input: 3 1 2");
    expect(told).toMatchObject({ right: true, isCut: true, printed: "at the start [3, 1, 2]\n" });
    expect(steps.length).toBeGreaterThan(50);
    expect(steps.length).toBeLessThanOrEqual(400);
    // A list too long to draw is told in words.
    expect(steps.at(-1)!.names.find(({ name }) => name === "seen")!.value).toMatch(/^list of \d+$|^\[/);
    expect(JSON.stringify(told).length).toBeLessThan(58_000);
  });

  it("draws tables, letters, and what doesn't fit in words", () => {
    const { steps, slots } = tried("lcs", known("lcs"), "input: ABCB BDCA");
    expect(slots.map(({ name, as }) => [name, as])).toEqual([["s", "row"], ["t", "row"], ["table", "grid"]]);
    expect(steps.some(({ say }) => /^table\[\d\] is now [\d ]+\.$/.test(say))).toBe(true);
    const odd = tried("fib", "class Odd:\n    def __repr__(self): raise ValueError\ndef fib(n):\n    odd, memo, big, deep = Odd(), {1: 2}, 10 ** 5000, [[[1]]]\n    memo = {}\n    return [0, 1, 1, 2, 3, 5][n]", "input: 3");
    const { names } = odd.steps.find(({ names }) => names.length > 3)!;
    expect(Object.fromEntries(names.map(({ name, value }) => [name, value]))).toEqual({ n: "3", odd: "a Odd", memo: "{1: 2}", big: "a int", deep: "[[[1]]]" });
  });

  const LIST = "def put(head, key):\n    return Node(key, head)\ndef get(head, key):\n    while head and head.key != key:\n        head = head.next\n    return head is not None\n";
  const TREE = "def put(root, key):\n    if root is None:\n        return Node(key)\n    if key < root.key:\n        root.left = put(root.left, key)\n    elif key > root.key:\n        root.right = put(root.right, key)\n    return root\n";
  const TABLE = "def put(table, key):\n    if not get(table, key):\n        for i in range(len(table)):\n            at = (key + i) % len(table)\n            if table[at] is None:\n                table[at] = key\n                return\ndef get(table, key):\n    for i in range(len(table)):\n        at = (key + i) % len(table)\n        if table[at] is None:\n            return False\n        if table[at] == key:\n            return True\n    return False\n";
  it.each<[string, Algorithm, string, string, RegExp]>([
    ["a list whose first node can't be taken out", "linked-list", `${LIST}def delete(head, key):\n    node = head\n    while node.next:\n        if node.next.key == key:\n            node.next = node.next.next\n            break\n        node = node.next\n    return head`, "input: 1 2 delete 1", /^Right for this input\. For .*, at delete .*, it (leaves|stops at line)/],
    ["a list that goes round", "linked-list", `${LIST}def delete(head, key):\n    head.next = head\n    return head`, "input: 1 2 delete 1", /^At delete 1, it leaves links that go round in a circle, and should leave 2\.$/],
    ["a put that gives nothing back", "bst", "def put(root, key):\n    Node(key)\ndef get(root, key): pass\ndef delete(root, key): pass", "input: 5", /^At put 5, it gives None, and should give the node at the top\. Is a return missing\?$/],
    ["a tree out of order", "bst", "def put(root, key):\n    new = Node(key)\n    new.left = root\n    return new\ndef get(root, key): pass\ndef delete(root, key): pass", "input: 5 2", /^At put 2, it leaves 5 2, and should leave 2 5\.$/],
    ["a tree out of balance", "avl", TREE, "input: 1 2 3", /^At put 3, it leaves 0 levels on the left of 1 and 2 on its right, and should leave sides that differ by 1 at most\.$/],
    ["a deleted key that hides another", "hash-probing", `${TABLE}def delete(table, key):\n    for i in range(len(table)):\n        if table[i] == key:\n            table[i] = None`, "size: 5\ninput: 1 2", /^Right for this input\. For size: 3, 1 4 7 delete 1 get 4 get 7, at get 4, it gives False, and should give True\.$/],
    ["a chain that isn't searched", "hash-chaining", "def put(table, key):\n    table[key % len(table)] = [key]\ndef get(table, key):\n    return key in table[key % len(table)]\ndef delete(table, key):\n    table[key % len(table)] = []", "size: 2\ninput: 1 3", /^At put 3, it leaves table\[1\] as \[3\], and should leave 1 in it\.$/],
    ["a queue that runs over", "queue", "def put(q, x):\n    q.slots[(q.head + q.count) % len(q.slots)] = x\n    q.count += 1\ndef pop(q):\n    if not q.count: return None\n    x = q.slots[q.head]\n    q.head = (q.head + 1) % len(q.slots)\n    q.count -= 1\n    return x", "size: 2\ninput: 1 2 3", /^At a pop after that, it gives 3, and should give 1\.$/],
    ["a stack for a heap", "heap", "def put(heap, x):\n    heap.append(x)\ndef pop(heap):\n    return heap.pop()", "input: 1 2 pop", /^At pop, it gives 2, and should give 1\.$/],
    ["a list that isn't turned", "reverse-list", "def reverse(head):\n    return head", "input: 1 2", /^It gives \[1, 2\], and should give \[2, 1\]\.$/],
    ["depth first for breadth first", "bfs", "def bfs(graph, start):\n    out, left = [], [start]\n    while left:\n        node = left.pop()\n        if node not in out:\n            out.append(node)\n            left += graph[node]\n    return out", "input: A-B A-C C-D", /^It gives \['A', 'C', 'D', 'B'\], and one right answer is \['A', 'B', 'C', 'D'\]\.$/],
    ["breadth first for depth first", "dfs", "def dfs(graph, start):\n    out = [start]\n    for node in out:\n        out += [near for near in graph[node] if near not in out]\n    return out", "input: A-B A-C B-D", /^It gives \['A', 'B', 'C', 'D'\], and one right answer is \['A', 'B', 'D', 'C'\]\.$/],
    ["edges counted for weights", "dijkstra", "def dijkstra(graph, start):\n    far, left = {start: 0}, [start]\n    for node in left:\n        for near, weight in graph[node]:\n            if near not in far:\n                far[near] = far[node] + weight\n                left.append(near)\n    return far", "input: A-B:1 B-C:1", /^Right for this input\. For /],
    ["a circle below 0", "bellman-ford", "def bellman_ford(nodes, edges, start):\n    far = {start: 0}\n    for _ in nodes:\n        for a, b, weight in edges:\n            if a in far and far[a] + weight < far.get(b, 10 ** 9):\n                far[b] = far[a] + weight\n    return far", "input: A>B:1", /^Right for this input\. For A>B:1 B>C:-3 C>A:1, it gives .*, and should give None\.$/],
    ["a link to a key", "bst", "def put(root, key):\n    if root is None: return Node(key)\n    root.right = key\n    return root\ndef get(root, key): pass\ndef delete(root, key): pass", "input: 3 5", /^At put 5, it leaves a link from 3 to 5, and should leave only links to nodes or to None\.$/],
    ["a link to a key while turning a list", "reverse-list", "def reverse(head):\n    before = None\n    while head:\n        after = head.next\n        head.next = before and before.key\n        before, head = head, after\n    return before", "input: 1 2", /^It leaves a link from 2 to 1, and should leave only links/],
    ["keys for a node", "reverse-list", "def reverse(head):\n    out = []\n    while head:\n        out.insert(0, head.key)\n        head = head.next\n    return out", "input: 1 2", /^It gives \[2, 1\], and should give the node that is first then\.$/],
    ["a heap that is only a list", "heap", "def put(heap, x):\n    heap.append(x)\ndef pop(heap):\n    x = min(heap)\n    heap.remove(x)\n    return x", "input: 2 1", /^At put 1, it leaves 2 at heap\[0\], and should leave 1\.$/],
    ["one chain for all", "hash-chaining", "def put(table, key):\n    if key not in table[0]: table[0].append(key)\ndef get(table, key):\n    return key in table[0]\ndef delete(table, key):\n    if key in table[0]: table[0].remove(key)", "size: 2\ninput: 1", /^At put 1, it leaves table\[1\] as \[\], and should leave 1 in it\.$/],
    ["the first free place without a hash", "hash-probing", "def put(table, key):\n    if key not in table and None in table: table[table.index(None)] = key\ndef get(table, key):\n    return key in table\ndef delete(table, key):\n    if key in table: table[table.index(key)] = None", "size: 3\ninput: 1", /^At put 1, it leaves 1 in table\[0\], and should leave it in the first place that is free from table\[1\] on\.$/],
    ["a table that grows", "hash-probing", "def put(table, key):\n    table.append(key)\ndef get(table, key):\n    return key in table\ndef delete(table, key): pass", "size: 3\ninput: 1", /^At put 1, it leaves 4 places, and should leave 3\.$/],
    ["a node that can't be reached", "dijkstra", "def dijkstra(graph, start):\n    return {}", "input: A>B:1 C>B:2\nstart: A", /should give \{'A': 0, 'B': 1\}\.$/],
    ["a word for a list", "bfs", "def bfs(graph, start):\n    out = start\n    for node in graph[start]: out += node\n    return out", "input: A-B", /^It gives 'AB', and one right answer is \['A', 'B'\]\.$/],
    ["a function that is gone", "queue", "def put(q, x): pass", "size: 2\ninput: 1", /^There is no function pop\. /],
  ])("tells %s", (_, run, code, rows, say) => {
    const { outcome } = tried(run, code, rows);
    expect(outcome.say).toMatch(say);
    expect(outcome.isRight).toBe(false);
  });
  it.each<[string, Algorithm, string, string]>([
    ["heapq", "heap", "from heapq import heappush, heappop\ndef put(heap, x):\n    heappush(heap, x)\ndef pop(heap):\n    return heappop(heap)", "input: 3 1 pop"],
    ["a class of their own", "linked-list", `class Node:\n    def __init__(self, key, next=None):\n        self.key = key\n        self.next = next\n${LIST}def delete(head, key):\n    if head is None:\n        return None\n    if head.key == key:\n        return head.next\n    head.next = delete(head.next, key)\n    return head`, "input: 1 2 delete 1"],
    ["another order of near ones", "bfs", "def bfs(graph, start):\n    out = [start]\n    for node in out:\n        out += [near for near in graph[node][::-1] if near not in out]\n    return out", "input: A-B A-C C-D"],
    ["those that can't be reached told as endless", "dijkstra", "def dijkstra(graph, start):\n    far = {node: float('inf') for node in graph}\n    far[start] = 0\n    for _ in graph:\n        for a in graph:\n            for b, weight in graph[a]:\n                far[b] = min(far[b], far[a] + weight)\n    return far", "input: A>B:1 C>B:2\nstart: A"],
  ])("takes %s as right", (_, run, code, rows) => expect(tried(run, code, rows).outcome).toMatchObject({ isRight: true }));

  it("draws nodes as they are linked, with the names that lead to them", () => {
    const { steps } = tried("linked-list", `${LIST}def delete(head, key):\n    before, node = head, head.next\n    before.next = node.next\n    return head`, "input: 1 2 3 delete 2");
    const { net, say } = steps.findLast(({ say }) => say.includes(".next is"))!;
    expect(say).toBe("3.next is now 1.");
    // What was cut out stays where it stood.
    expect(net).toMatchObject({ as: "chain", at: { head: expect.any(Number), before: expect.any(Number), node: expect.any(Number) } });
    expect(net!.nodes.map(({ value, mark }) => [value, mark])).toEqual([[3, "lit"], [2, "lit"], [1, undefined]]);
    expect(steps.map(({ doing }) => doing)).toEqual([...steps.map(({ doing }) => doing)].sort());
    expect(steps.at(-1)!.doing).toBe(3);
    const turned = tried("reverse-list", known("reverse-list"), "input: 1 2 3").steps;
    for (const { net } of turned) expect(net!.nodes.map(({ value }) => value)).toEqual([1, 2, 3]);
    expect(turned.at(-1)!.net!.links.map(({ from, to }) => [from, to])).toEqual([[0, null], [1, 0], [2, 1]]);
  });
  it("draws trees, also those in pieces or in a circle", () => {
    const { steps } = tried("bst", `${TREE}def get(root, key):\n    x = Node(9)\n    x.left = x\n    return True\ndef delete(root, key): pass`, "input: 5 2 7 get 5");
    expect(ownInWords(steps.at(-1)!)).toContain("tree: 5 (2, 7) and 9 [x] (9 again, -).");
    for (const run of ["bst", "avl"] as const) for (const { net } of tried(run, known(run)).steps) {
      expect(new Set(net!.nodes.map(({ x }) => x)).size).toBe(net!.nodes.length);
      // While links are being changed a node may have two above it.
      for (const { from, to } of net!.links) if (net!.links.filter((each) => each.to === to).length === 1) expect(net!.nodes.find(({ id }) => id === to)!.y).toBe(net!.nodes.find(({ id }) => id === from)!.y + 1);
    }
  });
  const OWN_NODE = (more: string) => `class Node:\n    def __init__(self, key):\n        self.key, self.left, self.right = key, None, None\n${more}`;
  const UNUSED = "def get(root, key): return True\ndef delete(root, key): return root";
  it("takes nodes with a height of any kind", () => {
    const method = tried("bst", `${OWN_NODE("    def height(self): return 1\n")}${TREE}${UNUSED}`, "input: 5 3").told;
    expect(method).toMatchObject({ end: "done", right: true });
    for (const [height, note] of [["float('-inf')", "-inf"], ["1.5", "1.5"], ["Node", undefined]]) {
      const { steps } = tried("avl", `def put(root, key):\n    n = Node(key)\n    n.height = ${height}\n    return n`, "input: 5");
      expect(steps.at(-1)!.net!.nodes[0]!.note).toBe(note);
    }
  });
  it("shows a link to what isn't a node, and a node with None", () => {
    const { steps } = tried("bst", `def put(root, key):\n    if root is None: return Node(key)\n    root.left = key\n    return root\n${UNUSED}`, "input: 5 3");
    expect(steps.at(-2)!.say).toBe("5.left is now 3, which isn't a node.");
    expect(steps.at(-1)!.net!.nodes).toMatchObject([{ value: 3, mark: "dim" }, { value: 5 }].map(({ value, ...more }) => ({ value: value === 3 ? "3" : value, ...more })));
    const said = tried("linked-list", `${LIST}def delete(head, key):\n    dummy = Node(None, head)\n    dummy.next = head.next\n    return dummy.next`, "input: 1 2 delete 2").steps.map(({ say }) => say);
    expect(said).toContain("dummy is now a node with None. There is a new node, with None.");
    expect(said).toContain("The next of the node with None is now 1.");
  });
  it("draws each child on its side, also while a tree is turned", () => {
    for (const run of ["avl", "bst"] as const) for (let i = 0; i < 4; i++) for (const { net } of tried(run, known(run)).steps) {
      const at = new Map(net!.nodes.map((node) => [node.id, node.x]));
      for (const { from, to, side } of net!.links) expect(at.get(to!)! < at.get(from)!, `${run} ${side}`).toBe(side === "left");
    }
  });
  it("draws a heap as it is, whatever it is called", () => {
    const { steps } = tried("heap", "def up(h, i):\n    while i and h[i] < h[(i - 1) // 2]:\n        h[i], h[(i - 1) // 2] = h[(i - 1) // 2], h[i]\n        i = (i - 1) // 2\ndef put(heap, x):\n    heap.append(x)\n    up(heap, len(heap) - 1)\ndef pop(heap): pass", "input: 5 2");
    expect(steps.find(({ say }) => /^h\[0\] is now 2/.test(say))!.net!.nodes).toMatchObject([{ value: 2, mark: "lit" }, { value: 5, mark: "lit" }]);
  });
  it("draws as seen only what the code has seen", () => {
    const code = (start: string, set: string) => `def bfs(graph, start):\n    visited = ${start}\n    out = [start]\n    ${set}\n    return out`;
    const seen = (start: string, set: string) => tried("bfs", code(start, set), "input: A-B C-D E-F").steps.at(-1)!.net!.nodes.filter(({ mark }) => mark === "done").map(({ value }) => value);
    expect(seen("{node: False for node in graph}", "visited['A'] = True")).toEqual(["A"]);
    expect(seen("[False] * 6", "visited[0] = True")).toEqual(["A"]);
  });
  it("draws a graph with what the code has seen of it, and its distances", () => {
    const { steps, slots } = tried("dijkstra", known("dijkstra"), "input: A>B:4 A>C:1 C>B:2");
    expect(slots.map(({ name }) => name)).not.toContain("graph");
    expect(steps.at(-1)!.net).toMatchObject({ as: "graph", name: "graph, dist beside", nodes: [{ value: "A", note: "0" }, { value: "B", note: "3" }, { value: "C", note: "1" }] });
    const found = tried("bfs", known("bfs"), "input: A-B B-C").steps;
    expect(found.some(({ net }) => net!.nodes.some(({ mark }) => mark === "done"))).toBe(true);
    expect(found.some(({ net }) => net!.links.some(({ mark }) => mark === "lit"))).toBe(true);
  });
  it("shows a queue's head under its slots, and a heap as its tree", () => {
    const { steps, slots } = tried("queue", known("queue"), "size: 2\ninput: 1 pop");
    expect(slots.map(({ name }) => name)).toEqual(["q.slots"]);
    expect(steps[0]!.say).toBe("put(q, x = 1) is called.");
    expect(steps.at(-1)!.drawn[0]).toMatchObject({ at: { "q.head": 1 } });
    const heap = tried("heap", known("heap"), "input: 5 2").steps;
    expect(heap.find(({ say }) => /^heap\[0\]/.test(say))!.net!.nodes).toMatchObject([{ value: 2, mark: "lit" }, { value: 5, mark: "lit" }]);
  });
  it("shows what there is before it runs", () => {
    for (const run of can) {
      const { steps } = inputRun(readBlock(blockOf(run)));
      expect(steps).toHaveLength(1);
      // Tables and queues are empty then, and only what will be done is told.
      if (!/^hash|^queue/.test(run)) expect(ownInWords(steps[0]!), run).not.toBe("");
    }
  });

  it("is kept by algorithm, the latest last, while there is room", () => {
    const codes = withCode(withCode([], "fib", "a"), "insertion", "b");
    expect(withCode(codes, "fib", "c")).toEqual([["insertion", "b"], ["fib", "c"]]);
    expect(withCode(codes, "fib", stubOf("fib"))).toEqual([["insertion", "b"]]);
    expect(codesIn(JSON.parse(JSON.stringify(codes)))).toEqual(codes);
    expect(codesIn([["fib", 1], ["toString", "x"], ["nope", "x"], "fib", ["fib", "x".repeat(MOST_CODE + 1)]])).toEqual([]);
    expect(codesIn("x")).toEqual([]);
    const many = can.reduce<Codes>((all, run) => withCode(all, run, "x".repeat(MOST_CODE)), []);
    expect(many.map(([run]) => run)).toEqual(can.slice(-4));
  });

  it("asks for less Python than the app runs, however much is typed", () => {
    for (const run of can) for (const each of ["\n", '"']) expect(pythonFor(run, each.repeat(MOST_CODE), casesFor(run, blockOf(run))).length, run).toBeLessThan(30_000);
  });
});
