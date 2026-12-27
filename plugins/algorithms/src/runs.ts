import type { Asked, Operation } from "./block.ts";
import { namedLines } from "./code.ts";

/** How a cell stands: in use at this step, settled for good, or out of the running. */
export type Mark = "lit" | "done" | "dim";
export interface Row {
  name: string;
  cells: (number | string | null)[];
  marks: (Mark | undefined)[];
  /** The code's own names for places in it. */
  at?: Record<string, number>;
  /** Drawn with its values as bars too: how far it is from sorted shows at a look. */
  hasBars?: boolean;
  /** One value with a name, not a list with places. */
  isOne?: boolean;
}
/** Where a value came from at this step, by where it is now: a cell is `r0:3` (row 0, place 3) or, in the lists, `l2:0`. */
export type Moves = Record<string, string>;
/** Lists under one another: a hash table's chains, a radix sort's buckets. */
export interface Lists {
  name: string;
  lists: number[][];
  /** The list in use, and the item in it. */
  lit?: { list: number; item?: number };
}
export interface Step {
  /** The line of the code, from 0. */
  line: number;
  say: string;
  rows: Row[];
  lists?: Lists;
  /** What is counted, so far. */
  counts: Record<string, number>;
  moved?: Moves;
  /** Which of the run's `todo` this step is part of. */
  doing?: number;
}
export interface Run {
  steps: Step[];
  /** What the code gives back; for a hash table, what each `get` did. */
  result: string;
  /** What it was asked to do, when that isn't in the picture: a target, or a hash table's operations. */
  todo?: string[];
}
/** The most of the code's names that can stand at one place, whatever the input: its room is kept from the start, and tells nothing of the run. */
export const NAMES_AT_ONE: Record<Asked["run"], number> = {
  insertion: 2, selection: 2, bubble: 1, merge: 1, quick: 2, counting: 0, radix: 0, "binary-search": 3, "pair-sum": 2, "window-sum": 1, "longest-unique": 2, "hash-chaining": 0, "hash-probing": 1,
};

type Marked = Partial<Record<Mark, (i: number) => boolean>>;
const only = (...places: number[]) => (i: number) => places.includes(i);
const between = (from: number, to: number) => (i: number) => i >= from && i < to;

function row(name: string, cells: Row["cells"], marked: Marked = {}, at?: Record<string, number>): Row {
  const marks = cells.map((_, i) => (["lit", "done", "dim"] as const).find((mark) => marked[mark]?.(i)));
  return { name, cells: [...cells], marks, ...(at ? { at } : {}) };
}

const bars = (each: Row): Row => ({ ...each, hasBars: true });
const held = (name: string, value: number | null): Row => ({ ...row(name, [value], { lit: () => value !== null }), isOne: true });
const swapped = (i: number, j: number): Moves => (i === j ? {} : { [`r0:${i}`]: `r0:${j}`, [`r0:${j}`]: `r0:${i}` });

class Recorder {
  doing: number | undefined;
  readonly steps: Step[] = [];
  readonly counts: Record<string, number>;
  readonly #lines: Map<string, number>;
  constructor(run: Asked["run"], ...counted: string[]) {
    this.#lines = namedLines(run);
    this.counts = Object.fromEntries(counted.map((name) => [name, 0]));
  }
  count(name: string, by = 1) {
    this.counts[name]! += by;
  }
  step(line: string, say: string, rows: Row[], { lists, moved }: { lists?: Lists; moved?: Moves } = {}) {
    const at = this.#lines.get(line);
    if (at === undefined) throw new Error(`No line ${line}`);
    this.steps.push({ line: at, say, rows, counts: { ...this.counts }, ...(lists ? { lists: { ...lists, lists: lists.lists.map((list) => [...list]) } } : {}), ...(moved ? { moved } : {}), ...(this.doing === undefined ? {} : { doing: this.doing }) });
  }
}

const COMPARED = "Comparisons";
const WRITTEN = "Writes to a";
const all = () => true;
const times = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

