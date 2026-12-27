import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { answer, trace } from "./answer.ts";
import { NAMES, readBlock } from "./block.ts";
import { picture, stateOf } from "./picture.ts";
import { runOf } from "./runs.ts";

const { manifest } = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const figures = readFileSync(new URL("../scripts/figures.txt", import.meta.url), "utf8").trim().split(/\n\n+/).filter((figure) => figure.startsWith("kind: algorithms.run"));
const check = (text: string) => answer({ id: 1, method: "check", place: "tutor", text } as PluginRequest);
const fenced = (rows: string) => `Look.\n\n\`\`\`interactive\nkind: algorithms.run\n${rows}\n\`\`\`\n`;

describe("a figure's rows", () => {
  it("are read as the help says, and nearly so", () => {
    expect(readBlock("kind: algorithms.run\ntitle: x\nrun: Quick Sort\ninput: [5, 2, 9]")).toEqual({ run: "quick", a: [5, 2, 9] });
    expect(readBlock("run: hash-probing\nsize: 7\ninput: 10 24 get 24, delete 10").run).toBe("hash-probing");
    for (const name of Object.keys(NAMES)) expect(manifest.kinds[0].help).toContain(name);
  });

  it.each([
    ["run: treap\ninput: 1 2", /There is no run "treap"/],
    ["run: heap sort\ninput: 3 1 2", /There is no run "heap-sort"/],
    ["run: heap\ninput: 1 pop pop 2", /pop when the heap is empty/],
    ["run: avl\ninput: 1 delete 1", /can only put: not "delete"/],
    ["run: linked-list\ninput: 1 2 3 4 5 6 7", /At most 6 keys/],
    ["run: bfs\ninput: A-B B-A", /two edges from B to A/],
    ["run: bfs\ninput: A-B A>B", /two edges from A to B/],
    ["run: dijkstra\ninput: A-B:-1", /from 0 to 99, not "-1"/],
    ["run: bfs\ninput: A-B\nstart: C", /start is C/],
    ["run: dfs\ninput: A-A", /to itself/],
    ["run: bfs\ninput: AB, C--D", /isn't an edge/],
    ["run: dijkstra\ninput: A-B 4 B-C 2", /"4" isn't an edge/],
    ["run: bfs\ninput: A-B B-C C-D D-E E-F F-G G-H H-I", /not 8 between 9/],
    ["run: bellman-ford\ninput: A-B B-C C-D D-E E-F F-G G-H", /not 14/],
    ["run: coins\ninput: 1 5", /target: is missing/],
    ["run: coins\ninput: 1 5 5\ntarget: 9", /once/],
    ["run: coins\ninput: 1 5\ntarget: 100", /from 1 to 15/],
    ["run: lcs\ninput: ABC", /two words/],
    ["run: lcs\ninput: ABCDEFGH AB", /1 to 7 letters/],
    ["run: brackets\ninput: (a)", /1 to 14 brackets/],
    ["run: constructor\ninput: 1 2", /There is no run/],
    ["run: quick", /input: is missing/],
    ["run: quick\ninput: 1 two", /not "two"/],
    ["run: quick\ninput: 1 2 3 4 5 6 7 8 9 10 11 12 13", /1 to 12 numbers, not 13/],
    ["run: binary-search\ninput: 3 1 2\ntarget: 2", /sorted/],
    ["run: counting\ninput: 3 10", /from 0 to 9/],
    ["run: window-sum\ninput: 1 2\nsize: 3", /from 1 to 2/],
    ["run: hash-chaining\nsize: 5\ninput: 3 get", /"get" needs a number/],
    ["run: longest-unique\ninput: <b>", /letters or digits/],
    ["run: quick\ninput: 1\nsteps: 1, 2", /isn't one of/],
  ])("%s is sent back with the reason", (rows, why) => {
    expect(() => readBlock(rows)).toThrow(why);
    const { ok, notes } = check(fenced(rows)) as { ok: boolean; notes: string[] };
    expect(ok).toBe(false);
    expect(notes[0]).toMatch(why);
  });

  it("says nothing of a right figure, another plugin's, or a text with none", () => {
    for (const figure of figures) expect(check(fenced(figure.replace(/^kind.*\n/, "")))).toEqual({ ok: true });
    expect(check("```interactive\nkind: chess.board\nrun: x\n```")).toEqual({ ok: true });
    expect(check("run: heap")).toEqual({ ok: true });
  });
});

describe("what a model and a page are given", () => {
  it("a picture kept says nothing of how the run ends", () => {
    const { svg, words } = answer({ id: 1, method: "still", kind: "run", description: { block: "run: quick\ninput: 5 2 9 1 7" } }) as { svg: string; words: string };
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(words).toContain("a: 5 2 9 1 7.");
    expect(words).not.toContain("1 2 5 7 9");
    for (const figure of figures) {
      const { steps } = runOf(readBlock(figure));
      expect(Object.values(steps[0]!.counts).every((n) => n === 0), `nothing is done yet in ${figure}`).toBe(true);
      expect(steps[1]!.say).not.toBe(steps[0]!.say);
    }
    const first = (block: string) => (answer({ id: 1, method: "still", kind: "run", description: { block } }) as { words: string }).words;
    expect(first("run: window-sum\nsize: 3\ninput: 2 1 5")).not.toContain("8");
    for (const run of ["hash-chaining", "hash-probing"]) expect(first(`run: ${run}\nsize: 7\ninput: 24`)).not.toMatch(/slot 3/i);
  });

  it("a graph's edges cross only where they must", () => {
    const { nodes } = runOf(readBlock("run: bfs\ninput: A-B C-D E-F B-C D-E F-A")).steps[0]!.net!;
    const far = (one: string, other: string) => { const [a, b] = [one, other].map((name) => nodes.find(({ value }) => value === name)!); return Math.hypot(a!.x - b!.x, a!.y - b!.y); };
    for (const [one, other] of ["AB", "BC", "CD", "DE", "EF", "FA"]) expect(far(one!, other!)).toBeCloseTo(0.5);
  });

  it("a graph's weights cover neither each other nor a node", () => {
    for (const block of ["run: bellman-ford\ninput: A>B:-10 B>C:-20 C>D:-30 D>E:-10 E>F:-10 F>G:-10 G>H:-10", "run: bellman-ford\ninput: S>A:12 A>S:-12 S>B:-20 B>A:-3 B>D:9 D>B:44 A>C:15 C>D:-22", "run: dijkstra\ninput: A-B:14 A-C:12 B-C:11 B-D:15 C-D:8 C-E:10 D-E:21 D-F:16 E-F:13"]) for (const width of [240, 300, 480]) {
      const asked = readBlock(block);
      const svg = picture(asked, runOf(asked), 0, width, false);
      const boxes = [...svg.matchAll(/<rect data-w="[^"]+" x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g), ...[...svg.matchAll(/cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map(([, x, y, r]) => [0, +x! - +r! + 4, +y! - +r! + 4, 2 * +r! - 8, 2 * +r! - 8])].map(([, x, y, wide, high]) => ({ x: +x!, y: +y!, wide: +wide!, high: +high! }));
      boxes.forEach((a, i) => boxes.slice(0, i).forEach((b) => expect(a.x < b.x + b.wide && b.x < a.x + a.wide && a.y < b.y + b.high && b.y < a.y + a.high, `${block} at ${width}`).toBe(false)));
    }
  });

  it("what Dijkstra has taken is told, also while it is looked at again", () => {
    expect(trace("run: dijkstra\ninput: A-B")).toContain("Result: A 0, B 1");
    const run = runOf(readBlock("run: dijkstra\ninput: A-B:0 A-C:0 B-C:0"));
    expect(stateOf(run, run.steps.findLastIndex(({ say }) => say.endsWith("of A? No.")))).toContain("taken: A B C.");
  });

  it("a trace of a structure has it at its end", () => {
    expect(trace("run: bst\ninput: 5 3 8 9 delete 5 get 3")).toMatch(/^Each get: True\. At the end: tree: 8 \(3, 9\)\./);
    expect(trace("run: linked-list\ninput: 5 3 8 delete 3")).toMatch(/^At the end: list: 8 to 5, 5 to None, head = 8, before = 8, node = 3\. Out of it: 3\./);
    expect(trace("run: heap\ninput: 5 3 8 pop")).toMatch(/^Each pop: 3\. At the end: tree: 5 \(8, -\)\. heap: 5 8 _\./);
    expect(trace("run: hash-chaining\nsize: 3\ninput: 4 7 get 7")).toMatch(/^Each get: True\. At the end: table: 0: empty; 1: 4 7; 2: empty\./);
  });

  it("the last slot probed isn't said to have more after it", () => {
    const { steps } = runOf(readBlock("run: hash-probing\nsize: 2\ninput: 0 1 delete 1 get 2"));
    expect(steps.map(({ say }) => say)).toContain("It was the last slot to look at.");
  });

  it("a trace has the result, the counts and the steps, within the app's room for a tool's answer", () => {
    expect(trace("run: binary-search\ninput: 1 3 5 7\ntarget: 7")).toMatch(/^Result: 3\. Values looked at: 3\. .*\n1\. Look for 7/);
    for (const run of ["insertion", "bubble", "merge", "quick"]) {
      const told = trace(`run: ${run}\ninput: 12 11 10 9 8 7 6 5 4 3 2 1`);
      expect(JSON.stringify(told).length).toBeLessThan(2400);
      expect(told).toContain("Result: 1 2 3 4 5 6 7 8 9 10 11 12.");
    }
    expect(answer({ id: 1, method: "tool", name: "trace", args: { block: "run: treap" } })).toMatch(/There is no run/);
  });

  it("a value that is seen to move comes from where it was", () => {
    let moves = 0;
    for (const figure of [...figures, "run: merge\ninput: 9 8 7 6 5 4 3 2 1", "run: insertion\ninput: 4 3 2 1", "run: quick\ninput: 2 9 4 3"]) {
      const { steps } = runOf(readBlock(figure));
      const at = (step: number, key: string) => {
        if (key.startsWith("n:")) return steps[step]!.net!.nodes.find(({ id }) => `n:${id}` === key)!.value;
        const [, kind, of, place] = /^([rl])(\d+):(\d+)$/.exec(key)!;
        return kind === "r" ? steps[step]!.rows[+of!]!.cells[+place!] : steps[step]!.lists!.lists[+of!]![+place!];
      };
      steps.forEach(({ moved = {} }, i) => Object.entries(moved).forEach(([to, from]) => {
        moves++;
        expect(at(i, to), `${figure}, step ${i + 1}: ${from} to ${to}`).toBe(at(i - 1, from));
        expect(at(i, to)).not.toBeNull();
      }));
    }
    expect(moves).toBeGreaterThan(100);
  });

  it("a figure is as high at each of its steps, at any width", () => {
    for (const figure of figures) for (const width of [240, 480]) {
      const asked = readBlock(figure);
      const run = runOf(asked);
      const heights = new Set(run.steps.map((_, i) => /viewBox="([^"]+)"/.exec(picture(asked, run, i, width, false))![1]));
      expect(heights.size, figure).toBe(1);
      expect(picture(asked, run, 1, width, true)).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it("no node or number of a tree is cut off at the sides", () => {
    for (const block of ["run: avl\ninput: 500 250 750 100 300 600 800 50 150 875 200 400", "run: bst\ninput: 101 102 103 104 105 106 107 108 109 110 111 112", "run: heap\ninput: 112 111 110 109 108 107 106 105 104 103 102 101", "run: dijkstra\ninput: a1-b22:99 b22-c33:99 c33-d44:99 d44>e55:99 e55>d44:1 e55-f66:9 f66-g77 g77-h88 h88-a1"]) for (const width of [240, 300, 480]) {
      const asked = readBlock(block);
      const run = runOf(asked);
      run.steps.forEach((_, i) => {
        for (const [, x, r] of picture(asked, run, i, width, false).matchAll(/cx="([^"]+)" cy="[^"]+" r="([^"]+)"/g)) {
          expect(+x! - +r!, block).toBeGreaterThanOrEqual(1);
          expect(+x! + +r!, block).toBeLessThanOrEqual(width - 1);
        }
      });
    }
  });

  it("a trace fits as the app measures it", () => {
    expect(JSON.stringify(trace("run: bubble\ninput: 784 705 766 143 665 458 409 4 5 9 2 2")).length).toBeLessThan(2400);
  });

  it("a figure in a question and the picture kept have only the room of what they show", () => {
    const high = (block: string) => { const asked = readBlock(block); return /viewBox="([^"]+)"/.exec(picture(asked, runOf(asked), 0, 480, false, true))![1]; };
    expect(high("run: bst\ninput: 1 2 3 4 5")).toBe(high("run: bst\ninput: 3 2 4 1 5"));
    expect((answer({ id: 1, method: "still", kind: "run", description: { block: "run: bst\ninput: 1 2 3 4 5" } }) as { svg: string }).svg).toContain(`viewBox="${high("run: bst\ninput: 3 2 4 1 5")}"`);
  });

  it("the room it takes at its start says nothing of how it goes on", () => {
    const start = (block: string) => { const asked = readBlock(block); return picture(asked, runOf(asked), 0, 260, false); };
    const outline = (block: string) => start(block).replace(/>[^<]*<\/text>/g, ">");
    for (const [one, other] of [
      ["run: pair-sum\ninput: 1 3 5 7\ntarget: 8", "run: pair-sum\ninput: 1 3 5 7\ntarget: 99"],
      ["run: binary-search\ninput: 1 3 5 7 9 11 13\ntarget: 7", "run: binary-search\ninput: 1 3 5 7 9 11 13\ntarget: 9"],
      ["run: hash-chaining\nsize: 7\ninput: 1 2 3 4 5 6 8 9 10 11", "run: hash-chaining\nsize: 7\ninput: 7 14 21 28 35 42 49 56 63 70"],
      ["run: radix\ninput: 100 200 300 400 500 600 700 800 900", "run: radix\ninput: 111 222 333 444 555 666 777 888 999"],
    ]) expect(outline(one!)).toBe(outline(other!));
  });

  it("the manifest is within the app's limits", () => {
    expect(manifest.kinds[0].help.length).toBeLessThanOrEqual(800);
    expect(manifest.tools[0].description.length).toBeLessThanOrEqual(400);
    expect(manifest.guidance.length).toBeLessThanOrEqual(1000);
    expect(manifest.about.length).toBeLessThanOrEqual(240);
    expect(manifest.subjects.length).toBeLessThanOrEqual(12);
  });
});
