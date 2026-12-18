import type { Three } from "./three.ts";

/** The shapes of a sketch once read: plain data, drawn by `render.ts` and moved by `timeline.ts`. */

export type Pt = [number, number];

export const COLOURS = ["ink", "blue", "red", "green", "orange", "purple", "teal", "gray", "yellow"] as const;
export type Colour = (typeof COLOURS)[number];

export interface Style {
  stroke: Colour;
  /** A colour, or `tint`: the stroke's colour, light; `solid`: the stroke's colour (a wedge bond). */
  fill?: Colour | "tint" | "solid";
  width: number;
  dash?: "dashed" | "dotted";
  opacity: number;
  round: boolean;
  bold: boolean;
  textSize: number;
}

/** One step of a path, absolute coordinates only (relative steps are made absolute when read). */
export type PathStep =
  | { op: "M" | "L"; to: Pt }
  | { op: "Q"; c: Pt; to: Pt }
  | { op: "C"; c1: Pt; c2: Pt; to: Pt }
  | { op: "Z" };

export type Shape =
  | { kind: "rect"; w: number; h: number }
  | { kind: "circle"; r: number }
  | { kind: "ellipse"; rx: number; ry: number }
  | { kind: "dot"; r: number }
  | { kind: "text" }
  | { kind: "arc"; r: number; from: number; to: number }
  | { kind: "line" | "curve" | "poly"; pts: Pt[]; heads: Heads }
  | { kind: "path"; steps: PathStep[] }
  | { kind: "group"; members: string[]; instance: boolean }
  | { kind: "link"; from: string; to: string; heads: Heads; route: Route; pts: Pt[]; labelAt?: Pt };

export type Heads = "none" | "end" | "start" | "both";
export type Route = "straight" | "curved" | "square";

export interface Item {
  name: string;
  shape: Shape;
  style: Style;
  label?: string;
  /** Where the item's own origin sits: the centre of a rect, circle, ellipse, dot, text or arc; 0, 0 for shapes given by points. */
  x: number;
  y: number;
  /** Given `at`, or placed by a placement line. */
  placed: boolean;
  /** The step (0 first) in which the item first appears. */
  step: number;
  /** Made by the app (a flow's travelling dot): never shown in a still. */
  hidden?: boolean;
}

export type Edge = "top" | "bottom" | "left" | "right" | "middle" | "center";

export type Placement =
  | { kind: "beside"; subject: string; side: "right" | "left" | "above" | "below"; anchor: string; gap: number }
  | { kind: "inside"; subject: string; anchor: string }
  | { kind: "between"; subject: string; a: string; b: string }
  | { kind: "align"; names: string[]; edge: Edge }
  | { kind: "row" | "column"; names: string[]; gap: number; at?: Pt }
  | { kind: "grid"; names: string[]; columns: number; gap: number; at?: Pt }
  | { kind: "ring"; names: string[]; r?: number; at?: Pt }
  /** `layout graph` or `layout tree`: no names means every shape with no place that a link joins to another. */
  | { kind: "graph"; tree: boolean; dir: "down" | "right"; names: string[]; gap: number; at?: Pt };

export type Motion =
  | { verb: "draw" | "fadein" | "fadeout" | "pulse" | "highlight"; targets: string[]; dur: number }
  | { verb: "move"; targets: string[]; to?: Pt; toItem?: string; by?: Pt; dur: number }
  | { verb: "along"; targets: string[]; path: string; dur: number }
  | { verb: "rotate"; targets: string[]; angle: number; about?: Pt; dur: number }
  | { verb: "scale"; targets: string[]; factor: number; dur: number }
  | { verb: "flow"; targets: string[]; chain: string[]; dot: string; dur: number }
  | { verb: "wait"; targets: string[]; dur: number };

/** Motions written on one line run together; lines run one after another, within their step. */
export interface MotionLine {
  step: number;
  motions: Motion[];
}

export interface Problem {
  line: number;
  message: string;
}

export interface Scene {
  width: number;
  height: number;
  title?: string;
  alt?: string;
  sketchy: boolean;
  items: Item[];
  placements: Placement[];
  motions: MotionLine[];
  /** The caption of each step; one entry (empty) when the sketch has no steps. */
  steps: string[];
  problems: Problem[];
  /** Solids and how they are looked at, when the sketch has any (`three.ts`). */
  three?: Three;
}
