/**
 * The typed model a 3D spec (`"type": "solid"`) is read into. As with every other kind of figure, nothing here is a
 * string the model wrote except the text of titles and labels, which is escaped where it is drawn. Every solid is
 * already placed in the world: relations ("on", "beside", "in") were turned into positions when the spec was read.
 */
import type { Pt } from "../svg.ts";
import type { FlowName } from "../theme.ts";
import type { MaterialName } from "../figure/materials.ts";
import type { MotionDraft } from "../motion/steps.ts";
import type { Frame, Vec3 } from "./vec.ts";

/** How a solid is seen: as itself, as glass (what is inside shows), or as a ghost (an outline with its far edges). */
export type Look = "solid" | "glass" | "ghost";

export type Face = { loop: number[]; normal: Vec3; centre: Vec3 };

/** An edge between two faces of a body, by their indices; `-1` where a face is missing (an open edge). */
export type Edge = { a: number; b: number; left: number; right: number };

/** A body with flat faces: a box, a prism, a pyramid, a wedge, an extrusion. */
export type PolyBody = { kind: "poly"; vertices: Vec3[]; faces: Face[]; edges: Edge[]; convex: boolean };

/** One circle of a body of revolution; `rim` marks a crease there, which is drawn as an edge. */
export type Ring = { centre: Vec3; r: number; rim: boolean };

/** A body turned about an axis: a cylinder, a cone, a frustum, any profile. Its rings run along the axis in order. */
export type RoundBody = { kind: "round"; axis: Vec3; rings: Ring[] };

/**
 * One shell of a ball, outermost first. A ball is split by its own three planes into eight cells, numbered by the
 * signs of x, y and z (bit 0, 1, 2 set for the positive side); `present` says which cells of this shell are there,
 * so a cut is a shell with cells missing.
 */
export type BallLayer = { r: number; material: MaterialName; label?: string; note?: string; present: boolean[] };

export const CUT_NAMES = ["octant", "quarter", "half"] as const;
export type CutName = (typeof CUT_NAMES)[number];

export type BallBody = {
  kind: "ball";
  centre: Vec3;
  /** The directions its cells are cut along. */
  frame: Frame;
  layers: BallLayer[];
  /** Whole and of one shell: drawn as a circle. */
  plain: boolean;
  /** What is cut away, when something is: the cut is turned to open toward the camera the scene is first seen from. */
  cut?: CutName;
  /** A hemisphere: its flat face is a face of the solid, shaded like one, not the inside of something cut open. */
  dome: boolean;
};

/** A flat sheet seen from both sides: a plane through some points. */
export type SheetBody = { kind: "sheet"; vertices: Vec3[]; normal: Vec3 };

export type Body = PolyBody | RoundBody | BallBody | SheetBody;

/** What a solid unfolds into, when it has a net. */
export type NetSource =
  | { kind: "prism"; base: Pt[]; height: number }
  | { kind: "pyramid"; base: Pt[]; height: number }
  | { kind: "cylinder"; r: number; height: number }
  | { kind: "cone"; r: number; height: number };

/** What a solid was asked for as: a dimension is drawn differently on a cone than on a cylinder. */
export type ShapeName = "box" | "sphere" | "hemisphere" | "cylinder" | "cone" | "frustum" | "prism" | "pyramid" | "wedge" | "plane" | "extrude" | "revolve";

export type Solid = {
  id?: string;
  shape: ShapeName;
  material: MaterialName;
  look: Look;
  label?: string;
  note?: string;
  body: Body;
  /** Its own directions in the world: `ez` is its up, which on a slope is the slope's normal, `ey` uphill. */
  frame: Frame;
  /** Its bounding box along the world's axes. */
  low: Vec3;
  high: Vec3;
  /** Where something placed "on" it sits, when that is not the middle of its top: the slope of a wedge. */
  seat?: Frame;
  net?: NetSource;
  /** The index of the solid it was placed on or in: it goes where that one goes when a step moves it. */
  rides?: number;
  /** Not there at the step being drawn: it hides nothing and throws no shadow. */
  absent?: boolean;
};

/**
 * What is marked on a scene. A mark may have an `id` for a step to name. An end given by reference to a solid
 * remembers which (`fromOn`, `toOn`, `atOn`: the solid's index), so that it goes with the solid when a step moves it.
 */
export type Arrow = { id?: string; from: Vec3; to: Vec3; colour?: FlowName; label?: string; fromOn?: number; toOn?: number };
export type Segment = { id?: string; from: Vec3; to: Vec3; dashed: boolean; label?: string; fromOn?: number; toOn?: number };
export type Dot = { id?: string; at: Vec3; label?: string; atOn?: number };
export type AngleMark = { id?: string; at: Vec3; from: Vec3; to: Vec3; label?: string; atOn?: number; fromOn?: number; toOn?: number };

export type Measure = "r" | "d" | "h" | "w" | "l";

/** A dimension line: between two points, or a named measure of a solid that the engine finds a place for. */
export type Dimension = { id?: string; label: string; from?: Vec3; to?: Vec3; solid?: number; measure?: Measure; fromOn?: number; toOn?: number };

export type Axes = { origin: Vec3; length: number; labels: [string, string, string] };

/** The named places a scene can be seen from, each as degrees round the vertical and degrees above the ground. */
export const VIEWS = {
  iso: [28, 22],
  front: [0, 0],
  side: [90, 0],
  top: [0, 90],
  left: [-32, 22],
  right: [62, 22],
  above: [28, 48],
  low: [28, 8],
} as const satisfies Record<string, readonly [number, number]>;
export type ViewName = keyof typeof VIEWS;
export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];

export type Scene3 = {
  type: "solid";
  title: string;
  subtitle: string;
  caption: string;
  solids: Solid[];
  arrows: Arrow[];
  segments: Segment[];
  dots: Dot[];
  angles: AngleMark[];
  dimensions: Dimension[];
  axes?: Axes;
  view: ViewName;
  /** Where the camera stands for the picture, in degrees: the named view, turned a little if that shows more. */
  camera: { azimuth: number; elevation: number };
  /** Whether the far edges of opaque solids are drawn, dashed. */
  hidden: boolean;
  /** The middle of everything, the length of its diagonal, and the height of the ground it stands on. */
  centre: Vec3;
  size: number;
  ground: number;
  /** The radius of the ball about `centre` that everything stays inside however the scene is turned. */
  radius: number;
  /** Front, top and side views beside the picture, as a drawing office lays them out. */
  threeViews: boolean;
  /** The index of the solid whose net is drawn beside the picture. */
  net?: number;
  motion?: MotionDraft;
};
