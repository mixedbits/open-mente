import { MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./figure/materials.ts";
import { table } from "./read.ts";
import { CUT_NAMES, VIEW_NAMES } from "./solid/types.ts";
import { FLOW_NAMES } from "./theme.ts";

/**
 * The format of a spec, version 1, as tables: for every object a spec may hold, the keys it is told to write, and
 * for every closed list, its members. The reader checks keys and names against these tables and the JSON Schema
 * (`schema.ts`) is built from them, so the two cannot disagree about a key or a name.
 *
 * Within version 1 these tables only grow: a new key is optional, a new name joins a list, and nothing is removed
 * or changes its meaning (`SPEC.md`). Other spellings the reader accepts are kept apart from the format itself:
 * `aliases` are read without comment, and `renamed` are spellings from before the format was fixed, read with one
 * warning. Neither is in the schema; `normalise` writes them the way the format has them.
 */

/** The version of the format this build reads and writes. */
export const FORMAT_VERSION = 1;
/** Every version of the format this build reads. */
export const VERSIONS_READ: readonly number[] = [1];

export interface ObjectFormat {
  /** The keys of the format, in the order a message lists them. */
  keys: readonly string[];
  /** Another spelling of a key, and the key it is read as. */
  aliases: Readonly<Record<string, string>>;
  /** A spelling from before the format was fixed: read as the key it names, with a warning. */
  renamed: Readonly<Record<string, string>>;
  /**
   * Keys of another way to say what the format says with its own: a group that lists its nodes where each node
   * names its group, a chart's numbers under `data`. Read without comment, and written the format's way by
   * `normalise`.
   */
  otherForms: readonly string[];
}

function object(keys: readonly string[], aliases: Record<string, string> = {}, renamed: Record<string, string> = {}, otherForms: readonly string[] = []): ObjectFormat {
  return { keys, aliases: table(aliases), renamed: table(renamed), otherForms };
}

/** What every kind of figure may carry, whatever its type. */
const EVERY_FIGURE = ["version", "type", "title", "subtitle", "caption"] as const;
/** What every kind of figure may carry to be played in steps. */
const MOTION = ["steps", "animate"] as const;

// ---------------------------------------------------------------------------------------------------------------
// The shapes of an illustration's part and of a solid: each is a key of its own, with the keys that go with it.

export const PART_SHAPES = ["blob", "poly", "path", "ellipse", "rect", "capsule", "ring", "sector", "band", "tube", "tree", "link"] as const;
export type PartShape = (typeof PART_SHAPES)[number];
export const PART_SHAPE_ALIASES: Readonly<Record<string, PartShape>> = table({ circle: "ellipse", polygon: "poly" });
/** The keys that go with each shape of a part, besides the ones every part may have. */
export const PART_SHAPE_OPTIONS: Readonly<Record<PartShape, readonly string[]>> = {
  blob: [],
  poly: [],
  path: [],
  ellipse: ["turn"],
  rect: ["r"],
  capsule: ["width"],
  ring: [],
  sector: ["inner"],
  band: [],
  tube: ["width"],
  tree: ["angle", "length", "depth", "spread", "width", "seed"],
  link: ["width", "coils"],
};
/** The keys every part may have, whatever its shape. */
const EVERY_PART = ["id", "material", "label", "note", "in", "fuse", "cut", "shade", "texture", "repeat", "anchor"] as const;
/** Spellings from before the format was fixed, of keys that go with one shape. */
const PART_SHAPE_RENAMED: Partial<Record<PartShape, Record<string, string>>> = { ellipse: { rot: "turn" } };

function partFormat(shape: PartShape): ObjectFormat {
  return object([...EVERY_PART, ...PART_SHAPE_OPTIONS[shape]], {}, PART_SHAPE_RENAMED[shape] ?? {});
}

/** The format of a part of each shape: the keys every part may have and the ones that go with the shape. */
export const PART_FORMATS: Readonly<Record<PartShape, ObjectFormat>> = {
  blob: partFormat("blob"),
  poly: partFormat("poly"),
  path: partFormat("path"),
  ellipse: partFormat("ellipse"),
  rect: partFormat("rect"),
  capsule: partFormat("capsule"),
  ring: partFormat("ring"),
  sector: partFormat("sector"),
  band: partFormat("band"),
  tube: partFormat("tube"),
  tree: partFormat("tree"),
  link: partFormat("link"),
};

/** What a link may not have: it is not clipped, fused or repeated. */
export const LINK_WITHOUT: readonly string[] = ["in", "fuse", "repeat"];
/** The shapes that cannot be repeated. */
export const NOT_REPEATED: readonly PartShape[] = ["tree", "tube", "link"];

export const SOLID_SHAPES = ["box", "sphere", "hemisphere", "cylinder", "cone", "frustum", "prism", "pyramid", "wedge", "plane", "extrude", "revolve"] as const;
export type SolidShape = (typeof SOLID_SHAPES)[number];
export const SOLID_SHAPE_ALIASES: Readonly<Record<string, SolidShape>> = table({ cuboid: "box", cube: "box", ball: "sphere", dome: "hemisphere", ramp: "wedge", quad: "plane", lathe: "revolve" });
/** The keys only some solids have, besides the ones every solid may have. */
export const SOLID_SHAPE_OPTIONS: Readonly<Record<SolidShape, readonly string[]>> = {
  box: [],
  sphere: ["cut", "layers"],
  hemisphere: [],
  cylinder: ["from", "to"],
  cone: ["from", "to"],
  frustum: [],
  prism: [],
  pyramid: [],
  wedge: [],
  plane: [],
  extrude: ["height"],
  revolve: [],
};
/** The keys every solid may have. */
const EVERY_SOLID = ["id", "material", "at", "on", "beside", "in", "axis", "turn", "label", "note", "ghost"] as const;

// ---------------------------------------------------------------------------------------------------------------
// Objects

export const OBJECTS = {
  graph: object([...EVERY_FIGURE, "nodes", "edges", "groups", "direction", ...MOTION], { states: "nodes", transitions: "edges", links: "edges" }),
  node: object(["id", "label", "note", "kind", "group", "color"], { name: "label", description: "note", subtitle: "note", type: "kind" }, { detail: "note", tone: "color" }),
  group: object(["id", "label", "parent", "color"], { name: "label" }, { tone: "color" }, ["nodes"]),
  edge: object(["id", "from", "to", "label", "kind", "arrows"], { source: "from", target: "to", text: "label", on: "label", type: "kind" }, { style: "kind" }),
  sequence: object([...EVERY_FIGURE, "participants", "messages", ...MOTION], { actors: "participants" }),
  participant: object(["id", "label", "kind"], { name: "label", type: "kind" }),
  message: object(["id", "from", "to", "label", "kind", "note", "over"], { source: "from", target: "to", text: "label", type: "kind", style: "kind" }),
  chart: object(
    [...EVERY_FIGURE, "source", "xLabel", "yLabel", "unit", "x", "series", "stacked", "trend", "slices", "values", "bins", "functions", "domain", "range", ...MOTION],
    { categories: "x" },
    {},
    ["chart", "data"],
  ),
  series: object(["label", "values", "points"], {}, { name: "label" }, ["data"]),
  slice: object(["label", "value"], { name: "label" }),
  fn: object(["label", "expr"], { name: "label" }),
  figure: object([...EVERY_FIGURE, "labels", "columns", "parts", "flows", "panels", ...MOTION]),
  panel: object(["title", "note", "parts", "flows"]),
  part: object(EVERY_PART),
  flow: object(["id", "path", "color", "label", "note", "width"], { colour: "color", points: "path" }),
  repeat: object(["along", "in", "count", "turn", "seed"], {}, { inside: "in" }),
  scene: object([...EVERY_FIGURE, "solids", "axes", "vectors", "lines", "points", "angles", "dims", "view", "views", "net", "hidden", ...MOTION]),
  solid: object([...EVERY_SOLID, "from", "to", "cut", "layers", "height"]),
  layer: object(["r", "material", "label", "note"]),
  axes: object(["length", "labels", "at"]),
  vector: object(["id", "from", "to", "dir", "length", "label", "color"], { colour: "color" }),
  line: object(["id", "from", "to", "label", "dashed"]),
  point: object(["id", "at", "label"]),
  angle: object(["id", "at", "from", "to", "label"]),
  dim: object(["id", "of", "measure", "from", "to", "label"]),
  step: object(["caption", "show", "hide", "focus", "run", "move", "turn", "grow", "set", "view"], { text: "caption", title: "caption", highlight: "focus" }),
} as const satisfies Record<string, ObjectFormat>;

export type ObjectName = keyof typeof OBJECTS;

/** The keys every solid may have, whatever its shape. */
export const SOLID_COMMON: readonly string[] = EVERY_SOLID;

// ---------------------------------------------------------------------------------------------------------------
// Closed lists: every name a spec may choose from, and the other words read as one of them.

export const GRAPH_TYPES = ["architecture", "state", "flow"] as const;
export const CHART_TYPES = ["bar", "line", "area", "scatter", "pie", "donut", "histogram", "plot"] as const;
export const ALL_TYPES = [...GRAPH_TYPES, "sequence", ...CHART_TYPES, "figure", "solid"] as const;
export const TYPE_ALIASES: Readonly<Record<string, string>> = table({
  system: "architecture",
  systemdesign: "architecture",
  statemachine: "state",
  flowchart: "flow",
  process: "flow",
  function: "plot",
  functions: "plot",
  doughnut: "donut",
  column: "bar",
  illustration: "figure",
  drawing: "figure",
  picture: "figure",
  "3d": "solid",
  solids: "solid",
  scene3d: "solid",
});

/** What an architecture node or a sequence's participant is; each has its own icon and tint. */
export const ROLE_KINDS = [
  "user", "client", "mobile", "cdn", "loadbalancer", "gateway", "service", "api", "function", "worker", "queue", "cache",
  "database", "storage", "search", "auth", "external", "monitor", "mail", "scheduler", "model", "file",
] as const;
export const FLOW_KINDS = ["start", "end", "decision", "io", "step"] as const;
export const FLOW_KIND_ALIASES: Readonly<Record<string, string>> = table({
  terminal: "end",
  stop: "end",
  condition: "decision",
  if: "decision",
  input: "io",
  output: "io",
  data: "io",
  process: "step",
  action: "step",
});
export const STATE_KINDS = ["state", "initial", "final"] as const;
export const STATE_KIND_ALIASES: Readonly<Record<string, string>> = table({ start: "initial", end: "final" });

export const DIRECTIONS = ["right", "down"] as const;
export const DIRECTION_ALIASES: Readonly<Record<string, string>> = table({ lr: "right", horizontal: "right", leftright: "right", tb: "down", td: "down", vertical: "down", topbottom: "down" });
export const ARROWS = ["end", "both", "none"] as const;
export const EDGE_KINDS = ["sync", "async", "data"] as const;
export const EDGE_KIND_ALIASES: Readonly<Record<string, string>> = table({ dashed: "async", event: "async", asynchronous: "async", dotted: "data" });
export const MESSAGE_KINDS = ["sync", "reply", "async"] as const;
export const MESSAGE_KIND_ALIASES: Readonly<Record<string, string>> = table({ return: "reply", response: "reply", dashed: "reply", event: "async" });

/** The tints a node or a group of a diagram may ask for. */
export const NODE_COLORS = ["red", "orange", "yellow", "green", "teal", "cyan", "blue", "indigo", "purple", "pink", "grey"] as const;
export const NODE_COLOR_ALIASES: Readonly<Record<string, string>> = table({ rose: "red", amber: "yellow", violet: "purple", slate: "grey", gray: "grey" });

export const MATERIALS: readonly string[] = MATERIAL_NAMES;
/** Other words for a material: what a spec is likely to write for something the list has under another name. */
export const MATERIAL_ALIASES: Readonly<Record<string, string>> = table({
  stone: "rock",
  granite: "bedrock",
  concrete: "bedrock",
  dirt: "soil",
  earth: "soil",
  mud: "clay",
  snow: "ice",
  smoke: "ash",
  iron: "steel",
  copper: "metal",
  plant: "leaf",
  grass: "leaf",
  bark: "wood",
  skin: "tissue",
  flesh: "tissue",
  blood: "red",
  liquid: "fluid",
  oil: "fluid",
  gas: "vapour",
  steam: "vapour",
  vapor: "vapour",
  gray: "grey",
  black: "dark",
  violet: "purple",
  cyan: "teal",
  gold: "yellow",
  amber: "yellow",
  rose: "pink",
});
/** The colours of a flow, of a vector and of any other mark that is a line. */
export const LINE_COLORS: readonly string[] = FLOW_NAMES;
export const LINE_COLOR_ALIASES: Readonly<Record<string, string>> = table({
  gray: "grey",
  black: "dark",
  violet: "purple",
  cyan: "teal",
  gold: "yellow",
  amber: "yellow",
  pink: "red",
  rose: "red",
});
export const SHADES: readonly string[] = SHADE_NAMES;
export const TEXTURES: readonly string[] = TEXTURE_NAMES;
export const LABEL_SIDES = ["both", "left", "right"] as const;
/** Where on a part a link's end may sit, written after a dot: `"block.left"`. */
export const LINK_SIDES = ["left", "right", "top", "bottom"] as const;

export const VIEWS_NAMED: readonly string[] = VIEW_NAMES;
export const VIEW_ALIASES: Readonly<Record<string, string>> = table({ isometric: "iso", "3d": "iso", default: "iso", plan: "top", elevation: "front" });
export const CUTS: readonly string[] = CUT_NAMES;
export const AXES = ["x", "y", "z"] as const;
export const MEASURES = ["r", "d", "h", "w", "l"] as const;
export const MEASURE_ALIASES: Readonly<Record<string, string>> = table({ radius: "r", diameter: "d", height: "h", width: "w", length: "l", depth: "l" });
/** The directions a vector may name instead of giving `[x, y, z]`. */
export const VECTOR_DIRECTIONS = ["up", "down", "x", "y", "z", "-x", "-y", "-z", "normal", "-normal", "uphill", "downhill"] as const;
export const VECTOR_DIRECTION_ALIASES: Readonly<Record<string, string>> = table({ "-up": "down", "-down": "up", "-uphill": "downhill", "-downhill": "uphill" });
/** The places on a solid a point may name after a dot, besides three signs: `"box.top"`. */
export const SOLID_PLACES = ["top", "bottom"] as const;
export const SOLID_PLACE_ALIASES: Readonly<Record<string, string>> = table({ apex: "top", base: "bottom", centre: "000", center: "000" });
