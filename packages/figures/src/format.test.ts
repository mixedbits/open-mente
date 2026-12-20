import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { differences, type Engine, observe, readSuite, runSuite } from "../conformance/run.ts";
import { withTables } from "../scripts/spec.ts";
import { ROLES } from "./diagram.ts";
import { MATERIAL_NAMES } from "./figure/materials.ts";
import * as format from "./format.ts";
import { ALL_TYPES, AXES, COLORS, FORMAT_VERSION, ID_PATTERN, OBJECTS, PART_FORMATS, PART_SHAPE_ALIASES, PART_SHAPES, ROLE_KINDS, SOLID_COMMON, SOLID_SHAPE_ALIASES, SOLID_SHAPE_OPTIONS, SOLID_SHAPES, VECTOR_DIRECTIONS, VERSIONS_READ } from "./format.ts";
import * as engine from "./index.ts";
import { checkSpec, FIGURE_SCHEMA, normalise, parseSpec, renderFigure, type RenderResult } from "./index.ts";
import { readJson } from "./repair.ts";
import { Report } from "./report.ts";
import { definitionNames, type Schema } from "./schema.ts";
import { checkAgainst, isMeant, isObject, KEYWORDS, resolve } from "./schema-check.ts";
import { AXIS_FRAMES, DIRECTION_VECTORS } from "./solid/validate.ts";
import { VIEWS } from "./solid/types.ts";
import { FLOW_NAMES, HUE_OF } from "./theme.ts";

/**
 * The format, frozen as version 1: its version field, its schema, and that the schema and the reader agree. Every
 * spec of the package is used: the examples, the ones written for motion, the ones models wrote, and the cases
 * written for the conformance suite, most of which are wrong in one way.
 */

const PACKAGE = new URL("../", import.meta.url);
type Bag = Record<string, unknown>;
type Path = (string | number)[];
type Drawn = Extract<RenderResult, { ok: true }>;

interface Entry {
  name: string;
  /** The spec as text: JSON, or a reply that holds it. */
  text: string;
}

function folder(path: string): Entry[] {
  return readdirSync(new URL(path, PACKAGE))
    .filter((name) => name.endsWith(".json") || name.endsWith(".txt"))
    .sort()
    .map((name) => ({ name: path + name, text: readFileSync(new URL(path + name, PACKAGE), "utf8") }));
}

const EXAMPLES = [...folder("examples/"), ...folder("examples/motion/")];
const LIVE = [...folder("examples/live/"), ...folder("examples/live3d/")];
const WRITTEN = JSON.parse(readFileSync(new URL("conformance/cases.json", PACKAGE), "utf8")) as { id: string; spec?: unknown; text?: string }[];

function draw(spec: unknown): Drawn {
  const result = renderFigure(spec, { id: "t", maxWidth: 680 });
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

function parsedOf(text: string): unknown {
  const read = readJson(text);
  if (!read.ok) throw new Error(read.message);
  return read.value;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  const out: Bag = {};
  for (const key of Object.keys(value).sort()) out[key] = sorted(value[key]);
  return out;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

/** The keys of style the reader reads outside the format: a strict form keeps them, and the schema does not have them. */
const STYLE_KEYS = ["shade", "texture"];

/** A strict form without the keys of style, which are the one thing in it the schema does not describe. */
function withoutStyle(value: unknown, inFlows = false): unknown {
  if (Array.isArray(value)) return value.map((entry) => withoutStyle(entry, inFlows));
  if (!isObject(value)) return value;
  const out: Bag = {};
  for (const [key, entry] of Object.entries(value)) {
    if (STYLE_KEYS.includes(key) && typeof entry === "string") continue;
    if (inFlows && key === "width") continue;
    out[key] = withoutStyle(entry, key === "flows");
  }
  return out;
}

const FLOW = { type: "flow", nodes: [{ id: "a", label: "A" }] };

// ---------------------------------------------------------------------------------------------------------------

describe("the version of the format", () => {
  it("is 1, the only one this build reads", () => {
    expect(FORMAT_VERSION).toBe(1);
    expect(VERSIONS_READ).toEqual([1]);
  });

  it("reads a spec that says 1 and one that says nothing the same way", () => {
    const said = draw({ version: 1, ...FLOW });
    const unsaid = draw(FLOW);
    expect(said.svg).toBe(unsaid.svg);
    expect(said.warnings).toEqual([]);
    expect(said.svg).not.toContain("version");
  });

  it("reads the number written as text, with or without a v, and says to write the number", () => {
    for (const version of ["1", " 1 ", "v1", "V1", "01"]) {
      const result = draw({ version, ...FLOW });
      expect(result.warnings, version).toEqual(["version: is text; write the number 1"]);
    }
  });

  it("refuses a later version with one message that names the versions it reads", () => {
    for (const version of [2, 3, 17, 1e308, Number.MAX_SAFE_INTEGER, "2", "v2", "00002", "999999999999999"]) {
      const result = renderFigure({ version, ...FLOW });
      expect(result.ok, String(version)).toBe(false);
      if (result.ok) continue;
      expect(result.errors, String(version)).toHaveLength(1);
      expect(result.errors[0], String(version)).toMatch(/^version: .* is a later version of the format than this build reads; this build reads version 1: write the spec as version 1, or use a newer build$/);
      expect(result.errors[0]!.length).toBeLessThan(220);
      expect(result.warnings).toEqual([]);
    }
  });

  it("refuses anything that is not a whole number from 1 as not a version, with one message", () => {
    const hostile: unknown[] = [1.5, 1.0000001, 0, -1, -1e308, 0.999, "", "1.0", "1.5", "one", "latest", "v", "1e400", "1; drop", "9".repeat(400), "<script>alert(1)</script>", null, true, false, [], [1], [[1]], {}, { valueOf: 1 }, { major: 1 }, "\u0000", "١"];
    for (const version of hostile) {
      const result = renderFigure({ version, ...FLOW });
      expect(result.ok, JSON.stringify(version)).toBe(false);
      if (result.ok) continue;
      expect(result.errors, JSON.stringify(version)).toEqual(["version: is not a version: a version is a whole number, and this build reads version 1; write 1, or leave it out"]);
    }
  });

  it("never throws on a version and never puts one in a message as it came", () => {
    const text = `{"version":"${"<b onload=x>".repeat(2000)}","type":"flow","nodes":[{"id":"a"}]}`;
    const result = renderFigure(text);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("<b");
    const deep = `{"version":${"[".repeat(5000)}${"]".repeat(5000)},"type":"flow","nodes":[{"id":"a"}]}`;
    expect(renderFigure(deep).ok).toBe(false);
    // Not a number JSON can write: only a caller that hands over a parsed value can give these.
    for (const version of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 10n ** 30n, Symbol("v"), () => 1]) {
      const result = renderFigure({ version, ...FLOW });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors).toHaveLength(1);
    }
  });

  it("is checked before anything else of the spec", () => {
    const result = renderFigure({ version: 2, type: "flow", nodes: [{ id: "a", glow: true }], colour: "red" });
    expect(result).toEqual({ ok: false, errors: [expect.stringContaining("is a later version")], warnings: [] });
    // Before the type, too: a spec of a later version may have a type this build has never heard of.
    for (const spec of [{ version: 2 }, { version: 2, type: "hologram" }, { version: 2, parts: [] }]) {
      const refused = renderFigure(spec);
      expect(!refused.ok && refused.errors).toEqual([expect.stringContaining("version: 2 is a later version")]);
    }
  });

  it("is a key of every kind of figure, and is written by normalise", () => {
    for (const { name, text } of EXAMPLES) {
      const value = parsedOf(text) as Bag;
      const versioned = draw({ ...value, version: 1 });
      expect(versioned.warnings.filter((warning) => warning.includes("version")), name).toEqual([]);
      const normalised = normalise(text);
      expect(normalised.ok && normalised.spec["version"], name).toBe(1);
    }
  });

  it("is not something the help tells a model to write", () => {
    expect(engine.FIGURES_HELP).not.toContain("version");
    expect(engine.FIGURES_BRIEF).not.toContain("version");
  });
});

// ---------------------------------------------------------------------------------------------------------------

const DEFS = FIGURE_SCHEMA["$defs"] as Record<string, Schema>;

function everySchema(schema: unknown, visit: (schema: Schema) => void): void {
  if (Array.isArray(schema)) {
    for (const one of schema) everySchema(one, visit);
    return;
  }
  if (!isObject(schema)) return;
  visit(schema);
  for (const [key, value] of Object.entries(schema)) {
    // The values of `properties` and `$defs` are schemas; their keys are names, not keywords.
    if (key === "properties" || key === "$defs") for (const one of Object.values(value as Bag)) everySchema(one, visit);
    else if (key !== "enum" && key !== "const" && key !== "required") everySchema(value, visit);
  }
}