type Sort = Extract<Asked, { run: "insertion" | "selection" | "bubble" | "merge" | "quick" | "counting" | "radix" }>["run"];
const SORTS: Record<Sort, (a: number[]) => { r: Recorder; out: number[] }> = {
  insertion(a) {
    const r = new Recorder("insertion", COMPARED, WRITTEN);
    const show = (x: number | null, marked: Marked, at?: Record<string, number>) => [bars(row("a", a, marked, at)), held("x", x)];
    r.step("start", "One value is sorted by itself. Each of the others is put in its place among those before it.", show(null, { done: only(0) }));
    for (let i = 1; i < a.length; i++) {
      const x = a[i]!;
      r.step("take", `Take x = ${x} out of place ${i}.`, show(x, { lit: only(i), done: between(0, i) }, { i }), { moved: { "r1:0": `r0:${i}` } });
      let j = i;
      while (j > 0) {
        r.count(COMPARED);
        const isMore = a[j - 1]! > x;
        r.step("compare", `Is ${a[j - 1]} more than x = ${x}? ${isMore ? "Yes: it moves right." : "No: x goes after it."}`, show(x, { lit: only(j - 1), done: between(0, i + 1) }, { i, j }));
        if (!isMore) break;
        a[j] = a[j - 1]!;
        r.count(WRITTEN);
        r.step("shift", `${a[j]} moves one place right, to place ${j}.`, show(x, { lit: only(j), done: between(0, i + 1) }, { i, j }), { moved: { [`r0:${j}`]: `r0:${j - 1}` } });
        j--;
      }
      a[j] = x;
      r.count(WRITTEN);
      r.step("put", `x = ${x} goes in place ${j}. The first ${i + 1} are sorted.`, show(null, { lit: only(j), done: between(0, i + 1) }, { i, j }), { moved: { [`r0:${j}`]: "r1:0" } });
    }
    r.step("done", "Every value is in its place.", show(null, { done: all }));
    return { r, out: a };
  },
  selection(a) {
    const r = new Recorder("selection", COMPARED, WRITTEN);
    r.step("start", "Find the smallest value that is left, put it first, and go on with the rest.", [bars(row("a", a))]);
    for (let i = 0; i < a.length - 1; i++) {
      let low = i;
      const done = between(0, i);
      r.step("first", `Place ${i} is next. The smallest seen so far is ${a[low]}.`, [bars(row("a", a, { lit: only(i), done }, { i, low }))]);
      for (let j = i + 1; j < a.length; j++) {
        r.count(COMPARED);
        const isLess = a[j]! < a[low]!;
        r.step("compare", `Is ${a[j]} less than ${a[low]}? ${isLess ? "Yes." : "No."}`, [bars(row("a", a, { lit: only(j, low), done }, { i, low, j }))]);
        if (isLess) {
          low = j;
          r.step("lower", `${a[low]} is the smallest so far.`, [bars(row("a", a, { lit: only(low), done }, { i, low, j }))]);
        }
      }
      [a[i], a[low]] = [a[low]!, a[i]!];
      r.count(WRITTEN, 2);
      r.step("swap", low === i ? `${a[i]} is in place already: it is swapped with itself.` : `Swap: ${a[i]} goes to place ${i}, and ${a[low]} to place ${low}.`, [bars(row("a", a, { lit: only(i, low), done }, { i, low }))], { moved: swapped(i, low) });
    }
    r.step("done", "The last value left is the largest: every value is in its place.", [bars(row("a", a, { done: all }))]);
    return { r, out: a };
  },
  bubble(a) {
    const r = new Recorder("bubble", COMPARED, WRITTEN);
    r.step("start", "Neighbors in the wrong order are swapped, so each pass carries the largest value left to the end.", [bars(row("a", a))]);
    for (let end = a.length - 1; end > 0; end--) {
      let swaps = 0;
      const done = (i: number) => i > end;
      for (let j = 0; j < end; j++) {
        r.count(COMPARED);
        const isMore = a[j]! > a[j + 1]!;
        r.step("compare", `Is ${a[j]} more than ${a[j + 1]}? ${isMore ? "Yes: they swap." : "No: they stay."}`, [bars(row("a", a, { lit: only(j, j + 1), done }, { j, end }))]);
        if (!isMore) continue;
        [a[j], a[j + 1]] = [a[j + 1]!, a[j]!];
        r.count(WRITTEN, 2);
        swaps++;
        r.step("swap", `${a[j]} and ${a[j + 1]} have swapped.`, [bars(row("a", a, { lit: only(j, j + 1), done }, { j, end }))], { moved: swapped(j, j + 1) });
      }
      r.step("pass", swaps ? `The pass is over: ${times(swaps, "swap")}, and ${a[end]} is in its place.` : "A pass with no swaps: everything is in order, so it stops.", [bars(row("a", a, { done: swaps ? (i) => i >= end : all }, { end }))]);
      if (!swaps) break;
    }
    r.step("done", "Every value is in its place.", [bars(row("a", a, { done: all }))]);
    return { r, out: a };
  },
  merge(a) {
    const r = new Recorder("merge", COMPARED, WRITTEN);
    r.step("start", "Sort each half by itself, then merge the two.", [bars(row("a", a)), row("out", a.map(() => null))]);
    const sort = (lo: number, hi: number) => {
      if (hi - lo < 2) return;
      const mid = (lo + hi) >> 1;
      const dim = (i: number) => i < lo || i >= hi;
      const show = (out: number[], lit: number[], at: Record<string, number>) => [bars(row("a", a, { lit: only(...lit), dim }, at)), row("out", a.map((_, i) => out[i] ?? null), { lit: only(out.length - 1), dim: (i) => i >= hi - lo })];
      r.step("split", `Split places ${lo} to ${hi - 1}: ${a.slice(lo, mid).join(" ")} and ${a.slice(mid, hi).join(" ")}.`, show([], [], { lo, mid }));
      sort(lo, mid);
      sort(mid, hi);
      const out: number[] = [];
      let [i, j] = [lo, mid];
      r.step("halves", `Both halves are sorted: ${a.slice(lo, mid).join(" ")} and ${a.slice(mid, hi).join(" ")}. Merge them.`, show(out, [i, j], { i, j }));
      while (i < mid && j < hi) {
        r.count(COMPARED);
        const isLeft = a[i]! <= a[j]!;
        r.step("compare", `Is ${a[i]} at most ${a[j]}? ${isLeft ? (a[i] === a[j] ? "Yes, they are equal: the left one goes first, so equal values keep their order." : "Yes: the left one goes next.") : "No: the right one goes next."}`, show(out, [i, j], { i, j }));
        out.push(isLeft ? a[i++]! : a[j++]!);
        r.step(isLeft ? "left" : "right", `${out.at(-1)} goes to out.`, show(out, [isLeft ? i - 1 : j - 1], isLeft ? { i: i - 1, j } : { i, j: j - 1 }), { moved: { [`r1:${out.length - 1}`]: `r0:${isLeft ? i - 1 : j - 1}` } });
      }
      const rest = [...a.slice(i, mid), ...a.slice(j, hi)];
      const moved = Object.fromEntries(rest.map((_, k) => [`r1:${out.length + k}`, `r0:${(i < mid ? i : j) + k}`]));
      out.push(...rest);
      r.step("rest", `One half is used up. What is left of the other follows as it is: ${rest.join(" ")}.`, show(out, [], {}), { moved });
      a.splice(lo, hi - lo, ...out);
      r.count(WRITTEN, hi - lo);
      r.step("back", `out is copied back: places ${lo} to ${hi - 1} are sorted.`, [bars(row("a", a, { ...(hi - lo === a.length ? { done: all } : { lit: between(lo, hi) }), dim })), row("out", a.map((_, k) => out[k] ?? null), { dim: (k) => k >= hi - lo })], { moved: Object.fromEntries(out.map((_, k) => [`r0:${lo + k}`, `r1:${k}`])) });
    };
    sort(0, a.length);
    return { r, out: a };
  },
  quick(a) {
    const r = new Recorder("quick", COMPARED, WRITTEN);
    const placed = new Set<number>();
    const done = (i: number) => placed.has(i);
    r.step("start", "Pick a pivot, put what is less than it on its left, and do the same on each side.", [bars(row("a", a))]);
    const sort = (lo: number, hi: number) => {
      if (lo === hi) placed.add(lo);
      if (lo >= hi) return;
      const pivot = a[hi]!;
      const dim = (i: number) => i < lo || i > hi;
      r.step("pivot", `Places ${lo} to ${hi}: the last value, ${pivot}, is the pivot.`, [bars(row("a", a, { lit: only(hi), done, dim }, { lo, hi }))]);
      let i = lo;
      for (let j = lo; j < hi; j++) {
        r.count(COMPARED);
        const isLess = a[j]! < pivot;
        r.step("compare", `Is ${a[j]} less than the pivot, ${pivot}? ${isLess ? "Yes." : "No: it stays."}`, [bars(row("a", a, { lit: only(j, hi), done, dim }, { i, j, hi }))]);
        if (!isLess) continue;
        [a[i], a[j]] = [a[j]!, a[i]!];
        r.count(WRITTEN, 2);
        r.step("swap", i === j ? `${a[i]} is on the left side already: it is swapped with itself, and i moves on.` : `${a[i]} swaps with ${a[j]}, and i moves on.`, [bars(row("a", a, { lit: only(i, j), done, dim }, { i, j, hi }))], { moved: swapped(i, j) });
        i++;
      }
      [a[i], a[hi]] = [a[hi]!, a[i]!];
      r.count(WRITTEN, 2);
      placed.add(i);
      r.step("place", `The pivot, ${pivot}, goes to place ${i}: less on its left, the rest on its right. It never moves again.`, [bars(row("a", a, { done, dim }, { i }))], { moved: swapped(i, hi) });
      sort(lo, i - 1);
      sort(i + 1, hi);
    };
    sort(0, a.length - 1);
    if (a.length > 1) r.steps.push({ ...r.steps.at(-1)!, say: "Every value is in its place.", rows: [bars(row("a", a, { done: all }))], moved: {} });
    return { r, out: a };
  },
  counting(a) {
    const r = new Recorder("counting", COMPARED, "Writes to count", "Writes to out");
    const count: number[] = [];
    const out: (number | null)[] = a.map(() => null);
    const show = (lit: { a?: number; count?: number[]; out?: number }) => [row("a", a, { lit: (i) => i === lit.a }), row("count", count, { lit: only(...(lit.count ?? [])) }), row("out", out, { lit: (i) => i === lit.out, done: (i) => out[i] !== null })];
    count.push(...Array<number>(Math.max(...a) + 1).fill(0));
    r.step("start", "Count how often each value is there. That says where each one goes, with no two values compared.", [row("a", a), row("count", count.map(() => null)), row("out", out)]);
    r.step("zeros", `One count for each value from 0 to ${count.length - 1}.`, show({}));
    a.forEach((x, i) => {
      count[x]!++;
      r.count("Writes to count");
      r.step("tally", `A ${x}: count[${x}] is now ${count[x]}.`, show({ a: i, count: [x] }));
    });
    for (let v = 1; v < count.length; v++) {
      count[v]! += count[v - 1]!;
      r.count("Writes to count");
      r.step("add", `Add the count before it: ${times(count[v]!, "value")} ${count[v] === 1 ? "is" : "are"} ${v} or less.`, show({ count: [v - 1, v] }));
    }
    r.step("out", "Now each value's place can be read off its count. From the last one back, so equal values keep their order.", show({}));
    for (let i = a.length - 1; i >= 0; i--) {
      const x = a[i]!;
      const place = --count[x]!;
      out[place] = x;
      r.count("Writes to count");
      r.count("Writes to out");
      r.step("place", `count[${x}] goes down to ${place}: this ${x} goes to place ${place}.`, show({ a: i, count: [x], out: place }), { moved: { [`r2:${place}`]: `r0:${i}` } });
    }
    r.step("done", "Sorted, and no two values were compared.", show({}));
    return { r, out: out as number[] };
  },
  radix(a) {
    const r = new Recorder("radix", COMPARED, "Put in buckets");
    const empty = () => Array.from({ length: 10 }, (): number[] => []);
    r.step("start", "Sort by the last digit, then the one before it, and so on. Each pass keeps the order of the one before.", [row("a", a)], { lists: { name: "buckets", lists: empty() } });
    let now = a;
    for (let place = 1; Math.floor(Math.max(...now) / place) > 0; place *= 10) {
      const digits = place === 1 ? "ones" : place === 10 ? "tens" : "hundreds";
      const lists = empty();
      r.step("empty", `The ${digits} digit: ten empty buckets.`, [row("a", now)], { lists: { name: "buckets", lists } });
      now.forEach((x, i) => {
        const digit = Math.floor(x / place) % 10;
        lists[digit]!.push(x);
        r.count("Put in buckets");
        r.step("drop", `The ${digits} digit of ${x} is ${digit}: it goes in bucket ${digit}.`, [row("a", now, { lit: only(i), dim: (k) => k < i })], { lists: { name: "buckets", lists, lit: { list: digit, item: lists[digit]!.length - 1 } }, moved: { [`l${digit}:${lists[digit]!.length - 1}`]: `r0:${i}` } });
      });
      now = lists.flat();
      r.step("collect", `Take them out, bucket 0 first: in order by the ${digits} digit.`, [row("a", now, { lit: all })], { lists: { name: "buckets", lists: empty() }, moved: Object.fromEntries(lists.flatMap((list, d) => list.map((_, k) => `l${d}:${k}`)).map((from, k) => [`r0:${k}`, from])) });
    }
    r.step("done", "No digits are left: sorted, and no two values were compared.", [row("a", now, { done: all })], { lists: { name: "buckets", lists: empty() } });
    return { r, out: now };
  },
};

