import { namedLines, type Algorithm } from "./code.ts";

/** How a cell stands: in use at this step, settled for good, or out of the running. */
export type Mark = "lit" | "done" | "dim";
export interface Row {
  name: string;
  cells: (number | string | null)[];
  marks: (Mark | undefined)[];
  /** How many cells it is given room for, when how many there will be isn't told. */
  room?: number;
  /** The code's own names for places in it. */
  at?: Record<string, number>;
  /** Drawn with its values as bars too: how far it is from sorted shows at a look. */
  hasBars?: boolean;
  /** One value with a name, not a list with places. */
  isOne?: boolean;
}
/** Where a value came from at this step, by where it is now: a cell is `r0:3` (row 0, place 3) or, in the lists, `l2:0`; a node is `n:4`, by its id. */
export type Moves = Record<string, string>;
/** Lists under one another: a hash table's chains, a radix sort's buckets. */
export interface Lists {
  name: string;
  lists: number[][];
  /** The list in use, and the item in it. */
  lit?: { list: number; item?: number };
}
/** Nodes joined by links: a linked list, a search tree, a heap as a tree, a graph, the calls a function makes to itself. */
export interface Net {
  as: "chain" | "tree" | "heap" | "graph" | "calls";
  name: string;
  /** `id` stays with a node wherever it goes. In a chain `x` is its place; in the others `y` is its level, and `x` its place from the left in a tree, a share of the width in a heap. In a graph both are shares of the room, and `isTaken` says what Dijkstra is done choosing, lit or not. Of calls `x` counts those that make none. */
  nodes: { id: number; value: number | string; x: number; y: number; mark?: Mark | undefined; note?: string; isTaken?: boolean }[];
  /** `to` is null for a link to None, which stands at that side of a chain. In a tree `side` is which child it is, where the places alone don't say. */
  links: { from: number; to: number | null; side?: "left" | "right"; isOneWay?: boolean; weight?: number; mark?: Mark | undefined }[];
  /** The code's names for nodes; null for one that is None. */
  at?: Record<string, number | null>;
}
/** A table that is filled in, a cell from others: `down` and `across` head its rows and columns. */
export interface Grid {
  name: string;
  down: (string | number)[];
  across: (string | number)[];
  cells: (number | string | null)[][];
  marks: (Mark | undefined)[][];
}
export interface Step {
  /** The line of the code, from 0. */
  line: number;
  say: string;
  rows: Row[];
  lists?: Lists;
  net?: Net;
  grid?: Grid;
  /** What is counted, so far. */
  counts: Record<string, number>;
  moved?: Moves;
  /** Which of the run's `todo` this step is part of. */
  doing?: number;
}
/** A place where the learner can say what comes next. */
export interface Decision {
  /** The step it is asked at: what the picture shows then says nothing of the answer. */
  at: number;
  ask: string;
  /** What is tapped to answer: a cell of a row, one of the lists, or a node. */
  pick?: "r0" | "r2" | "l" | "n";
  /** What else, or instead, can be said. */
  options?: string[];
  /** A cell (`r0:3`), a list (`l3`), a node (`n:4`) or an option. */
  right: string;
  /** Moves that are as good, though the code makes another; and why it does. */
  fine?: string[];
  note?: string;
  /** What decides it, for who got it wrong: not the answer. */
  rule: string;
}
export interface Run {
  decisions: Decision[];
  steps: Step[];
  /** What the code gives back; for operations on a structure, what each `get` or `pop` did. */
  result: string;
  /** What it was asked to do, when that isn't in the picture: a target, or operations. */
  todo?: string[];
}
export type Marked = Partial<Record<Mark, (i: number) => boolean>>;
export const only = (...places: number[]) => (i: number) => places.includes(i);
export const between = (from: number, to: number) => (i: number) => i >= from && i < to;

export function row(name: string, cells: Row["cells"], marked: Marked = {}, at?: Record<string, number>): Row {
  const marks = cells.map((_, i) => (["lit", "done", "dim"] as const).find((mark) => marked[mark]?.(i)));
  return { name, cells: [...cells], marks, ...(at ? { at } : {}) };
}

export const bars = (each: Row): Row => ({ ...each, hasBars: true });
export const held = (name: string, value: number | null): Row => ({ ...row(name, [value], { lit: () => value !== null }), isOne: true });
export const swapped = (i: number, j: number): Moves => (i === j ? {} : { [`r0:${i}`]: `r0:${j}`, [`r0:${j}`]: `r0:${i}` });

export class Recorder {
  doing: number | undefined;
  readonly steps: Step[] = [];
  readonly decisions: Decision[] = [];
  readonly counts: Record<string, number>;
  readonly #lines: Map<string, number>;
  constructor(run: Algorithm, ...counted: string[]) {
    this.#lines = namedLines(run);
    this.counts = Object.fromEntries(counted.map((name) => [name, 0]));
  }
  count(name: string, by = 1) {
    this.counts[name]! += by;
  }
  /** Asked at the step recorded last. */
  decide(decision: Omit<Decision, "at">) {
    this.decisions.push({ at: this.steps.length - 1, ...decision });
  }
  step(line: string, say: string, rows: Row[], { lists, net, grid, moved }: { lists?: Lists; net?: Net; grid?: Grid; moved?: Moves } = {}) {
    const at = this.#lines.get(line);
    if (at === undefined) throw new Error(`No line ${line}`);
    this.steps.push({ line: at, say, rows, counts: { ...this.counts }, ...(lists ? { lists: { ...lists, lists: lists.lists.map((list) => [...list]) } } : {}), ...(net ? { net } : {}), ...(grid ? { grid } : {}), ...(moved ? { moved } : {}), ...(this.doing === undefined ? {} : { doing: this.doing }) });
  }
}

export const times = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
