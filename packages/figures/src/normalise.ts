import { parsePathData } from "./figure/pathdata.ts";
import { FORMAT_VERSION, PART_SHAPE_ALIASES, PART_SHAPES, SOLID_PLACE_ALIASES, SOLID_SHAPE_ALIASES, SOLID_SHAPES } from "./format.ts";
import { LIMITS } from "./limits.ts";
import { type Bag, isBag, numberOf, textOf, wordOf } from "./read.ts";
import { readJson } from "./repair.ts";
import { Report } from "./report.ts";
import { definitionName, FIGURE_SCHEMA, KEY_SPELLINGS, NAME_SPELLINGS, type Schema } from "./schema.ts";
import { checkAgainst, hasType, isMeant, isObject, resolve } from "./schema-check.ts";
import { stepsAreMotion } from "./motion/steps.ts";
import { readSpec, typeOf } from "./spec.ts";

/**
 * A spec as the format has it. The reader is lenient: it reads other spellings of keys and names, mends common
 * slips in the JSON, ignores what it does not know and leaves out what it cannot read. `normalise` gives back the
 * spec written the strict way, saying the same thing: the keys and names of the format, nothing the reader ignored,
 * no entry it left out. What comes back is valid against the schema, and is drawn as the spec given was.
 *
 * It works from the schema: every value is fitted to what the schema says goes there, and what cannot be fitted is
 * dropped, as the reader drops it. The few places where the reader does more than that (a list of one written as
 * the one, a node written as its name) are the `ADAPT` table below. What the reader says about the spec comes from
 * the reader itself, which is run on the spec as given.
 */