function binarySearch(a: number[], target: number): Run {
  const r = new Recorder("binary-search", "Values looked at");
  const todo = [`target ${target}`];
  let [lo, hi] = [0, a.length - 1];
  const dim = (i: number) => i < lo || i > hi;
  r.step("start", `Look for ${target}. It can be anywhere from place ${lo} to ${hi}.`, [row("a", a, {}, { lo, hi })]);
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    r.count("Values looked at");
    r.step("middle", `The middle of ${lo} and ${hi} is ${mid}. a[${mid}] is ${a[mid]}.`, [row("a", a, { lit: only(mid), dim }, { lo, mid, hi })]);
    if (a[mid] === target) {
      r.step("found", `${target} is at place ${mid}.`, [row("a", a, { done: only(mid), dim }, { mid })]);
      return { steps: r.steps, result: String(mid), todo };
    }
    const isLess = a[mid]! < target;
    if (isLess) lo = mid + 1;
    else hi = mid - 1;
    const left = hi - lo + 1;
    r.step(isLess ? "right" : "left", `${a[mid]} is ${isLess ? "less" : "more"} than ${target}, so it and everything ${isLess ? "before" : "after"} it is out. ${left ? `${times(left, "value")} left.` : "Nothing is left."}`, [row("a", a, { dim }, left ? { lo, hi } : {})]);
  }
  r.step("none", `${target} isn't there: the answer is -1.`, [row("a", a, { dim: all })]);
  return { steps: r.steps, result: "-1", todo };
}

