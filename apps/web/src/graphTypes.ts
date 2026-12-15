/**
 * One side of an approach: the number the values settle on; an infinity they grow to; "none" when
 * the function has no values on that side; or null when what they approach can't be read off them
 * (they swing, or close in too slowly to tell).
 */
export type Approach = number | "none" | null;

/** A limit to show on a curve: the point approached, and what the function's values approach there. */
export interface Limit {
  /** The point approached: a number, or an infinity. */
  at: number;
  /** One side only, when the limit was written one-sided (x → a⁺ is "+"). */
  side: "+" | "-" | null;
  /** From below (the left) and from above (the right); for a limit at an infinity, both are that one approach. */
  left: Approach;
  right: Approach;
}

export type Graph =
  | { kind: "curve"; x: string; y: string; f: (v: number) => number; swap: boolean; limit?: Limit; area?: Area }
  | { kind: "polar"; f: (theta: number) => number }
  | { kind: "implicit2"; x: string; y: string; f: (x: number, y: number) => number }
  /** Where an inequality holds (GC3): f(x, y) below zero (`below`) or above it; its edge is part of it unless `strict`. */
  | { kind: "region"; x: string; y: string; f: (x: number, y: number) => number; below: boolean; strict: boolean }
  /** A curve traced by t (GC3): x and y as functions of t, over a range of t. */
  | { kind: "parametric"; fx: (t: number) => number; fy: (t: number) => number; t: { min: number; max: number } }
  /** A histogram or a box plot of a list of values (GC5). */
  | { kind: "stats"; plot: "histogram" | "box"; values: number[] }
  /** A point, or a list of points (GC3). */
  | { kind: "points"; xs: number[]; ys: number[] }
  | { kind: "surface"; x: string; y: string; z: string; f: (x: number, y: number) => number }
  | { kind: "implicit3"; x: string; y: string; z: string; f: (x: number, y: number, z: number) => number };

/** The area under a curve between two values of x (GC5): above the x-axis counts, below takes away; null when it can't be worked out. */
export interface Area {
  from: number;
  to: number;
  value: number | null;
}

export interface Parsed {
  graph: Graph;
  /** In words, what is drawn: shown above the graph. A formula in it is between "$". */
  says: string;
  /** The equation or expression drawn, as TeX, to show it typeset. */
  tex: string;
  /** Values given for letters (a = 2). */
  scope: Record<string, number>;
  /** A limit: where its values were read from, said under what they showed (what is nearer, or further out, isn't seen). */
  basis?: string;
}