export type Normalised =
  | { ok: true; spec: Record<string, unknown>; /** What the reader ignored, left out, replaced or repaired. */ warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

/** What fitting gives for a value that is not what the schema says and cannot be made so. */
const DROP = Symbol("dropped");
type Fitted = unknown;

interface Where {
  /** Inside a chart or a step, a number written as text is read as the number. */
  numbersAsText: boolean;
  /** Inside a step, a number past its bounds is brought back to them; elsewhere it is not read. */
  clamp: boolean;
  /** Inside a solid, a list of sizes longer than it should be is read as far as it should go. */
  cutLong: boolean;
}

const PLAIN: Where = { numbersAsText: false, clamp: false, cutLong: false };

function defName(schema: Schema): string | undefined {
  const target = schema["$ref"];
  if (typeof target !== "string") return undefined;
  return target.replace("#/$defs/", "");
}

// ---------------------------------------------------------------------------------------------------------------
// Where the reader does more than drop what does not fit: each of these turns what it accepts into what the
// schema describes, before the value is fitted. Keyed by the schema definition it applies to.

type Adapt = (value: unknown) => unknown;

/** A node or a participant written as its name alone, or without an id: its label is its id. */
function named(value: unknown): unknown {
  if (typeof value === "string") return { id: value };
  if (!isBag(value)) return value;
  if (textOf(value["id"], LIMITS.label) !== "") return value;
  const label = textOf(value["label"], LIMITS.label) || textOf(value["name"], LIMITS.label);
  if (label === "") return value;
  return { ...value, id: label };
}

function asList(value: unknown): unknown {
  if (value === undefined || value === null || Array.isArray(value)) return value;
  return [value];
}

function adaptMessage(value: unknown): unknown {
  if (!isBag(value)) return value;
  // A message with a note is a note, whatever else it says.
  if (textOf(value["note"], LIMITS.note) === "") return without(value, ["note", "over"]);
  return { ...without(value, ["from", "to", "source", "target", "label", "text", "kind", "type", "style"]), over: asList(value["over"]) ?? [] };
}

/**
 * Sets a key of an object being built from a spec. `__proto__` is never a key of the format, and written with `=`
 * it would not be a key at all: it would change what the object inherits from.
 */
function put(bag: Bag, key: string, value: unknown): void {
  if (key === "__proto__") return;
  bag[key] = value;
}

function without(bag: Bag, keys: readonly string[]): Bag {
  const out: Bag = {};
  for (const [key, value] of Object.entries(bag)) if (!keys.includes(key)) put(out, key, value);
  return out;
}

function adaptFunction(value: unknown): unknown {
  if (typeof value === "string") return { expr: value.trim() };
  if (!isBag(value) || typeof value["expr"] !== "string") return value;
  return { ...value, expr: value["expr"].trim() };
}

/** A series' numbers as the reader takes them: values up to the first that is not one, points that are pairs. */
function adaptSeries(value: unknown): unknown {
  if (!isBag(value)) return value;
  const out = without(value, ["data"]);
  const values = value["values"] ?? value["data"];
  const points = value["points"] ?? value["data"];
  if (Array.isArray(values)) out["values"] = plainValues(values);
  if (Array.isArray(points)) out["points"] = pairs(points);
  if (Array.isArray(out["values"]) && out["values"].length === 0) delete out["values"];
  if (Array.isArray(out["points"]) && out["points"].length === 0) delete out["points"];
  return out;
}

function plainValues(values: unknown[]): (number | null)[] {
  const out: (number | null)[] = [];
  for (const value of values) {
    if (Array.isArray(value) || isBag(value)) break;
    out.push(numberOf(value) ?? null);
  }
  return out;
}

function pairs(points: unknown[]): [number, number][] {
  const out: [number, number][] = [];
  for (const point of points) {
    let x: number | undefined;
    let y: number | undefined;
    if (Array.isArray(point)) [x, y] = [numberOf(point[0]), numberOf(point[1])];
    else if (isBag(point)) [x, y] = [numberOf(point["x"]), numberOf(point["y"])];
    else break;
    if (x !== undefined && y !== undefined) out.push([x, y]);
  }
  return out;
}

function shapeKeysOf(bag: Bag, shapes: readonly string[], aliases: Readonly<Record<string, string>>, read: (key: string) => string): string[] {
  return Object.keys(bag).filter((key) => bag[key] !== undefined && (shapes.includes(read(key)) || aliases[read(key)] !== undefined));
}

function adaptPart(value: unknown): unknown {
  if (!isBag(value)) return value;
  // A part with no shape or with two is left out.
  const written = shapeKeysOf(value, PART_SHAPES, PART_SHAPE_ALIASES, (key) => key);
  if (written.length !== 1) return DROP;
  const key = written[0]!;
  const shape = PART_SHAPE_ALIASES[key] ?? key;
  const out: Bag = { ...without(value, [key]), [shape]: value[key] };
  const given = out[shape];
  if (shape === "path" && (typeof given !== "string" || !parsePathData(given).ok)) return DROP;
  if (shape === "link" && Array.isArray(given)) out[shape] = given.slice(0, 2);
  if (shape === "ring" && Array.isArray(given) && !(Number(given[3]) < Number(given[2]))) return DROP;
  if (shape === "sector" && Array.isArray(given)) {
    const sweep = Math.abs(Number(given[4]) - Number(given[3]));
    if (!(sweep >= 1 && sweep <= 359)) return DROP;
    if (typeof out["inner"] === "number" && out["inner"] > Number(given[2]) * 0.98) delete out["inner"];
  }
  if (shape === "rect" && Array.isArray(given) && typeof out["r"] === "number") out["r"] = Math.min(out["r"], Number(given[2]) / 2, Number(given[3]) / 2);
  return out;
}

function adaptRepeat(value: unknown): unknown {
  if (!isBag(value)) return value;
  const inside = value["in"] ?? value["inside"];
  if ((value["along"] !== undefined) === (inside !== undefined)) return DROP;
  return value;
}

/** A solid under the format's word for its shape, with its sizes as the format writes them. */
function adaptSolid(value: unknown): unknown {
  if (!isBag(value)) return value;
  const written = shapeKeysOf(value, SOLID_SHAPES, SOLID_SHAPE_ALIASES, wordOf);
  const key = written[0];
  if (key === undefined) return DROP;
  const shape = SOLID_SHAPE_ALIASES[wordOf(key)] ?? wordOf(key);
  const out: Bag = { ...without(value, written), [shape]: value[key] };
  const given = out[shape];
  const rod = out["from"] !== undefined && out["to"] !== undefined;
  if (shape === "box" && Array.isArray(given) && given.length === 1) out[shape] = given[0];
  if ((shape === "sphere" || shape === "hemisphere") && Array.isArray(given)) out[shape] = given[0];
  if (shape === "cylinder" || shape === "cone") {
    // Between two places its length is the distance between them: a radius alone is enough.
    if (rod && Array.isArray(given) && given.length === 1) out[shape] = given[0];
    if (!rod && !Array.isArray(given)) return DROP;
  }
  if (Array.isArray(out["layers"])) out["layers"] = out["layers"].slice(0, LIMITS.shells - 1);
  return out;
}

function adaptPlace(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const [id, place] = value.split(".", 2);
  if (place === undefined) return value;
  return `${id}.${SOLID_PLACE_ALIASES[place] ?? place}`;
}

function adaptStep(value: unknown): unknown {
  if (!isBag(value)) return value;
  const out: Bag = { ...value };
  for (const key of ["show", "hide", "focus", "highlight", "run"]) {
    const names = asList(out[key]);
    if (Array.isArray(names)) out[key] = names.slice(0, LIMITS.stepRefs).filter((name) => textOf(name, LIMITS.label) !== "");
    else delete out[key];
  }
  if (typeof out["view"] === "string") out["view"] = out["view"].toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const key of ["move", "turn", "grow", "set"]) if (out[key] === null) delete out[key];
  return out;
}