function pairSum(a: number[], target: number): Run {
  const r = new Recorder("pair-sum", "Sums");
  const todo = [`target ${target}`];
  let [i, j] = [0, a.length - 1];
  const dim = (k: number) => k < i || k > j;
  r.step("start", `Find two values that add up to ${target}: start with the smallest and the largest.`, [row("a", a, { lit: only(i, j) }, { i, j })]);
  while (i < j) {
    const total = a[i]! + a[j]!;
    r.count("Sums");
    r.step("add", `${a[i]} + ${a[j]} = ${total}, ${total === target ? "which is it." : `${total < target ? "less" : "more"} than ${target}.`}`, [row("a", a, { lit: only(i, j), dim }, { i, j })]);
    if (total === target) {
      r.step("found", `The pair is at places ${i} and ${j}.`, [row("a", a, { done: only(i, j), dim }, { i, j })]);
      return { steps: r.steps, result: `${i} ${j}`, todo };
    }
    if (total < target) {
      r.step("up", `${a[i]} is too small even with the largest one left, so i moves up.`, [row("a", a, { lit: only(++i, j), dim }, { i, j })]);
    } else {
      r.step("down", `${a[j]} is too large even with the smallest one left, so j moves down.`, [row("a", a, { lit: only(i, --j), dim }, { i, j })]);
    }
  }
  r.step("none", `The pointers have met: no two values add up to ${target}.`, [row("a", a, { dim: all })]);
  return { steps: r.steps, result: "None", todo };
}

