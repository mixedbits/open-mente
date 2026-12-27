import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { answer } from "./answer.ts";
import { NAMES } from "./block.ts";
import type { Algorithm } from "./code.ts";
import { beforeOf, CHARTED, chart, countOf, growthBlock, growthTrace, growthWords, ORDERS, readGrowth, sizesOf, type Order } from "./growth.ts";

const { manifest } = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const charted = Object.keys(CHARTED) as Algorithm[];
const last = (run: Algorithm) => CHARTED[run]!.sizes.at(-1)!;

/** The counts worked out again, with plain code of its own. */
const least = (n: number, order: Order) => CHARTED.insertion!.input(n, order) as { a: number[] };
const plain: Partial<Record<Algorithm, (n: number, order: Order) => number>> = {
  insertion(n, order) {
    const { a } = least(n, order);
    // One for each larger value before it, and one more where the search stops at one that isn't.
    return a.reduce((sum, x, i) => { const larger = a.slice(0, i).filter((y) => y > x).length; return sum + larger + (larger < i ? 1 : 0); }, 0);
  },
  selection: (n) => (n * (n - 1)) / 2,
  merge(n, order) {
    let count = 0;
    const sort = (a: number[]): number[] => {
      if (a.length < 2) return a;
      const [l, r] = [sort(a.slice(0, a.length >> 1)), sort(a.slice(a.length >> 1))];
      const out: number[] = [];
      while (l.length && r.length) { count++; out.push((l[0]! <= r[0]! ? l : r).shift()!); }
      return [...out, ...l, ...r];
    };
    sort(least(n, order).a);
    return count;
  },
  bst(n, order) {
    type Node = { key: number; l?: Node; r?: Node };
    const [first, ...others] = least(n, order).a;
    const root: Node = { key: first! };
    let count = 0;
    for (const key of others) {
      let at = root;
      for (;;) {
        count++;
        const side = key < at.key ? "l" : "r";
        if (!at[side]) { at[side] = { key }; break; }
        at = at[side];
      }
    }
    return count;
  },
  "binary-search": (n) => Math.floor(Math.log2(n)) + 1,
  "pair-sum": (n) => n - 1,
  lis: (n) => (n * (n - 1)) / 2,
  rods: (n) => (n * (n + 1)) / 2,
  lcs: (n) => n * n,
  fib(n) { return n < 2 ? 1 : 1 + this.fib!(n - 1, "random") + this.fib!(n - 2, "random"); },
  "fib-memo": (n) => 2 * n - 1,
  subsets: (n) => 2 ** (n + 1) - 2,
  permutations: (n) => { let all = 0; for (let k = 1, of = 1; k <= n; k++) all += of *= n - k + 1; return all; },
};

