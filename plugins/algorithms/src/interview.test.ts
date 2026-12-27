import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { answer } from "./answer.ts";
import { argsOf, ENDLESS, FLAWS, said, tryIt, type Flaw } from "./flaws.ts";
import { answered, cardOf, interviewWords, isDone, newRound, onward, optionsOf, practiceIn, results, rightOf, type Practice } from "./interview.ts";
import { PROBLEMS } from "./problems.ts";

let seed = 11;
const below = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
const chance = () => below(1000) / 1000;
const some = (most: number, least: number, to: number) => Array.from({ length: 1 + below(most) }, () => least + below(to - least + 1));
/** An input for a field, of few values, so that the odd cases come up. */
function input({ reads, least = -6, isSorted, atMost = 10 }: Flaw["fields"][number]): string {
  const low = Math.max(least, -6);
  switch (reads) {
    case "numbers": return some(atMost, low, low + 10).sort((x, y) => (isSorted ? x - y : 0)).join(" ");
    case "keys": return [...new Set(some(atMost, low, low + (atMost > 5 ? 30 : 9)))].join(" ");
    case "number": return String(low + below(20));
    case "letters": return some(12, 0, 3).map((i) => "abcd"[i]).join("");
    case "brackets": return some(6, 0, 5).map((i) => "()[]{}"[i]).join("");
    case "spans": return some(atMost, 0, 9).map((start) => `${start}-${start + 1 + below(8)}`).join(" ");
    case "arrows":
    case "weighted": {
      const all = new Map(some(9, 0, 24).flatMap((pair) => { const [a, b] = ["ABCDE"[pair % 5]!, "ABCDE"[Math.floor(pair / 5)]!]; return a === b ? [] : [[a + b, `${a}>${b}${reads === "weighted" ? `:${below(16) - 8}` : ""}`]]; }));
      return [...all.values()].join(" ") || "A>B";
    }
  }
}

/** Runs the Python shown, and stops it when it goes on too long. */
const PYTHON = `
import json, signal, sys
class Late(Exception): pass
def late(*_): raise Late()
signal.signal(signal.SIGALRM, late)
out = []
for code, name, args in json.load(sys.stdin):
    names = {}
    exec(code, names)
    signal.setitimer(signal.ITIMER_REAL, 0.15)
    try: value = names[name](*args)
    except (Late, RecursionError): value = "never ends"
    finally: signal.setitimer(signal.ITIMER_REAL, 0)
    out.append(value)
json.dump(out, sys.stdout)
`;
const forPython = (value: unknown): unknown[] => {
  if (!value || typeof value !== "object" || !("edges" in value)) return [value];
  const { edges, nodes, start } = value as { edges: { from: string; to: string; weight: number }[]; nodes: string[]; start: string };
  const isWeighted = edges.some(({ weight }) => weight !== 1);
  return [Object.fromEntries(nodes.map((node) => [node, edges.filter(({ from }) => from === node).map(({ to, weight }) => (isWeighted ? [to, weight] : to))])), start];
};
const isSame = (python: unknown, own: unknown) => (python && typeof python === "object" && !Array.isArray(python) ? JSON.stringify(Object.entries(python).sort()) === JSON.stringify(Object.entries(own as object).sort()) : JSON.stringify(python) === JSON.stringify(own));

