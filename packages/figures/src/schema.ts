import { ROLE_WORDS } from "./diagram.ts";
import {
  ARROWS,
  AXES,
  CUTS,
  DIRECTION_ALIASES,
  DIRECTIONS,
  EDGE_KIND_ALIASES,
  EDGE_KINDS,
  FLOW_KIND_ALIASES,
  FLOW_KINDS,
  FORMAT_VERSION,
  LABEL_SIDES,
  LINE_COLOR_ALIASES,
  LINE_COLORS,
  LINK_SIDES,
  LINK_WITHOUT,
  MATERIAL_ALIASES,
  MATERIALS,
  MEASURE_ALIASES,
  MEASURES,
  MESSAGE_KIND_ALIASES,
  MESSAGE_KINDS,
  NODE_COLOR_ALIASES,
  NODE_COLORS,
  NOT_REPEATED,
  OBJECTS,
  type ObjectFormat,
  type ObjectName,
  PART_FORMATS,
  PART_SHAPE_ALIASES,
  PART_SHAPES,
  type PartShape,
  ROLE_KINDS,
  SHADES,
  SOLID_COMMON,
  SOLID_PLACES,
  SOLID_SHAPE_ALIASES,
  SOLID_SHAPE_OPTIONS,
  SOLID_SHAPES,
  type SolidShape,
  STATE_KIND_ALIASES,
  STATE_KINDS,
  TEXTURES,
  VECTOR_DIRECTION_ALIASES,
  VECTOR_DIRECTIONS,
  VIEW_ALIASES,
  VIEWS_NAMED,
} from "./format.ts";
import { LIMITS } from "./limits.ts";

/**
 * The JSON Schema (draft 2020-12) of a spec, version 1: the strict form of what the reader reads. It is built here
 * from the format's own tables (`format.ts`) and the engine's limits: every object's properties are the keys the
 * reader checks against, and every `enum` is the list the reader looks a name up in. The value under each key is
 * written out below; `objectSchema` refuses to build an object whose values and keys do not match one for one, so a
 * key cannot be added to the format without saying here what it holds.
 *
 * The reader is more lenient than the schema: other spellings, names in other words, a number where a list of one
 * is meant. `normalise` turns what the reader accepts into what the schema describes.
 *
 * What a schema cannot say is left to the reader: that an id names something, that a list has something to draw.
 */

export type Schema = { readonly [keyword: string]: unknown };

const SCHEMA_ID = "https://github.com/mixedbits/figurefactory/schema/figure.v1.schema.json";

// ---------------------------------------------------------------------------------------------------------------
// Values

function ref(name: string): Schema {
  return { $ref: `#/$defs/${name}` };
}

function text(max: number): Schema {
  return { type: "string", maxLength: max };
}

function name(max: number): Schema {
  return { type: "string", minLength: 1, maxLength: max };
}

function number(minimum: number, maximum: number): Schema {
  return { type: "number", minimum, maximum };
}

function whole(minimum: number, maximum: number): Schema {
  return { type: "integer", minimum, maximum };
}

function list(items: Schema, least: number, most: number): Schema {
  if (least === 0) return { type: "array", items, maxItems: most };
  return { type: "array", items, minItems: least, maxItems: most };
}

/** A list of fixed length whose places hold different things. */
function tuple(places: readonly Schema[], optional = 0): Schema {
  return { type: "array", prefixItems: places, items: false, minItems: places.length - optional, maxItems: places.length };
}

function oneOf(...choices: Schema[]): Schema {
  return { oneOf: choices };
}

const FLAG: Schema = { type: "boolean" };
const LABEL = text(LIMITS.label);
const NOTE = text(LIMITS.note);
/** The id of a node, a group, a participant, an edge or a message: any short text. */
const GRAPH_ID = name(LIMITS.label);
/** The id of a part, a flow, a solid or a mark. */
const ID = name(40);

/** A coordinate of an illustration: the picture is the box from 0 to 100, with room either side. */
const COORD = number(LIMITS.coordMin, LIMITS.coordMax);
/** A size of an illustration's shape: more than nothing. */
const EXTENT: Schema = { type: "number", exclusiveMinimum: 0, maximum: LIMITS.coordMax };
const POINT = ref("point");
const OUTLINE = (least: number): Schema => list(POINT, least, LIMITS.outlinePoints);