function adaptVector(value: unknown): unknown {
  if (!isBag(value) || typeof value["dir"] !== "string") return value;
  return { ...value, dir: value["dir"].trim().toLowerCase() };
}

function adaptScene(value: unknown): unknown {
  if (!isBag(value)) return value;
  const out: Bag = { ...value };
  if (out["views"] !== undefined) {
    if (out["views"] === true || wordOf(out["views"]) === "three") out["views"] = "three";
    else delete out["views"];
  }
  if (typeof out["view"] === "string") out["view"] = out["view"].toLowerCase().replace(/[^a-z0-9]/g, "");
  return out;
}

/** The numbers of a chart as the reader takes them. */
function adaptChart(value: unknown): unknown {
  if (!isBag(value)) return value;
  const out: Bag = without(value, ["chart", "data"]);
  const type = out["type"];
  const data = value["data"];
  if ((type === "pie" || type === "donut") && out["slices"] === undefined && data !== undefined) out["slices"] = data;
  if (type === "histogram" && out["values"] === undefined && data !== undefined) out["values"] = data;
  const x = out["x"] ?? out["categories"];
  if (Array.isArray(x)) {
    const numbers = x.length > 0 && x.every((entry) => typeof entry === "number" && Number.isFinite(entry));
    if (!numbers || type === "bar") out["x"] = x.map((entry) => textOf(entry, LIMITS.label));
    else out["x"] = x;
    delete out["categories"];
  }
  if (Array.isArray(out["values"])) out["values"] = out["values"].map(numberOf).filter((entry) => entry !== undefined);
  const bins = numberOf(out["bins"]);
  if (bins !== undefined) out["bins"] = Math.max(2, Math.min(40, Math.round(bins)));
  for (const key of ["domain", "range"]) {
    const span = out[key];
    if (span === undefined) continue;
    const low = Array.isArray(span) ? numberOf(span[0]) : undefined;
    const high = Array.isArray(span) ? numberOf(span[1]) : undefined;
    if (low !== undefined && high !== undefined && low < high) out[key] = [low, high];
    else delete out[key];
  }
  for (const key of ["stacked", "trend"]) if (out[key] !== undefined && out[key] !== true) out[key] = false;
  return out;
}

/** A diagram's nodes each naming their group, where the spec had the group list its nodes. */
function adaptGraph(value: unknown): unknown {
  if (!isBag(value)) return value;
  const out: Bag = { ...value };
  let nodes = out["nodes"] ?? out["states"];
  // Without a list of nodes, `steps` is read as one.
  if (nodes === undefined && Array.isArray(out["steps"])) {
    nodes = out["steps"];
    delete out["steps"];
  }
  if (!Array.isArray(nodes)) return out;
  const memberOf = new Map<string, string>();
  const groups = Array.isArray(out["groups"]) ? out["groups"] : [];
  for (const group of groups) {
    if (!isBag(group) || !Array.isArray(group["nodes"])) continue;
    const id = textOf(group["id"], LIMITS.label);
    for (const member of group["nodes"]) memberOf.set(textOf(member, LIMITS.label), id);
  }
  out["groups"] = groups.map((group) => (isBag(group) ? without(group, ["nodes"]) : group));
  if (groups.length === 0) delete out["groups"];
  out["nodes"] = nodes.map((entry) => {
    const node = named(entry);
    if (!isBag(node)) return node;
    const group = memberOf.get(textOf(node["id"], LIMITS.label));
    if (group === undefined || textOf(node["group"], LIMITS.label) !== "") return node;
    return { ...node, group };
  });
  delete out["states"];
  return out;
}

