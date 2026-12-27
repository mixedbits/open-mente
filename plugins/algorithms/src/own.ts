import { readBlock, type Asked } from "./block.ts";
import { codeOf, type Algorithm } from "./code.ts";
import { freshBlock } from "./fresh.ts";
import { HARNESS } from "./ownPython.ts";
import type { Grid, Mark, Moves, Row } from "./record.ts";

/** The algorithms the learner can write: those that take and give back lists, numbers and words. How the function starts, and what it should do. */
const inOrder = "Give back the numbers of a in order, smallest first.";
const OWN: Partial<Record<Algorithm, [start: string, does: string]>> = {
  insertion: ["insertion_sort(a)", inOrder],
  selection: ["selection_sort(a)", inOrder],
  bubble: ["bubble_sort(a)", inOrder],
  merge: ["merge_sort(a)", inOrder],
  quick: ["quick_sort(a)", inOrder],
  counting: ["counting_sort(a)", `${inOrder} They are all from 0 to 9.`],
  radix: ["radix_sort(a)", `${inOrder} None is below 0.`],
  "binary-search": ["binary_search(a, target)", "a is in order. Give back a place where target stands, or -1 when it isn't there."],
  "pair-sum": ["pair_sum(a, target)", "a is in order. Give back two places, as i, j, whose numbers add up to target, or None when there are none."],
  "window-sum": ["best_window(a, size)", "Give back the greatest sum of size numbers next to each other."],
  "longest-unique": ["longest_unique(s)", "Give back the length of the longest part of s that has no letter twice."],
  brackets: ["matched(s)", "Give back True when every bracket of s is closed, in the right order, and False when not."],
  coins: ["coins(values, amount)", "Give back the fewest coins that make amount, each value as often as you like, or None when none do."],
  rods: ["rods(prices)", "A piece of length 1 brings prices[0], and so on. Give back the most that a rod of length len(prices) can bring, cut up or whole."],
  lis: ["lis(a)", "Give back the length of the longest row of numbers that goes up. Numbers may be left out, but the order stays."],
  lcs: ["lcs(s, t)", "Give back the longest word whose letters stand in s and in t, in the same order."],
  "subset-sum": ["subset_sum(values, target)", "Give back True when some of the values add up to target, each used once at most, and False when none do."],
  fib: ["fib(n)", "fib(0) is 0, fib(1) is 1, and each one after is the sum of the two before it."],
  "fib-memo": ["fib(n)", "fib(0) is 0, fib(1) is 1, and each one after is the sum of the two before it. Try to work out each of them only once: only the result is checked."],
  subsets: ["subsets(s)", "Give back a list of all the subsets of the letters of s, as words. The empty one counts too."],
  permutations: ["permutations(s)", "Give back a list of the letters of s in every order, as words."],
  queens: ["queens(n)", "Put a queen in each row of an n by n board, so that none attacks another. Give back their columns as a list, or None."],
};
export const canWrite = (run: Algorithm) => run in OWN;
const SORTS = ["insertion", "selection", "bubble", "merge", "quick", "counting", "radix"];
export const nameIn = (run: Algorithm) => OWN[run]![0].split("(")[0]!;
/** Lines short enough to be read whole beside the picture. */
export const stubOf = (run: Algorithm) => `def ${OWN[run]![0]}:\n${OWN[run]![1].match(/.{1,36}(?:\s|$)/g)!.map((line) => `    # ${line.trim()}`).join("\n")}\n    `;

/** What the function is called with. */
export function argsFor(asked: Asked): unknown[] {
  if ("target" in asked) return [asked.a, asked.target];
  if (asked.run === "window-sum") return [asked.a, asked.size];
  if ("a" in asked) return [asked.a];
  if (asked.run === "lcs") return [asked.s, asked.t];
  if ("s" in asked) return [asked.s];
  return [(asked as { n: number }).n];
}