/** A size of a solid, and a coordinate in space. */
const SIZE = number(LIMITS.solidMin, LIMITS.solidMax);
const COORD3 = number(-LIMITS.solidMax, LIMITS.solidMax);
const POINT3 = ref("point3");
const PLACE = ref("place");
const PAIRS = (least: number, first: Schema): Schema => list(tuple([first, COORD3]), least, LIMITS.profilePoints);

// ---------------------------------------------------------------------------------------------------------------
// Objects

type Values = Record<string, Schema>;

/**
 * An object of the format: exactly the keys the reader knows for it, each with what it holds. Throws when the two
 * lists differ, which is what keeps the schema and the reader's tables from drifting apart.
 */
function objectSchema(what: string, keys: readonly string[], values: Values, required: readonly string[] = []): Schema {
  const missing = keys.filter((key) => values[key] === undefined);
  const extra = Object.keys(values).filter((key) => !keys.includes(key));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`schema of ${what}: no value for [${missing.join(", ")}]; not keys of the format: [${extra.join(", ")}]`);
  }
  const properties: Values = {};
  for (const key of keys) properties[key] = values[key]!;
  const schema: Record<string, unknown> = { type: "object", properties, additionalProperties: false };
  if (required.length > 0) schema["required"] = required;
  return schema;
}

function formatted(what: ObjectName, values: Values, required: readonly string[] = []): Schema {
  return objectSchema(what, OBJECTS[what].keys, values, required);
}

/** What every figure may carry, for a figure whose `type` is one of `types`. */
function everyFigure(types: readonly string[]): Values {
  const type: Schema = types.length === 1 ? { const: types[0] } : { enum: types };
  return {
    version: { const: FORMAT_VERSION },
    type,
    title: text(LIMITS.title),
    subtitle: text(LIMITS.title),
    caption: text(LIMITS.caption),
    steps: list(ref("step"), 0, LIMITS.steps),
    animate: FLAG,
  };
}

function graphSchema(type: string): Schema {
  return formatted(
    "graph",
    {
      ...everyFigure([type]),
      nodes: list(ref(`${type}Node`), 1, LIMITS.nodes),
      edges: list(ref("edge"), 0, LIMITS.edges),
      groups: list(ref("group"), 0, LIMITS.groups),
      direction: ref("direction"),
    },
    ["type", "nodes"],
  );
}

function nodeSchema(kind: string): Schema {
  return formatted("node", { id: GRAPH_ID, label: LABEL, note: LABEL, kind: ref(kind), group: GRAPH_ID, color: ref("nodeColor") }, ["id"]);
}

function chartSchema(types: readonly string[], required: string): Schema {
  const bars = types.includes("bar");
  const values: Values = {
    ...everyFigure(types),
    source: text(LIMITS.title),
    xLabel: LABEL,
    yLabel: LABEL,
    unit: text(6),
    x: list({ type: ["string", "number"] }, 0, bars ? LIMITS.categories : LIMITS.points),
    series: list(ref("series"), 0, LIMITS.series),
    stacked: FLAG,
    trend: FLAG,
    slices: list(ref("slice"), required === "slices" ? 1 : 0, LIMITS.slices),
    values: list({ type: "number" }, required === "values" ? 1 : 0, LIMITS.histogramValues),
    bins: whole(2, 40),
    functions: list(ref("fn"), required === "functions" ? 1 : 0, LIMITS.functions),
    domain: ref("span"),
    range: ref("span"),
  };
  return formatted("chart", values, ["type", required]);
}

/** What goes in the array of each shape of a part, and the keys that go beside it. */
const PART_SHAPE_VALUES: Record<PartShape, Schema> = {
  blob: OUTLINE(3),
  poly: OUTLINE(3),
  path: { type: "string", minLength: 1, maxLength: LIMITS.pathChars },
  ellipse: tuple([COORD, COORD, EXTENT, EXTENT], 1),
  rect: tuple([COORD, COORD, EXTENT, EXTENT]),
  capsule: tuple([COORD, COORD, COORD, COORD]),
  ring: tuple([COORD, COORD, EXTENT, EXTENT]),
  sector: tuple([COORD, COORD, EXTENT, number(-720, 720), number(-720, 720)]),
  band: tuple([OUTLINE(2), OUTLINE(2)]),
  tube: OUTLINE(2),
  tree: POINT,
  link: tuple([ref("linkEnd"), ref("linkEnd")]),
};