function windowSum(a: number[], size: number): Run {
  const r = new Recorder("window-sum", "Additions and subtractions");
  let total = a.slice(0, size).reduce((sum, x) => sum + x, 0);
  let [best, from] = [total, 0];
  const show = (end: number, line: string, say: string) => r.step(line, say, [row("a", a, { lit: between(end - size + 1, end + 1) }, { end })]);
  r.step("start", `Find the best sum of ${times(size, "value")} in a row. Add up the first window once, then change that sum as the window slides.`, [row("a", a)]);
  r.count("Additions and subtractions", size - 1);
  show(size - 1, "first", `The first ${size === 1 ? "value is" : `${size} add up to`} ${total}. That is the best so far.`);
  for (let end = size; end < a.length; end++) {
    const [old, before] = [a[end - size]!, total];
    total += a[end]! - old;
    r.count("Additions and subtractions", 2);
    show(end, "slide", `${a[end]} comes in and ${old} goes out: ${before} + ${bracketed(a[end]!)} − ${bracketed(old)} = ${total}. ${total > best ? "" : `Not more than ${best}.`}`.trim());
    if (total > best) {
      [best, from] = [total, end - size + 1];
      show(end, "better", `${best} is the best so far.`);
    }
  }
  r.step("done", `The best sum is ${best}, from place ${from} to ${from + size - 1}.`, [row("a", a, { done: between(from, from + size) })]);
  return { steps: r.steps, result: String(best), todo: [`size ${size}`] };
}
const bracketed = (n: number) => (n < 0 ? `(${n})` : String(n));

