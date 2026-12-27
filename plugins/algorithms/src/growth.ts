import { named, Unreadable } from "./block.ts";
import type { Asked, Operation } from "./block.ts";
import type { Algorithm } from "./code.ts";
import { runOf } from "./runs.ts";
import { colors, lineColors } from "./theme.ts";
import { text } from "./tiles.ts";

/** How an algorithm's work grows with n: what is counted at each size is counted by running it, and drawn beside the curves it is held to. */
export const ORDERS = ["random", "sorted", "reversed"] as const;
export type Order = (typeof ORDERS)[number];

export const CURVES = {
  "log n": (n: number) => Math.log2(n),
  n: (n: number) => n,
  "n log n": (n: number) => n * Math.log2(n),
  "n²": (n: number) => n * n,
  "2ⁿ": (n: number) => 2 ** n,
  "n!": (n: number) => Array.from({ length: n }, (_, i) => i + 1).reduce((all, each) => all * each, 1),
};
export type Curve = keyof typeof CURVES;
const DASHES: Record<Curve, string> = { "log n": "1.5 4", n: "12 3", "n log n": "7 3 1.5 3", "n²": "6 4", "2ⁿ": "6 4", "n!": "7 3 1.5 3" };

/** The numbers from 1 to 64, each once, in an order that is always the same: a longer list starts as a shorter one does. */
const SHUFFLED = Array.from({ length: 64 }, (_, i) => i + 1);
let chance = 7;
for (let i = SHUFFLED.length - 1; i > 0; i--) {
  chance = (chance * 48271) % 2147483647;
  const j = chance % (i + 1);
  [SHUFFLED[i], SHUFFLED[j]] = [SHUFFLED[j]!, SHUFFLED[i]!];
}
const inOrder = (n: number, order: Order): number[] => {
  const a = SHUFFLED.slice(0, n);
  return order === "random" ? a : a.sort((x, y) => (order === "sorted" ? x - y : y - x));
};
const puts = (keys: number[]) => keys.map((key): Operation & { does: "put" } => ({ does: "put", key }));
const letters = (n: number, from: number, of: string) => Array.from({ length: n }, (_, i) => of[SHUFFLED[(i + from) % 64]! % of.length]).join("");

interface Charted {
  name: string;
  /** What is counted, and for what. */
  counts: string;
  curves: Curve[];
  /** What it is set beside when the learner opens the chart from its run. */
  beside?: Algorithm;
  hasOrders?: boolean;
  sizes: number[];
  input(n: number, order: Order): Asked;
}
const upTo = (last: number, by: number) => Array.from({ length: last / by }, (_, i) => (i + 1) * by);
const LONG = upTo(64, 4);
const SORTED = "Comparisons made to sort n numbers";
const TREE = "Keys looked at to put n keys in, one after another";
const sort = (run: "insertion" | "selection" | "bubble" | "merge" | "quick", name: string, beside: Algorithm): Charted => ({ name, counts: SORTED, curves: ["n log n", "n²"], beside, hasOrders: true, sizes: LONG, input: (n, order) => ({ run, a: inOrder(n, order) }) });
const tree = (run: "bst" | "avl", name: string, beside: Algorithm): Charted => ({ name, counts: TREE, curves: ["n log n", "n²"], beside, hasOrders: true, sizes: LONG, input: (n, order) => ({ run, operations: puts(inOrder(n, order)) }) });
const calls = (run: "fib" | "fib-memo", name: string, beside: Algorithm, curves: Curve[]): Charted => ({ name, counts: "Calls made to work out fib(n)", curves, beside, sizes: upTo(12, 1), input: (n) => ({ run, n }) });
const choices = (run: "subsets" | "permutations", name: string, beside: Algorithm, curve: Curve): Charted => ({ name, counts: "Choices made for n letters", curves: [curve], beside, sizes: upTo(5, 1), input: (n) => ({ run, s: "abcde".slice(0, n) }) });
/** Those that can be set side by side count the same. */
export const CHARTED: Partial<Record<Algorithm, Charted>> = {
  insertion: sort("insertion", "Insertion", "merge"),
  selection: sort("selection", "Selection", "merge"),
  bubble: sort("bubble", "Bubble", "merge"),
  merge: sort("merge", "Merge", "insertion"),
  quick: sort("quick", "Quick", "merge"),
  heap: { name: "Heap", counts: SORTED, curves: ["n log n", "n²"], beside: "insertion", hasOrders: true, sizes: LONG, input: (n, order) => ({ run: "heap", operations: [...puts(inOrder(n, order)), ...Array.from({ length: n }, () => ({ does: "pop" as const }))] }) },
  bst: tree("bst", "BST", "avl"),
  avl: tree("avl", "AVL", "bst"),
  fib: calls("fib", "fib", "fib-memo", ["2ⁿ"]),
  "fib-memo": calls("fib-memo", "fib, memo", "fib", ["n"]),
  subsets: choices("subsets", "Subsets", "permutations", "2ⁿ"),
  permutations: choices("permutations", "Permutations", "subsets", "n!"),
  "binary-search": { name: "Binary search", counts: "Values looked at to search n numbers for one that isn't there", curves: ["log n", "n"], sizes: LONG, input: (n) => ({ run: "binary-search", a: inOrder(n, "sorted"), target: 99 }) },
  "pair-sum": { name: "Pair sum", counts: "Sums worked out when no pair of n numbers has the sum", curves: ["n", "n²"], sizes: LONG, input: (n) => ({ run: "pair-sum", a: inOrder(n, "sorted"), target: 999 }) },
  lis: { name: "LIS", counts: "Pairs compared in a list of n numbers", curves: ["n log n", "n²"], sizes: LONG, input: (n) => ({ run: "lis", a: inOrder(n, "random") }) },
  rods: { name: "Rods", counts: "Cuts tried for a rod n long", curves: ["n log n", "n²"], sizes: LONG, input: (n) => ({ run: "rods", a: inOrder(n, "random") }) },
  lcs: { name: "LCS", counts: "Cells filled in for two words of n letters", curves: ["n log n", "n²"], sizes: upTo(24, 4), input: (n) => ({ run: "lcs", s: letters(n, 0, "ABCD"), t: letters(n, 20, "ABCD") }) },
};