const PART_OPTION_VALUES: Record<PartShape, Values> = {
  blob: {},
  poly: {},
  path: {},
  ellipse: { turn: number(-360, 360) },
  rect: { r: number(0, 50) },
  capsule: { width: number(0.2, 60) },
  ring: {},
  sector: { inner: number(0, LIMITS.coordMax) },
  band: {},
  tube: { width: oneOf(number(0.2, 40), tuple([number(0.2, 40), number(0.2, 40)])) },
  tree: { angle: number(-720, 720), length: number(1, 120), depth: whole(1, LIMITS.treeDepth), spread: number(0, 90), width: number(0.2, 30), seed: whole(0, 1_000_000) },
  link: { width: number(0.2, 60), coils: whole(2, 24) },
};

function partSchema(shape: PartShape): Schema {
  const every: Values = {
    id: ID,
    material: ref("material"),
    label: LABEL,
    note: NOTE,
    in: ID,
    fuse: ID,
    cut: FLAG,
    shade: ref("shade"),
    texture: ref("texture"),
    repeat: ref("repeat"),
    anchor: POINT,
  };
  // What the reader ignores with a warning on this shape is not a key of it at all.
  const without = new Set<string>();
  if (NOT_REPEATED.includes(shape)) without.add("repeat");
  if (shape === "link") for (const key of LINK_WITHOUT) without.add(key);
  const keys = [shape, ...PART_FORMATS[shape].keys.filter((key) => !without.has(key))];
  const values: Values = { [shape]: PART_SHAPE_VALUES[shape], ...PART_OPTION_VALUES[shape] };
  for (const [key, value] of Object.entries(every)) if (!without.has(key)) values[key] = value;
  return objectSchema(`a ${shape} part`, keys, values, [shape]);
}

const SIDES = whole(3, 12);
const SOLID_SHAPE_VALUES: Record<SolidShape, Schema> = {
  box: oneOf(SIZE, tuple([SIZE, SIZE, SIZE])),
  sphere: SIZE,
  hemisphere: SIZE,
  cylinder: oneOf(SIZE, tuple([SIZE, SIZE])),
  cone: oneOf(SIZE, tuple([SIZE, SIZE])),
  frustum: tuple([SIZE, SIZE, SIZE]),
  prism: tuple([SIDES, SIZE, SIZE]),
  pyramid: tuple([SIDES, SIZE, SIZE]),
  wedge: tuple([SIZE, SIZE, SIZE]),
  plane: oneOf(tuple([SIZE, SIZE]), list(POINT3, 3, 8)),
  extrude: PAIRS(3, COORD3),
  revolve: PAIRS(2, number(0, LIMITS.solidMax)),
};

const SOLID_OPTION_VALUES: Values = {
  from: PLACE,
  to: PLACE,
  cut: ref("cut"),
  layers: list(ref("layer"), 0, LIMITS.shells - 1),
  height: SIZE,
};

function solidSchema(shape: SolidShape): Schema {
  const every: Values = {
    id: ID,
    material: ref("material"),
    at: POINT3,
    on: ID,
    beside: ID,
    in: ID,
    axis: ref("axis"),
    turn: { type: "number" },
    label: LABEL,
    note: NOTE,
    ghost: FLAG,
  };
  const options = SOLID_SHAPE_OPTIONS[shape];
  const values: Values = { [shape]: SOLID_SHAPE_VALUES[shape], ...every };
  for (const option of options) values[option] = SOLID_OPTION_VALUES[option]!;
  const required = shape === "extrude" ? [shape, "height"] : [shape];
  return objectSchema(`a ${shape} solid`, [shape, ...SOLID_COMMON, ...options], values, required);
}

function enumOf(names: readonly string[]): Schema {
  return { enum: [...names] };
}

// ---------------------------------------------------------------------------------------------------------------