describe("the schema", () => {
  it("is the file in schema/, as it is built from the format's tables, under the address it is published at", () => {
    const file = readFileSync(new URL("schema/figure.v1.schema.json", PACKAGE), "utf8");
    expect(file, "run `node scripts/schema.ts`").toBe(JSON.stringify(FIGURE_SCHEMA, null, 2) + "\n");
    expect(FIGURE_SCHEMA["$schema"]).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(FIGURE_SCHEMA["$id"]).toBe("https://raw.githubusercontent.com/mixedbits/figurefactory/main/schema/figure.v1.schema.json");
    expect(file.length).toBeLessThan(120_000);
  });

  it("uses only the keywords the package's own checker understands", () => {
    const used = new Set<string>();
    everySchema(FIGURE_SCHEMA, (schema) => {
      for (const key of Object.keys(schema)) used.add(key);
    });
    expect([...used].filter((keyword) => !KEYWORDS.includes(keyword))).toEqual([]);
  });

  it("refers only to definitions it has, and has none that nothing refers to", () => {
    const referred = new Set<string>();
    everySchema(FIGURE_SCHEMA, (schema) => {
      if (typeof schema["$ref"] !== "string") return;
      expect(schema["$ref"]).toMatch(/^#\/\$defs\/\w+$/);
      referred.add(schema["$ref"].replace("#/$defs/", ""));
    });
    for (const name of referred) expect(DEFS[name], name).toBeDefined();
    expect(definitionNames().filter((name) => !referred.has(name))).toEqual([]);
  });

  it("closes every object: a key it does not list is not valid", () => {
    everySchema(FIGURE_SCHEMA, (schema) => {
      if (schema["type"] !== "object") return;
      const open = schema["additionalProperties"];
      // A step's `move`, `turn`, `grow` and `set` are keyed by ids: those hold any key, each value checked.
      if (schema["properties"] === undefined) expect(isObject(open)).toBe(true);
      else expect(open).toBe(false);
    });
  });

  it("has exactly the format's keys for every object", () => {
    const keysOf = (name: string): string[] => Object.keys(DEFS[name]!["properties"] as Bag);
    const sameKeys = (defs: string[], keys: readonly string[]): void => {
      const union = new Set(defs.flatMap(keysOf));
      expect([...union].sort(), defs.join(" ")).toEqual([...new Set(keys)].sort());
    };
    for (const graph of ["architectureFigure", "stateFigure", "flowFigure"]) sameKeys([graph], OBJECTS.graph.keys);
    for (const node of ["architectureNode", "stateNode", "flowNode"]) sameKeys([node], OBJECTS.node.keys);
    sameKeys(["group"], OBJECTS.group.keys);
    sameKeys(["edge"], OBJECTS.edge.keys);
    sameKeys(["stateEdge"], OBJECTS.edge.keys);
    sameKeys(["sequenceFigure"], OBJECTS.sequence.keys);
    sameKeys(["participant"], OBJECTS.participant.keys);
    sameKeys(["noteMessage", "callMessage"], OBJECTS.message.keys);
    for (const chart of ["barChart", "seriesChart", "slicesChart", "histogramChart", "plotChart"]) sameKeys([chart], OBJECTS.chart.keys);
    sameKeys(["series"], OBJECTS.series.keys);
    sameKeys(["slice"], OBJECTS.slice.keys);
    sameKeys(["fn"], OBJECTS.fn.keys);
    sameKeys(["illustration"], OBJECTS.figure.keys);
    sameKeys(["panel"], OBJECTS.panel.keys);
    sameKeys(["flow"], OBJECTS.flow.keys);
    sameKeys(["repeatAlong", "repeatIn"], OBJECTS.repeat.keys);
    sameKeys(["solidFigure"], OBJECTS.scene.keys);
    sameKeys(["layer"], OBJECTS.layer.keys);
    sameKeys(["axes"], OBJECTS.axes.keys);
    sameKeys(["vector"], OBJECTS.vector.keys);
    sameKeys(["line"], OBJECTS.line.keys);
    sameKeys(["dot"], OBJECTS.point.keys);
    sameKeys(["angle"], OBJECTS.angle.keys);
    sameKeys(["measureDim", "spanDim"], OBJECTS.dim.keys);
    sameKeys(["step"], OBJECTS.step.keys);
    sameKeys(PART_SHAPES.map((shape) => `${shape}Part`), [...PART_SHAPES, ...PART_SHAPES.flatMap((shape) => PART_FORMATS[shape].keys)]);
    sameKeys(SOLID_SHAPES.map((shape) => `${shape}Solid`), [...SOLID_SHAPES, ...SOLID_COMMON, ...SOLID_SHAPES.flatMap((shape) => SOLID_SHAPE_OPTIONS[shape])]);
    sameKeys(SOLID_SHAPES.map((shape) => `${shape}Solid`), [...SOLID_SHAPES, ...OBJECTS.solid.keys]);
  });

  it("has no key of style: how a part is shaded, what lies on it, how bold a flow is", () => {
    const text = JSON.stringify(FIGURE_SCHEMA);
    for (const key of ["shade", "texture"]) expect(text).not.toContain(`"${key}"`);
    expect(Object.keys(DEFS["flow"]!["properties"] as Bag)).not.toContain("width");
    for (const table of [OBJECTS.part, OBJECTS.flow, ...Object.values(PART_FORMATS)]) {
      for (const key of table.style) expect(table.keys).not.toContain(key);
    }
  });

  it("gives every id and every reference to one the id's pattern", () => {
    expect(DEFS["id"]!["pattern"]).toBe(ID_PATTERN);
    const pattern = new RegExp(ID_PATTERN);
    for (const id of ["a", "A_b-3", "x".repeat(40)]) expect(pattern.test(id), id).toBe(true);
    for (const id of ["", "a.b", "a>b", "*", "a b", "x".repeat(41), "é", "a\n"]) expect(pattern.test(id), id).toBe(false);
    const idKeys = ["id", "group", "parent", "in", "fuse", "on", "beside", "of"];
    for (const name of definitionNames()) {
      const properties = DEFS[name]!["properties"] as Record<string, Schema> | undefined;
      if (properties === undefined) continue;
      for (const key of idKeys) {
        if (properties[key] === undefined) continue;
        expect(properties[key], `${name}.${key}`).toEqual({ $ref: "#/$defs/id" });
      }
    }
  });
});

describe("the package's own checker", () => {
  it("does not take a word every object inherits for a key the schema lists", () => {
    for (const word of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf"]) {
      const spec = JSON.parse(`{"type":"flow","nodes":[{"id":"a","${word}":1}],"${word}":1}`) as Bag;
      const problems = checkSpec(spec);
      expect(problems.join(" "), word).toContain(`${word}: is not a key of the format`);
      expect(problems.filter((problem) => problem.includes("not a key")), word).toHaveLength(2);
    }
  });

  it("does not take an inherited word for a key that is required", () => {
    const inherits = Object.create({ type: "flow", nodes: [{ id: "a" }] }) as Bag;
    expect(checkSpec(inherits).length).toBeGreaterThan(0);
    const schema: Schema = { type: "object", properties: {}, required: ["constructor"], additionalProperties: false };
    expect(checkAgainst(schema, {})).toEqual(['spec: needs "constructor"']);
  });

  it("agrees with the reader on every spec there is, which no outside validator in this repository can be asked to", () => {
    // No JSON Schema validator is among the monorepo's dependencies: the checker is held to the reader instead.
    for (const { name, text } of EXAMPLES) expect(checkSpec(parsedOf(text)), name).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The schema against the reader: every key, every name of a closed list and every bound is tried on both.

interface Found {
  /** A spec that is valid as it stands. */
  spec: Bag;
  /** The way from the spec to a value: keys and indexes. */
  path: Path;
}

interface Leaf extends Found {
  /** What the schema says the value is, with its `$ref` followed. */
  schema: Schema;
  /** Where the value stands, for a message: the definition of its object and its key. */
  at: string;
}

/** Every value of `value` the schema describes, with the way to it and what the schema says of it. */
function walk(value: unknown, schema: Schema, path: Path, at: string, visit: (value: unknown, schema: Schema, path: Path, at: string, name: string | undefined) => void): void {
  const name = typeof schema["$ref"] === "string" ? schema["$ref"].replace("#/$defs/", "") : undefined;
  const resolved = resolve(FIGURE_SCHEMA, schema);
  if (Array.isArray(resolved["oneOf"])) {
    const choices = resolved["oneOf"] as Schema[];
    const fitting = choices.find((choice) => isMeant(value, resolve(FIGURE_SCHEMA, choice))) ?? choices.find((choice) => checkAgainst({ ...choice, $defs: DEFS }, value).length === 0);
    if (fitting !== undefined) walk(value, fitting, path, at, visit);
    return;
  }
  visit(value, resolved, path, at, name);
  if (Array.isArray(value)) {
    const places = (resolved["prefixItems"] ?? []) as Schema[];
    value.forEach((entry, k) => {
      const item = places[k] ?? resolved["items"];
      if (isObject(item)) walk(entry, item, [...path, k], `${at}[${places[k] === undefined ? "" : k}]`, visit);
    });
    return;
  }
  if (!isObject(value) || resolved["type"] !== "object") return;
  const properties = (resolved["properties"] ?? {}) as Record<string, Schema>;
  const owner = resolved["properties"] === undefined ? at : (name ?? at);
  for (const [key, entry] of Object.entries(value)) {
    const property = properties[key] ?? resolved["additionalProperties"];
    if (isObject(property)) walk(entry, property, [...path, key], `${owner}.${properties[key] === undefined ? "*" : key}`, visit);
  }
}

/** A few more specs, valid as they stand, that hold what no example does. */
const MORE: Bag[] = [
  { type: "state", nodes: [{ id: "a", kind: "state", color: "blue" }, { id: "b", kind: "final" }], groups: [{ id: "g", color: "red" }], edges: [{ from: "*", to: "a", kind: "data", arrows: "both" }] },
  { type: "flow", direction: "right", nodes: [{ id: "a", kind: "io", color: "pink" }] },
  { type: "illustration", labels: "left", columns: 2, parts: [{ id: "a", rect: [10, 10, 30, 30], r: 3, anchor: [20, 20] }, { ellipse: [0, 0, 2, 1], turn: 20, repeat: { in: "a", count: 3, seed: 7, follow: true } }, { ring: [70, 70, 10, 5] }, { path: "M10 80 L40 80 L40 95 Z" }, { sector: [50, 50, 20, 10, 80], inner: 5 }, { capsule: [5, 5, 30, 5], width: 3 }, { tube: [[5, 90], [40, 95]], width: [2, 4] }, { tree: [80, 30], angle: 90, length: 12, depth: 2, spread: 30, width: 1, seed: 4 }, { link: ["a.left", [60, 60]], width: 2, coils: 5 }] },
  { type: "solid", view: "above", solids: [{ id: "a", frustum: [2, 1, 2], axis: "x", turn: 30 }, { prism: [5, 1, 2], beside: "a" }, { hemisphere: 1, on: "a" }, { revolve: [[0, 0], [1, 1], [0, 2]], at: [5, 0, 0] }, { id: "s", sphere: 2, cut: "half", layers: [{ r: 1, material: "magma" }], at: [9, 0, 2] }], axes: { length: 4, labels: ["x", "y", "z"], at: [0, 0, 0] }, dims: [{ of: "s", measure: "r" }], vectors: [{ from: "a", dir: "normal", length: 2, color: "teal" }] },
  { type: "solid", solids: [{ id: "a", box: [2, 2, 2] }], steps: [{ caption: "Turn", view: [40, 30], turn: { a: 30 }, grow: { a: 2 }, move: { a: [1, 0, 0] } }, { view: "top" }] },
  { type: "illustration", parts: [{ id: "a", rect: [10, 10, 30, 30], material: "rock" }], steps: [{ caption: "Melt", set: { a: "magma" } }] },
  { type: "histogram", values: [1, 2, 2, 3], bins: 4 },
  { type: "line", x: [1, 2], series: [{ label: "s", values: [1, 2], color: "green" }] },
];

const VALID: Bag[] = [...EXAMPLES.map(({ text }) => parsedOf(text) as Bag), ...MORE];

function valueAt(spec: unknown, path: readonly (string | number)[]): unknown {
  let at: unknown = spec;
  for (const step of path) {
    if (!isObject(at) && !Array.isArray(at)) return undefined;
    at = (at as Record<string | number, unknown>)[step];
  }
  return at;
}

/** A copy of `spec` with the value at `path` replaced. */
function withValue(found: Found, value: unknown): Bag {
  if (found.path.length === 0) return value as Bag;
  const copy = structuredClone(found.spec);
  const parent = valueAt(copy, found.path.slice(0, -1)) as Record<string | number, unknown>;
  parent[found.path[found.path.length - 1]!] = value;
  return copy;
}

/** Whether the reader read `value` at the place it was written: its strict form has it there. */
function readerKeeps(found: Found, value: unknown): boolean {
  const normalised = normalise(withValue(found, value));
  if (!normalised.ok) return false;
  return same(valueAt(normalised.spec, found.path), value);
}

function schemaTakes(found: Found, value: unknown): boolean {
  return checkSpec(withValue(found, value)).length === 0;
}

/** The leaves of every valid spec that `wanted` picks, a few of each kind of place. */
function leaves(wanted: (schema: Schema, value: unknown) => boolean, each = 2): Leaf[] {
  const seen = new Map<string, number>();
  const found: Leaf[] = [];
  for (const spec of VALID) {
    walk(spec, FIGURE_SCHEMA, [], "spec", (value, schema, path, at) => {
      if (!wanted(schema, value)) return;
      const count = seen.get(at) ?? 0;
      if (count >= each) return;
      seen.set(at, count + 1);
      found.push({ spec, path, schema, at });
    });
  }
  return found;
}

/**
 * Places where the reader holds a number tighter than a schema can say, because the limit hangs on another value
 * of the same shape: a sector's hole on its radius, a rectangle's corners on its sides, an ellipse's axes.
 */
const TIGHTER_THAN_THE_SCHEMA = ["sectorPart.inner", "rectPart.r", "ringPart.ring[2]", "ringPart.ring[3]", "sectorPart.sector[3]", "sectorPart.sector[4]", "layer.r", "step.move.*[]", "step.move.*[][]"];

describe("the schema and the reader", () => {
  it("are tried on specs that are valid as written, and that hold an object of every definition", () => {
    const reached = new Set<string>();
    for (const spec of VALID) {
      expect(checkSpec(spec), JSON.stringify(spec).slice(0, 80)).toEqual([]);
      walk(spec, FIGURE_SCHEMA, [], "spec", (_value, _schema, _path, _at, name) => {
        if (name !== undefined) reached.add(name);
      });
    }
    const objects = definitionNames().filter((name) => DEFS[name]!["properties"] !== undefined);
    expect(objects.filter((name) => !reached.has(name))).toEqual([]);
    expect(objects.length).toBeGreaterThan(55);
  });

  it("both turn down a key the format does not have, wherever it is written", () => {
    const objects = leaves((schema) => schema["properties"] !== undefined, 3);
    expect(objects.length).toBeGreaterThan(100);
    for (const found of objects) {
      const object = valueAt(found.spec, found.path) as Bag;
      const spec = withValue(found, { ...object, zzUnknown: 1 });
      expect(checkSpec(spec).join(" "), found.at).toContain("zzUnknown: is not a key of the format");
      const result = renderFigure(spec);
      expect(result.ok && result.warnings.join("\n"), `${found.at} at ${found.path.join(".")}`).toContain('unknown key "zzUnknown"');
      const normalised = normalise(spec);
      expect(normalised.ok && JSON.stringify(normalised.spec).includes("zzUnknown"), found.at).toBe(false);
    }
  });

  it("both take every name of every closed list, and both turn down a name that is not in it", () => {
    const lists = leaves((schema) => Array.isArray(schema["enum"]), 6).filter((leaf) => !leaf.at.endsWith(".type"));
    const places = new Map<string, Leaf[]>();
    for (const leaf of lists) places.set(leaf.at, [...(places.get(leaf.at) ?? []), leaf]);
    expect(places.size).toBeGreaterThan(30);
    for (const [at, found] of places) {
      for (const name of found[0]!.schema["enum"] as string[]) {
        expect(schemaTakes(found[0]!, name), `${at} = ${name}`).toBe(true);
        // Somewhere the name can stand the reader reads it: a measure means something on one solid and not another.
        expect(found.some((leaf) => readerKeeps(leaf, name)), `${at} = ${name}: the reader does not read a name the schema has`).toBe(true);
      }
      for (const name of ["zznotaname", "constructor", ""]) {
        expect(schemaTakes(found[0]!, name), `${at} = "${name}"`).toBe(false);
        expect(found.some((leaf) => readerKeeps(leaf, name)), `${at} = "${name}": the reader reads a name the schema does not have`).toBe(false);
      }
    }
  }, 120_000);

  it("both hold every bounded number to the same bounds: at the least, at the most, and just outside each", () => {
    const bounded = leaves((schema, value) => typeof value === "number" && (schema["type"] === "number" || schema["type"] === "integer") && (schema["minimum"] !== undefined || schema["maximum"] !== undefined || schema["exclusiveMinimum"] !== undefined), 1);
    const places = new Set(bounded.map((leaf) => leaf.at));
    expect(places.size).toBeGreaterThan(40);
    let tried = 0;
    for (const leaf of bounded) {
      if (TIGHTER_THAN_THE_SCHEMA.includes(leaf.at)) continue;
      const whole = leaf.schema["type"] === "integer";
      const step = (bound: number): number => (whole ? 1 : Math.max(1e-6, Math.abs(bound) * 1e-6));
      const values: number[] = [];
      for (const key of ["minimum", "maximum"] as const) {
        const bound = leaf.schema[key];
        if (typeof bound !== "number") continue;
        values.push(bound, bound - step(bound), bound + step(bound));
      }
      const above = leaf.schema["exclusiveMinimum"];
      if (typeof above === "number") values.push(above, above + step(above), above - step(above));
      for (const value of values) {
        tried += 1;
        expect(readerKeeps(leaf, value), `${leaf.at} = ${value}: the schema ${schemaTakes(leaf, value) ? "takes" : "turns down"} it`).toBe(schemaTakes(leaf, value));
      }
    }
    expect(tried).toBeGreaterThan(200);
  }, 120_000);

  it("the reader checks keys against the format's own tables and nothing else", () => {
    const tables = new Set<unknown>([...Object.values(OBJECTS), ...Object.values(PART_FORMATS)]);
    const shapeWords = new Set<string>([...PART_SHAPES, ...SOLID_SHAPES, ...Object.keys(PART_SHAPE_ALIASES), ...Object.keys(SOLID_SHAPE_ALIASES)]);
    const check = vi.spyOn(Report.prototype, "checkKeys");
    try {
      for (const { text } of [...EXAMPLES, ...LIVE]) renderFigure(text);
      for (const one of [...WRITTEN, ...MORE.map((spec) => ({ spec, text: undefined }))]) renderFigure(one.text ?? one.spec);
      expect(check.mock.calls.length).toBeGreaterThan(1000);
      const used = new Set<unknown>();
      for (const [, table, , also] of check.mock.calls) {
        expect(tables.has(table)).toBe(true);
        used.add(table);
        // Beside its table, an object is only ever allowed the one key that names its shape.
        expect((also ?? []).length).toBeLessThanOrEqual(1);
        for (const key of also ?? []) expect(shapeWords.has(key.toLowerCase()), key).toBe(true);
      }
      const unused = Object.entries(OBJECTS).filter(([, table]) => !used.has(table)).map(([name]) => name);
      // A part is checked against the table of its shape, which holds the keys of every part and its own.
      expect(unused).toEqual(["part"]);
      expect(Object.values(PART_FORMATS).filter((table) => !used.has(table))).toEqual([]);
    } finally {
      check.mockRestore();
    }
  });

  it("the reader takes keys from a spec through the one accessor, which knows only the format's tables", () => {
    const vocabulary = new Set<string>([...PART_SHAPES, ...SOLID_SHAPES]);
    for (const table of [...Object.values(OBJECTS), ...Object.values(PART_FORMATS)]) {
      for (const key of [...table.keys, ...table.style, ...Object.keys(table.aliases), ...Object.keys(table.renamed), ...table.otherForms]) vocabulary.add(key);
    }
    const subscript = /\b[a-z][A-Za-z]*\["([A-Za-z]+)"\]/g;
    // The few keys read straight from a spec: what says which reader it goes to, and the other forms of a list.
    const direct = new Set(["version", "type", "chart", "steps", "animate", "parts", "panels", "solids", "nodes", "states", "messages", "x", "y"]);
    // A point of a chart may be written { x, y }: the two keys of that other form of a pair.
    vocabulary.add("y");
    for (const file of ["src/spec.ts", "src/figure/validate.ts", "src/solid/validate.ts", "src/motion/steps.ts"]) {
      const source = readFileSync(new URL(file, PACKAGE), "utf8");
      for (const match of source.matchAll(subscript)) {
        const key = match[1]!;
        // What the reader writes down is not read from the spec.
        if (/\b(written|out|read|canon)\["/.test(match[0])) continue;
        expect(direct.has(key), `${file} reads "${key}" straight from a spec`).toBe(true);
        expect(vocabulary.has(key), `${file} reads "${key}"`).toBe(true);
      }
      expect(source, file).not.toContain("unknown key");
      expect(source, `${file} lists spellings of its own`).not.toMatch(/firstText|\?\? (raw|bag|entry|mark)\["/);
    }
    // And the accessor refuses a key that is not in the table it was given.
    const report = new Report();
    expect(() => new engine.Entry({ id: "a" }, OBJECTS.node, "nodes[0]", report).raw("caption")).toThrow(/not a key of the format/);
    expect(() => new engine.Entry({ id: "a" }, OBJECTS.node, "nodes[0]", report).text("zz", 5)).toThrow(/not a key of the format/);
  });

  it("the tables the engine draws from have exactly the names of the format's lists", () => {
    expect(Object.keys(ROLES).sort()).toEqual([...ROLE_KINDS].sort());
    expect(Object.keys(DIRECTION_VECTORS).sort()).toEqual([...VECTOR_DIRECTIONS].sort());
    expect(Object.keys(AXIS_FRAMES).sort()).toEqual([...AXES].sort());
    expect(Object.keys(HUE_OF).sort()).toEqual([...COLORS].sort());
    expect([...FLOW_NAMES]).toEqual([...COLORS]);
    expect(Object.keys(VIEWS)).toEqual(["iso", "front", "side", "top", "above", "low"]);
    expect(format.VIEWS_NAMED).toEqual(Object.keys(VIEWS));
    // Every colour is also a material.
    expect(COLORS.filter((color) => !(MATERIAL_NAMES as string[]).includes(color))).toEqual([]);
    // No other word for a name is itself a name of the list, and each is read as a name the list has.
    const lists: [readonly string[], Readonly<Record<string, string>>][] = [
      [ROLE_KINDS, format.ROLE_KIND_ALIASES],
      [format.FLOW_KINDS, format.FLOW_KIND_ALIASES],
      [format.STATE_KINDS, format.STATE_KIND_ALIASES],
      [format.EDGE_KINDS, format.EDGE_KIND_ALIASES],
      [format.MESSAGE_KINDS, format.MESSAGE_KIND_ALIASES],
      [format.DIRECTIONS, format.DIRECTION_ALIASES],
      [COLORS, format.COLOR_ALIASES],
      [format.MATERIALS, format.MATERIAL_ALIASES],
      [format.VIEWS_NAMED, format.VIEW_ALIASES],
      [format.MEASURES, format.MEASURE_ALIASES],
      [VECTOR_DIRECTIONS, format.VECTOR_DIRECTION_ALIASES],
      [ALL_TYPES, format.TYPE_ALIASES],
    ];
    for (const [names, others] of lists) {
      for (const [other, name] of Object.entries(others)) {
        expect(names.includes(name), `"${other}" is read as "${name}"`).toBe(true);
        expect(names.includes(other), `"${other}" is a name and another word for one`).toBe(false);
      }
    }
    expect(Object.keys(format.ROLE_KIND_ALIASES)).not.toContain("learner");
  });
});

// ---------------------------------------------------------------------------------------------------------------

/** A small generator of numbers that gives the same ones every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Every place of a spec: the way to each value in it. */
function everyPath(value: unknown, path: Path, out: Path[]): Path[] {
  if (path.length > 0) out.push(path);
  if (Array.isArray(value)) value.forEach((entry, k) => everyPath(entry, [...path, k], out));
  else if (isObject(value)) for (const [key, entry] of Object.entries(value)) everyPath(entry, [...path, key], out);
  return out;
}

const OTHER_SPELLINGS: [string, string][] = [];
for (const table of [...Object.values(OBJECTS), ...Object.values(PART_FORMATS)]) {
  for (const [other, key] of [...Object.entries(table.aliases), ...Object.entries(table.renamed)]) OTHER_SPELLINGS.push([key, other]);
}

const WRONG_TYPES: unknown[] = ["text", 7, -3.5, 1e9, true, null, [], [1, 2], {}, { x: 1 }, "", "9"];

/** One spec made wrong in one way: a key spelt twice, a number out of range, a key gone, a value of another type. */
function mutated(spec: Bag, random: () => number): Bag {
  const copy = structuredClone(spec);
  const paths = everyPath(copy, [], []);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const path = pick(paths);
  const parent = valueAt(copy, path.slice(0, -1)) as Record<string | number, unknown>;
  const key = path[path.length - 1]!;
  const value = parent[key];
  const how = Math.floor(random() * 5);
  if (how === 0 && typeof key === "string") {
    // The same key under two spellings, and the format's own left empty or not.
    const others = OTHER_SPELLINGS.filter(([name]) => name === key);
    if (others.length > 0) {
      parent[pick(others)[1]] = pick(["other", "async", 3, value]);
      if (random() < 0.4) parent[key] = "";
      return copy;
    }
  }
  if (how <= 1 && typeof value === "number") {
    parent[key] = pick([value * 1000, -value, value + 0.4, 0, 1e9, -1e9, 45, 20000, 30]);
    return copy;
  }
  if (how === 2 && typeof key === "string") {
    delete parent[key];
    return copy;
  }
  if (how === 3 && typeof value === "string") {
    parent[key] = pick([value.toUpperCase(), `${value}.left`, `${value}>x`, "a b", "*", value + value]);
    return copy;
  }
  parent[key] = pick(WRONG_TYPES);
  return copy;
}

describe("normalise", () => {
  const inputs: { name: string; input: unknown }[] = [...EXAMPLES, ...LIVE].map(({ name, text }) => ({ name, input: text }));
  for (const one of WRITTEN) inputs.push({ name: one.id, input: one.text ?? one.spec });

  /** What must hold of the strict form of any spec that is drawn. */
  function checkStrictForm(name: string, input: unknown): boolean {
    const normalised = normalise(input);
    const given = renderFigure(input, { id: "t", maxWidth: 680 });
    expect(normalised.ok, name).toBe(given.ok);
    if (!normalised.ok || !given.ok) return false;
    // Valid against the schema, but for the keys of style it keeps so as to draw the same.
    expect(checkSpec(withoutStyle(normalised.spec)), name).toEqual([]);
    // Drawn exactly as the spec given was.
    const written = renderFigure(normalised.spec, { id: "t", maxWidth: 680 });
    if (process.env["FE_DUMP"] !== undefined && !(written.ok && written.svg === given.svg)) writeFileSync(process.env["FE_DUMP"], JSON.stringify({ input, strict: normalised.spec }));
    expect(written.ok && written.svg === given.svg, `${name}: the strict form draws differently`).toBe(true);
    // And reading it again changes nothing.
    const again = normalise(normalised.spec);
    expect(again.ok && same(again.spec, normalised.spec), `${name}: the strict form is not its own strict form`).toBe(true);
    return true;
  }

  it("gives every spec a model wrote in a form that is valid against the schema", () => {
    expect(LIVE).toHaveLength(45);
    for (const { name, text } of LIVE) {
      const normalised = normalise(text);
      expect(normalised.ok, name).toBe(true);
      if (normalised.ok) expect(checkSpec(normalised.spec), name).toEqual([]);
    }
  });

  it("gives a valid form of every spec that is drawn, drawn the same, and refuses what the reader refuses with the same errors", () => {
    for (const { name, input } of inputs) {
      if (checkStrictForm(name, input)) {
        expect(normalise(input).warnings, name).toEqual(parseSpec(input).warnings);
        continue;
      }
      const result = renderFigure(input, { maxWidth: 680 });
      expect(normalise(input), name).toEqual({ ok: false, errors: (result as { errors: string[] }).errors, warnings: result.warnings });
    }
  });

  it("draws the same at other widths, in the other theme, at a step and as panels", () => {
    for (const { name, input } of inputs) {
      const normalised = normalise(input);
      if (!normalised.ok) continue;
      for (const options of [{ id: "t", maxWidth: 400, theme: "dark" as const }, { id: "t", stepsAsPanels: true }, { id: "t", step: 1 }]) {
        const given = renderFigure(input, options);
        const written = renderFigure(normalised.spec, options);
        expect(written.ok && given.ok && written.svg === given.svg, `${name} ${JSON.stringify(options)}`).toBe(true);
      }
    }
  });

  it("never changes what is drawn, whatever is wrong with the spec: every spec, made wrong a dozen ways", () => {
    const random = seeded(Number(process.env["FE_SEED"] ?? 20261219));
    const bases = [...EXAMPLES, ...LIVE].map(({ name, text }) => ({ name, spec: parsedOf(text) as Bag }));
    for (const one of WRITTEN) if (isObject(one.spec)) bases.push({ name: one.id, spec: one.spec });
    let drawn = 0;
    for (const { name, spec } of bases) {
      for (let k = 0; k < 12; k++) {
        const wrong = mutated(spec, random);
        if (checkStrictForm(`${name} #${k}: ${JSON.stringify(wrong).slice(0, 300)}`, wrong)) drawn += 1;
      }
    }
    expect(drawn).toBeGreaterThan(1200);
  }, 240_000);

  it("writes the value that was read where a key is spelt twice", () => {
    const cases: [Bag, Bag][] = [
      [{ type: "flow", nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b", type: "async", style: "data" }] }, { edges: [{ from: "a", to: "b", kind: "data" }] }],
      [{ type: "flow", nodes: [{ id: "a", label: "", name: "Named" }] }, { nodes: [{ id: "a", label: "Named" }] }],
      [{ type: "flow", nodes: [{ id: "a", note: "", detail: "Detailed" }] }, { nodes: [{ id: "a", note: "Detailed" }] }],
      [{ type: "flow", nodes: [{ id: "a", description: "third", subtitle: "second", detail: "first" }] }, { nodes: [{ id: "a", note: "first" }] }],
      [{ type: "flow", nodes: [{ id: "a", kind: "decision", type: "io" }] }, { nodes: [{ id: "a", kind: "decision" }] }],
    ];
    for (const [spec, expected] of cases) {
      const normalised = normalise(spec);
      expect(normalised.ok).toBe(true);
      if (!normalised.ok) continue;
      for (const [key, value] of Object.entries(expected)) expect(normalised.spec[key]).toEqual(value);
      expect(renderFigure(normalised.spec, { id: "t" })).toMatchObject({ svg: draw(spec).svg.replace(/id="t/g, 'id="t') });
    }
  });

  it("writes other spellings the format's way", () => {
    const flow = normalise({ type: "flowchart", nodes: [{ id: "a", name: "Begin", type: "terminal", detail: "once", tone: "Violet" }, "b"], links: [{ source: "a", target: "b", text: "go", style: "dashed" }], direction: "LR" });
    expect(flow.ok && sorted(flow.spec)).toEqual(sorted({
      version: 1,
      type: "flow",
      nodes: [{ id: "a", label: "Begin", kind: "end", note: "once", color: "purple" }, { id: "b" }],
      edges: [{ from: "a", to: "b", label: "go", kind: "async" }],
      direction: "right",
    }));
    const solid = normalise({ type: "3d", solids: [{ id: "c", Cube: 2, material: "Stone" }, { ball: [1], on: "c" }], lines: [{ from: "c.base", to: "c.apex" }], vectors: [{ from: "c.center", dir: "-up", colour: "gray" }], view: "Isometric", views: true });
    expect(solid.ok && sorted(solid.spec)).toEqual(sorted({
      version: 1,
      type: "solid",
      solids: [{ id: "c", box: 2, material: "rock" }, { sphere: 1, on: "c" }],
      lines: [{ from: "c.bottom", to: "c.top" }],
      vectors: [{ from: "c.000", dir: "down", color: "grey" }],
      view: "iso",
      views: "three",
    }));
    const chart = normalise({ type: "chart", chart: "bar", categories: ["a", "b"], series: [{ name: "s", data: [1, "2", "x"] }], stacked: "yes", xlabel: "X", y_label: "Y" });
    expect(chart.ok && sorted(chart.spec)).toEqual(sorted({ version: 1, type: "bar", x: ["a", "b"], series: [{ label: "s", values: [1, 2, null] }], xLabel: "X", yLabel: "Y" }));
  });

  it("drops what the reader ignores and leaves out what it leaves out", () => {
    const figure = normalise({ type: "illustration", background: "black", parts: [{ rect: [10, 10, 80, 60], fill: "red", material: "unobtainium", turn: 30 }, { ellipse: [50, 50] }, { star: [1, 2, 3] }, { rect: [0, 0, 5, 5], blob: [[0, 0], [1, 1], [2, 0]] }] });
    expect(figure.ok && figure.spec).toEqual({ version: 1, type: "illustration", parts: [{ rect: [10, 10, 80, 60] }] });
    expect(figure.warnings.length).toBeGreaterThan(3);
  });

  it("does bounded work on the largest spec the limits allow", () => {
    const parts = Array.from({ length: 80 }, (_, k) => ({ blob: Array.from({ length: 64 }, (__, p) => [p, k]), material: "rock", zz: [[[[[[k]]]]]] }));
    const started = performance.now();
    const normalised = normalise({ type: "illustration", parts });
    expect(normalised.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(400);
  });

  it("never throws, and never gives back what it was not given", () => {
    const hostile: unknown[] = [null, 7, "", "{", "[]", [], {}, { type: [] }, { type: "figure", parts: [null, 7, "x", [], { rect: null }, { rect: [1, 2, 3, {}] }] }, { type: "solid", solids: [{ box: { w: 1 } }, { __proto__: { box: 2 } }] }];
    for (const input of hostile) expect(() => normalise(input)).not.toThrow();
    const polluted = normalise(JSON.parse('{"type":"flow","nodes":[{"id":"a","__proto__":{"x":1},"constructor":{"y":2}}],"__proto__":{"polluted":true}}'));
    expect(polluted.ok && polluted.spec).toEqual({ version: 1, type: "flow", nodes: [{ id: "a" }] });
    expect(({} as Bag)["polluted"]).toBeUndefined();
  });

  it("costs a figure that is only drawn nothing: the strict form is written only when it is asked for", () => {
    const report = new Report();
    engine.parseSpec(FLOW);
    expect(report.writes).toBe(false);
    expect(report.spec).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe("ids", () => {
  it("that are ids are left as they are, without a word", () => {
    const spec = { type: "flow", nodes: [{ id: "a_1" }, { id: "B-2" }], edges: [{ from: "a_1", to: "B-2" }] };
    const normalised = normalise(spec);
    expect(normalised).toEqual({ ok: true, spec: { version: 1, ...spec }, warnings: [] });
  });

  it("that are not are read as they are, said once, and written as ids, the same wherever they are used", () => {
    const spec = { type: "flow", nodes: [{ id: "a" }, { id: "a>b", label: "Not an edge" }, { id: "b" }, { id: "load balancer" }, { id: "é.x" }], edges: [{ from: "a", to: "b" }, { from: "a>b", to: "load balancer" }], steps: [{ show: ["a>b", "é.x"] }, { run: ["a->b"] }] };
    const result = draw(spec);
    expect(result.warnings).toEqual([`ids: "a>b" and 2 more: an id is letters, digits, _ and - (at most 40); read as written, and "a_b" in the format's own form`]);
    expect(result.mustFix).toEqual([]);
    const normalised = normalise(spec);
    expect(normalised.ok && normalised.spec).toEqual({
      version: 1,
      type: "flow",
      nodes: [{ id: "a" }, { label: "Not an edge", id: "a_b" }, { id: "b" }, { id: "load_balancer", label: "load balancer" }, { id: "_x", label: "é.x" }],
      edges: [{ from: "a", to: "b" }, { from: "a_b", to: "load_balancer" }],
      steps: [{ show: ["a_b", "_x"] }, { run: ["a>b"] }],
    });
    // The node called "a>b" is shown by the first step; the edge from a to b runs in the second.
    const timeline = result.timeline!;
    expect(timeline.steps).toHaveLength(2);
    expect(normalised.ok && checkSpec(normalised.spec)).toEqual([]);
  });

  it("that would be the same once respelt are kept apart", () => {
    const normalised = normalise({ type: "flow", nodes: [{ id: "a.b" }, { id: "a b" }, { id: "a_b" }], edges: [{ from: "a.b", to: "a b" }, { from: "a b", to: "a_b" }] });
    expect(normalised.ok).toBe(true);
    if (!normalised.ok) return;
    const ids = (normalised.spec["nodes"] as { id: string }[]).map((node) => node.id);
    expect(new Set(ids).size).toBe(3);
    // The one that was an id already keeps its name.
    expect(ids[2]).toBe("a_b");
    const edges = normalised.spec["edges"] as { from: string; to: string }[];
    expect(edges[0]!.from).toBe(ids[0]);
    expect(edges[0]!.to).toBe(ids[1]);
    expect(edges[1]!.to).toBe("a_b");
  });

  it("with a side's name after a dot are the part that has that id, where one has", () => {
    const parts = [{ id: "a", rect: [10, 40, 20, 20] }, { id: "a.left", rect: [70, 40, 20, 20] }];
    const toPart = normalise({ type: "illustration", parts: [...parts, { link: ["a.right", "a.left"] }] });
    expect(toPart.ok && (toPart.spec["parts"] as Bag[])[2]!["link"]).toEqual(["a.right", "a_left"]);
    // With no such part, it is the left side of the part "a".
    const toSide = normalise({ type: "illustration", parts: [parts[0], { id: "c", rect: [70, 40, 20, 20] }, { link: ["c", "a.left"] }] });
    expect(toSide.ok && (toSide.spec["parts"] as Bag[])[2]!["link"]).toEqual(["c", "a.left"]);
    expect(toSide.warnings).toEqual([]);
  });

  it("with a dot in a solid's are the solid that has that id, where one has", () => {
    const normalised = normalise({ type: "solid", solids: [{ id: "b", box: [2, 2, 2] }, { id: "b.top", sphere: 0.5, at: [4, 0, 1] }], lines: [{ from: "b.top", to: "b.+++" }] });
    expect(normalised.ok && normalised.spec["lines"]).toEqual([{ from: "b_top", to: "b.+++" }]);
    const plain = normalise({ type: "solid", solids: [{ id: "b", box: [2, 2, 2] }], lines: [{ from: "b.top", to: "b.+++" }] });
    expect(plain).toMatchObject({ ok: true, warnings: [], spec: { lines: [{ from: "b.top", to: "b.+++" }] } });
  });
});

describe("a sequence's messages", () => {
  const who = [{ id: "u", label: "User" }, { id: "api", label: "API" }];

  it("with both ends are calls, and a call's note is small text under its label", () => {
    const result = draw({ type: "sequence", participants: who, messages: [{ from: "u", to: "api", label: "POST /login", note: "over TLS" }] });
    expect(result.warnings).toEqual([]);
    expect(result.svg).toContain(">POST /login</text>");
    expect(result.svg).toMatch(/font-size="10.5"[^>]*>over TLS<\/text>/);
    // The call is still there: its line and its arrowhead.
    const plain = draw({ type: "sequence", participants: who, messages: [{ from: "u", to: "api", label: "POST /login" }] });
    expect(result.svg.match(/<path /g)!.length).toBe(plain.svg.match(/<path /g)!.length);
    expect(result.height).toBeGreaterThan(plain.height);
  });

  it("with no end are notes of their own, over the participants they name", () => {
    const result = draw({ type: "sequence", participants: who, messages: [{ note: "Checks the password", over: "api" }] });
    expect(result.svg).toContain(">Checks the password</text>");
    expect(normalise({ type: "sequence", participants: who, messages: [{ note: "n", over: "api" }] })).toMatchObject({ spec: { messages: [{ note: "n", over: ["api"] }] } });
    const over = draw({ type: "sequence", participants: who, messages: [{ from: "u", to: "api", label: "x", over: ["api"] }] });
    expect(over.warnings).toEqual(['messages[0].over: goes with a note that has no "from" and "to"; ignored']);
  });

  it("are named in a step by their number among the calls, or by an id", () => {
    const messages = [{ note: "Before", over: ["u"] }, { from: "u", to: "api", label: "first" }, { id: "mid", note: "Between", over: ["api"] }, { id: "back", from: "api", to: "u", label: "second" }];
    const steps = [{ show: [1] }, { show: ["mid"] }, { show: [2] }, { show: ["back"] }, { show: [3] }];
    const result = draw({ type: "sequence", participants: who, messages, steps });
    // There are two calls: a third is nothing.
    expect(result.warnings).toEqual(['steps[4].show: "3" is not the id of anything in this figure; left out of the step']);
    const shown = result.timeline!.steps.map((step) => JSON.stringify(step));
    expect(shown[0]).toContain('"m1"');
    expect(shown[1]).toContain('"m2"');
    expect(shown[2]).toContain('"m3"');
    expect(shown[3]).toContain('"m3"');
    expect(shown[0]).not.toContain('"m0"');
    expect(engine.FIGURES_HELP).toContain("a message its `id` or its number (notes not counted)");
  });
});

describe("colours", () => {
  it("are one list wherever a colour is named, and a name means the same colour everywhere", () => {
    for (const color of COLORS) {
      const specs: Bag[] = [
        { type: "flow", nodes: [{ id: "a", color }], groups: [{ id: "g", color }] },
        { type: "illustration", parts: [{ rect: [1, 1, 30, 30], material: color }], flows: [{ path: [[0, 50], [40, 50]], color }] },
        { type: "solid", solids: [{ box: 1, material: color }], vectors: [{ to: [1, 1, 1], color }] },
        { type: "line", x: [1, 2], series: [{ label: "s", values: [1, 2], color }] },
      ];
      for (const spec of specs) {
        expect(draw(spec).warnings, `${String(spec["type"])} ${color}`).toEqual([]);
        expect(checkSpec(spec), `${String(spec["type"])} ${color}`).toEqual([]);
      }
    }
  });

  it("read cyan, pink and rose as the same three colours on a node, a flow and a series", () => {
    const on = (color: string): string[] => {
      const node = draw({ type: "flow", nodes: [{ id: "a", color }] }).svg;
      const flow = draw({ type: "illustration", parts: [{ rect: [1, 1, 30, 30] }], flows: [{ path: [[0, 50], [40, 50]], color }] }).svg;
      const series = draw({ type: "line", x: [1, 2], series: [{ label: "s", values: [1, 2], color }] }).svg;
      return [node, flow, series];
    };
    expect(on("rose")).toEqual(on("pink"));
    expect(on("cyan")).not.toEqual(on("teal"));
    expect(on("pink")).not.toEqual(on("red"));
    // The theme's cyan is in all three: its border round a node, its solid mark in a flow and a series.
    const [node, ...marks] = on("cyan");
    expect(node).toContain(engine.LIGHT.hues.cyan.border);
    for (const svg of marks) expect(svg).toContain(engine.LIGHT.hues.cyan.solid);
    for (const svg of on("pink").slice(1)) expect(svg).toContain(engine.LIGHT.hues.pink.solid);
  });

  it("gives a series the colour it names, and the theme's next to one that names none", () => {
    const svg = draw({ type: "bar", x: ["a"], series: [{ label: "s", values: [1], color: "green" }, { label: "t", values: [2] }] }).svg;
    expect(svg).toContain(engine.LIGHT.hues.green.solid);
    expect(svg).toContain(engine.LIGHT.series[1]!);
  });
});

describe("the rest of what was fixed before the freeze", () => {
  it('reads "figure" as the type "illustration", without a word', () => {
    const parts = [{ ellipse: [50, 50, 20, 12], material: "leaf", label: "Leaf" }];
    expect(renderFigure({ type: "figure", parts }, { id: "t" })).toEqual(renderFigure({ type: "illustration", parts }, { id: "t" }));
    expect(normalise({ type: "figure", parts })).toMatchObject({ ok: true, warnings: [], spec: { type: "illustration" } });
    expect(ALL_TYPES).toContain("illustration");
    expect(ALL_TYPES).not.toContain("figure");
    for (const { name, text } of EXAMPLES) expect((parsedOf(text) as Bag)["type"], name).not.toBe("figure");
  });

  it("has six views; one it does not have gives the usual view, with a warning", () => {
    for (const view of ["left", "right", "behind"]) {
      const result = draw({ type: "solid", view, solids: [{ box: [3, 2, 1] }] });
      expect(result.warnings).toEqual(["view: must be one of: iso, front, side, top, above, low; drawn as iso"]);
      expect(result.svg).toBe(draw({ type: "solid", solids: [{ box: [3, 2, 1] }] }).svg);
    }
  });

  it('reads 3, "3", true and "all" as "views": "three", and says so of anything else', () => {
    const three = draw({ type: "solid", views: "three", solids: [{ box: [3, 2, 1] }] });
    for (const views of [3, "3", true, "all", "Three"]) {
      const result = draw({ type: "solid", views, solids: [{ box: [3, 2, 1] }] });
      expect(result.warnings, String(views)).toEqual([]);
      expect(result.svg, String(views)).toBe(three.svg);
      expect(normalise({ type: "solid", views, solids: [{ box: [3, 2, 1] }] })).toMatchObject({ spec: { views: "three" } });
    }
    for (const views of ["four", 2, [], {}]) {
      const result = draw({ type: "solid", views, solids: [{ box: [3, 2, 1] }] });
      expect(result.warnings, JSON.stringify(views)).toEqual(['views: must be "three"; ignored']);
      expect(result.svg).not.toContain(">TOP</text>");
    }
    expect(draw({ type: "solid", views: false, solids: [{ box: [3, 2, 1] }] }).warnings).toEqual([]);
  });

  it("measures a box by w, d and h, a round solid by r, d and h, and says so of a letter that means nothing on the solid", () => {
    const solids = [{ id: "b", box: [4, 3, 2] }, { id: "c", cylinder: [1, 3], beside: "b" }, { id: "s", sphere: 1, at: [9, 9, 1] }];
    const dim = (of: string, measure: string): Drawn => draw({ type: "solid", solids, dims: [{ of, measure, label: "L" }] });
    for (const [of, measure] of [["b", "w"], ["b", "d"], ["b", "h"], ["c", "r"], ["c", "d"], ["c", "h"], ["s", "r"], ["s", "d"]] as const) {
      expect(dim(of, measure).warnings, `${of} ${measure}`).toEqual([]);
      expect(dim(of, measure).svg, `${of} ${measure}`).toContain(">L</text>");
    }
    // A box's d is its depth: the old letter for it, l, is read as d without a word.
    expect(dim("b", "l").svg).toBe(dim("b", "d").svg);
    expect(dim("b", "depth").svg).toBe(dim("b", "d").svg);
    expect(dim("b", "d").svg).not.toBe(dim("b", "w").svg);
    for (const [of, measure, means] of [["b", "r", "w (width), d (depth) or h (height)"], ["c", "w", "r (radius), d (diameter) or h (height)"], ["s", "h", "r (radius), d (diameter) or h (height)"]] as const) {
      const result = dim(of, measure);
      expect(result.warnings, `${of} ${measure}`).toEqual([`dims[0].measure: "${measure}" is not a measure of this solid: give ${means}; ignored`]);
      expect(result.svg).not.toContain(">L</text>");
    }
  });

  it('reads "cut": true on a sphere as the usual cut, an octant', () => {
    const layers = [{ r: 1, material: "magma", label: "Core" }];
    const yes = draw({ type: "solid", solids: [{ sphere: 2, cut: true, layers }] });
    expect(yes.warnings).toEqual([]);
    expect(yes.svg).toBe(draw({ type: "solid", solids: [{ sphere: 2, cut: "octant", layers }] }).svg);
    expect(normalise({ type: "solid", solids: [{ sphere: 2, cut: true, layers }] })).toMatchObject({ spec: { solids: [{ cut: "octant" }] } });
  });

  it('calls the flag that turns a repeat\'s copies "follow"; the old spelling is read, and said', () => {
    const along = (repeat: Bag): Bag => ({ type: "illustration", parts: [{ ellipse: [0, 0, 4, 1.5], repeat: { along: [[10, 20], [50, 40], [90, 20]], count: 5, ...repeat } }] });
    expect(draw(along({ follow: false })).warnings).toEqual([]);
    expect(draw(along({ turn: false })).warnings).toEqual(['parts[0].repeat: "turn" is read as "follow": write "follow"']);
    expect(draw(along({ turn: false })).svg).toBe(draw(along({ follow: false })).svg);
    expect(draw(along({ follow: false })).svg).not.toBe(draw(along({})).svg);
  });

  it("reads a chart's axis labels under their other spellings", () => {
    const chart = (labels: Bag): Bag => ({ type: "bar", x: ["a"], series: [{ label: "s", values: [1] }], ...labels });
    const proper = draw(chart({ xLabel: "Across", yLabel: "Up" }));
    for (const labels of [{ xlabel: "Across", ylabel: "Up" }, { x_label: "Across", y_label: "Up" }]) {
      expect(draw(chart(labels)).warnings).toEqual([]);
      expect(draw(chart(labels)).svg).toBe(proper.svg);
    }
  });

  it("reads the keys of style without a word, and keeps them in the strict form so that it draws the same", () => {
    const spec = { type: "illustration", parts: [{ ellipse: [50, 45, 30, 25], material: "water", shade: "sphere", texture: "ripples" }], flows: [{ path: [[10, 90], [90, 90]], width: 1.2 }] };
    expect(draw(spec).warnings).toEqual([]);
    expect(checkSpec(spec).join(" ")).toMatch(/shade: is not a key of the format/);
    const normalised = normalise(spec);
    expect(normalised.ok && same(normalised.spec, { version: 1, ...spec })).toBe(true);
    for (const { name, text } of EXAMPLES) expect(text, name).not.toMatch(/"shade"|"texture"/);
  });

  it("says so when a number a step or a chart gives is brought back inside its bounds, or a span is not one", () => {
    const stepped = draw({ type: "illustration", parts: [{ id: "a", rect: [10, 10, 30, 30] }], steps: [{ turn: { a: 5000 }, grow: { a: 100 }, view: [9999, 200] }] });
    expect(stepped.warnings).toEqual(expect.arrayContaining([
      "steps[0].turn.a: 5000 is outside -1080 to 1080; 1080 used",
      "steps[0].grow.a: 100 is outside 0.05 to 8; 8 used",
      "steps[0].view: 9999 is outside -3600 to 3600; 3600 used",
      "steps[0].view: 200 is outside -90 to 90; 90 used",
    ]));
    expect(draw({ type: "histogram", values: [1, 2, 3], bins: 900 }).warnings).toEqual(["bins: 900 is outside 2 to 40; 40 used"]);
    const plot = draw({ type: "plot", functions: [{ expr: "x" }], domain: [5, -5], range: [1, 1] });
    expect(plot.warnings).toEqual(["domain: [5, -5] does not run from a lower number to a higher one; ignored", "range: [1, 1] does not run from a lower number to a higher one; ignored"]);
  });

  it('says "an architecture diagram"', () => {
    const refused = renderFigure({ type: "architecture" });
    expect(!refused.ok && refused.errors).toEqual(['nodes: an architecture diagram needs a list of { "id", "label" }']);
    expect(JSON.stringify(draw({ type: "architecture", nodes: [{ id: "a", kind: "wizard" }] }).warnings)).not.toContain("a architecture");
  });

  it("gives every part of the leaf example an id that says what it is", () => {
    const leaf = parsedOf(EXAMPLES.find((entry) => entry.name.endsWith("figure-07-leaf.json"))!.text) as { parts: Bag[] };
    expect(leaf.parts.map((part) => part["id"])).not.toContain("in");
    expect(leaf.parts.map((part) => part["id"])).toContain("section");
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe("the spellings from before the format was fixed", () => {
  const pairs: { old: Bag; now: Bag; said: string[] }[] = [
    {
      old: { type: "architecture", nodes: [{ id: "a", detail: "x", tone: "violet" }, { id: "b", detail: "y" }], edges: [{ from: "a", to: "b", style: "async" }, { from: "b", to: "a", style: "data" }] },
      now: { type: "architecture", nodes: [{ id: "a", note: "x", color: "purple" }, { id: "b", note: "y" }], edges: [{ from: "a", to: "b", kind: "async" }, { from: "b", to: "a", kind: "data" }] },
      said: ['nodes[0]: "detail" is read as "note": write "note"', 'nodes[0]: "tone" is read as "color": write "color"', 'edges[0]: "style" is read as "kind": write "kind"'],
    },
    {
      old: { type: "line", x: [1, 2], series: [{ name: "a", values: [1, 2] }, { name: "b", values: [2, 1] }] },
      now: { type: "line", x: [1, 2], series: [{ label: "a", values: [1, 2] }, { label: "b", values: [2, 1] }] },
      said: ['series[0]: "name" is read as "label": write "label"'],
    },
    {
      old: { type: "illustration", parts: [{ id: "c", ellipse: [50, 50, 30, 15], rot: 25 }, { ellipse: [0, 0, 2, 1], rot: 10, repeat: { inside: "c", count: 4 } }] },
      now: { type: "illustration", parts: [{ id: "c", ellipse: [50, 50, 30, 15], turn: 25 }, { ellipse: [0, 0, 2, 1], turn: 10, repeat: { in: "c", count: 4 } }] },
      said: ['parts[0]: "rot" is read as "turn": write "turn"', 'parts[1].repeat: "inside" is read as "in": write "in"'],
    },
  ];

  it("are read as the format's own, each said once however often it is written, and never call for a revision", () => {
    for (const { old, now, said } of pairs) {
      const before = draw(old);
      const after = draw(now);
      expect(before.svg).toBe(after.svg);
      expect(before.warnings).toEqual(said);
      expect(after.warnings).toEqual([]);
      expect(before.mustFix).toEqual([]);
      expect(engine.needsRevision(before)).toBe(false);
    }
  });

  it("are written the format's way by normalise", () => {
    for (const { old, now } of pairs) {
      const normalised = normalise(old);
      expect(normalised.ok && same(normalised.spec, { version: 1, ...now })).toBe(true);
    }
  });

  it("give way to the format's own key where a spec has both", () => {
    const both = draw({ type: "flow", nodes: [{ id: "a", note: "kept", detail: "lost" }] });
    expect(both.svg).toContain(">kept</text>");
    expect(both.svg).not.toContain("lost");
  });
});

describe("words every object happens to have", () => {
  // "constructor" and its like are keys of every JavaScript object: none is a key, a name or another spelling.
  const inherited = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "prototype", "__defineGetter__"];

  it("are not names of any closed list: each is turned down like any other word", () => {
    for (const word of inherited) {
      const specs: Bag[] = [
        { type: "architecture", direction: word, nodes: [{ id: "a", kind: word, color: word }, { id: "b", label: word }], edges: [{ from: "a", to: "b", kind: word, arrows: word }] },
        { type: "flow", nodes: [{ id: "a", kind: word }] },
        { type: "state", nodes: [{ id: "a", kind: word }] },
        { type: "sequence", participants: [{ id: "a", kind: word }, { id: "b", label: word }], messages: [{ from: "a", to: "b", kind: word }] },
        { type: "illustration", labels: word, parts: [{ id: "p", rect: [10, 10, 30, 30], material: word, shade: word, texture: word }], flows: [{ path: [[0, 0], [40, 40]], color: word }], steps: [{ set: { p: word } }] },
        { type: "solid", view: word, solids: [{ id: "s", sphere: 1, material: word, cut: word, axis: word }], vectors: [{ from: "s", dir: word, color: word }], dims: [{ of: "s", measure: word }], lines: [{ from: `s.${word}`, to: "s.top" }], steps: [{ view: word }] },
      ];
      for (const spec of specs) {
        const result = renderFigure(spec);
        expect(result.ok, `${String(spec["type"])} ${word}`).toBe(true);
        if (!result.ok) continue;
        expect(result.svg).not.toMatch(/undefined|NaN|\[object|function/);
        expect(result.warnings.length, `${String(spec["type"])} ${word}`).toBeGreaterThan(0);
        const normalised = normalise(spec);
        expect(normalised.ok && checkSpec(withoutStyle(normalised.spec)), `${String(spec["type"])} ${word}`).toEqual([]);
        expect(normalised.ok && JSON.stringify(normalised.spec)).not.toMatch(/function|native code/);
      }
    }
  });

  it("are not a figure's type", () => {
    for (const word of inherited) expect(renderFigure({ type: word, nodes: [{ id: "a" }] }).ok, word).toBe(false);
  });

  it("are not keys of any object, nor other spellings of one", () => {
    for (const word of inherited) {
      const withKey = (bag: Bag): Bag => JSON.parse(JSON.stringify(bag).replace(/\}$/, `,"${word}":1}`)) as Bag;
      const specs: Bag[] = [
        withKey({ type: "flow", nodes: [withKey({ id: "a" })], edges: [withKey({ from: "a", to: "a" })] }),
        withKey({ type: "illustration", parts: [withKey({ rect: [10, 10, 30, 30], repeat: withKey({ along: [[0, 0], [9, 9]], count: 2 }) })] }),
        withKey({ type: "solid", solids: [JSON.parse(`{"${word}":1,"box":[1,1,1]}`) as Bag, withKey({ sphere: 1, at: [3, 0, 0] })] }),
        withKey({ type: "bar", x: ["a"], series: [withKey({ label: "s", values: [1] })], steps: [withKey({ caption: "c" })] }),
      ];
      for (const spec of specs) {
        const result = renderFigure(spec);
        expect(result.ok, word).toBe(true);
        const count = JSON.stringify(spec).split(`"${word}":1`).length - 1;
        const unknown = result.warnings.filter((warning) => warning.includes(`unknown key "${word}"`));
        expect(unknown, `${String(spec["type"])} ${word}`).toHaveLength(count);
        const normalised = normalise(spec);
        expect(normalised.ok && JSON.stringify(normalised.spec).includes(word), word).toBe(false);
        // A solid whose first key is such a word is still the solid its shape says.
        if (spec["type"] === "solid" && normalised.ok) expect(normalised.spec["solids"]).toHaveLength(2);
      }
    }
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it("as an id in a step do not change what an object of the result inherits from", () => {
    const step = JSON.parse('{"move":{"__proto__":[1,2],"a":[3,4]},"turn":{"__proto__":4,"constructor":5}}') as Bag;
    const normalised = normalise({ type: "illustration", parts: [{ id: "a", rect: [1, 1, 10, 10] }], steps: [step] });
    expect(normalised.ok).toBe(true);
    if (!normalised.ok) return;
    const written = (normalised.spec["steps"] as Bag[])[0]!;
    expect(Object.getPrototypeOf(written["move"])).toBe(Object.prototype);
    expect(Object.keys(written["move"] as Bag)).toEqual(["a"]);
    expect(checkSpec(normalised.spec)).toEqual([]);
  });
});

describe("angles", () => {
  it("are anticlockwise wherever a spec gives one: a part's turn as drawn and as a step turns it", () => {
    // A bar lying to the right of its middle, turned a quarter: its far end goes up the page.
    const drawn = draw({ type: "illustration", parts: [{ ellipse: [50, 50, 20, 4], turn: 90, material: "red" }] });
    const still = draw({ type: "illustration", parts: [{ ellipse: [50, 50, 4, 20], material: "red" }] });
    expect(drawn.width).toBe(still.width);
    expect(drawn.height).toBe(still.height);
    const stepped = renderFigure({ type: "illustration", parts: [{ id: "bar", rect: [50, 48, 30, 4], material: "red" }], steps: [{ turn: { bar: 90 } }] }, { step: 1 });
    expect(stepped.ok && stepped.svg).toMatch(/rotate\(-90\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe("the format in writing", () => {
  const read = (file: string): string => readFileSync(new URL(file, PACKAGE), "utf8");
  const flat = (file: string): string => read(file).replace(/\s+/g, " ");

  it("has its tables in SPEC.md as the format's own tables have them", () => {
    const spec = read("SPEC.md");
    expect(withTables(spec), "run `node scripts/spec.ts`").toBe(spec);
    for (const type of ALL_TYPES) expect(spec, type).toContain(`\`${type}\``);
  });

  it("has the compatibility rule and what is frozen in the README and in SPEC.md", () => {
    for (const file of ["README.md", "SPEC.md"]) {
      const text = flat(file);
      expect(text, file).toContain("Within version 1 the format only grows");
      expect(text, file).toContain("A spec that is valid stays valid and keeps its meaning");
      expect(text, file).toMatch(/is version 2/);
    }
    for (const frozen of ['"from>to"', '"id.top"', '"id.+-+"', "anticlockwise", "y to the right, z up", "0–100"]) expect(flat("README.md"), frozen).toContain(frozen);
  });

  it("says in SPEC.md what the review asked to be said", () => {
    const text = flat("SPEC.md");
    for (const said of [
      "are a convenience and are not part of the format",
      "a new `type` | refuses the spec",
      "is a snapshot",
      "must not use an old copy to turn a spec down",
      "A warning never calls for another round",
      "counts the calls only",
      "left out for want of room is advice",
      "letters, digits, `_` and `-`",
      "`shade`, `texture`",
      "raw.githubusercontent.com/mixedbits/figurefactory/main/schema/figure.v1.schema.json",
    ]) {
      expect(text, said).toContain(said);
    }
    for (const key of ["`labels`", "`columns`", "`seed`", "`anchor`", "`color`", "`follow`", "`dir`", "`direction`"]) expect(text, key).toContain(key);
    for (const view of Object.keys(VIEWS)) expect(text, view).toContain(`\`${view}\``);
  });

  it("gives the commands of the README as they are run", () => {
    expect(read("README.md")).toContain("pnpm run help");
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    for (const match of read("README.md").matchAll(/^pnpm (?:run )?([a-z-]+)/gm)) expect(scripts[match[1]!], match[0]).toBeDefined();
  });

  it("counts the suite's cases in CONFORMANCE.md as the suite has them", () => {
    const text = read("CONFORMANCE.md");
    const suite = readSuite();
    for (const prefix of ["example/", "motion/", "live/", "live3d/", "case/"]) {
      const count = suite.cases.filter((one) => one.id.startsWith(prefix)).length;
      expect(text, prefix).toContain(`| \`${prefix}…\` | ${count} |`);
    }
  });
});

describe("the conformance suite", () => {
  it("holds every example, every spec a model wrote, and the cases written for it", () => {
    const suite = readSuite();
    const count = (prefix: string): number => suite.cases.filter((one) => one.id.startsWith(prefix)).length;
    expect(suite.format).toBe(1);
    expect(count("example/")).toBe(36);
    expect(count("motion/")).toBe(10);
    expect(count("live/")).toBe(34);
    expect(count("live3d/")).toBe(11);
    expect(count("case/")).toBe(WRITTEN.length);
    expect(suite.cases).toHaveLength(36 + 10 + 34 + 11 + WRITTEN.length);
  });

  it("is what this engine does", () => {
    expect(runSuite(engine as unknown as Engine), "run `node conformance/run.ts` to see; `--write` records a change that is meant").toEqual([]);
  });

  it("holds every case to the strict form drawing the same, in the runner itself", () => {
    const suite = readSuite();
    for (const one of suite.cases) {
      if (one.expect.must.outcome === "drawn") expect(one.expect.must.strictFormDrawsTheSame, one.id).toBe(true);
    }
    // An engine whose strict form says something else fails every case it changes.
    const forgetful: Engine = { ...(engine as unknown as Engine), normalise: (input) => {
      const normalised = normalise(input);
      if (!normalised.ok) return normalised;
      const spec = structuredClone(normalised.spec);
      for (const edge of (spec["edges"] as Bag[] | undefined) ?? []) delete edge["kind"];
      return { ok: true, spec };
    } };
    const failed = runSuite(forgetful, suite, true);
    expect(failed.length).toBeGreaterThan(5);
    expect(failed.find((one) => one.id === "example/system-design")!.differences.join(" ")).toContain("the strict form draws the same");
  });

  it("fails an engine that draws every edge the same, by what any implementation must match alone", () => {
    const suite = readSuite();
    const plain: Engine = { ...(engine as unknown as Engine), renderFigure: (input, options) => {
      const result = renderFigure(input, options);
      if (!result.ok) return result;
      return { ...result, svg: result.svg.replace(/ stroke-dasharray="[^"]*"/g, "") };
    } };
    const failed = runSuite(plain, suite, true);
    const ids = failed.map((one) => one.id);
    for (const id of ["example/system-design", "example/login-sequence", "live/13-url-shortener-first", "case/old-spellings"]) expect(ids, id).toContain(id);
    expect(failed.find((one) => one.id === "example/system-design")!.differences.join(" ")).toContain("dashed lines: expected 3, got 0");
  });

  it("fails an engine that reads every edge as the usual kind, or loses a label, an arrowhead or a place", () => {
    const suite = readSuite();
    const one = suite.cases.find((entry) => entry.id === "example/system-design")!;
    const input = readFileSync(new URL(one.file!, PACKAGE), "utf8");
    const honest = observe(engine as unknown as Engine, input, false);
    expect(differences(one.expect, honest, suite.tolerance)).toEqual([]);
    const probes = honest.must.probes!;
    const changed = (change: (copy: NonNullable<typeof honest.must.probes>) => void): string => {
      const copy = structuredClone(probes);
      change(copy);
      return differences(one.expect, { ...honest, must: { ...honest.must, probes: copy } }, suite.tolerance, true).join(" ");
    };
    expect(changed((copy) => { copy.read["edges.usual"] = 13; delete copy.read["edges.async"]; })).toContain("what was read");
    expect(changed((copy) => { copy.labels = [copy.labels[0] - 1, copy.labels[1]]; })).toContain("labels drawn");
    expect(changed((copy) => { copy.arrowheads = [0, 0]; })).toContain("arrowheads");
    expect(changed((copy) => { copy.where["Shopper"] = [0.1, 0.9]; })).toContain('where "Shopper" is');
    // A place that moves a little is the same place.
    expect(changed((copy) => { copy.where["Shopper"] = [copy.where["Shopper"]![0] + 0.05, copy.where["Shopper"]![1]]; })).toBe("");
  });

  it("keeps what only this engine is held to apart from what any implementation must match", () => {
    const suite = readSuite();
    const one = suite.cases.find((entry) => entry.id === "example/flowchart")!;
    expect(Object.keys(one.expect).sort()).toEqual(["engine", "must"]);
    expect(Object.keys(one.expect.must).sort()).toEqual(["mustFix", "outcome", "probes", "repairs", "strictFormDrawsTheSame", "validAsWritten"]);
    expect(Object.keys(one.expect.engine).sort()).toEqual(["advice", "elements", "normalise", "size", "texts", "warnings"]);
    const other = structuredClone(one.expect);
    other.engine.size = [10, 10];
    other.engine.texts = 0;
    other.engine.advice = ["somewhere"];
    expect(differences(one.expect, other, suite.tolerance, true)).toEqual([]);
    expect(differences(one.expect, other, suite.tolerance).length).toBe(3);
  });

  it("records the two replies that were not valid JSON as mended, and every spec a model wrote as drawn with nothing to fix", () => {
    const suite = readSuite();
    const live = suite.cases.filter((one) => one.id.startsWith("live"));
    for (const one of live) {
      expect(one.expect.must.outcome, one.id).toBe("drawn");
      expect(one.expect.must.mustFix, one.id).toEqual([]);
    }
    expect(live.filter((one) => one.expect.must.repairs > 0).map((one) => one.id)).toEqual(["live/11-water-molecule-first", "live/4-plant-cell-first"]);
  });

  it("has a case for each way a spec is turned down", () => {
    const suite = readSuite();
    const refused = suite.cases.filter((one) => one.expect.must.outcome === "refused");
    expect(refused.length).toBeGreaterThan(15);
    const about = new Set(refused.flatMap((one) => one.expect.must.errors ?? []));
    for (const where of ["version", "spec", "type", "parts", "participants"]) expect(about.has(where), where).toBe(true);
  });
});