const MOST_RUNS = 4;
export interface Growth { runs: Algorithm[]; order: Order }
const wrong = (why: string): never => {
  throw new Unreadable(why);
};
export const isGrowth = (block: string) => /^\s*kind\s*:\s*algorithms\.growth\s*$/im.test(block);

export function readGrowth(block: string): Growth {
  const rows = new Map<string, string>();
  for (const line of block.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [, name, value] = /^\s*(kind|title|runs?|order)\s*:\s*(.*?)\s*$/i.exec(line) ?? wrong(`This row isn't one of runs or order: "${line.trim().slice(0, 40)}".`);
    const key = name!.toLowerCase().replace(/^run$/, "runs");
    if (rows.has(key)) wrong(`${name} is there twice.`);
    rows.set(key, value!);
  }
  const names = (rows.get("runs") ?? "").replace(/[[\]]/g, " ").replace(/\s+sort\b/gi, "-sort").trim();
  const runs = names.split(names.includes(",") ? /\s*,\s*/ : /\s+/).filter(Boolean).map((name) => named(name).replace(/^heap-?sort$/, "heap")) as Algorithm[];
  if (!runs.length || runs.length > MOST_RUNS) wrong(`runs needs 1 to ${MOST_RUNS} algorithms, not ${runs.length}.`);
  for (const run of runs) if (!Object.hasOwn(CHARTED, run)) wrong(`runs can't have "${run.slice(0, 30)}". It can have: ${Object.keys(CHARTED).join(", ")}.`);
  if (new Set(runs).size < runs.length) wrong("Each algorithm of runs must be there once.");
  const other = runs.find((run) => CHARTED[run]!.counts !== CHARTED[runs[0]!]!.counts);
  if (other) wrong(`${runs[0]} and ${other} don't count the same, so they can't share a chart.`);
  const order = (rows.get("order") || "random").toLowerCase().replace(/^reverse$/, "reversed") as Order;
  if (!ORDERS.includes(order)) wrong(`order can only be ${ORDERS.join(", ")}.`);
  if (rows.get("order") && !CHARTED[runs[0]!]!.hasOrders) wrong(`${runs[0]} has no order to choose: leave out the row order.`);
  return { runs, order };
}
/** The chart for an algorithm the learner is looking at; null when it has none. */
export function growthBlock(run: Algorithm): string | null {
  const charted = CHARTED[run];
  return charted ? `kind: algorithms.growth\nruns: ${[run, ...(charted.beside ? [charted.beside] : [])].join(" ")}` : null;
}

const counted = new Map<string, number>();
export function countOf(run: Algorithm, n: number, order: Order): number {
  const key = `${run} ${n} ${order}`;
  if (!counted.has(key)) counted.set(key, Object.values(runOf(CHARTED[run]!.input(n, order)).steps.at(-1)!.counts)[0]!);
  return counted.get(key)!;
}
export const sizesOf = ({ runs }: Growth) => CHARTED[runs[0]!]!.sizes;
/** Where one more multiplies the work, a size is held to the one before; elsewhere to one half as long. */
const isSteep = (growth: Growth) => sizesOf(growth)[0] === 1;
export const beforeOf = (growth: Growth, n: number) => (isSteep(growth) ? n - 1 : n / 2);
export const curvesOf = ({ runs }: Growth): Curve[] => (Object.keys(CURVES) as Curve[]).filter((curve) => runs.some((run) => CHARTED[run]!.curves.includes(curve)));
export const hasOrders = ({ runs }: Growth) => Boolean(CHARTED[runs[0]!]!.hasOrders);