function buildSchema(): Schema {
  const defs: Record<string, Schema> = {};

  // Closed lists.
  defs["direction"] = enumOf(DIRECTIONS);
  defs["arrows"] = enumOf(ARROWS);
  defs["edgeKind"] = enumOf(EDGE_KINDS);
  defs["messageKind"] = enumOf(MESSAGE_KINDS);
  defs["roleKind"] = enumOf(ROLE_KINDS);
  defs["flowKind"] = enumOf(FLOW_KINDS);
  defs["stateKind"] = enumOf(STATE_KINDS);
  defs["nodeColor"] = enumOf(NODE_COLORS);
  defs["material"] = enumOf(MATERIALS);
  defs["lineColor"] = enumOf(LINE_COLORS);
  defs["shade"] = enumOf(SHADES);
  defs["texture"] = enumOf(TEXTURES);
  defs["labelSides"] = enumOf(LABEL_SIDES);
  defs["view"] = enumOf(VIEWS_NAMED);
  defs["cut"] = enumOf(CUTS);
  defs["axis"] = enumOf(AXES);
  defs["measure"] = enumOf(MEASURES);
  defs["vectorDirection"] = enumOf(VECTOR_DIRECTIONS);

  // Diagrams.
  defs["architectureNode"] = nodeSchema("roleKind");
  defs["stateNode"] = nodeSchema("stateKind");
  defs["flowNode"] = nodeSchema("flowKind");
  defs["group"] = formatted("group", { id: GRAPH_ID, label: LABEL, parent: GRAPH_ID, color: ref("nodeColor") }, ["id"]);
  defs["edge"] = formatted("edge", { id: GRAPH_ID, from: GRAPH_ID, to: GRAPH_ID, label: LABEL, kind: ref("edgeKind"), arrows: ref("arrows") }, ["from", "to"]);
  defs["participant"] = formatted("participant", { id: GRAPH_ID, label: LABEL, kind: ref("roleKind") }, ["id"]);
  // A message is a note over some participants, or a call from one to another: the keys of the format between them.
  const messageKeys = OBJECTS.message.keys;
  const noteKeys = ["id", "note", "over"];
  const callKeys = messageKeys.filter((key) => key !== "note" && key !== "over");
  defs["noteMessage"] = objectSchema("a note", noteKeys, { id: GRAPH_ID, note: { type: "string", minLength: 1, maxLength: LIMITS.note }, over: list(GRAPH_ID, 0, LIMITS.participants) }, ["note"]);
  defs["callMessage"] = objectSchema("a message", callKeys, { id: GRAPH_ID, from: GRAPH_ID, to: GRAPH_ID, label: LABEL, kind: ref("messageKind") }, ["from", "to"]);
  defs["message"] = oneOf(ref("noteMessage"), ref("callMessage"));

  // Charts.
  defs["series"] = formatted("series", { label: LABEL, values: list({ type: ["number", "null"] }, 0, LIMITS.points), points: list(tuple([{ type: "number" }, { type: "number" }]), 0, LIMITS.points) });
  defs["slice"] = formatted("slice", { label: LABEL, value: { type: "number", exclusiveMinimum: 0 } }, ["value"]);
  defs["fn"] = formatted("fn", { label: LABEL, expr: { type: "string", minLength: 1, maxLength: LIMITS.expression } }, ["expr"]);
  defs["span"] = tuple([{ type: "number" }, { type: "number" }]);

  // Illustrations.
  defs["point"] = tuple([COORD, COORD]);
  defs["linkEnd"] = oneOf(ref("linkTarget"), POINT);
  defs["linkTarget"] = { type: "string", minLength: 1, maxLength: 40, description: `The id of a part, or "id.side" for the middle of one of its sides: ${LINK_SIDES.join(", ")}.` };
  const repeatEvery: Values = { count: whole(1, LIMITS.repeatCount), turn: FLAG, seed: whole(0, 1_000_000) };
  const repeatKeys = OBJECTS.repeat.keys;
  defs["repeatAlong"] = objectSchema("a repeat along a path", repeatKeys.filter((key) => key !== "in"), { along: OUTLINE(2), ...repeatEvery }, ["along"]);
  defs["repeatIn"] = objectSchema("a repeat in a part", repeatKeys.filter((key) => key !== "along"), { in: ID, ...repeatEvery }, ["in"]);
  defs["repeat"] = oneOf(ref("repeatAlong"), ref("repeatIn"));
  for (const shape of PART_SHAPES) defs[`${shape}Part`] = partSchema(shape);
  defs["part"] = oneOf(...PART_SHAPES.map((shape) => ref(`${shape}Part`)));
  defs["flow"] = formatted("flow", { id: ID, path: OUTLINE(2), color: oneOf(ref("lineColor"), tuple([ref("lineColor"), ref("lineColor")])), label: LABEL, note: NOTE, width: number(0.5, 8) }, ["path"]);
  const parts = list(ref("part"), 0, LIMITS.parts);
  const flows = list(ref("flow"), 0, LIMITS.flows);
  defs["panel"] = formatted("panel", { title: LABEL, note: NOTE, parts, flows });

  // Solids.
  defs["point3"] = tuple([COORD3, COORD3, COORD3]);
  defs["placeOnSolid"] = {
    type: "string",
    pattern: `^[^.]{1,40}(\\.([+\\-0]{3}|${SOLID_PLACES.join("|")}))?$`,
    description: 'The id of a solid (its middle), or "id.+-+" for a corner of its box by the sign of x, y and z (0 for the middle of that side), or "id.top", "id.bottom".',
  };
  defs["place"] = oneOf(POINT3, ref("placeOnSolid"));
  defs["layer"] = formatted("layer", { r: SIZE, material: ref("material"), label: LABEL, note: NOTE }, ["r"]);
  for (const shape of SOLID_SHAPES) defs[`${shape}Solid`] = solidSchema(shape);
  defs["solid"] = oneOf(...SOLID_SHAPES.map((shape) => ref(`${shape}Solid`)));
  defs["axes"] = formatted("axes", { length: SIZE, labels: tuple([text(12), text(12), text(12)]), at: POINT3 });
  defs["vector"] = formatted("vector", { id: ID, from: PLACE, to: PLACE, dir: oneOf(ref("vectorDirection"), POINT3), length: SIZE, label: LABEL, color: ref("lineColor") });
  defs["line"] = formatted("line", { id: ID, from: PLACE, to: PLACE, label: LABEL, dashed: FLAG }, ["from", "to"]);
  defs["dot"] = formatted("point", { id: ID, at: PLACE, label: LABEL }, ["at"]);
  defs["angle"] = formatted("angle", { id: ID, at: PLACE, from: PLACE, to: PLACE, label: LABEL }, ["at", "from", "to"]);
  // A dimension is a named measure of one solid, or the distance between two places.
  const dimKeys = OBJECTS.dim.keys;
  defs["measureDim"] = objectSchema("a measure", dimKeys.filter((key) => key !== "from" && key !== "to"), { id: ID, of: ID, measure: ref("measure"), label: LABEL }, ["of", "measure"]);
  defs["spanDim"] = objectSchema("a distance", dimKeys.filter((key) => key !== "of" && key !== "measure"), { id: ID, from: PLACE, to: PLACE, label: LABEL }, ["from", "to"]);
  defs["dim"] = oneOf(ref("measureDim"), ref("spanDim"));

  // Steps.
  // What a step names: an id, an edge as "from>to", a series by its label, or a message by its number.
  const names = list({ type: ["string", "integer"], maxLength: LIMITS.label }, 0, LIMITS.stepRefs);
  const named = (value: Schema): Schema => ({ type: "object", additionalProperties: value, maxProperties: LIMITS.stepRefs });
  const reach = Math.max(LIMITS.solidMax, LIMITS.coordMax - LIMITS.coordMin);
  defs["offset"] = { type: "array", items: number(-reach, reach), minItems: 2, maxItems: 3 };
  defs["step"] = formatted("step", {
    caption: NOTE,
    show: names,
    hide: names,
    focus: names,
    run: names,
    move: named(oneOf(ref("offset"), list(ref("offset"), 1, LIMITS.movePoints))),
    turn: named(number(-1080, 1080)),
    grow: named(number(0.05, 8)),
    set: named(ref("material")),
    view: oneOf(ref("view"), tuple([number(-3600, 3600), number(-90, 90)])),
  });

  // Figures, one for each type or family of types.
  for (const type of ["architecture", "state", "flow"]) defs[`${type}Figure`] = graphSchema(type);
  defs["sequenceFigure"] = formatted(
    "sequence",
    { ...everyFigure(["sequence"]), participants: list(ref("participant"), 1, LIMITS.participants), messages: list(ref("message"), 0, LIMITS.messages) },
    ["type", "participants"],
  );
  defs["seriesChart"] = chartSchema(["bar", "line", "area", "scatter"], "series");
  defs["slicesChart"] = chartSchema(["pie", "donut"], "slices");
  defs["histogramChart"] = chartSchema(["histogram"], "values");
  defs["plotChart"] = chartSchema(["plot"], "functions");
  defs["illustration"] = formatted("figure", { ...everyFigure(["figure"]), labels: ref("labelSides"), columns: whole(1, 4), parts, flows, panels: list(ref("panel"), 0, LIMITS.panels) }, ["type"]);
  const marks = (what: string): Schema => list(ref(what), 0, LIMITS.marks);
  defs["solidFigure"] = formatted(
    "scene",
    {
      ...everyFigure(["solid"]),
      solids: list(ref("solid"), 0, LIMITS.solids),
      axes: oneOf(FLAG, SIZE, ref("axes")),
      vectors: marks("vector"),
      lines: marks("line"),
      points: marks("dot"),
      angles: marks("angle"),
      dims: marks("dim"),
      view: ref("view"),
      views: { const: "three" },
      net: oneOf(FLAG, ID),
      hidden: FLAG,
    },
    ["type"],
  );

  const figures = ["architectureFigure", "stateFigure", "flowFigure", "sequenceFigure", "seriesChart", "slicesChart", "histogramChart", "plotChart", "illustration", "solidFigure"];
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: SCHEMA_ID,
    title: `A figure spec, version ${FORMAT_VERSION}`,
    description: "What a figure holds: the engine decides where everything goes and how it looks. Additions within this version are optional keys and new names in lists; a spec valid today stays valid.",
    oneOf: figures.map(ref),
    $defs: defs,
  };
}