/** Inputs where code goes wrong that is right for most. */
const EDGES: Partial<Record<Algorithm, string[]>> = {
  "binary-search": ["input: 4\ntarget: 4", "input: 1 3 5\ntarget: 5", "input: 1 3 5\ntarget: 1", "input: 1 3\ntarget: 9"],
  "pair-sum": ["input: 1 2\ntarget: 3", "input: 4 6\ntarget: 8", "input: 1 2 9\ntarget: 4"],
  "window-sum": ["size: 1\ninput: -5", "size: 2\ninput: -4 -2 -7", "size: 3\ninput: 1 2 3", "size: 2\ninput: 1 2 9 8", "size: 2\ninput: 1 -5 3"],
  "longest-unique": ["input: a", "input: abba", "input: aaa", "input: abcd"],
  brackets: ["input: (", "input: )", "input: ([)]", "input: ()[]"],
  coins: ["input: 5\ntarget: 5", "input: 2 4\ntarget: 7", "input: 1 3 4\ntarget: 6"],
  rods: ["input: 5", "input: 0 0", "input: 1 5 8 9", "input: 3 5 8 9 10"],
  lis: ["input: 3", "input: 3 3 3", "input: 9 7 5", "input: 1 9 2 3"],
  lcs: ["input: A B", "input: AB AB", "input: ABBA BAB"],
  "subset-sum": ["input: 5\ntarget: 5", "input: 3\ntarget: 6", "input: 3 3\ntarget: 6", "input: 2 4\ntarget: 5"],
  fib: ["input: 0", "input: 1", "input: 2", "input: 3", "input: 4", "input: 5"],
  "fib-memo": ["input: 0", "input: 1", "input: 2", "input: 3", "input: 4", "input: 5", "input: 6"],
  subsets: ["input: a", "input: ab"],
  permutations: ["input: a", "input: ab"],
  queens: ["input: 2", "input: 3", "input: 4", "input: 5"],
};
const sortEdges = ["input: 7", "input: 2 1", "input: 2 2 1 2", "input: 5 4 3 2 1", "input: 1 2 3"];
/** The first two numbers of fib are too little to draw, though not to try. */
const canWatch = (block: string) => !/^run: fib.*\ninput: [01]$/.test(block);
const argsIn = (block: string) => (canWatch(block) ? argsFor(readBlock(block)) : [Number(block.at(-1))]);
/** The input the figure stands at, then others the code is held to: blocks, so that each can be watched too. */
export function casesFor(run: Algorithm, block: string): string[] {
  const edges = EDGES[run] ?? [...sortEdges, ...(["counting", "radix"].includes(run) ? ["input: 0 9 0"] : ["input: 3 -4 0 -9"])];
  const fresh = edges.length > 3 && /fib|queens/.test(run) ? [] : Array.from({ length: 5 }, () => freshBlock(run));
  const isShown = (other: string) => JSON.stringify(argsIn(other)) === JSON.stringify(argsIn(block));
  return [block, ...[...edges.map((rows) => `run: ${run}\n${rows}`), ...fresh].filter((other) => !isShown(other))];
}
export function pythonFor(run: Algorithm, code: string, cases: string[]): string {
  const known = codeOf(run === "fib-memo" ? "fib" : run).join("\n");
  const given = { kind: run, name: nameIn(run), code, known, cases: cases.map(argsIn) };
  // Words, numbers and lists are the same in JSON and in Python.
  return `${HARNESS}\nresult = run(${JSON.stringify(given)})`;
}

export type Cell = number | string | null;
export type Shown = number | string | { row: Cell[] } | { grid: Cell[][] };
interface Ended { end: "done" | "error" | "long" | "syntax" | "missing"; error?: string; line?: number | null; verb?: "leaves"; gave?: string; should?: string; right?: boolean }
/** What the harness gives back. */
export interface Told extends Ended {
  others?: { tried: number; bad?: Ended & { at: number } } | null;
  printed?: string;
  steps?: [line: number, frame: number, news: Record<string, Shown | null>, note?: ["on"] | ["call", ...string[]] | ["error" | "return" | "yield", string]][];
  frames?: [name: string, depth: number][];
  isCut?: boolean;
  looks?: Record<string, [list: string, name: string, more: number][]>;
  /** By line, the first and last line of what is done when it is true. */
  conditions?: Record<string, [number, number]>;
}

/** What came of it, in words; `bad` is the case to look at, when it is another than the one shown. */
export function outcomeOf(run: Algorithm, told: Told, cases: string[]): { isRight: boolean; say: string; bad?: string } {
  const name = nameIn(run);
  const went = ({ end, error, line, verb, gave, should }: Ended) =>
    end === "error" ? (/^RecursionError/.test(error!) ? "it calls itself more than 200 times deep, so it probably never ends." : `it stops${line ? ` at line ${line}` : ""} with ${error!.replace(/\.$/, "")}.`)
    : end === "long" ? "it goes on for more than 100,000 lines, so it may never end."
    : `it ${verb ?? "gives"} ${gave}, and should ${verb ? "leave" : "give"} ${should}.${gave === "None" ? " Is a return missing?" : ""}`;
  const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
  if (told.end === "syntax") return { isRight: false, say: `Python can't read this${told.line ? `: line ${told.line}` : ""}. ${told.error}` };
  if (told.end === "missing") return { isRight: false, say: `There is no function ${name}. Keep its name, so that it can be called.` };
  // It went wrong before the function was called.
  if (!told.steps || !told.right) return { isRight: false, say: capital(went(told)) };
  const bad = told.others?.bad;
  if (!bad) return { isRight: true, say: `Right: it ${told.verb ?? "gives"} ${told.gave}. It is right for ${told.others!.tried} other inputs too.` };
  const input = cases[bad.at]!.split("\n").slice(1).map((row) => row.replace(/^input: /, "")).join(", ");
  return { isRight: false, say: `Right for this input. For ${input}, ${went(bad)}`, ...(canWatch(cases[bad.at]!) ? { bad: cases[bad.at]! } : {}) };
}

