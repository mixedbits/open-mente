/**
 * The typed model an illustration's spec (`"type": "figure"`) is read into. Nothing here is a string the model wrote except the text of
 * titles, labels and notes, which is escaped where it is drawn; every other field is a number, a flag, or a name from
 * a closed list.
 */
import type { Pt } from "../svg.ts";
import type { FlowName } from "../theme.ts";
import type { MaterialName, ShadeName, TextureName } from "./materials.ts";
import type { MotionDraft } from "../motion/steps.ts";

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
  /** With `coils` it is a spring: a zigzag of that many turns between its ends, `width` across. */
  | { kind: "capsule"; a: Pt; b: Pt; width: number; coils?: number }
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
  /** The spec's name for the part, kept for a step to refer to; it never reaches the SVG. */
  id?: string;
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
  /** Set on a copy the engine made of a part that changes material in a step: the part it stands in for. */
  variantOf?: Part;
  /** A rod between two places, each the middle of a part or a point: it stays on both when a step moves either. */
  link?: { from: LinkEnd; to: LinkEnd };
};

/** One end of a link: a point in the figure's units, and the index of the part it is on, when it is on one. */
export type LinkEnd = { at: Pt; part?: number };

export type Flow = {
  id?: string;
  points: Pt[];
  from: FlowName;
  to: FlowName;
  width: number;
  label?: string;
  note?: string;
};

/** One drawing: the whole figure, or one of its panels. */
export type Scene = {
  title?: string;
  /** A line under a panel's title saying what happens in it. */
  note?: string;
  parts: Part[];
  flows: Flow[];
};

export type LabelSides = "both" | "left" | "right";

export type Figure = {
  type: "figure";
  title: string;
  subtitle: string;
  caption: string;
  labels: LabelSides;
  /** Panels across, when the spec says. */
  columns?: number;
  /** Whether the scenes are panels to be tagged (a), (b), … */
  panelled: boolean;
  scenes: Scene[];
  motion?: MotionDraft;
};
