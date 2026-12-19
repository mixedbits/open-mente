import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { type Engine, readSuite, runSuite } from "../conformance/run.ts";
import { withTables } from "../scripts/spec.ts";
import { ROLE_WORDS } from "./diagram.ts";
import { ALL_TYPES, FORMAT_VERSION, OBJECTS, PART_FORMATS, PART_SHAPE_ALIASES, PART_SHAPES, ROLE_KINDS, SOLID_COMMON, SOLID_SHAPE_ALIASES, SOLID_SHAPE_OPTIONS, SOLID_SHAPES, VERSIONS_READ } from "./format.ts";
import * as engine from "./index.ts";
import { checkSpec, FIGURE_SCHEMA, normalise, parseSpec, renderFigure, type RenderResult } from "./index.ts";
import { readJson } from "./repair.ts";
import { Report } from "./report.ts";
import { definitionNames, KEY_SPELLINGS, NAME_SPELLINGS, type Schema } from "./schema.ts";
import { checkAgainst, isMeant, isObject, KEYWORDS, resolve } from "./schema-check.ts";

/**
 * The format, frozen as version 1: its version field, its schema, and that the schema and the reader agree. Every
 * spec of the package is used: the examples, the ones written for motion, the ones models wrote, and the cases
 * written for the conformance suite, most of which are wrong in one way.
 */