export interface Line { name: string; isCurve: boolean; at(n: number): number; stroke: string; dash?: string }
/** What is drawn, in the order of its key: the algorithms, then the curves. */
export function linesOf(growth: Growth, order: Order, dark: boolean): Line[] {
  return [
    ...growth.runs.map((run, i) => ({ name: CHARTED[run]!.name, isCurve: false, at: (n: number) => countOf(run, n, order), stroke: lineColors(dark)[i]! })),
    ...curvesOf(growth).map((curve) => ({ name: curve, isCurve: true, at: CURVES[curve], stroke: colors(dark).muted, dash: DASHES[curve] })),
  ];
}
export const said = (value: number) => (Number.isInteger(value) ? value : Math.round(value * 10) / 10).toLocaleString("en-US");
export const timesOf = ({ at }: Line, growth: Growth, n: number) => {
  const before = at(beforeOf(growth, n));
  return before ? `×${(at(n) / before).toFixed(1)}` : "–";
};

const HEIGHT = 240;
const LEFT = 42;
const RIGHT = 64;
const TOP = 22;
const BOTTOM = 30;
/** The place on the chart of a size, and the size nearest to a place. */
export const xOf = (growth: Growth, n: number, width: number) => LEFT + ((width - LEFT - RIGHT) * n) / sizesOf(growth).at(-1)!;
export const nearest = (growth: Growth, x: number, width: number) => sizesOf(growth).slice(isSteep(growth) ? 1 : 0).reduce((best, n) => (Math.abs(xOf(growth, n, width) - x) < Math.abs(xOf(growth, best, width) - x) ? n : best));

/** The top of the scale: over every order, so that another order can be held to the one before. A curve may leave at the top. */
function scaleOf(growth: Growth): { top: number; step: number } {
  const last = sizesOf(growth).at(-1)!;
  const most = Math.max(...growth.runs.flatMap((run) => (hasOrders(growth) ? ORDERS : (["random"] as const)).map((order) => countOf(run, last, order))));
  const power = 10 ** Math.floor(Math.log10(most / 4));
  const step = Math.max(1, [1, 2, 5, 10].map((by) => by * power).find((by) => most / by <= 5)!);
  return { top: Math.ceil(most / step) * step, step };
}