function adaptSequence(value: unknown): unknown {
  if (!isBag(value)) return value;
  // Without a list of messages, `steps` is read as one.
  if (value["messages"] !== undefined || !Array.isArray(value["steps"])) return value;
  return { ...without(value, ["steps"]), messages: value["steps"] };
}

const ADAPT: Readonly<Record<string, Adapt>> = {
  architectureFigure: adaptGraph,
  stateFigure: adaptGraph,
  flowFigure: adaptGraph,
  sequenceFigure: adaptSequence,
  seriesChart: adaptChart,
  slicesChart: adaptChart,
  histogramChart: adaptChart,
  plotChart: adaptChart,
  solidFigure: adaptScene,
  architectureNode: named,
  stateNode: named,
  flowNode: named,
  participant: named,
  message: adaptMessage,
  fn: adaptFunction,
  series: adaptSeries,
  part: adaptPart,
  repeat: adaptRepeat,
  solid: adaptSolid,
  placeOnSolid: adaptPlace,
  vector: adaptVector,
  step: adaptStep,
};

/** What is drawn for a name outside its list, where that is not what leaving the key out draws. */
const INSTEAD: Readonly<Record<string, string>> = { texture: "none", shade: "round", lineColor: "dark" };

/** Where numbers written as text are read as numbers, and where a number past its bounds is brought back to them. */
const NUMBERS_AS_TEXT: readonly string[] = ["seriesChart", "slicesChart", "histogramChart", "plotChart", "step"];
const CLAMPED: readonly string[] = ["step"];
const CUT_LONG: readonly string[] = ["solidFigure"];

// ---------------------------------------------------------------------------------------------------------------
// Fitting a value to a schema

function renameKeys(bag: Bag, spellings: Readonly<Record<string, string>>): Bag {
  const out: Bag = {};
  // The format's own key wins over another spelling of it, as it does in the reader.
  for (const [key, value] of Object.entries(bag)) if (!Object.hasOwn(spellings, key)) put(out, key, value);
  for (const [key, value] of Object.entries(bag)) {
    const now = Object.hasOwn(spellings, key) ? spellings[key] : undefined;
    if (now !== undefined && out[now] === undefined) put(out, now, value);
  }
  return out;
}

class Fitter {
  private readonly root: Schema;

  constructor(root: Schema) {
    this.root = root;
  }

  fit(given: unknown, schema: Schema, where: Where): Fitted {
    let value = given;
    let at = where;
    const name = defName(schema);
    if (name !== undefined) {
      const adapt = ADAPT[name];
      if (adapt !== undefined) value = adapt(value);
      if (value === DROP) return DROP;
      const spellings = KEY_SPELLINGS[name];
      if (spellings !== undefined && isBag(value)) value = renameKeys(value, spellings);
      at = {
        numbersAsText: where.numbersAsText || NUMBERS_AS_TEXT.includes(name),
        clamp: where.clamp || CLAMPED.includes(name),
        cutLong: where.cutLong || CUT_LONG.includes(name),
      };
    }
    const resolved = resolve(this.root, schema);
    if (Array.isArray(resolved["oneOf"])) return this.fitOneOf(value, resolved["oneOf"] as Schema[], at);
    if ("const" in resolved) return this.fitConst(value, resolved["const"]);
    if (Array.isArray(resolved["enum"])) return this.fitName(value, resolved["enum"] as unknown[], name);
    if (typeof resolved["type"] === "string") return this.fitByType(value, resolved, resolved["type"], at);
    if (Array.isArray(resolved["type"])) return this.fitAnyType(value, resolved, resolved["type"] as string[], at);
    return value;
  }

