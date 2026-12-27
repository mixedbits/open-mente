import { describe, expect, it } from "vitest";
import { NAMES, readBlock } from "./block.ts";
import type { Algorithm } from "./code.ts";
import { namedLines } from "./code.ts";
import { freshBlock, otherBlock } from "./fresh.ts";
import type { Run } from "./record.ts";
import { runOf } from "./runs.ts";
import { given, isRight, moved, nameOf, newTurn, turnIn } from "./turn.ts";

let seed = 11;
const chance = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) / 2 ** 24;
const algorithms = Object.keys(NAMES) as Algorithm[];

/** What the run does after each decision, read off its steps: apart from how the decision was worked out. */
function whatHappens(name: Algorithm, { steps }: Run, at: number, ask: string): string {
  const lines = namedLines(name);
  const after = steps.slice(at + 1);
  const next = (...named: string[]) => after.find(({ line }) => named.some((each) => lines.get(each) === line))!;
  const pointer = (step: (typeof steps)[number], pointed: string) => `r0:${step.rows[0]!.at![pointed]}`;
  switch (name) {
    case "insertion":
      return pointer(next("put"), "j");
    case "selection":
      return pointer(next("swap"), "low");
    case "bubble": {
      const step = next("swap", "pass");
      return step.line === lines.get("swap") ? pointer(step, "j") : "None: the pass is over";
    }
    case "quick": {
      const step = next("swap", "place");
      return step.line === lines.get("swap") ? pointer(step, "j") : "None: the pivot goes in";
    }
    case "merge":
    case "counting":
      return Object.entries(next("left", "right", "place").moved!)[0]![name === "merge" ? 1 : 0]!;
    case "radix":
      return `l${next("drop").lists!.lit!.list}`;
    case "hash-chaining":
      return `l${next("slot").lists!.lit!.list}`;
    case "binary-search": {
      const step = after[0]!;
      const mid = step.rows[0]!.at!["mid"] ?? steps[at]!.rows[0]!.at!["mid"];
      return step.line === lines.get("middle") ? `r0:${mid}` : step.line === lines.get("found") ? "Found: it stops" : step.line === lines.get("right") ? "lo moves above mid" : "hi moves below mid";
    }
    case "pair-sum":
      return after[1]!.line === lines.get("found") ? "That is the pair" : after[1]!.line === lines.get("up") ? "i moves up" : "j moves down";
    case "window-sum":
      return / = (-?\d+)/.exec(next("slide").say)![1]!;
    case "longest-unique":
      return pointer(next("measure"), "start");
    case "hash-probing": {
      const step = next("add", "put", "get", "delete", "remove");
      if (step.line === lines.get("put") && !step.rows[0]!.at!["i"] && step.rows[0]!.at!["i"] !== 0) return "Nowhere: it is full";
      const ends = step.line === lines.get("add") || step.line === lines.get("put") ? step : after[after.indexOf(step) - 1]!;
      return pointer(ends, "i");
    }
    case "reverse-list": {
      const { net } = next("turn");
      const to = net!.links.find(({ from }) => from === net!.at!["node"])!.to;
      return to === null ? "None" : `n:${to}`;
    }
    case "brackets": {
      const step = after[0]!;
      if (step.line === lines.get("done")) return step.rows[1]!.cells.every((cell) => cell === null) ? "Yes" : "No";
      return step.line === lines.get("push") ? "Push it" : step.line === lines.get("pop") ? "Pop the top" : "Stop: they don't match";
    }
    case "queue": {
      const step = after[0]!;
      return step.line === lines.get("full") ? "Nowhere: it is full" : step.line === lines.get("empty") ? "None: it is empty" : `r0:${step.rows[0]!.marks.indexOf("lit")}`;
    }
  }
  const lit = ({ net }: Run["steps"][number], mark = "lit") => net!.nodes.find((node) => node.mark === mark)!.id;
  const named = (value: unknown) => `n:${steps[0]!.net!.nodes.find((node) => node.value === value)!.id}`;
  const last = (cells: (string | number | null)[]) => cells.findLast((cell) => cell !== null);
  switch (name) {
    case "bfs": {
      if (ask.includes("taken")) return `n:${lit(next("take"))}`;
      const step = next("add", "take", "done");
      return step.line === lines.get("add") ? named(last(step.rows[0]!.cells)) : "None: no more join";
    }
    case "dfs": {
      const step = after.find(({ line }) => line === lines.get("visit"));
      return step ? named(last(step.rows[1]!.cells)) : "None: it is over";
    }
    case "dijkstra": {
      if (ask.includes("taken")) return next("nearest", "cut").line === lines.get("cut") ? "None: no path leads to the rest" : `n:${lit(next("nearest"))}`;
      const to = / to (\w+)\./.exec(ask)![1];
      const step = after[after[1]?.line === lines.get("better") ? 1 : 0]!;
      return step.net!.nodes.find(({ value }) => value === to)!.note!;
    }
    case "bellman-ford": {
      const step = next("better", "pass", "done", "cycle");
      const old = steps[at]!.net!.nodes;
      return step.line === lines.get("better") ? `n:${step.net!.nodes.find(({ note }, i) => note !== old[i]!.note)!.id}` : "None: nothing more changes in this pass";
    }
  }
  switch (name) {
    case "coins":
    case "rods":
    case "lis": {
      // The cell that is asked about, once the run has gone on past it.
      const place = Number(/(?:make|length|a\[)\s?(\d+)/.exec(ask)![1]);
      const cell = steps.at(-1)!.rows[1]!.cells[place];
      return cell === "∞" ? "It can't be made" : String(cell);
    }
    case "lcs": {
      const [, i, j] = /ow (\d+)\D+? (\d+)/.exec(ask.replace(/ (is|\()[^,]*,/g, ","))!;
      if (!ask.startsWith("Now")) return String(steps.at(-1)!.grid!.cells[+i!]![+j!]);
      return after[0]!.line === lines.get("take") ? "Up and left, and take the letter" : after[0]!.line === lines.get("up") ? "Up" : "Left";
    }
    case "subset-sum": {
      const [, total, values] = /Can (\d+) be made with (.*)\?/.exec(ask)!;
      return steps.at(-1)!.grid!.cells[values!.split(", ").length]![+total!] === "T" ? "Yes" : "No";
    }
    case "fib":
    case "fib-memo":
      if (ask.startsWith("What does")) return after[0]!.line === lines.get("known") ? "It takes the answer from memo" : after[0]!.line === lines.get("base") ? "It gives back n itself" : "It makes two calls";
      return after[0]!.net!.nodes.find(({ mark }) => mark === "lit")!.note!;
    case "subsets":
    case "permutations":
      return String(next("out").rows[1]!.cells.findLast((cell) => cell !== null));
    case "queens": {
      const step = next("put", "stuck");
      const now = steps[at]!.grid!.cells.filter((each) => each.includes("Q")).length;
      return step.line === lines.get("put") ? `Column ${step.grid!.cells[now]!.indexOf("Q")}` : now ? "None: back to the row above" : "None: no way is left";
    }
  }
  // The rest are nodes too: what is done with the one operation the decision is in, or comes before.
  const same = after.filter(({ doing }) => doing === after[0]!.doing);
  const isAt = (step: Run["steps"][number], ...named: string[]) => named.some((each) => lines.get(each) === step.line);
  switch (name) {
    case "linked-list": {
      if (isAt(after[0]!, "unlink")) return `n:${after[0]!.net!.at!["before"]}`;
      if (isAt(after[0]!, "first")) return "None: head moves on";
      return same.some((step) => isAt(step, "none", "absent")) ? "It runs off the end" : `n:${lit(same.findLast((step) => isAt(step, "compare", "check"))!)}`;
    }
    case "bst": {
      if (isAt(after[0]!, "two")) return "Another key moves into its node";
      if (isAt(after[0]!, "out")) return steps[at]!.net!.links.some(({ from }) => from === lit(steps[at]!)) ? "Its only child takes its place" : "It has no child: it just goes";
      if (isAt(after[0]!, "least")) return `n:${lit(same.find((step) => isAt(step, "copy"))!, "dim")}`;
      const added = same.find((step) => isAt(step, "add"));
      if (added) return `n:${added.net!.links.find(({ to }) => to === lit(added))!.from}`;
      return same.some((step) => isAt(step, "there")) ? "None: it is in the tree already" : `n:${lit(same.findLast((step) => isAt(step, "compare"))!)}`;
    }
    case "avl": {
      const turns = same.filter((step) => isAt(step, "left", "right")).map((step) => (isAt(step, "left") ? "left" : "right"));
      if (isAt(after[0]!, "tilt")) return turns.length ? `n:${lit(same.findLast((step) => isAt(step, "tilt"))!)}` : "None: it is still balanced";
      return { left: "One rotation left", right: "One rotation right", "left,right": "Left, then right", "right,left": "Right, then left" }[turns.join()]!;
    }
    case "heap": {
      const id = lit(steps[at]!);
      return `n:${steps[at]!.net!.nodes[same.at(-1)!.net!.nodes.findIndex((node) => node.id === id)]!.id}`;
    }
  }
}

describe.each(algorithms)("making the moves of %s", (name) => {
  const some = (most: number, to: number) => Array.from({ length: 1 + Math.floor(chance() * most) }, () => Math.floor(chance() * (to + 1)));
  // Many equal values, tables that fill up, keys put again after they were deleted.
  const said = (most: number, to: number, ...does: string[]) => some(most, to).map((key) => `${does[Math.floor(chance() * does.length)]}${key}`).join(" ");
  const hard = () => name === "bst" || name === "linked-list" ? `run: ${name}\ninput: ${said(name === "bst" ? 12 : 6, 8, "", "", "", "get ", "delete ")}`
    : name === "queue" ? `run: queue\nsize: 3\ninput: ${some(12, 9).map((key) => (chance() < 0.4 ? "pop" : key)).join(" ")}`
    : name === "avl" ? `run: avl\ninput: ${some(12, 40).join(" ")}`
    : name === "heap" ? `run: heap\ninput: ${some(8, 5).join(" ")} pop`
    : name === "reverse-list" ? `run: reverse-list\ninput: ${some(6, 9).join(" ")}`
    : name === "brackets" ? `run: brackets\ninput: ${some(8, 5).map((i) => "()[]{}"[i]).join("")}`
    : /^(bfs|dfs|dijkstra|bellman-ford)$/.test(name) ? `run: ${name}\ninput: S>${"ABCD"[Math.floor(chance() * 4)]} ${["A-B", "A-C", "B-C", "B-D", "C>D"].filter(() => chance() < 0.6).map((edge) => `${edge}:${Math.floor(chance() * 4) - (name === "bellman-ford" ? 1 : 0)}`).join(" ")}`
    : name === "coins" ? `run: coins\ntarget: 9\ninput: ${[...new Set(some(4, 5))].map((x) => x + 2).join(" ")}`
    : name === "lcs" ? `run: lcs\ninput: ${[1, 2].map(() => some(6, 2).map((i) => "ABC"[i]).join("")).join(" ")}`
    : name === "subset-sum" ? `run: subset-sum\ntarget: 9\ninput: ${some(5, 6).map((x) => x + 1).join(" ")}`
    : name === "rods" ? `run: rods\ninput: ${some(8, 9).join(" ")}`
    : name === "subsets" || name === "permutations" ? `run: ${name}\ninput: ${["ab", "xyz", "bca"][Math.floor(chance() * 3)]}`
    : /^(fib|queens)/.test(name) ? freshBlock(name, chance)
    : name.startsWith("hash")
    ? `run: ${name}\nsize: ${2 + Math.floor(chance() * 3)}\ninput: ${some(12, 9).map((key) => `${["", "", "get ", "delete "][Math.floor(chance() * 4)]}${key}`).join(" ")}`
    : /^(binary|pair|window|longest)/.test(name) ? freshBlock(name, chance) : `run: ${name}\ninput: ${some(10, 3).join(" ")}`;
  const runs = Array.from({ length: 300 }, (_, i) => runOf(readBlock(i % 2 ? hard() : freshBlock(name, chance))));

  it("the right move is the one the run then makes", () => {
    let asked = 0;
    for (const run of runs) for (const decision of run.decisions) {
      asked++;
      expect(decision.right, `${decision.ask} at step ${decision.at + 1} of ${run.steps[0]!.rows[0]?.cells.join(" ")}`).toBe(whatHappens(name, run, decision.at, decision.ask));
      expect(decision.fine ?? []).not.toContain(decision.right);
      expect(!decision.fine || decision.note).toBeTruthy();
      expect(decision.options ? decision.options.includes(decision.right) || decision.pick : decision.pick).toBeTruthy();
      expect(new Set(decision.options).size).toBe(decision.options?.length ?? 0);
    }
    expect(asked).toBeGreaterThan(300);
  });

  it("goes from the first to the last, and counts what was right at the first try", () => {
    for (const run of runs.slice(0, 20)) {
      let turn = newTurn();
      run.decisions.forEach((decision, i) => {
        if (i % 3 === 1) {
          const wrong = moved(run, turn, "nothing");
          expect(wrong.said).toContain(decision.rule);
          expect(wrong.turn).toEqual({ ...turn, tried: ["nothing"] });
          turn = wrong.turn;
        }
        turn = (i % 3 === 2 ? given(run, turn) : moved(run, turn, decision.fine?.[0] ?? decision.right)).turn;
      });
      expect(turn).toEqual({ at: run.decisions.length, tried: [], first: Math.ceil(run.decisions.length / 3) });
      expect(turnIn(JSON.parse(JSON.stringify(turn)), run)).toEqual(turn);
    }
  });
});

describe("the numbers to choose from", () => {
  it.each(["coins", "rods", "lis", "lcs"] as const)("don't tell which is right by their place in %s", (name) => {
    const places = [0, 0, 0, 0];
    for (let n = 0; n < 200; n++) for (const { options, right } of runOf(readBlock(freshBlock(name))).decisions) {
      const numbers = options!.filter((each) => /^\d+$/.test(each));
      if (!numbers.includes(right)) continue;
      expect(numbers).toHaveLength(4);
      places[numbers.indexOf(right)]!++;
    }
    expect(Math.max(...places) / places.reduce((sum, each) => sum + each)).toBeLessThan(0.6);
  });
  it("are there when an amount can't be made", () => {
    const { decisions } = runOf(readBlock("run: coins\ntarget: 3\ninput: 5"));
    expect(decisions.map(({ options, right }) => [options!.length, right])).toEqual(Array(3).fill([5, "It can't be made"]));
  });
});

describe("new numbers", () => {
  it("are never those there were", () => {
    const asked = readBlock("run: queens\ninput: 4");
    for (let n = 0; n < 50; n++) expect(readBlock(otherBlock(asked))).not.toEqual(asked);
  });
});

describe("letters to choose from", () => {
  it("may be written as a place is", () => {
    const run = runOf(readBlock("run: subsets\ninput: l1"));
    expect(run.decisions.map((_, at) => given(run, { ...newTurn(), at }).said.split(". ")[0])).toEqual(['The answer: "l1"', 'The answer: "l"', 'The answer: "1"', 'The answer: ""']);
  });
  it.each(["subsets", "permutations"])("are the same at each question of %s, and in no order", (name) => {
    const { decisions, steps } = runOf(readBlock(`run: ${name}\ninput: abc`));
    expect(new Set(decisions.map(({ options }) => options!.join())).size).toBe(1);
    const places = decisions.map(({ options, right }) => options!.indexOf(right));
    expect(places).not.toEqual([...places].sort((a, b) => a - b));
    expect(steps[0]!.rows[1]!.cells).toEqual([]);
  });
});

describe("what is as good as the code's move", () => {
  it("in a walk back, any way that is as long is, and nothing is asked where no letter is left", () => {
    const walk = (input: string) => runOf(readBlock(`run: lcs\ninput: ${input}`)).decisions.filter(({ ask }) => ask.startsWith("Now"));
    expect(walk("AA A")[0]).toMatchObject({ right: "Up and left, and take the letter", fine: ["Up"] });
    expect(walk("a A")).toEqual([]);
  });
  const first = (block: string) => runOf(readBlock(block)).decisions[0]!;
  it("is taken, and nothing else is", () => {
    const insertion = first("run: insertion\ninput: 5 5 1");
    expect([0, 1, 2].filter((i) => isRight(insertion, `r0:${i}`))).toEqual([0, 1]);
    const selection = first("run: selection\ninput: 3 1 2 1");
    expect([0, 1, 2, 3].filter((i) => isRight(selection, `r0:${i}`))).toEqual([1, 3]);
    const binary = first("run: binary-search\ninput: 1 2 3 4\ntarget: 4");
    expect([0, 1, 2, 3].filter((i) => isRight(binary, `r0:${i}`))).toEqual([1, 2]);
  });
  it("equal values may go in any of their places, though the code fills the last", () => {
    const { decisions } = runOf(readBlock("run: counting\ninput: 2 1 2 2"));
    expect(decisions.map((decision) => [0, 1, 2, 3].filter((i) => isRight(decision, `r2:${i}`)))).toEqual([[1, 2, 3], [1, 2], [0], [1]]);
  });
  it("a node that was just taken out isn't counted among those with its key", () => {
    const run = runOf(readBlock("run: linked-list\ninput: 5 5 3 delete 5 delete 5"));
    const last = run.decisions.findLast(({ ask }) => ask.startsWith("Next: delete 5"))!;
    expect(nameOf(run, last.right, last.at)).toBe("5");
  });
  it("a turn that was kept and makes no sense begins again", () => {
    const run = runOf(readBlock("run: insertion\ninput: 2 1"));
    for (const junk of [null, 3, "x", { at: 9, tried: [], first: 0 }, { at: 0, tried: null, first: 0 }, { at: 1, tried: [], first: 2 }]) expect(turnIn(junk, run)).toEqual(newTurn());
  });
});