describe("how work grows", () => {
  it("the counts are those of plain code", () => {
    for (const [run, count] of Object.entries(plain) as [Algorithm, (n: number, order: Order) => number][])
      for (const order of CHARTED[run]!.hasOrders ? ORDERS : (["random"] as const)) for (const n of CHARTED[run]!.sizes) expect(countOf(run, n, order), `${run}, ${n} ${order}`).toBe(count.call(plain, n, order));
  }, 30_000);

  it("each keeps to what is said of it", () => {
    const at = (run: Algorithm, order: Order) => countOf(run, 64, order);
    expect(at("quick", "sorted")).toBe(2016);
    expect(at("bst", "sorted")).toBe(2016);
    for (const run of ["merge", "heap", "avl"] as const) for (const order of ORDERS) expect(at(run, order)).toBeLessThan(2 * 64 * 6);
    expect(at("quick", "random")).toBeLessThan(64 * 6 * 1.4);
    expect(at("insertion", "sorted")).toBe(63);
    expect(at("bubble", "sorted")).toBe(63);
  });

  it("the size it is held to can be counted, for every one", () => {
    for (const run of charted) {
      const growth = readGrowth(`runs: ${run}`);
      for (const n of sizesOf(growth).filter((n) => n > 1)) expect(Number.isInteger(beforeOf(growth, n)) && countOf(run, beforeOf(growth, n), "random") > 0, `${run} ${n}`).toBe(true);
    }
  });

  it("every algorithm's own chart is read, and the help names each", () => {
    for (const run of charted) {
      expect(readGrowth(growthBlock(run)!).runs[0]).toBe(run);
      expect(manifest.kinds[1].help).toContain(run);
    }
    for (const run of Object.keys(NAMES) as Algorithm[]) if (!CHARTED[run]) expect(growthBlock(run)).toBeNull();
    expect(manifest.kinds[1].help.length).toBeLessThanOrEqual(800);
    expect(manifest.about.length).toBeLessThanOrEqual(240);
  });

  it("names are read as those of a run are, and nearly so", () => {
    for (const runs of ["insertion merge", "insertion sort, merge sort", "[insertion, mergesort]", "Insertion-Sort Merge_Sort"]) expect(readGrowth(`runs: ${runs}`).runs, runs).toEqual(["insertion", "merge"]);
    expect(readGrowth("runs: heapsort quicksort\norder: reverse")).toEqual({ runs: ["heap", "quick"], order: "reversed" });
    expect(readGrowth("runs: fibonacci").runs).toEqual(["fib"]);
  });

  it.each([
    ["runs:", /1 to 4 algorithms, not 0/],
    ["runs: insertion merge quick heap bubble", /not 5/],
    ["runs: merge merge", /there once/],
    ["runs: treap", /can't have "treap"/],
    ["runs: constructor", /can't have/],
    ["runs: insertion bst", /don't count the same/],
    ["runs: fib\norder: sorted", /no order to choose/],
    ["runs: merge\norder: up", /order can only be/],
    ["runs: merge\ninput: 1 2", /isn't one of runs or order/],
  ])("%s is sent back with the reason", (rows, why) => {
    expect(() => readGrowth(rows)).toThrow(why);
    const checked = answer({ id: 1, method: "check", place: "tutor", text: `\`\`\`interactive\nkind: algorithms.growth\n${rows}\n\`\`\`` } as PluginRequest) as { ok: boolean; notes: string[] };
    expect(checked.notes[0]).toMatch(why);
    expect(checked.notes[0]).toMatch(/^algorithms\.growth: /);
  });

  it("a chart is drawn within its room, at any width, size and order", () => {
    for (const run of charted) for (const width of [240, 300, 760]) {
      const growth = readGrowth(growthBlock(run)!);
      for (const order of ORDERS) for (const n of [sizesOf(growth)[1]!, last(run)]) {
        const svg = chart(growth, order, n, width, false);
        expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        for (const [, x, y] of svg.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
          expect(+x!).toBeLessThanOrEqual(width);
          expect(+y!, `${run} at ${width}`).toBeGreaterThanOrEqual(21.9);
          expect(+y!).toBeLessThanOrEqual(240);
        }
      }
    }
  });

  it("the tool, the picture and the words have the counts", () => {
    expect(growthTrace("runs: insertion merge")).toMatch(/at n = 8, 16, 32, 64\.\ninsertion, in random order: /);
    expect(answer({ id: 1, method: "tool", name: "trace", args: { block: "kind: algorithms.growth\nruns: quick" } })).toContain("quick, already sorted: 28, 120, 496, 2016");
    for (const run of charted) expect(JSON.stringify(growthTrace(growthBlock(run)!)).length).toBeLessThan(2400);
    expect(JSON.stringify(growthTrace("runs: insertion selection quick heap")).length).toBeLessThan(2400);
    const { svg, words } = answer({ id: 1, method: "still", kind: "growth", description: { block: "runs: selection" } }) as { svg: string; words: string };
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    // The picture kept may stand in a question.
    expect(words).toBe("Comparisons made to sort n numbers, for Selection: a chart of how it grows with n.");
    expect(svg).not.toMatch(/>[\d,]+</);
    expect(growthWords(readGrowth("runs: selection"), "random", 64)).toContain("At n = 64: Selection 2,016 (×4.1 from n = 32)");
  });
});