  /** The first form the value was meant as: an object by the keys it has, anything else by what it fits. */
  private fitOneOf(value: unknown, choices: Schema[], where: Where): Fitted {
    for (const choice of choices) {
      const resolved = resolve(this.root, choice);
      if (resolved["type"] === "object") {
        if (isMeant(this.spelt(value, choice), resolved) || this.meantLoosely(value, choice, resolved)) return this.fit(value, choice, where);
        continue;
      }
      if (isObject(value)) continue;
      const fitted = this.fit(value, choice, where);
      if (fitted !== DROP) return fitted;
    }
    return DROP;
  }

  /** `value` with its keys spelt the format's way for the form `choice`, to see whether it has what that form needs. */
  private spelt(value: unknown, choice: Schema): unknown {
    const name = defName(choice);
    const spellings = name === undefined ? undefined : KEY_SPELLINGS[name];
    if (spellings === undefined || !isBag(value)) return value;
    return renameKeys(value, spellings);
  }

  /** Whether an object has what a form requires once the names it wrote in other words are read. */
  private meantLoosely(value: unknown, choice: Schema, resolved: Schema): boolean {
    if (!isBag(value)) return false;
    const required = Array.isArray(resolved["required"]) ? (resolved["required"] as string[]) : [];
    const properties = (resolved["properties"] ?? {}) as Record<string, Schema>;
    const spelt = this.spelt(value, choice) as Bag;
    return required.every((key) => spelt[key] !== undefined && this.fit(spelt[key], properties[key] ?? {}, PLAIN) !== DROP);
  }

  private fitConst(value: unknown, fixed: unknown): Fitted {
    if (value === fixed) return value;
    if (typeof fixed === "string" && wordOf(value) === fixed) return fixed;
    return DROP;
  }

  private fitName(value: unknown, names: unknown[], list: string | undefined): Fitted {
    if (names.includes(value)) return value;
    if (typeof value !== "string") return DROP;
    const instead = list === undefined ? undefined : INSTEAD[list];
    // A direction keeps its sign; every other name is read by its letters and digits alone.
    const word = list === "vectorDirection" ? value : wordOf(value);
    if (names.includes(word)) return word;
    const other = list === undefined ? undefined : NAME_SPELLINGS[list]?.[word];
    if (other !== undefined && names.includes(other)) return other;
    return instead ?? DROP;
  }

  private fitAnyType(value: unknown, schema: Schema, types: string[], where: Where): Fitted {
    for (const type of types) {
      if (hasType(value, type)) return this.fitByType(value, schema, type, where);
    }
    for (const type of types) {
      const fitted = this.fitByType(value, schema, type, where);
      if (fitted !== DROP) return fitted;
    }
    return DROP;
  }

  private fitByType(value: unknown, schema: Schema, type: string, where: Where): Fitted {
    if (type === "object") return this.fitObject(value, schema, where);
    if (type === "array") return this.fitList(value, schema, where);
    if (type === "string") return this.fitText(value, schema);
    if (type === "number" || type === "integer") return this.fitNumber(value, schema, type === "integer", where);
    if (type === "boolean") return typeof value === "boolean" ? value : DROP;
    if (type === "null") return value === null ? value : DROP;
    return DROP;
  }

  private fitText(value: unknown, schema: Schema): Fitted {
    let text: string;
    if (typeof value === "string") text = value;
    else if (typeof value === "number" && Number.isFinite(value)) text = String(value);
    else return DROP;
    const most = schema["maxLength"];
    // Text too long for its place is cut as the reader cuts it; text that fits is left exactly as written.
    if (typeof most === "number" && [...text].length > most) text = textOf(text, most);
    if (checkAgainst(schema, text).length > 0) return DROP;
    return text;
  }

  private fitNumber(value: unknown, schema: Schema, whole: boolean, where: Where): Fitted {
    let number: number | undefined;
    if (typeof value === "number" && Number.isFinite(value)) number = value;
    else if (where.numbersAsText) number = numberOf(value);
    if (number === undefined) return DROP;
    const { minimum, maximum } = schema;
    if (where.clamp && typeof minimum === "number" && typeof maximum === "number") number = Math.max(minimum, Math.min(maximum, number));
    // A count is read from the number given first, and rounded after: 5.4 is 5, and is in a range that ends at 5.
    if (checkAgainst({ ...schema, type: "number" }, number).length > 0) return DROP;
    if (whole) return Math.round(number);
    return number;
  }

