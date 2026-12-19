/**
 * The typed model a figure spec is validated into. Nothing here is a string the model wrote except the text of
 * titles, labels and notes, which is escaped where it is drawn; every other field is a number, a flag, or a name from
 * a closed list.
 */
import type { Pt } from "./geometry.ts";
import type { FlowColourName, MaterialName, ShadeName, TextureName } from "./materials.ts";

/** One piece of an outline given as path data: a straight line to `p`, or a curve when it has control points. */
export type PathSegment = { c1?: Pt; c2?: Pt; p: Pt };

export type Subpath = { start: Pt; segments: PathSegment[] };

/** A part's geometry, in the figure's own units (0–100 across). */
export type Shape =
  | { kind: "blob"; points: Pt[] }
  | { kind: "poly"; points: Pt[] }
  | { kind: "path"; subpaths: Subpath[] }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; rot: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number; r: number }
  | { kind: "capsule"; a: Pt; b: Pt; width: number }
  | { kind: "ring"; cx: number; cy: number; outer: number; inner: number }
  | { kind: "sector"; cx: number; cy: number; r: number; inner: number; from: number; to: number }
  | { kind: "band"; top: Pt[]; bottom: Pt[] }
  | { kind: "tube"; points: Pt[]; widthStart: number; widthEnd: number }
  | { kind: "tree"; root: Pt; angle: number; length: number; depth: number; spread: number; width: number; seed: number };

/** Copies of a part's shape: evenly along a path, or scattered inside another part. */
export type Repeat =
  | { mode: "along"; path: Pt[]; count: number; turn: boolean }
  | { mode: "inside"; target: number; count: number; seed: number; turn: boolean };

export type Part = {
  shape: Shape;
  material: MaterialName;
  texture?: TextureName;
  shade?: ShadeName;
  /** A sectioned face: drawn flat, as the inside of something cut open. */
  cut: boolean;
  label?: string;
  note?: string;
  /** The index of the part this one is clipped to. */
  inside?: number;
  /** The index of the part this one is drawn as one body with. */
  fuse?: number;
  repeat?: Repeat;
  /** Where on the part its leader ends, when the spec says; the engine picks a visible spot otherwise. */
  anchor?: Pt;
};

export type Flow = {
  points: Pt[];
  from: FlowColourName;
  to: FlowColourName;
  width: number;
  label?: string;
  note?: string;
};

/** One drawing: the whole figure, or one of its panels. */
export type Scene = {
  title?: string;
  parts: Part[];
  flows: Flow[];
};

export type LabelSides = "both" | "left" | "right";

export type Figure = {
  title?: string;
  caption?: string;
  /** The height of the drawing box in the same units as its width of 100. */
  height: number;
  labels: LabelSides;
  /** Panels across, when the spec says. */
  columns?: number;
  /** Whether the scenes are panels to be tagged (a), (b), … */
  panelled: boolean;
  scenes: Scene[];
};

export const LIMITS = {
  specChars: 20_000,
  parts: 80,
  flows: 16,
  panels: 6,
  points: 64,
  pathChars: 1_500,
  pathSegments: 120,
  repeatCount: 60,
  repeatTotal: 300,
  treeDepth: 5,
  clipDepth: 4,
  label: 60,
  note: 140,
  title: 120,
  caption: 320,
  coordMin: -50,
  coordMax: 150,
  heightMin: 20,
  heightMax: 140,
  errors: 20,
} as const;