describe("code to break", () => {
  const wrong = FLAWS.filter(({ slow }) => !slow);
  it("does what the Python shown does, on many inputs", () => {
    const cases = wrong.flatMap((flaw) => [flaw.works, flaw.breaks, ...Array.from({ length: 60 }, () => flaw.fields.map(input))].map((texts) => ({ flaw, texts, args: argsOf(flaw, texts) })));
    // One that never ends takes its time to be stopped: a few are enough.
    let endless = 0;
    const tried = cases.filter(({ flaw, args }) => flaw.gives(...args) !== ENDLESS || ++endless <= 12);
    const { stdout, stderr } = spawnSync("python3", ["-I", "-c", PYTHON], { input: JSON.stringify(tried.map(({ flaw, args }) => {
      const given = args.flatMap(forPython);
      // All weights 1 would look like arrows without any.
      if (flaw.id === "below-zero") given[0] = Object.fromEntries(Object.entries(given[0] as object).map(([node, all]) => [node, (all as unknown[]).map((to) => (Array.isArray(to) ? to : [to, 1]))]));
      return [flaw.code, /def (\w+)/.exec(flaw.code)![1], given];
    })), encoding: "utf8", maxBuffer: 1e8 });
    expect(stderr).toBe("");
    const out = JSON.parse(stdout) as unknown[];
    tried.forEach(({ flaw, texts, args }, i) => expect(isSame(out[i], flaw.gives(...args)), `${flaw.id} on ${texts.join(" | ")}: Python ${JSON.stringify(out[i])}, ours ${said(flaw.gives(...args))}`).toBe(true));
    expect(endless).toBeGreaterThan(3);
  }, 60_000);

  it.each(FLAWS.map((flaw) => [flaw.id, flaw] as const))("%s: starts from an input that is right, and can be broken", (_, flaw) => {
    expect(tryIt(flaw, flaw.works).isBroken).toBe(false);
    expect(tryIt(flaw, flaw.breaks).isBroken).toBe(true);
    const random = Array.from({ length: 200 }, () => flaw.fields.map(input)).flatMap((texts) => { try { return [tryIt(flaw, texts).isBroken]; } catch (error) { expect((error as Error).message).toMatch(/least cost/); return []; } });
    if (!flaw.slow) for (const each of [true, false]) expect(random, `${each}`).toContain(each);
  });

  it("what it should give is worked out right", () => {
    const should = (id: string, ...texts: string[]) => tryIt(FLAWS.find((flaw) => flaw.id === id)!, texts).should;
    expect(should("greedy-coins", "1 3 4", "6")).toBe("2");
    expect(should("greedy-coins", "4 6", "7")).toBe("None");
    expect(should("best-part", "2 -5 4 3")).toBe("7");
    expect(should("first-up", "10 9 2 5 3 7 1 18")).toBe("4");
    expect(should("first-start", "8-18 9-10 10-12 11-13")).toBe("2");
    expect(should("below-zero", "A>B:2 A>C:5 C>B:-4")).toBe("A: 0, B: 1, C: 5");
    expect(should("start-back", "abba")).toBe("2");
    expect(should("no-base", "0")).toBe("1");
    expect(should("no-base", "5")).toBe("8");
    expect(should("bracket-count", "([)]")).toBe("False");
    expect(should("no-seen", "A>B B>A C>A")).toBe("2");
  });

  it.each([
    ["search-end", ["3 1 2", "1"], /in order/],
    ["search-end", ["1 2", ""], /one number/],
    ["best-part", [""], /1 to 10, not 0/],
    ["best-part", ["1 x"], /not "x"/],
    ["greedy-coins", ["0 1", "5"], /from 1 to 99/],
    ["first-start", ["9-9"], /end after/],
    ["first-start", ["9"], /isn't a meeting/],
    ["no-seen", ["A-B"], /isn't an arrow such as A>B\./],
    ["no-seen", [""], /1 to 12, not 0/],
    ["no-seen", ["A>B:4"], /no costs/],
    ["no-seen", ["A>A"], /to itself/],
    ["no-seen", ["A>B C>D E>F G>H I>J"], /8 nodes at most, not 10/],
    ["below-zero", [Array(13).fill("A>B").join(" ")], /1 to 12, not 13/],
    ["below-zero", ["A>B:-100"], /from -99 to 99, not "-100"/],
    ["below-zero", ["A>B:-2 B>A:1"], /no least cost/],
    ["slow-hash", ["7 7"], /once/],
    ["start-back", ["a b"], /letters/],
  ])("%s says what is wrong with %j", (id, texts, why) => {
    expect(() => tryIt(FLAWS.find((flaw) => flaw.id === id)!, texts)).toThrow(why);
  });
});

it("takes what comes from a phone's keyboard, or looks like the Python", () => {
  const args = (id: string, ...texts: string[]) => JSON.stringify(argsOf(FLAWS.find((flaw) => flaw.id === id)!, texts));
  for (const [id, one, other] of [["best-part", "[−3, –1]", "-3 -1"], ["start-back", '"abba"', "abba"], ["bracket-count", "'([)]'", "([)]"], ["first-start", "[(9, 11), (10, 12)]", "9-11 10-12"], ["first-start", "9 – 11, 10—12", "9-11 10-12"], ["no-seen", "A > B, B→A", "A>B B>A"], ["below-zero", "A -> B : −2", "A>B:-2"]] as const) expect(args(id, one), one).toBe(args(id, other));
});

describe("a round", () => {
  it("each problem offers four of each, once, with the right one among them", () => {
    for (const problem of PROBLEMS) for (const question of [0, 1]) {
      const options = optionsOf(problem, question);
      expect(options.length, problem.id).toBe(4);
      expect(options).toContain(rightOf(problem, question));
    }
    expect(new Set([...PROBLEMS, ...FLAWS].map(({ id }) => id)).size).toBe(PROBLEMS.length + FLAWS.length);
    // Nor is any cost that is right more than once.
    for (const cost of new Set(PROBLEMS.map(({ costs }) => costs[0]))) if (PROBLEMS.filter(({ costs }) => costs[0] === cost).length > 1) expect(PROBLEMS.filter(({ costs }) => costs.indexOf(cost) > 0).length, cost).toBeGreaterThan(0);
    // No pattern is only ever offered where it is right, which would tell it.
    for (const pattern of new Set(PROBLEMS.map(({ patterns }) => patterns[0]))) expect(PROBLEMS.some(({ patterns }) => patterns.indexOf(pattern) > 0), pattern).toBe(true);
  });

  it("no hint names the pattern", () => {
    for (const { patterns, clue, say } of PROBLEMS) for (const text of [clue, say]) expect(text.toLowerCase()).not.toContain(patterns[0].toLowerCase());
  });

  const play = (practice: Practice, isGood: (id: string) => boolean): Practice => {
    let now = practice;
    while (now.at < now.round.length) {
      const card = cardOf(now.round[now.at]!);
      if (!isGood(now.round[now.at]!)) now = answered(now, false, "problem" in card ? card.problem.patterns[1] : "");
      while (!isDone(now)) now = answered(now, true, "");
      now = onward(now);
    }
    return now;
  };

  it("every card comes before one comes again, and those that went wrong come first then", () => {
    let practice = newRound([], chance);
    const seen: string[] = [];
    for (let round = 0; round < 6; round++) {
      seen.push(...practice.round);
      practice = newRound(play(practice, (id) => id !== seen[0]).met, chance);
    }
    expect(new Set(seen.filter((id) => PROBLEMS.some((each) => each.id === id))).size).toBe(24);
    let rounds = 0;
    while (!practice.round.includes(seen[0]!) && rounds++ < 3) practice = newRound(play(practice, () => true).met, chance);
    expect(rounds).toBeLessThanOrEqual(1);
  });

  it("says how it went, and tells the tutor no answer the learner hasn't", () => {
    const start = newRound([], chance);
    const end = play(start, (id) => id !== start.round[0]);
    expect(results(end).map(({ isRight }) => isRight)).toEqual([false, true, true, true, true, true]);
    expect(interviewWords(end)).toContain("5 of 6 without help.");
    for (const { id, patterns, why } of PROBLEMS) {
      const words = interviewWords({ ...start, round: [id, ...start.round.slice(1)] });
      expect(words).not.toContain(patterns[0]);
      expect(words).not.toContain(why);
    }
    for (const { id, why, breaks } of FLAWS) {
      const words = interviewWords({ ...start, round: [id, ...start.round.slice(1)] });
      expect(words).not.toContain(why);
      expect(words.length).toBeLessThan(2000);
      expect(breaks.join()).not.toBe("");
    }
  });

  it("what was kept is taken up again, and what makes no sense isn't", () => {
    const now = answered(newRound([], chance), false, "Stack");
    expect(practiceIn(JSON.parse(JSON.stringify(now)))).toEqual(now);
    for (const junk of [null, "x", [], { ...now, at: 99 }, { ...now, round: ["x"] }, { ...now, round: now.round.map(() => "__proto__") }, { ...now, tried: [1] }, { ...now, met: [["x", true]] }, { ...now, done: -1 }, { ...now, round: [FLAWS[0]!.id, ...now.round.slice(1)], done: 2 }]) expect(practiceIn(junk, chance).at).toBe(0);
    expect(practiceIn({ met: [["maze", true]] }, chance).met).toEqual([["maze", true]]);
  });

  it("the worker reads it, and keeps a picture that says no more than what it is", () => {
    const block = "kind: algorithms.interview\ntitle: x";
    expect(answer({ id: 1, method: "read", kind: "interview", text: block })).toEqual({ block });
    expect((answer({ id: 1, method: "still", kind: "interview", description: { block } }) as { words: string }).words).toMatch(/^Interview practice/);
    const check = (rows: string) => answer({ id: 1, method: "check", place: "tutor", text: `\`\`\`interactive\nkind: algorithms.interview\n${rows}\n\`\`\`` } as PluginRequest);
    expect(check("title: x")).toEqual({ ok: true });
    expect(check("topic: graphs")).toMatchObject({ ok: false });
    const { manifest } = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
    const standing = [manifest.guidance, ...manifest.kinds.flatMap((kind: { help: string; asking?: string }) => [kind.help, kind.asking ?? ""])].join("");
    expect(standing.length).toBeLessThan(3000);
  });
});