  private fitList(value: unknown, schema: Schema, where: Where): Fitted {
    if (!Array.isArray(value)) return DROP;
    const least = typeof schema["minItems"] === "number" ? schema["minItems"] : 0;
    const most = typeof schema["maxItems"] === "number" ? schema["maxItems"] : Infinity;
    const places = Array.isArray(schema["prefixItems"]) ? (schema["prefixItems"] as Schema[]) : undefined;
    const items = schema["items"];
    let list = value;
    if (list.length > most && where.cutLong && (places !== undefined || !this.holdsEntries(items))) list = list.slice(0, most);
    if (places !== undefined) {
      if (list.length < least || list.length > most) return DROP;
      const fitted = list.map((entry, k) => this.fit(entry, places[k]!, where));
      if (fitted.includes(DROP)) return DROP;
      return fitted;
    }
    if (!isObject(items)) return list;
    const fitted = list.map((entry) => this.fit(entry, items, where));
    // Of a list of things, one that cannot be read is left out; of a list that is one value (an outline, a path),
    // one number that cannot be read spoils the whole.
    const kept = this.holdsEntries(items) ? fitted.filter((entry) => entry !== DROP) : fitted;
    if (kept.includes(DROP) || kept.length < least || kept.length > most) return DROP;
    return kept;
  }

  /** Whether a list's items are things in their own right (nodes, parts, names) and not the numbers of one value. */
  private holdsEntries(items: unknown): boolean {
    if (!isObject(items)) return false;
    const resolved = resolve(this.root, items);
    if (Array.isArray(resolved["oneOf"])) return (resolved["oneOf"] as Schema[]).some((choice) => this.holdsEntries(choice));
    const type = resolved["type"];
    if (type === "object") return true;
    return hasType("", type);
  }

  private fitObject(value: unknown, schema: Schema, where: Where): Fitted {
    if (!isBag(value)) return DROP;
    const properties = (schema["properties"] ?? {}) as Record<string, Schema>;
    const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
    const additional = schema["additionalProperties"];
    const most = typeof schema["maxProperties"] === "number" ? schema["maxProperties"] : Infinity;
    const out: Bag = {};
    let count = 0;
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined || count >= most) continue;
      const own = Object.hasOwn(properties, key) ? properties[key] : undefined;
      const property = own ?? (isObject(additional) ? additional : undefined);
      if (property === undefined) continue;
      count += 1;
      const fitted = this.fit(entry, property, where);
      if (fitted !== DROP) put(out, key, fitted);
    }
    if (required.some((key) => out[key] === undefined)) return DROP;
    return out;
  }
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * The steps of a spec as the reader plays them: the first of them, and none where the reader takes `steps` for
 * something else (a diagram's nodes or a sequence's messages, when it has no list of those).
 */
function withSteps(spec: Bag, type: string): Bag {
  const steps = spec["steps"];
  if (!Array.isArray(steps)) return without(spec, ["steps"]);
  if (!stepsAreMotion(spec, { type })) return spec;
  return { ...spec, steps: steps.slice(0, LIMITS.steps) };
}

/**
 * The spec written the way the format has it, and what the reader had to say about it as given. A spec the reader
 * refuses is refused here, with the same errors.
 */
export function normalise(input: unknown): Normalised {
  const report = new Report();
  if (readSpec(input, report) === undefined) return { ok: false, errors: report.errors, warnings: report.warnings };
  let value = input;
  if (typeof input === "string") {
    const read = readJson(input);
    if (read.ok) value = read.value;
  }
  if (!isBag(value)) return { ok: false, errors: ['spec: must be a JSON object with a "type"'], warnings: report.warnings };
  const type = typeOf(value, new Report());
  const given: Bag = withSteps({ ...value, type, version: FORMAT_VERSION }, type);
  const fitted = new Fitter(FIGURE_SCHEMA).fit(given, { $ref: `#/$defs/${definitionName(type)}` }, PLAIN);
  if (fitted === DROP || !isBag(fitted)) return { ok: false, errors: ["spec: could not be written in the format's own form"], warnings: report.warnings };
  return { ok: true, spec: { version: FORMAT_VERSION, ...fitted }, warnings: report.warnings };
}

/** What is wrong with a spec as an instance of the schema: nothing when it is in the format's own form. */
export function checkSpec(value: unknown): string[] {
  return checkAgainst(FIGURE_SCHEMA, value);
}
