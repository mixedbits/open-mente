import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { NAMES, readBlock } from "./block.ts";
import { codeOf, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import { canWrite, casesFor, codesIn, MOST_CODE, nameIn, outcomeOf, ownInWords, ownRun, pythonFor, stubOf, withCode, type Codes, type Told } from "./own.ts";

const can = (Object.keys(NAMES) as Algorithm[]).filter(canWrite);
/** As the app runs it: what the code leaves in `result`, as JSON. */
const RUN = "import json, sys\nout = []\nfor code in json.load(sys.stdin):\n    ns = {}\n    exec(code, ns)\n    out.append(ns['result'])\nprint(json.dumps(out, allow_nan=False))";
function python(all: string[]): Told[] {
  const { stdout, stderr } = spawnSync("python3", ["-I", "-c", RUN], { input: JSON.stringify(all), encoding: "utf8", maxBuffer: 1e8 });
  expect(stderr).toBe("");
  return JSON.parse(stdout) as Told[];
}
const blockOf = (run: Algorithm, rows?: string) => (rows ? `run: ${run}\n${rows}` : freshBlock(run));
function tried(run: Algorithm, code: string, rows?: string) {
  const cases = casesFor(run, blockOf(run, rows));
  const [told] = python([pythonFor(run, code, cases)]);
  return { told: told!, outcome: outcomeOf(run, told!, cases), ...ownRun(run, code, told!) };
}
/** The Python the plugin shows, as the learner could have written it. */
const known = (run: Algorithm) => {
  const code = codeOf(run === "fib-memo" ? "fib" : run).join("\n");
  if (run === "merge") return code.replaceAll("merge_sort(", "part(").concat("\n\ndef merge_sort(a):\n    part(a, 0, len(a))\n    return a");
  if (run === "quick") return code.replaceAll("quick_sort(", "part(").concat("\n\ndef quick_sort(a):\n    part(a, 0, len(a) - 1)");
  return code;
};

describe("the learner's own code", () => {
  it("is right when it is the code that is shown, for every algorithm it can be written for", () => {
    expect(can).toHaveLength(22);
    const cases = can.map((run) => casesFor(run, blockOf(run)));
    python(can.map((run, i) => pythonFor(run, known(run), cases[i]!))).forEach((told, i) => {
      const run = can[i]!;
      expect(outcomeOf(run, told, cases[i]!), run).toMatchObject({ isRight: true });
      const { steps, slots } = ownRun(run, known(run), told);
      expect(steps.length, run).toBeGreaterThan(3);
      expect(steps[0]!.say).toMatch(new RegExp(`^${nameIn(run)}\\(.*\\) is called\\.$`));
      if (!told.isCut) expect(steps.at(-1)!.say, run).toMatch(new RegExp(`${nameIn(run)} gives back `));
      expect(JSON.stringify(told).length, run).toBeLessThan(58_000);
      for (const { drawn } of steps) expect(drawn).toHaveLength(slots.length);
      for (const step of steps) expect(step.line).toBeLessThan(known(run).split("\n").length);
    });
  });

  const SORTED: Partial<Record<Algorithm, string>> = Object.fromEntries(["insertion", "selection", "bubble", "merge", "quick", "counting", "radix"].map((run) => [run, "input: 2 1"]));
  it("is wrong as it starts out, with a hint that nothing is given back", () => {
    const cases = can.map((run) => casesFor(run, run === "pair-sum" ? "run: pair-sum\ninput: 1 2\ntarget: 3" : run === "queens" ? "run: queens\ninput: 4" : run === "coins" ? "run: coins\ninput: 1\ntarget: 2" : blockOf(run, SORTED[run])));
    python(can.map((run, i) => pythonFor(run, `${stubOf(run)}pass`, cases[i]!))).forEach((told, i) => expect(outcomeOf(can[i]!, told, cases[i]!), can[i]!).toMatchObject({ isRight: false, say: expect.stringMatching(/gives None.*Is a return missing\?/) }));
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
    ["no end", "binary-search", "def binary_search(a, target):\n    while True:\n        lo = 0", "input: 1 2\ntarget: 2", /^It goes on for 20,000 lines, so it probably never ends\.$/],
    ["calls without an end", "fib", "def fib(n):\n    return fib(n - 1) + fib(n - 2)", "input: 3", /^It calls itself more than 200 times deep, so it probably never ends\.$/],
    ["what isn't Python", "fib", "def fib(n):\n    return n +", "input: 3", /^Python can't read this: line 2\. SyntaxError: invalid syntax$/],
    ["another name", "fib", "def f(n):\n    return n", "input: 3", /^There is no function fib\./],
    ["an error before it is called", "fib", "import nothing_there\ndef fib(n):\n    return n", "input: 3", /^It stops at line 1 with ModuleNotFoundError/],
    ["no end before it is called", "fib", "while True:\n    pass", "input: 3", /^It goes on for 20,000 lines/],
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
    expect(steps.some(({ say }) => say === "table changes.")).toBe(true);
    const odd = tried("fib", "class Odd:\n    def __repr__(self): raise ValueError\ndef fib(n):\n    odd, memo, big, deep = Odd(), {1: 2}, 10 ** 5000, [[[1]]]\n    memo = {}\n    return [0, 1, 1, 2, 3, 5][n]", "input: 3");
    const { names } = odd.steps.find(({ names }) => names.length > 3)!;
    expect(Object.fromEntries(names.map(({ name, value }) => [name, value]))).toEqual({ n: "3", odd: "a Odd", memo: "{1: 2}", big: "a int", deep: "[[[1]]]" });
  });

  it("is kept by algorithm, the latest last, while there is room", () => {
    const codes = withCode(withCode([], "fib", "a"), "insertion", "b");
    expect(withCode(codes, "fib", "c")).toEqual([["insertion", "b"], ["fib", "c"]]);
    expect(withCode(codes, "fib", stubOf("fib"))).toEqual([["insertion", "b"]]);
    expect(codesIn(JSON.parse(JSON.stringify(codes)))).toEqual(codes);
    expect(codesIn([["fib", 1], ["toString", "x"], ["bfs", "x"], "fib", ["fib", "x".repeat(MOST_CODE + 1)]])).toEqual([]);
    expect(codesIn("x")).toEqual([]);
    const many = can.reduce<Codes>((all, run) => withCode(all, run, "x".repeat(MOST_CODE)), []);
    expect(many.map(([run]) => run)).toEqual(can.slice(-3));
  });

  it("asks for less Python than the app runs, however much is typed", () => {
    for (const run of can) expect(pythonFor(run, "\n".repeat(MOST_CODE), casesFor(run, blockOf(run))).length, run).toBeLessThan(30_000);
  });
});
