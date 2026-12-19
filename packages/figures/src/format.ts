import { MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./figure/materials.ts";
import { table } from "./read.ts";
import { CUT_NAMES, VIEW_NAMES } from "./solid/types.ts";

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
  /**
   * Keys of style that the reader still reads, without comment, and that are not part of the format: no spec is
   * told to write them, the schema does not have them, and a later build may stop reading them.
   */
  style: readonly string[];
  /** For each key the reader may read: every spelling it is read under, the format's own first. */
  spellings: Readonly<Record<string, readonly string[]>>;
}

function spellingsOf(keys: readonly string[], renamed: Record<string, string>, aliases: Record<string, string>): Readonly<Record<string, readonly string[]>> {
  const spellings: Record<string, string[]> = {};
  for (const key of keys) spellings[key] = [key];
  // A spelling from before the format was fixed is read before any other word for the key.
  for (const others of [renamed, aliases]) {
    for (const [other, key] of Object.entries(others)) {
      if (spellings[key] === undefined) throw new Error(`"${other}" is another spelling of "${key}", which is not a key`);
      spellings[key].push(other);
    }
  }
  return table(spellings);
}

function object(keys: readonly string[], aliases: Record<string, string> = {}, renamed: Record<string, string> = {}, otherForms: readonly string[] = [], style: readonly string[] = []): ObjectFormat {
  return { keys, aliases: table(aliases), renamed: table(renamed), otherForms, style, spellings: spellingsOf([...keys, ...style], renamed, aliases) };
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
const EVERY_PART = ["id", "material", "label", "note", "in", "fuse", "cut", "repeat", "anchor"] as const;
/** How a part is shaded and what lies on it: the material says both, and no spec is told to override it. */
const PART_STYLE = ["shade", "texture"] as const;
/** Spellings from before the format was fixed, of keys that go with one shape. */
const PART_SHAPE_RENAMED: Partial<Record<PartShape, Record<string, string>>> = { ellipse: { rot: "turn" } };

function partFormat(shape: PartShape): ObjectFormat {
  return object([...EVERY_PART, ...PART_SHAPE_OPTIONS[shape]], {}, PART_SHAPE_RENAMED[shape] ?? {}, [], PART_STYLE);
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
  node: object(["id", "label", "note", "kind", "group", "color"], { name: "label", description: "note", subtitle: "note", type: "kind", colour: "color" }, { detail: "note", tone: "color" }),
  group: object(["id", "label", "parent", "color"], { name: "label", colour: "color" }, { tone: "color" }, ["nodes"]),
  edge: object(["id", "from", "to", "label", "kind", "arrows"], { source: "from", target: "to", text: "label", on: "label", type: "kind" }, { style: "kind" }),
  sequence: object([...EVERY_FIGURE, "participants", "messages", ...MOTION], { actors: "participants" }),
  participant: object(["id", "label", "kind"], { name: "label", type: "kind" }),
  message: object(["id", "from", "to", "label", "kind", "note", "over"], { source: "from", target: "to", text: "label", type: "kind", style: "kind" }),
  chart: object(
    [...EVERY_FIGURE, "source", "xLabel", "yLabel", "unit", "x", "series", "stacked", "trend", "slices", "values", "bins", "functions", "domain", "range", ...MOTION],
    { categories: "x", xlabel: "xLabel", x_label: "xLabel", ylabel: "yLabel", y_label: "yLabel" },
    {},
    ["chart", "data"],
  ),
  series: object(["label", "values", "points", "color"], { colour: "color" }, { name: "label" }, ["data"]),
  slice: object(["label", "value"], { name: "label" }),
  fn: object(["label", "expr"], { name: "label" }),
  figure: object([...EVERY_FIGURE, "labels", "columns", "parts", "flows", "panels", ...MOTION]),
  panel: object(["title", "note", "parts", "flows"]),
  part: object(EVERY_PART, {}, {}, [], PART_STYLE),
  flow: object(["id", "path", "color", "label", "note"], { colour: "color", points: "path" }, {}, [], ["width"]),
  repeat: object(["along", "in", "count", "follow", "seed"], {}, { inside: "in", turn: "follow" }),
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
export const ALL_TYPES = [...GRAPH_TYPES, "sequence", ...CHART_TYPES, "illustration", "solid"] as const;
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
  // Every spec is a figure, and the fenced block a reply holds one in is `figure`: the type has a name of its own.
  figure: "illustration",
  drawing: "illustration",
  picture: "illustration",
  "3d": "solid",
  solids: "solid",
  scene3d: "solid",
});

/** What an architecture node or a sequence's participant is; each has its own icon and tint. */
export const ROLE_KINDS = [
  "user", "client", "mobile", "cdn", "loadbalancer", "gateway", "service", "api", "function", "worker", "queue", "cache",
  "database", "storage", "search", "auth", "external", "monitor", "mail", "scheduler", "model", "file",
] as const;
export type RoleKind = (typeof ROLE_KINDS)[number];
/**
 * Other words read as a role, in a node's `kind` or in its label: common words for the same thing, and the names of
 * some well-known products, which say what a node is. A convenience, like every other spelling.
 */