const PACKAGE = new URL("../", import.meta.url);
type Bag = Record<string, unknown>;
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

  it("reads the number written as text, and says to write the number", () => {
    for (const version of ["1", " 1 ", "1.0"]) {
      const result = draw({ version, ...FLOW });
      expect(result.warnings, version).toEqual(["version: is text; write the number 1"]);
    }
  });

  it("refuses a later version with one message that names the versions it reads", () => {
    for (const version of [2, 3, 17, 1.5, 1e308, Number.MAX_SAFE_INTEGER, "2", "00002", "9".repeat(400)]) {
      const result = renderFigure({ version, ...FLOW });
      expect(result.ok, String(version)).toBe(false);
      if (result.ok) continue;
      expect(result.errors, String(version)).toHaveLength(1);
      expect(result.errors[0], String(version)).toMatch(/^version: .* is a later version of the format than this build reads; this build reads version 1: write the spec as version 1, or use a newer build$/);
      expect(result.errors[0]!.length).toBeLessThan(220);
      expect(result.warnings).toEqual([]);
    }
  });

  it("refuses anything else that is not the number 1, with one message", () => {
    const hostile: unknown[] = [0, -1, -1e308, 0.999, "", "v1", "one", "1e400", "1; drop", "<script>alert(1)</script>", null, true, false, [], [1], [[1]], {}, { valueOf: 1 }, { major: 1 }, "\u0000", "١"];
    for (const version of hostile) {
      const result = renderFigure({ version, ...FLOW });
      expect(result.ok, JSON.stringify(version)).toBe(false);
      if (result.ok) continue;
      expect(result.errors, JSON.stringify(version)).toEqual(["version: must be the number 1, or left out; this build reads version 1"]);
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

  it("reads a version written twice as JSON does: the last one counts", () => {
    expect(renderFigure('{"version":1,"type":"flow","nodes":[{"id":"a"}],"version":2}').ok).toBe(false);
    expect(renderFigure('{"version":2,"type":"flow","nodes":[{"id":"a"}],"version":1}').ok).toBe(true);
    expect(renderFigure('{"version":1,"version":1,"version":1,"type":"flow","nodes":[{"id":"a"}]}').ok).toBe(true);
  });

  it("is refused before anything else of the spec is read", () => {
    const result = renderFigure({ version: 2, type: "flow", nodes: [{ id: "a", glow: true }], colour: "red" });
    expect(result).toEqual({ ok: false, errors: [expect.stringContaining("is a later version")], warnings: [] });
    // A spec with no type is told about its type first: a version means nothing without one.
    const typeless = renderFigure({ version: 2 });
    expect(typeless.ok).toBe(false);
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
  it("is the file in schema/, as it is built from the format's tables", () => {
    const file = readFileSync(new URL("schema/figure.v1.schema.json", PACKAGE), "utf8");
    expect(file, "run `node scripts/schema.ts`").toBe(JSON.stringify(FIGURE_SCHEMA, null, 2) + "\n");
    expect(FIGURE_SCHEMA["$schema"]).toBe("https://json-schema.org/draft/2020-12/schema");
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

  it("has exactly the reader's keys for every object of the format", () => {
    const keysOf = (name: string): string[] => Object.keys(DEFS[name]!["properties"] as Bag);
    const same = (defs: string[], keys: readonly string[]): void => {
      const union = new Set(defs.flatMap(keysOf));
      expect([...union].sort(), defs.join(" ")).toEqual([...keys].sort());
    };
    same(["architectureFigure"], OBJECTS.graph.keys);
    same(["stateFigure"], OBJECTS.graph.keys);
    same(["flowFigure"], OBJECTS.graph.keys);
    for (const node of ["architectureNode", "stateNode", "flowNode"]) same([node], OBJECTS.node.keys);
    same(["group"], OBJECTS.group.keys);
    same(["edge"], OBJECTS.edge.keys);
    same(["sequenceFigure"], OBJECTS.sequence.keys);
    same(["participant"], OBJECTS.participant.keys);
    same(["noteMessage", "callMessage"], OBJECTS.message.keys);
    for (const chart of ["seriesChart", "slicesChart", "histogramChart", "plotChart"]) same([chart], OBJECTS.chart.keys);
    same(["series"], OBJECTS.series.keys);
    same(["slice"], OBJECTS.slice.keys);
    same(["fn"], OBJECTS.fn.keys);
    same(["illustration"], OBJECTS.figure.keys);
    same(["panel"], OBJECTS.panel.keys);
    same(["flow"], OBJECTS.flow.keys);
    same(["repeatAlong", "repeatIn"], OBJECTS.repeat.keys);
    same(["solidFigure"], OBJECTS.scene.keys);
    same(["layer"], OBJECTS.layer.keys);
    same(["axes"], OBJECTS.axes.keys);
    same(["vector"], OBJECTS.vector.keys);
    same(["line"], OBJECTS.line.keys);
    same(["dot"], OBJECTS.point.keys);
    same(["angle"], OBJECTS.angle.keys);
    same(["measureDim", "spanDim"], OBJECTS.dim.keys);
    same(["step"], OBJECTS.step.keys);
    same(PART_SHAPES.map((shape) => `${shape}Part`), [...PART_SHAPES, ...new Set(PART_SHAPES.flatMap((shape) => PART_FORMATS[shape].keys))]);
    same(SOLID_SHAPES.map((shape) => `${shape}Solid`), [...SOLID_SHAPES, ...new Set([...SOLID_COMMON, ...SOLID_SHAPES.flatMap((shape) => SOLID_SHAPE_OPTIONS[shape])])]);
    same(SOLID_SHAPES.map((shape) => `${shape}Solid`), [...SOLID_SHAPES, ...OBJECTS.solid.keys]);
  });

  it("names other spellings only for keys and names it has", () => {
    for (const [name, spellings] of Object.entries(KEY_SPELLINGS)) {
      const def = DEFS[name]!;
      const forms = Array.isArray(def["oneOf"]) ? (def["oneOf"] as Schema[]).map((choice) => resolve(FIGURE_SCHEMA, choice)) : [def];
      const keys = new Set(forms.flatMap((form) => Object.keys(form["properties"] as Bag)));
      for (const [other, key] of Object.entries(spellings)) {
        expect(keys.has(key), `${name}: "${other}" is read as "${key}"`).toBe(true);
        expect(keys.has(other), `${name}: "${other}" is a key of the format and another spelling of one`).toBe(false);
      }
    }
    for (const [name, spellings] of Object.entries(NAME_SPELLINGS)) {
      const names = DEFS[name]!["enum"] as string[];
      for (const [other, word] of Object.entries(spellings)) {
        expect(names.includes(word), `${name}: "${other}" is read as "${word}"`).toBe(true);
        expect(names.includes(other), `${name}: "${other}"`).toBe(false);
      }
    }
    expect(Object.keys(ROLE_WORDS).filter((word) => (ROLE_KINDS as readonly string[]).includes(word))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The schema against the reader, by trying each key and each name on both.

interface Found {
  /** A spec that is valid as it stands. */
  spec: Bag;
  /** The way from the spec to an object of the definition: keys and indexes. */
  path: (string | number)[];
}

/** Every object in `value` that the schema describes with a named definition, and the way to it. */
function findObjects(value: unknown, schema: Schema, path: (string | number)[], found: (name: string, path: (string | number)[]) => void): void {
  const name = typeof schema["$ref"] === "string" ? schema["$ref"].replace("#/$defs/", "") : undefined;
  const resolved = resolve(FIGURE_SCHEMA, schema);
  if (Array.isArray(resolved["oneOf"])) {
    const meant = (resolved["oneOf"] as Schema[]).find((choice) => isMeant(value, resolve(FIGURE_SCHEMA, choice)));
    const fitting = meant ?? (resolved["oneOf"] as Schema[]).find((choice) => checkAgainst({ ...choice, $defs: DEFS }, value).length === 0);
    if (fitting !== undefined) findObjects(value, fitting, path, found);
    return;
  }
  if (Array.isArray(value)) {
    const places = (resolved["prefixItems"] ?? []) as Schema[];
    value.forEach((entry, k) => {
      const item = places[k] ?? resolved["items"];
      if (isObject(item)) findObjects(entry, item, [...path, k], found);
    });
    return;
  }
  if (!isObject(value) || resolved["type"] !== "object") return;
  if (name !== undefined && resolved["properties"] !== undefined) found(name, path);
  const properties = (resolved["properties"] ?? {}) as Record<string, Schema>;
  for (const [key, entry] of Object.entries(value)) {
    const property = properties[key] ?? resolved["additionalProperties"];
    if (isObject(property)) findObjects(entry, property, [...path, key], found);
  }
}

/** A few more specs, valid as they stand, that hold what no example does. */
const MORE: Bag[] = [
  { type: "state", nodes: [{ id: "a", kind: "state", color: "blue" }], groups: [{ id: "g", color: "red" }] },
  { type: "figure", parts: [{ id: "a", rect: [10, 10, 30, 30] }, { ellipse: [0, 0, 2, 1], repeat: { in: "a", count: 3 } }, { ring: [70, 70, 10, 5] }, { path: "M10 80 L40 80 L40 95 Z" }] },
  { type: "solid", solids: [{ id: "a", frustum: [2, 1, 2] }, { prism: [5, 1, 2], beside: "a" }, { hemisphere: 1, on: "a" }, { revolve: [[0, 0], [1, 1], [0, 2]], at: [5, 0, 0] }], axes: { length: 4, labels: ["x", "y", "z"], at: [0, 0, 0] } },
  { type: "solid", solids: [{ id: "a", box: [2, 2, 2] }], steps: [{ caption: "Turn", view: "top", turn: { a: 30 }, grow: { a: 2 }, move: { a: [1, 0, 0] } }] },
  { type: "figure", parts: [{ id: "a", rect: [10, 10, 30, 30], material: "rock" }], steps: [{ caption: "Melt", set: { a: "magma" } }] },
];

function valueAt(spec: Bag, path: readonly (string | number)[]): Bag {
  let at: unknown = spec;
  for (const step of path) at = (at as Record<string | number, unknown>)[step];
  return at as Bag;
}

/** A copy of `spec` with the object at `path` changed. */
function changed(found: Found, change: (object: Bag) => void): Bag {
  const copy = structuredClone(found.spec);
  change(valueAt(copy, found.path));
  return copy;
}

function objectsByDefinition(): Map<string, Found[]> {
  const byName = new Map<string, Found[]>();
  const specs = [...EXAMPLES.map(({ text }) => parsedOf(text) as Bag), ...MORE];
  for (const spec of specs) {
    expect(checkSpec(spec), JSON.stringify(spec).slice(0, 80)).toEqual([]);
    findObjects(spec, FIGURE_SCHEMA, [], (name, path) => {
      const list = byName.get(name) ?? [];
      byName.set(name, list);
      // A few of each are enough, from different specs where there are any.
      if (list.length < 6 && !list.some((one) => one.spec === spec && list.length >= 3)) list.push({ spec, path });
    });
  }
  return byName;
}

/** A value that is valid for `schema`: the least there is. */
function sample(schema: Schema): unknown {
  const resolved = resolve(FIGURE_SCHEMA, schema);
  if (Array.isArray(resolved["oneOf"])) return sample((resolved["oneOf"] as Schema[])[0]!);
  if ("const" in resolved) return resolved["const"];
  if (Array.isArray(resolved["enum"])) return (resolved["enum"] as unknown[])[0];
  const type = Array.isArray(resolved["type"]) ? (resolved["type"] as string[])[0] : resolved["type"];
  if (type === "boolean") return true;
  if (type === "string") return "a";
  if (type === "number" || type === "integer") {
    const low = typeof resolved["minimum"] === "number" ? resolved["minimum"] : 1;
    const high = typeof resolved["maximum"] === "number" ? resolved["maximum"] : 1;
    return Math.min(Math.max(1, low), Math.max(high, low));
  }
  if (type === "array") {
    const places = resolved["prefixItems"] as Schema[] | undefined;
    if (places !== undefined) return places.map(sample);
    const least = typeof resolved["minItems"] === "number" ? resolved["minItems"] : 0;
    return Array.from({ length: least }, () => sample(resolved["items"] as Schema));
  }
  const out: Bag = {};
  for (const key of (resolved["required"] ?? []) as string[]) out[key] = sample((resolved["properties"] as Record<string, Schema>)[key]!);
  return out;
}

/** What the reader says when a name is not in its list, however it words it. */
const NOT_IN_LIST = /is not one of|must be one of|unknown material|is not known|is not a material/;

function warningsOf(spec: unknown): string[] {
  const result = renderFigure(spec, { maxWidth: 680 });
  if (!result.ok) return result.errors;
  return result.warnings;
}

describe("the schema and the reader", () => {
  const objects = objectsByDefinition();
  const objectDefs = definitionNames().filter((name) => DEFS[name]!["properties"] !== undefined);

  it("have an object of every definition to try them on", () => {
    expect(objectDefs.filter((name) => !objects.has(name))).toEqual([]);
    expect(objectDefs.length).toBeGreaterThan(55);
  });

  it("both turn down a key the format does not have, wherever it is written", () => {
    for (const name of objectDefs) {
      for (const found of objects.get(name)!) {
        const spec = changed(found, (object) => {
          object["zzUnknown"] = 1;
        });
        expect(checkSpec(spec).join(" "), name).toContain("zzUnknown: is not a key of the format");
        expect(warningsOf(spec).join("\n"), `${name} at ${found.path.join(".")}`).toContain('unknown key "zzUnknown"');
      }
    }
  });

  it("both know every key the other knows", () => {
    for (const name of objectDefs) {
      const properties = DEFS[name]!["properties"] as Record<string, Schema>;
      const found = objects.get(name)![0]!;
      for (const [key, property] of Object.entries(properties)) {
        const spec = changed(found, (object) => {
          if (object[key] === undefined) object[key] = sample(property);
        });
        // The key is the schema's, so the spec is still valid; and the reader does not call it unknown.
        expect(checkSpec(spec).filter((problem) => problem.includes("not a key")), `${name}.${key}`).toEqual([]);
        expect(warningsOf(spec).filter((warning) => warning.includes(`unknown key "${key}"`)), `${name}.${key}`).toEqual([]);
      }
    }
  });

  it("both take every name of a closed list, and both turn down a name that is not in it", () => {
    let lists = 0;
    for (const name of objectDefs) {
      const properties = DEFS[name]!["properties"] as Record<string, Schema>;
      for (const [key, property] of Object.entries(properties)) {
        const names = resolve(FIGURE_SCHEMA, property)["enum"] as string[] | undefined;
        if (names === undefined || key === "type") continue;
        lists += 1;
        const all = objects.get(name)!;
        /** Whether the reader says, of the name written at one of the places it can stand, that it is not in its list. */
        const turnedDown = (found: Found, value: string): boolean => warningsOf(changed(found, (object) => (object[key] = value))).some((warning) => NOT_IN_LIST.test(warning));
        for (const member of names) {
          const spec = changed(all[0]!, (object) => (object[key] = member));
          expect(checkSpec(spec).filter((problem) => problem.includes("must be one of")), `${name}.${key} = ${member}`).toEqual([]);
          // Somewhere the name can stand, the reader takes it without a word.
          expect(all.some((found) => !turnedDown(found, member)), `${name}.${key} = ${member}`).toBe(true);
        }
        const wrong = changed(all[0]!, (object) => (object[key] = "zznotaname"));
        expect(checkSpec(wrong).join(" "), `${name}.${key}`).toMatch(/must be one of/);
        expect(all.some((found) => turnedDown(found, "zznotaname")), `${name}.${key}: the reader says nothing of a name outside the list`).toBe(true);
      }
    }
    expect(lists).toBeGreaterThan(30);
  }, 60_000);

  it("the reader checks keys against the format's own tables and nothing else", () => {
    const tables = new Set<unknown>([...Object.values(OBJECTS), ...Object.values(PART_FORMATS)]);
    const shapeWords = new Set<string>([...PART_SHAPES, ...SOLID_SHAPES, ...Object.keys(PART_SHAPE_ALIASES), ...Object.keys(SOLID_SHAPE_ALIASES)]);
    const check = vi.spyOn(Report.prototype, "checkKeys");
    try {
      for (const { text } of [...EXAMPLES, ...LIVE]) renderFigure(text);
      for (const one of [...WRITTEN, ...MORE.map((spec) => ({ spec, text: undefined }))]) renderFigure(one.text ?? one.spec);
      expect(check.mock.calls.length).toBeGreaterThan(1000);
      const used = new Set<unknown>();
      for (const [, format, , also] of check.mock.calls) {
        expect(tables.has(format)).toBe(true);
        used.add(format);
        // Beside its table, an object is only ever allowed the one key that names its shape.
        expect((also ?? []).length).toBeLessThanOrEqual(1);
        for (const key of also ?? []) expect(shapeWords.has(key.toLowerCase()), key).toBe(true);
      }
      // Every table is one the reader has checked something against.
      const unused = Object.entries(OBJECTS).filter(([, table]) => !used.has(table)).map(([name]) => name);
      // A part is checked against the table of its shape, which holds the keys of every part and its own.
      expect(unused).toEqual(["part"]);
      expect(Object.values(PART_FORMATS).filter((table) => !used.has(table))).toEqual([]);
    } finally {
      check.mockRestore();
    }
  });

  it("the reader reads no key that is not in the format's tables", () => {
    const vocabulary = new Set<string>([...PART_SHAPES, ...SOLID_SHAPES]);
    for (const format of [...Object.values(OBJECTS), ...Object.values(PART_FORMATS)]) {
      for (const key of [...format.keys, ...Object.keys(format.aliases), ...Object.keys(format.renamed), ...format.otherForms]) vocabulary.add(key);
    }
    // Every key the reader takes from a spec is written as a subscript of the object it is reading.
    const subscript = /\b(?:raw|bag|entry|value|mark|panel|point|group)\["([A-Za-z]+)"\]/g;
    let reads = 0;
    for (const file of ["src/spec.ts", "src/figure/validate.ts", "src/solid/validate.ts", "src/motion/steps.ts"]) {
      const source = readFileSync(new URL(file, PACKAGE), "utf8");
      for (const match of source.matchAll(subscript)) {
        reads += 1;
        // A point may be given as { x, y } in a chart: the two keys of that other form of a pair.
        if (file === "src/spec.ts" && (match[1] === "x" || match[1] === "y")) continue;
        expect(vocabulary.has(match[1]!), `${file} reads "${match[1]}"`).toBe(true);
      }
      expect(source, file).not.toContain("unknown key");
    }
    expect(reads).toBeGreaterThan(150);
  });

  it("agree on every example as it is written: valid, no unknown key, nothing renamed", () => {
    for (const { name, text } of EXAMPLES) {
      const value = parsedOf(text);
      expect(checkSpec(value), name).toEqual([]);
      const result = draw(value);
      expect(result.warnings.filter((warning) => /unknown key|is read as|is not one of/.test(warning)), name).toEqual([]);
    }
  });

  it("agree on every spec there is: what is valid as written is what normalise leaves as it is", () => {
    const inputs: { name: string; input: unknown }[] = [...EXAMPLES, ...LIVE].map(({ name, text }) => ({ name, input: text }));
    for (const one of WRITTEN) inputs.push({ name: one.id, input: one.text ?? one.spec });
    let drawn = 0;
    for (const { name, input } of inputs) {
      const read = typeof input === "string" ? readJson(input) : { ok: true as const, value: input, repairs: [] };
      const normalised = normalise(input);
      const result = renderFigure(input, { id: "t", maxWidth: 680 });
      expect(normalised.ok, name).toBe(result.ok);
      if (!normalised.ok || !result.ok || !read.ok) continue;
      drawn += 1;
      const mended = read.repairs.length > 0;
      const validAsWritten = !mended && checkSpec(read.value).length === 0;
      const unchanged = !mended && JSON.stringify(sorted(normalised.spec)) === JSON.stringify(sorted({ version: 1, ...(read.value as Bag) }));
      expect(unchanged, `${name}: valid as written is ${validAsWritten}`).toBe(validAsWritten);
      // What the schema calls valid the reader has no key or name to complain of; what it does not, the reader
      // either says something about or reads as another spelling, which normalise then writes the format's way.
      const complaints = result.warnings.filter((warning) => /unknown key|is read as/.test(warning) || NOT_IN_LIST.test(warning));
      if (validAsWritten) expect(complaints, name).toEqual([]);
      else expect(result.warnings.length > 0 || !unchanged, name).toBe(true);
    }
    expect(drawn).toBeGreaterThan(110);
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe("normalise", () => {
  const inputs: { name: string; input: unknown }[] = [...EXAMPLES, ...LIVE].map(({ name, text }) => ({ name, input: text }));
  for (const one of WRITTEN) inputs.push({ name: one.id, input: one.text ?? one.spec });

  it("gives every spec a model wrote in a form that is valid against the schema", () => {
    expect(LIVE).toHaveLength(45);
    for (const { name, text } of LIVE) {
      const normalised = normalise(text);
      expect(normalised.ok, name).toBe(true);
      if (normalised.ok) expect(checkSpec(normalised.spec), name).toEqual([]);
    }
  });

  it("gives a valid form of every spec that is drawn, and refuses what the reader refuses with the same errors", () => {
    for (const { name, input } of inputs) {
      const normalised = normalise(input);
      const result = renderFigure(input, { maxWidth: 680 });
      if (!result.ok) {
        expect(normalised, name).toEqual({ ok: false, errors: result.errors, warnings: result.warnings });
        continue;
      }
      expect(normalised.ok, name).toBe(true);
      if (!normalised.ok) continue;
      expect(checkSpec(normalised.spec), name).toEqual([]);
      expect(normalised.warnings, name).toEqual(parseSpec(input).warnings);
    }
  });

  it("gives a form that is drawn exactly as the spec given was", () => {
    for (const { name, input } of inputs) {
      const normalised = normalise(input);
      if (!normalised.ok) continue;
      for (const options of [{ id: "t", maxWidth: 680 }, { id: "t", maxWidth: 400, theme: "dark" as const }, { id: "t", stepsAsPanels: true }, { id: "t", step: 1 }]) {
        const given = renderFigure(input, options);
        const written = renderFigure(normalised.spec, options);
        expect(written.ok && given.ok && written.svg === given.svg, `${name} ${JSON.stringify(options)}`).toBe(true);
      }
    }
  });

  it("gives a form the reader has no key to complain of, and that it leaves as it is", () => {
    for (const { name, input } of inputs) {
      const normalised = normalise(input);
      if (!normalised.ok) continue;
      const again = normalise(normalised.spec);
      expect(again.ok && again.spec, name).toEqual(normalised.spec);
      if (again.ok) expect(again.warnings.filter((warning) => /unknown key|is read as|repaired/.test(warning)), name).toEqual([]);
    }
  });

  it("writes other spellings the format's way", () => {
    const flow = normalise({ type: "flowchart", nodes: [{ id: "a", name: "Begin", type: "terminal", detail: "once", tone: "Violet" }, "b"], links: [{ source: "a", target: "b", text: "go", style: "dashed" }], direction: "LR" });
    expect(flow.ok && flow.spec).toEqual({
      version: 1,
      type: "flow",
      nodes: [{ id: "a", label: "Begin", kind: "end", note: "once", color: "purple" }, { id: "b" }],
      edges: [{ from: "a", to: "b", label: "go", kind: "async" }],
      direction: "right",
    });
    const solid = normalise({ type: "3d", solids: [{ id: "c", Cube: 2, material: "Stone" }, { ball: [1], on: "c" }], lines: [{ from: "c.base", to: "c.apex" }], vectors: [{ from: "c.center", dir: "-up", colour: "gray" }], view: "Isometric", views: true });
    expect(solid.ok && solid.spec).toEqual({
      version: 1,
      type: "solid",
      solids: [{ id: "c", box: 2, material: "rock" }, { sphere: 1, on: "c" }],
      lines: [{ from: "c.bottom", to: "c.top" }],
      vectors: [{ from: "c.000", dir: "down", color: "grey" }],
      view: "iso",
      views: "three",
    });
    const chart = normalise({ type: "chart", chart: "bar", categories: ["a", "b"], series: [{ name: "s", data: [1, "2", "x"] }], stacked: "yes" });
    expect(chart.ok && chart.spec).toEqual({ version: 1, type: "bar", x: ["a", "b"], series: [{ label: "s", values: [1, 2, null] }], stacked: false });
  });

  it("drops what the reader ignores and leaves out what it leaves out", () => {
    const figure = normalise({ type: "figure", background: "black", parts: [{ rect: [10, 10, 80, 60], fill: "red", material: "unobtainium", turn: 30 }, { ellipse: [50, 50] }, { star: [1, 2, 3] }, { rect: [0, 0, 5, 5], blob: [[0, 0], [1, 1], [2, 0]] }] });
    expect(figure.ok && figure.spec).toEqual({ version: 1, type: "figure", parts: [{ rect: [10, 10, 80, 60] }] });
    expect(figure.warnings.length).toBeGreaterThan(3);
  });

  it("leaves text as it was written, and cuts only what is too long for its place", () => {
    const spaced = normalise({ type: "flow", title: "  Two  spaces  ", nodes: [{ id: "a", label: "x".repeat(200) }] });
    expect(spaced.ok && spaced.spec["title"]).toBe("  Two  spaces  ");
    const nodes = spaced.ok ? (spaced.spec["nodes"] as { label: string }[]) : [];
    expect([...nodes[0]!.label]).toHaveLength(80);
  });

  it("does bounded work on the largest spec the limits allow", () => {
    const parts = Array.from({ length: 80 }, (_, k) => ({ blob: Array.from({ length: 64 }, (__, p) => [p, k]), material: "rock", zz: [[[[[[k]]]]]] }));
    const started = performance.now();
    const normalised = normalise({ type: "figure", parts });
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
      old: { type: "figure", parts: [{ id: "c", ellipse: [50, 50, 30, 15], rot: 25 }, { ellipse: [0, 0, 2, 1], rot: 10, repeat: { inside: "c", count: 4 } }] },
      now: { type: "figure", parts: [{ id: "c", ellipse: [50, 50, 30, 15], turn: 25 }, { ellipse: [0, 0, 2, 1], turn: 10, repeat: { in: "c", count: 4 } }] },
      said: ['parts[0]: "rot" is read as "turn": write "turn"', 'parts[1].repeat: "inside" is read as "in": write "in"'],
    },
  ];

  it("are read as the format's own, each said once however often it is written", () => {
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
      expect(normalised.ok && normalised.spec).toEqual({ version: 1, ...now });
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
        { type: "figure", labels: word, parts: [{ id: "p", rect: [10, 10, 30, 30], material: word, shade: word, texture: word }], flows: [{ path: [[0, 0], [40, 40]], color: word }], steps: [{ set: { p: word } }] },
        { type: "solid", view: word, solids: [{ id: "s", sphere: 1, material: word, cut: word, axis: word }], vectors: [{ from: "s", dir: word, color: word }], dims: [{ of: "s", measure: word }], lines: [{ from: `s.${word}`, to: "s.top" }], steps: [{ view: word }] },
      ];
      for (const spec of specs) {
        const result = renderFigure(spec);
        expect(result.ok, `${String(spec["type"])} ${word}`).toBe(true);
        if (!result.ok) continue;
        expect(result.svg).not.toMatch(/undefined|NaN|\[object|function/);
        expect(result.warnings.length, `${String(spec["type"])} ${word}`).toBeGreaterThan(0);
        const normalised = normalise(spec);
        expect(normalised.ok && checkSpec(normalised.spec), `${String(spec["type"])} ${word}`).toEqual([]);
        expect(JSON.stringify(normalised)).not.toContain("function");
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
        withKey({ type: "figure", parts: [withKey({ rect: [10, 10, 30, 30], repeat: withKey({ along: [[0, 0], [9, 9]], count: 2 }) })] }),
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
    const normalised = normalise({ type: "figure", parts: [{ id: "a", rect: [1, 1, 10, 10] }], steps: [step] });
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
    const drawn = draw({ type: "figure", parts: [{ ellipse: [50, 50, 20, 4], turn: 90, material: "red" }] });
    const still = draw({ type: "figure", parts: [{ ellipse: [50, 50, 4, 20], material: "red" }] });
    expect(drawn.width).toBe(still.width);
    expect(drawn.height).toBe(still.height);
    const stepped = renderFigure({ type: "figure", parts: [{ id: "bar", rect: [50, 48, 30, 4], material: "red" }], steps: [{ turn: { bar: 90 } }] }, { step: 1 });
    expect(stepped.ok && stepped.svg).toMatch(/rotate\(-90\)/);
  });
});

describe("the format in writing", () => {
  it("has its tables in SPEC.md as the format's own tables have them", () => {
    const spec = readFileSync(new URL("SPEC.md", PACKAGE), "utf8");
    expect(withTables(spec), "run `node scripts/spec.ts`").toBe(spec);
    for (const type of ALL_TYPES) expect(spec, type).toContain(`\`${type}\``);
  });

  it("has the compatibility rule and what is frozen in the README and in SPEC.md", () => {
    for (const file of ["README.md", "SPEC.md"]) {
      const text = readFileSync(new URL(file, PACKAGE), "utf8").replace(/\s+/g, " ");
      expect(text, file).toContain("Within version 1 the format only grows");
      expect(text, file).toContain("A spec that is valid stays valid and keeps its meaning");
      expect(text, file).toMatch(/is version 2/);
      for (const frozen of ['"from>to"', '"id.top"', '"id.+-+"', "anticlockwise", "y to the right, z up", "0–100"]) {
        if (file === "README.md") expect(text, `${file}: ${frozen}`).toContain(frozen);
      }
    }
  });

  it("counts the suite's cases in CONFORMANCE.md as the suite has them", () => {
    const text = readFileSync(new URL("CONFORMANCE.md", PACKAGE), "utf8");
    const suite = readSuite();
    for (const prefix of ["example/", "motion/", "live/", "live3d/", "case/"]) {
      const count = suite.cases.filter((one) => one.id.startsWith(prefix)).length;
      expect(text, prefix).toContain(`| \`${prefix}…\` | ${count} |`);
    }
    const shown = suite.cases.find((one) => one.id === "case/part-left-out")!.expect;
    expect(text).toContain(`"size": [${shown.size!.join(", ")}]`);
    expect(text).toContain(`"elements": ${shown.elements}`);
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

  it("records the two replies that were not valid JSON as mended, and every spec a model wrote as drawn with nothing to fix", () => {
    const suite = readSuite();
    const live = suite.cases.filter((one) => one.id.startsWith("live"));
    for (const one of live) {
      expect(one.expect.outcome, one.id).toBe("drawn");
      expect(one.expect.mustFix, one.id).toEqual([]);
    }
    expect(live.filter((one) => one.expect.repairs > 0).map((one) => one.id)).toEqual(["live/11-water-molecule-first", "live/4-plant-cell-first"]);
  });

  it("has a case for each way a spec is turned down", () => {
    const suite = readSuite();
    const refused = suite.cases.filter((one) => one.expect.outcome === "refused");
    expect(refused.length).toBeGreaterThan(15);
    const about = new Set(refused.flatMap((one) => one.expect.errors ?? []));
    for (const where of ["version", "spec", "type", "parts", "participants"]) expect(about.has(where), where).toBe(true);
  });
});