function longestUnique(s: string): Run {
  const r = new Recorder("longest-unique", "Letters read");
  const last = new Map<string, number>();
  let [start, best, from] = [0, 0, 0];
  const show = (line: string, say: string, end: number) => r.step(line, say, [row("s", [...s], { lit: between(start, end + 1) }, { start, end })]);
  r.step("start", "The window grows to the right. When a letter comes that is in it already, its left end jumps past that one.", [row("s", [...s])]);
  [...s].forEach((ch, end) => {
    r.count("Letters read");
    const before = last.get(ch) ?? -1;
    if (before >= start) {
      start = before + 1;
      show("jump", `${ch} is in the window already, at place ${before}: the window now starts at ${start}.`, end);
    }
    last.set(ch, end);
    const length = end - start + 1;
    if (length > best) [best, from] = [length, start];
    show("measure", `The window is ${s.slice(start, end + 1)}, ${length} long. The best so far is ${best}.`, end);
  });
  r.step("done", `The longest part with no letter twice is ${best} long: ${s.slice(from, from + best)}.`, [row("s", [...s], { done: between(from, from + best) })]);
  return { steps: r.steps, result: String(best) };
}

const toDo = (operations: Operation[], size: number) => `An empty table with ${size} slots. To do: ${operations.map(({ does, key }) => `${does} ${key}`).join(", ")}.`;
const saidOf = (does: string, key: number) => (does === "put" ? `Put ${key} in` : does === "get" ? `Look for ${key}` : `Delete ${key}`);

function chaining({ operations, size }: Extract<Asked, { size: number; operations: unknown }>): Run {
  const r = new Recorder("hash-chaining", "Keys compared");
  const table = Array.from({ length: size }, (): number[] => []);
  const got: string[] = [];
  const show = (line: string, say: string, lit: Lists["lit"], moved: Moves = {}) => r.step(line, say, [], { lists: { name: "table", lists: table, ...(lit ? { lit } : {}) }, moved });
  show("start", toDo(operations, size), undefined);
  for (const [doing, { does, key }] of operations.entries()) {
    r.doing = doing;
    const list = key % size;
    const chain = table[list]!;
    show("slot", `${saidOf(does, key)}: ${key} % ${size} = ${list}, so it belongs in slot ${list}.`, { list });
    let item = -1;
    for (let i = 0; i < chain.length && item < 0; i++) {
      r.count("Keys compared");
      if (chain[i] === key) item = i;
      show("compare", `Is ${chain[i]} the key ${key}? ${item < 0 ? "No." : "Yes."}`, { list, item: i });
    }
    const isThere = item >= 0;
    if (!isThere) show("none", chain.length ? "The end of the chain: it isn't there." : "The chain is empty: it isn't there.", { list });
    if (does === "get") {
      got.push(isThere ? "True" : "False");
      show("get", isThere ? `${key} is in the table.` : `${key} isn't in the table.`, isThere ? { list, item } : { list });
    } else if (does === "put") {
      if (isThere) show("put", `${key} is in the table already: nothing changes.`, { list, item });
      else {
        chain.push(key);
        show("add", chain.length > 1 ? `A collision: ${key} joins the chain of slot ${list}, now ${chain.length} long.` : `${key} goes in slot ${list}.`, { list, item: chain.length - 1 });
      }
    } else if (isThere) {
      chain.splice(item, 1);
      show("remove", `${key} is taken out of the chain.`, { list }, Object.fromEntries(chain.slice(item).map((_, k) => [`l${list}:${item + k}`, `l${list}:${item + k + 1}`])));
    } else show("delete", `${key} isn't in the table: nothing changes.`, { list });
  }
  return { steps: r.steps, result: got.join(" "), todo: operations.map(({ does, key }) => `${does} ${key}`) };
}