export interface OwnStep {
  /** From 0. */
  line: number;
  say: string;
  /** In the order of `slots`; null for a list that isn't there now. */
  drawn: (Row | Grid | null)[];
  names: { name: string; value: string; isNew: boolean }[];
  /** Calls that haven't given back yet. */
  calls: number;
  moved: Moves;
}
export interface OwnRun { steps: OwnStep[]; slots: Slot[]; most: { calls: number } }
/** A list's place in the picture, with room for what it holds at any step. */
export interface Slot { name: string; as: "row" | "grid"; down: number; across: number; deepest: number; hasBars: boolean }
/** Lists that are drawn; more are told in words. */
const MOST_SLOTS = 5;
const isRow = (value: Shown | undefined): value is { row: Cell[] } => typeof value === "object" && "row" in value;
const isGrid = (value: Shown | undefined): value is { grid: Cell[][] } => typeof value === "object" && "grid" in value;
const listed = (cells: Cell[]) => cells.map((each) => each ?? "None").join(" ") || "empty";
const inWords = (value: Shown): string => (isRow(value) ? `[${value.row.map((each) => each ?? "None").join(", ")}]` : isGrid(value) ? `[${value.grid.map((row) => `[${row.map((each) => each ?? "None").join(", ")}]`).join(", ")}]` : String(value));