/** The JSON Schema of a spec, version 1. One object, built once; treat it as read-only. */
export const FIGURE_SCHEMA: Schema = buildSchema();

// ---------------------------------------------------------------------------------------------------------------
// What the reader accepts beyond the schema, by the name of the definition it applies to: read by `normalise`.

/** Other spellings of the keys of an object, by the schema definitions that describe it. */
function spellings(format: ObjectFormat): Record<string, string> {
  return { ...format.aliases, ...format.renamed };
}

function forEach(names: readonly string[], format: ObjectFormat, more: Record<string, string> = {}): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const one of names) out[one] = { ...spellings(format), ...more };
  return out;
}

/** For each definition of an object: the other spellings of its keys, and the key each is read as. */
export const KEY_SPELLINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ...forEach(["architectureFigure", "stateFigure", "flowFigure"], OBJECTS.graph),
  ...forEach(["architectureNode", "stateNode", "flowNode"], OBJECTS.node),
  ...forEach(["group"], OBJECTS.group),
  ...forEach(["edge"], OBJECTS.edge),
  ...forEach(["sequenceFigure"], OBJECTS.sequence),
  ...forEach(["participant"], OBJECTS.participant),
  ...forEach(["message"], OBJECTS.message),
  ...forEach(["seriesChart", "slicesChart", "histogramChart", "plotChart"], OBJECTS.chart),
  ...forEach(["series"], OBJECTS.series),
  ...forEach(["slice"], OBJECTS.slice),
  ...forEach(["fn"], OBJECTS.fn),
  ...forEach(["part"], OBJECTS.part, PART_SHAPE_ALIASES),
  ...forEach(["ellipsePart"], PART_FORMATS.ellipse),
  ...forEach(["flow"], OBJECTS.flow),
  ...forEach(["repeat"], OBJECTS.repeat),
  ...forEach(["solid"], OBJECTS.solid, SOLID_SHAPE_ALIASES),
  ...forEach(["vector"], OBJECTS.vector),
  ...forEach(["step"], OBJECTS.step),
};