const GONE = "gone";
function probing({ operations, size }: Extract<Asked, { size: number; operations: unknown }>): Run {
  const r = new Recorder("hash-probing", "Slots looked at");
  const table: (number | string | null)[] = Array(size).fill(null);
  const got: string[] = [];
  const show = (line: string, say: string, i?: number) => r.step(line, say, [row("table", table, { lit: (k) => k === i, dim: (k) => table[k] === GONE }, i === undefined ? {} : { i })]);
  show("start", toDo(operations, size));
  for (const [doing, { does, key }] of operations.entries()) {
    r.doing = doing;
    let free: number | null = null;
    let at: number | null = null;
    let i = key % size;
    let isOver = false;
    for (let step = 0; step < size && !isOver; step++) {
      i = (key + step) % size;
      r.count("Slots looked at");
      const there = table[i];
      show("slot", `${step ? "On to the next slot" : `${saidOf(does, key)}: ${key} % ${size} = ${i}`}. Slot ${i} ${there === null ? "is empty" : there === GONE ? "had a key that was deleted" : `has ${there}`}.`, i);
      if (there === null) {
        free ??= i;
        show("none", `An empty slot ends the search: ${key} isn't there.`, i);
        isOver = true;
      } else if (there === key) {
        at = i;
        show("found", "That is the key.", i);
        isOver = true;
      } else if (there === GONE && free === null) {
        free = i;
        const isLast = step === size - 1;
        show("gone", does === "put" ? `${key} could go here${isLast ? "" : ", but it may be further on already, so the search goes on"}.` : isLast ? "It was the last slot to look at." : `${key} may still be further on, so the search goes on.`, i);
      }
    }
    if (!isOver) show("full", `Every slot was looked at: ${key} isn't there.`, i);
    if (does === "get") {
      got.push(at === null ? "False" : "True");
      show("get", at === null ? `${key} isn't in the table.` : `${key} is in the table.`, at ?? undefined);
    } else if (does === "put") {
      if (at !== null) show("put", `${key} is in the table already: nothing changes.`, at);
      else if (free === null) show("put", `The table is full: ${key} can't go in. A real table grows before that.`);
      else {
        table[free] = key;
        show("add", `${key} goes in slot ${free}${free === key % size ? "" : `, not its own slot ${key % size}`}.`, free);
      }
    } else if (at !== null) {
      table[at] = GONE;
      show("remove", `Slot ${at} is marked "gone", not empty: an empty slot would end later searches too soon.`, at);
    } else show("delete", `${key} isn't in the table: nothing changes.`);
  }
  return { steps: r.steps, result: got.join(" "), todo: operations.map(({ does, key }) => `${does} ${key}`) };
}

export function runOf(asked: Asked): Run {
  switch (asked.run) {
    case "binary-search":
      return binarySearch(asked.a, asked.target);
    case "pair-sum":
      return pairSum(asked.a, asked.target);
    case "window-sum":
      return windowSum(asked.a, asked.size);
    case "longest-unique":
      return longestUnique(asked.s);
    case "hash-chaining":
      return chaining(asked);
    case "hash-probing":
      return probing(asked);
    default: {
      const { r, out } = SORTS[asked.run]([...asked.a]);
      return { steps: r.steps, result: out.join(" ") };
    }
  }
}