/** The steps to draw, from what was written down. */
export function ownRun(run: Algorithm, told: Told): OwnRun {
  const { steps = [], frames = [], looks = {}, conditions = {} } = told;
  const pairs = Object.values(looks).flat();
  const first = OWN[run]![0].slice(OWN[run]![0].indexOf("(") + 1, -1).split(", ")[0]!;
  const slots: Slot[] = [];
  for (const [, , news] of steps) for (const [name, value] of Object.entries(news)) {
    if (!isRow(value ?? undefined) && !isGrid(value ?? undefined)) continue;
    let slot = slots.find((each) => each.name === name);
    if (!slot) {
      if (slots.length === MOST_SLOTS) continue;
      slots.push((slot = { name, as: "row", down: 1, across: 1, deepest: 0, hasBars: SORTS.includes(run) && name === first }));
    }
    if (isRow(value!)) slot.across = Math.max(slot.across, value.row.length);
    else if (isGrid(value!)) Object.assign(slot, { as: "grid", hasBars: false, down: Math.max(slot.down, value.grid.length), across: Math.max(slot.across, ...value.grid.map((row) => row.length)) });
  }
  const states: Record<string, Shown>[] = [];
  const all = steps.map(([line, frame, news, note], index): OwnStep => {
    const isFirst = !states[frame];
    const before = states[frame] ?? {};
    const now = { ...before };
    for (const [name, value] of Object.entries(news)) if (value === null) delete now[name]; else now[name] = value;
    states[frame] = now;
    const [fn, calls] = frames[frame]!;
    const moved: Moves = {};
    const said: string[] = [];
    const isNews = !isFirst && note?.[0] !== "call";
    const drawn = slots.map((slot, s): Row | Grid | null => {
      const value = now[slot.name];
      const old = before[slot.name];
      if (slot.as === "grid") {
        const cells = isGrid(value) ? value.grid : isRow(value) && !value.row.length ? [] : null;
        const was = isGrid(old) ? old.grid : [];
        return cells && {
          name: slot.name, down: Array.from({ length: slot.down }, (_, i) => i), across: Array.from({ length: slot.across }, (_, i) => i),
          cells: Array.from({ length: slot.down }, (_, i) => cells[i] ?? []),
          marks: Array.from({ length: slot.down }, (_, i) => (cells[i] ?? []).map((each, j): Mark | undefined => (isNews && slot.name in news && was[i]?.[j] !== each ? "lit" : undefined))),
        };
      }
      if (!isRow(value)) return null;
      const changed = isNews && isRow(old) && slot.name in news ? value.row.flatMap((each, i) => (old.row[i] !== each ? [i] : [])) : [];
      const [a, b] = changed;
      if (changed.length === 2 && isRow(old) && old.row[a!] === value.row[b!] && old.row[b!] === value.row[a!]) Object.assign(moved, { [`r${s}:${a}`]: `r${s}:${b}`, [`r${s}:${b}`]: `r${s}:${a}` });
      // Where the line looked, with the names as they were, when it changes nothing here.
      const looked = changed.length ? [] : (looks[line] ?? []).flatMap(([list, name, more]) => (list === slot.name && typeof before[name] === "number" ? [(before[name] as number) + more] : []));
      const at = Object.fromEntries(pairs.flatMap(([list, name]) => { const place = now[name]; return list === slot.name && typeof place === "number" && place >= 0 && place < value.row.length ? [[name, place]] : []; }));
      slot.deepest = Math.max(slot.deepest, ...Object.values(at).map((place, _, places) => places.filter((each) => each === place).length));
      return { name: slot.name, cells: value.row, marks: value.row.map((_, i) => (changed.includes(i) || looked.includes(i) ? "lit" : undefined)), at, room: slot.across, hasBars: slot.hasBars };
    });
    for (const [name, value] of isNews ? Object.entries(news) : []) {
      const old = before[name];
      if (value === null) said.push(`${name} is gone.`);
      else if (isRow(value) && isRow(old) && value.row.length === old.row.length) {
        const changed = value.row.flatMap((each, i) => (old.row[i] !== each ? [i] : []));
        said.push(changed.length < 3 ? changed.map((i) => `${name}[${i}] is now ${value.row[i] ?? "None"}.`).join(" ") : `${name} is now ${listed(value.row)}.`);
      } else if (isRow(value) && isRow(old) && value.row.length === old.row.length + 1 && old.row.every((each, i) => each === value.row[i])) said.push(`${name} gets ${value.row.at(-1) ?? "None"} at its end.`);
      else said.push(isGrid(value) ? `${name} changes.` : isRow(value) ? `${name} is now ${listed(value.row)}.` : `${name} is now ${value}.`);
    }
    if (note?.[0] === "call") said.push(`${index ? "Calls " : ""}${fn}(${note.slice(1).filter((name) => name in now).map((name) => `${name} = ${inWords(now[name]!)}`).join(", ")})${index ? "" : " is called"}.`);
    if (note?.[0] === "on") said.push(`${fn} goes on.`);
    if (note?.[0] === "yield") said.push(`${fn} yields ${note[1]}.`);
    if (note?.[0] === "return") said.push(`${fn} gives back ${note[1]}.`);
    if (note?.[0] === "error") said.push(`This stops with ${note[1].replace(/\.$/, "")}.`);
    const next = steps[index + 1];
    const body = conditions[line];
    if (!said.length && next && body) said.push(next[0] >= body[0] && next[0] <= body[1] ? "That is true." : "That is false.");
    const names = Object.entries(now).filter(([name]) => !slots.some((slot, s) => slot.name === name && drawn[s])).map(([name, value]) => ({ name, value: inWords(value), isNew: isNews && name in news }));
    return { line: line - 1, say: said.join(" ") || "Nothing shown here changes.", drawn, names, calls, moved };
  });
  return { steps: all, slots, most: { calls: Math.max(1, ...all.map(({ calls }) => calls)) } };
}
/** What a step's picture shows, for who can't see it. */
export const ownInWords = ({ drawn, names }: OwnStep) => [
  ...drawn.flatMap((each) => (!each ? [] : "down" in each ? [`${each.name}: ${each.cells.map((row, i) => `${i}: ${listed(row)}`).join("; ")}.`] : [`${each.name}: ${listed(each.cells)}${Object.entries(each.at ?? {}).map(([name, at]) => `, ${name} = ${at}`).join("")}.`])),
  ...(names.length ? [`${names.map(({ name, value }) => `${name} = ${value}`).join(", ")}.`] : []),
].join(" ");

/** Code the learner wrote, by algorithm, the latest last: as much as there is room to keep. */
export type Codes = [Algorithm, string][];
export const MOST_CODE = 6000;
const MOST_KEPT = 20_000;
export function codesIn(kept: unknown): Codes {
  return Array.isArray(kept) ? kept.filter((each): each is Codes[number] => Array.isArray(each) && typeof each[0] === "string" && Object.hasOwn(OWN, each[0]) && typeof each[1] === "string" && each[1].length <= MOST_CODE) : [];
}
export function withCode(codes: Codes, run: Algorithm, code: string): Codes {
  const all: Codes = [...codes.filter(([each]) => each !== run), ...(code === stubOf(run) ? [] : [[run, code] as Codes[number]])];
  while (JSON.stringify(all).length > MOST_KEPT) all.shift();
  return all;
}