export const ROLE_KIND_ALIASES: Readonly<Record<string, RoleKind>> = table<RoleKind>({
  server: "service",
  microservice: "service",
  backend: "service",
  app: "service",
  db: "database",
  sql: "database",
  postgres: "database",
  postgresql: "database",
  mysql: "database",
  mongodb: "database",
  datastore: "database",
  replica: "database",
  redis: "cache",
  memcached: "cache",
  kafka: "queue",
  topic: "queue",
  stream: "queue",
  bus: "queue",
  broker: "queue",
  pubsub: "queue",
  sqs: "queue",
  rabbitmq: "queue",
  browser: "client",
  web: "client",
  frontend: "client",
  webapp: "client",
  spa: "client",
  person: "user",
  actor: "user",
  customer: "user",
  phone: "mobile",
  ios: "mobile",
  android: "mobile",
  thirdparty: "external",
  saas: "external",
  internet: "external",
  stripe: "external",
  apigateway: "gateway",
  proxy: "gateway",
  router: "gateway",
  ingress: "gateway",
  lb: "loadbalancer",
  balancer: "loadbalancer",
  bucket: "storage",
  s3: "storage",
  blob: "storage",
  objectstorage: "storage",
  objectstore: "storage",
  disk: "storage",
  lambda: "function",
  serverless: "function",
  edge: "cdn",
  job: "worker",
  consumer: "worker",
  processor: "worker",
  identity: "auth",
  idp: "auth",
  login: "auth",
  oauth: "auth",
  index: "search",
  elasticsearch: "search",
  metrics: "monitor",
  logs: "monitor",
  monitoring: "monitor",
  observability: "monitor",
  email: "mail",
  smtp: "mail",
  notification: "mail",
  notifications: "mail",
  document: "file",
  cron: "scheduler",
  timer: "scheduler",
  ml: "model",
  ai: "model",
  llm: "model",
});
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

/**
 * The colours a spec may name, one list wherever a colour is named: a node, a group, a flow, a vector, a series.
 * Each is also a material. What a name looks like is the theme's.
 */
export const COLORS = ["red", "orange", "yellow", "green", "teal", "cyan", "blue", "indigo", "purple", "pink", "grey", "dark", "white"] as const;
export type ColorName = (typeof COLORS)[number];
export const COLOR_ALIASES: Readonly<Record<string, string>> = table({ rose: "pink", amber: "yellow", gold: "yellow", violet: "purple", slate: "grey", gray: "grey", black: "dark" });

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
  gold: "yellow",
  amber: "yellow",
  rose: "pink",
  slate: "grey",
});
export const SHADES: readonly string[] = SHADE_NAMES;
export const TEXTURES: readonly string[] = TEXTURE_NAMES;
export const LABEL_SIDES = ["both", "left", "right"] as const;
/** Where on a part a link's end may sit, written after a dot: `"block.left"`. */
export const LINK_SIDES = ["left", "right", "top", "bottom"] as const;

export const VIEWS_NAMED: readonly string[] = VIEW_NAMES;
/** What is read as `"views": "three"`. */
export const THREE_VIEWS: readonly unknown[] = ["three", 3, "3", true, "all"];
export const VIEW_ALIASES: Readonly<Record<string, string>> = table({ isometric: "iso", "3d": "iso", default: "iso", plan: "top", elevation: "front" });
export const CUTS: readonly string[] = CUT_NAMES;
export const AXES = ["x", "y", "z"] as const;
/**
 * What of a solid a dimension measures. On a solid with flat faces `w`, `d` and `h` are its width, depth and
 * height, as in a box's `[w, d, h]`; on a round one `r` is its radius, `d` its diameter and `h` its height.
 */
export const MEASURES = ["r", "d", "h", "w"] as const;
export const MEASURE_ALIASES: Readonly<Record<string, string>> = table({ radius: "r", diameter: "d", depth: "d", l: "d", length: "d", height: "h", width: "w" });
/** The measures that mean something on a solid with flat faces, and on a round one. */
export const FLAT_MEASURES: readonly string[] = ["w", "d", "h"];
export const ROUND_MEASURES: readonly string[] = ["r", "d", "h"];
/** The directions a vector may name instead of giving `[x, y, z]`. */
export const VECTOR_DIRECTIONS = ["up", "down", "x", "y", "z", "-x", "-y", "-z", "normal", "-normal", "uphill", "downhill"] as const;
export const VECTOR_DIRECTION_ALIASES: Readonly<Record<string, string>> = table({ "-up": "down", "-down": "up", "-uphill": "downhill", "-downhill": "uphill" });
/** The places on a solid a point may name after a dot, besides three signs: `"box.top"`. */
export const SOLID_PLACES = ["top", "bottom"] as const;
export const SOLID_PLACE_ALIASES: Readonly<Record<string, string>> = table({ apex: "top", base: "bottom", centre: "000", center: "000" });

// ---------------------------------------------------------------------------------------------------------------
// Ids and bounds: defined once, for the reader and for the schema.

/** An id: letters, digits, `_` and `-`. None of the marks a reference is written with (`.`, `>`, `*`) can be in one. */
export const ID_PATTERN = "^[A-Za-z0-9_-]{1,40}$";
export const ID_LENGTH = 40;

/** The least and the most a number may be. A number outside is not read, or, in a step, is brought back inside. */
export type Bounds = readonly [least: number, most: number];

export const BOUNDS = {
  partTurn: [-360, 360],
  rectRadius: [0, 50],
  rodWidth: [0.2, 60],
  tubeWidth: [0.2, 40],
  sectorAngle: [-720, 720],
  treeAngle: [-720, 720],
  treeLength: [1, 120],
  treeSpread: [0, 90],
  treeWidth: [0.2, 30],
  seed: [0, 1_000_000],
  coils: [2, 24],
  columns: [1, 4],
  flowWidth: [0.5, 8],
  sides: [3, 12],
  bins: [2, 40],
  stepTurn: [-1080, 1080],
  stepGrow: [0.05, 8],
  viewRound: [-3600, 3600],
  viewUp: [-90, 90],
} as const satisfies Record<string, Bounds>;