/** The axes and the names, with nothing of the counts: what stands where the chart may be asked about. */
export function blank(growth: Growth, width: number, dark: boolean): string {
  const c = colors(dark);
  const names = growth.runs.map((run, i) => `<path d="M${LEFT + 14} ${TOP + 16 + 20 * i}h18" stroke="${lineColors(dark)[i]}" stroke-width="3"/>${text(LEFT + 40, TOP + 20 + 20 * i, 12, c.text, CHARTED[run]!.name)}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${HEIGHT}" font-family="ui-sans-serif,system-ui,sans-serif"><path d="M${LEFT} ${TOP}V${HEIGHT - BOTTOM}H${width - RIGHT}" fill="none" stroke="${c.edge}"/>${text(width - RIGHT + 14, HEIGHT - BOTTOM + 4, 11, c.muted, "n", 'font-style="italic"')}${names.join("")}</svg>`;
}
export const blankWords = (growth: Growth) => `${captionOf(growth)}, for ${growth.runs.map((run) => CHARTED[run]!.name).join(", ")}: a chart of how it grows with n.`;

export function chart(growth: Growth, order: Order, n: number, width: number, dark: boolean): string {
  const c = colors(dark);
  const sizes = sizesOf(growth);
  const last = sizes.at(-1)!;
  const { top, step } = scaleOf(growth);
  const x = (n: number) => xOf(growth, n, width);
  const y = (value: number) => HEIGHT - BOTTOM - ((HEIGHT - BOTTOM - TOP) * value) / top;
  const at = (value: number) => Math.round(value * 10) / 10;
  const grid = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((value) => `<path d="M${LEFT} ${at(y(value))}H${width - RIGHT}" stroke="${value ? c.line : c.edge}"/>${text(LEFT - 6, at(y(value)) + 4, 11, c.muted, said(value), 'text-anchor="end"')}`);
  const ticks = sizes.filter((n) => last <= 12 ? last <= 6 || n % 2 === 0 : n % (last / 4 >= 16 ? 16 : 8) === 0).map((n) => text(at(x(n)), HEIGHT - BOTTOM + 16, 11, c.muted, n, 'text-anchor="middle"'));
  const lines = linesOf(growth, order, dark);
  /** Names where lines end, the curves' first: what has no room is left to the key below. */
  const names: { x: number; y: number; svg: string }[] = [];
  const name = (line: Line, px: number, py: number) => {
    const isAtTop = py <= TOP;
    const place = isAtTop ? { x: px, y: TOP - 7 } : { x: width - RIGHT + 8, y: py + 4 };
    if (names.some((other) => (isAtTop ? other.y === place.y && Math.abs(other.x - place.x) < 44 : other.y !== TOP - 7 && Math.abs(other.y - place.y) < 13))) return;
    names.push({ ...place, svg: text(at(place.x), at(place.y), 11, line.isCurve ? c.muted : c.text, line.name, `${isAtTop ? 'text-anchor="middle"' : ""} font-weight="600"`) });
  };
  /** How many before it have the very same counts: each is drawn wider, so that it shows on both sides of those over it. */
  const under = (line: Line) => lines.slice(0, lines.indexOf(line)).filter((other) => !other.isCurve && sizes.every((n) => other.at(n) === line.at(n))).length;
  const drawn = [...lines].reverse().map((line) => {
    if (!line.isCurve) {
      const points = sizes.map((n) => `${at(x(n))} ${at(y(line.at(n)))}`);
      if (line.name.length <= 9) name(line, x(last), y(line.at(last)));
      return `<path d="M${points.join("L")}" fill="none" stroke="${line.stroke}" stroke-width="${2 + 4 * under(line)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    // A curve is drawn as far as the chart goes, smooth but for n!, which has no value between two sizes.
    const by = line.name === "n!" ? 1 : last / 128;
    const places = Array.from({ length: Math.round((last - 1) / by) + 1 }, (_, i) => 1 + i * by);
    const out = places.findIndex((n) => line.at(n) > top);
    const inside = (out < 0 ? places : places.slice(0, out)).map((n) => [x(n), y(line.at(n))] as const);
    if (out > 0) {
      const [low, high] = [places[out - 1]!, places[out]!];
      inside.push([x(low + ((high - low) * (top - line.at(low))) / (line.at(high) - line.at(low))), TOP]);
    }
    name(line, ...inside.at(-1)!);
    return `<path d="M${inside.map(([px, py]) => `${at(px)} ${at(py)}`).join("L")}" fill="none" stroke="${line.stroke}" stroke-width="1.5" stroke-dasharray="${line.dash}"/>`;
  });
  const here = lines.filter((line) => !line.isCurve).reverse().map((line) => `<circle cx="${at(x(n))}" cy="${at(y(line.at(n)))}" r="${5 + 3 * under(line)}" fill="${line.stroke}" stroke="${c.stage}" stroke-width="2"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${HEIGHT}" font-family="ui-sans-serif,system-ui,sans-serif">${grid.join("")}${ticks.join("")}${text(width - RIGHT + 14, HEIGHT - BOTTOM + 16, 11, c.muted, "n", 'font-style="italic"')}<path d="M${at(x(n))} ${TOP}V${HEIGHT - BOTTOM}" stroke="${c.edge}"/>${drawn.join("")}${here.join("")}${names.map(({ svg }) => svg).join("")}</svg>`;
}

export const captionOf = ({ runs }: Growth) => CHARTED[runs[0]!]!.counts;
const orderSaid = (growth: Growth, order: Order) => (hasOrders(growth) ? `, ${order === "random" ? "in random order" : order === "sorted" ? "already sorted" : "in reverse order"}` : "");
/** What the chart says at one size. */
export function growthWords(growth: Growth, order: Order, n: number): string {
  return `${captionOf(growth)}${orderSaid(growth, order)}. At n = ${n}: ${linesOf(growth, order, false).map((line) => `${line.name} ${said(line.at(n))} (${timesOf(line, growth, n)} from n = ${beforeOf(growth, n)})`).join(", ")}.`;
}
/** What a model is told of a whole chart: a few sizes, in each order. */
export function growthTrace(block: string): string {
  const growth = readGrowth(block);
  const all = sizesOf(growth);
  const sizes = all.length > 12 ? [8, 16, 32, 64] : all;
  return [`${captionOf(growth)}, at n = ${sizes.join(", ")}.`, ...(hasOrders(growth) ? ORDERS : (["random"] as const)).flatMap((order) => growth.runs.map((run) => `${run}${orderSaid(growth, order)}: ${sizes.map((n) => countOf(run, n, order)).join(", ")}`))].join("\n");
}