/** For each definition of a closed list: the other words read as one of its names. */
export const NAME_SPELLINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  direction: DIRECTION_ALIASES,
  edgeKind: EDGE_KIND_ALIASES,
  messageKind: MESSAGE_KIND_ALIASES,
  roleKind: ROLE_WORDS,
  flowKind: FLOW_KIND_ALIASES,
  stateKind: STATE_KIND_ALIASES,
  nodeColor: NODE_COLOR_ALIASES,
  material: MATERIAL_ALIASES,
  lineColor: LINE_COLOR_ALIASES,
  view: VIEW_ALIASES,
  measure: MEASURE_ALIASES,
  vectorDirection: VECTOR_DIRECTION_ALIASES,
};

export function definitionName(type: string): string {
  if (type === "figure") return "illustration";
  if (type === "solid") return "solidFigure";
  if (type === "pie" || type === "donut") return "slicesChart";
  if (type === "histogram") return "histogramChart";
  if (type === "plot") return "plotChart";
  if (type === "bar" || type === "line" || type === "area" || type === "scatter") return "seriesChart";
  return `${type}Figure`;
}

/** The names of the definitions, for a test that every one of them is reached. */
export function definitionNames(): string[] {
  return Object.keys(FIGURE_SCHEMA["$defs"] as Record<string, Schema>);
}
