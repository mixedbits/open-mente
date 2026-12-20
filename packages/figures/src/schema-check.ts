import type { Schema } from "./schema.ts";

/**
 * Checks a value against a JSON Schema, for the part of draft 2020-12 the spec's schema is written in. It is here
 * so the package can check its own schema against its own reader without a dependency; a full validator gives the
 * same answers on this schema. `KEYWORDS` is every keyword it understands: a test fails if the schema uses another.
 */

export const KEYWORDS: readonly string[] = [
  "$schema", "$id", "$defs", "$ref", "title", "description",
  "type", "const", "enum", "oneOf",
  "properties", "additionalProperties", "required", "maxProperties",
  "items", "prefixItems", "minItems", "maxItems",
  "minimum", "maximum", "exclusiveMinimum", "minLength", "maxLength", "pattern",
];

/** The most keys of one object that are looked at, and the longest text a pattern is tried on. */
const MOST_KEYS = 200;
const MOST_TEXT = 10_000;

/** The keys of an object, as far as one past the most it may have: an object of a million keys costs no more. */
function keysOf(value: Record<string, unknown>, most: number): string[] {
  // An object is looked at once for each form it might take: its keys are listed once.
  const known = listed.get(value);
  if (known !== undefined && known.most >= most) return known.keys;
  const keys: string[] = [];
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    keys.push(key);
    if (keys.length > most) break;
  }
  listed.set(value, { keys, most });
  return keys;
}

/** The keys listed so far in the check under way: forgotten when it is done, since a value may change after. */
let listed = new WeakMap<object, { keys: string[]; most: number }>();

/** How deep a value is looked into: deeper than the schema describes anything. */
const MOST_DEPTH = 40;

/** The most problems reported for one value: a spec that is wrong everywhere says so a few times. */
const MOST = 12;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeIs(value: unknown, type: string): boolean {
  if (type === "object") return isObject(value);
  if (type === "array") return Array.isArray(value);
  if (type === "null") return value === null;
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === type;
}

export function hasType(value: unknown, type: unknown): boolean {
  if (typeof type === "string") return typeIs(value, type);
  if (Array.isArray(type)) return type.some((one) => typeof one === "string" && typeIs(value, one));
  return true;
}

/** The definition a `$ref` of this schema names; every reference in it is to `#/$defs/<name>`. */
export function resolve(root: Schema, schema: Schema): Schema {
  const target = schema["$ref"];
  if (typeof target !== "string") return schema;
  const defs = root["$defs"] as Record<string, Schema>;
  const found = defs[target.replace("#/$defs/", "")];
  if (found === undefined) throw new Error(`the schema has no definition ${target}`);
  return found;
}

/**
 * Whether `value` is an object that has every key the form `schema` requires, each required key that is one fixed
 * word or one of a list holding one of them. Of the forms a figure, a part or a solid may take, that picks the one
 * its `type` or its shape names.
 */
export function isMeant(value: unknown, schema: Schema): boolean {
  if (schema["type"] !== "object" || !isObject(value)) return false;
  const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
  const properties = (schema["properties"] ?? {}) as Record<string, Schema>;
  for (const key of required) {
    if (!Object.hasOwn(value, key) || value[key] === undefined) return false;
    const property = Object.hasOwn(properties, key) ? properties[key]! : {};
    if ("const" in property && property["const"] !== value[key]) return false;
    const names = property["enum"];
    if (Array.isArray(names) && !names.includes(value[key])) return false;
  }
  return true;
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b;
}

class Checker {
  readonly problems: string[] = [];
  private readonly root: Schema;
  /** How deep the value being checked is, for what is checked inside it. */
  private depth = 0;

  constructor(root: Schema) {
    this.root = root;
  }

  private say(at: string, problem: string): void {
    if (this.problems.length < MOST) this.problems.push(`${at === "" ? "spec" : at}: ${problem}`);
  }

  /** Whether `value` is what `schema` describes, without reporting why not. */
  private fits(value: unknown, schema: Schema): boolean {
    const trial = new Checker(this.root);
    trial.check(value, schema, "", this.depth);
    return trial.problems.length === 0;
  }

  check(value: unknown, given: Schema, at: string, depth = 0): void {
    // Enough has been said, or the value nests deeper than anything the schema describes: nothing more is looked at.
    if (this.problems.length >= MOST) return;
    if (depth > MOST_DEPTH) return this.say(at, "is nested too deep");
    this.depth = depth;
    const schema = resolve(this.root, given);
    const choices = schema["oneOf"];
    if (Array.isArray(choices)) {
      const fitting = (choices as Schema[]).filter((choice) => this.fits(value, choice));
      if (fitting.length === 1) return;
      if (fitting.length > 1) this.say(at, "fits more than one of the forms it may take");
      else this.sayClosest(value, choices as Schema[], at);
      return;
    }
    if ("const" in schema && !sameValue(value, schema["const"])) return this.say(at, `must be ${JSON.stringify(schema["const"])}`);
    const names = schema["enum"];
    if (Array.isArray(names) && !names.some((name) => sameValue(value, name))) return this.say(at, `must be one of: ${names.join(", ")}`);
    if (schema["type"] !== undefined && !hasType(value, schema["type"])) return this.say(at, `must be ${describeType(schema["type"])}`);
    if (typeof value === "number") this.checkNumber(value, schema, at);
    if (typeof value === "string") this.checkText(value, schema, at);
    if (Array.isArray(value)) this.checkList(value, schema, at);
    if (isObject(value)) this.checkObject(value, schema, at);
  }

  /**
   * The problems of the form that was meant: the one whose required keys are there (a figure of this `type`, a part
   * of this shape), or failing that the one with the fewest problems.
   */
  private sayClosest(value: unknown, choices: Schema[], at: string): void {
    const meant = choices.find((choice) => isMeant(value, resolve(this.root, choice)));
    let best: string[] | undefined;
    for (const choice of meant === undefined ? choices : [meant]) {
      const trial = new Checker(this.root);
      trial.check(value, choice, at, this.depth);
      if (best === undefined || trial.problems.length < best.length) best = trial.problems;
    }
    for (const problem of best ?? []) if (this.problems.length < MOST) this.problems.push(problem);
  }

  private checkNumber(value: number, schema: Schema, at: string): void {
    const { minimum, maximum, exclusiveMinimum } = schema;
    if (typeof minimum === "number" && value < minimum) this.say(at, `must be at least ${minimum}`);
    if (typeof maximum === "number" && value > maximum) this.say(at, `must be at most ${maximum}`);
    if (typeof exclusiveMinimum === "number" && value <= exclusiveMinimum) this.say(at, `must be more than ${exclusiveMinimum}`);
  }

  private checkText(value: string, schema: Schema, at: string): void {
    const { minLength, maxLength, pattern } = schema;
    // Counted in characters only when it could matter: a text several times too long is too long however counted.
    if (typeof maxLength === "number" && value.length > 2 * maxLength) return this.say(at, `must have at most ${maxLength} characters`);
    if (typeof maxLength !== "number" && value.length > MOST_TEXT) return this.say(at, "is too long");
    const length = [...value].length;
    if (typeof minLength === "number" && length < minLength) this.say(at, `must have at least ${minLength} character(s)`);
    if (typeof maxLength === "number" && length > maxLength) this.say(at, `must have at most ${maxLength} characters`);
    if (typeof pattern === "string" && !new RegExp(pattern, "u").test(value)) this.say(at, `must match ${pattern}`);
  }

  private checkList(value: unknown[], schema: Schema, at: string): void {
    const { minItems, maxItems, items } = schema;
    if (typeof minItems === "number" && value.length < minItems) this.say(at, `must have at least ${minItems} entries`);
    if (typeof maxItems === "number" && value.length > maxItems) this.say(at, `must have at most ${maxItems} entries`);
    const places = Array.isArray(schema["prefixItems"]) ? (schema["prefixItems"] as Schema[]) : [];
    // No further than the list may be long: what is past that has been said to be too much already.
    const upTo = typeof maxItems === "number" ? Math.min(value.length, maxItems) : value.length;
    const depth = this.depth + 1;
    for (let k = 0; k < upTo && this.problems.length < MOST; k++) {
      const place = places[k];
      if (place !== undefined) this.check(value[k], place, `${at}[${k}]`, depth);
      else if (items === false) this.say(at, `must have at most ${places.length} entries`);
      else if (isObject(items)) this.check(value[k], items, `${at}[${k}]`, depth);
    }
  }

  private checkObject(value: Record<string, unknown>, schema: Schema, at: string): void {
    const properties = isObject(schema["properties"]) ? (schema["properties"] as Record<string, Schema>) : {};
    const additional = schema["additionalProperties"];
    const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
    for (const key of required) if (!Object.hasOwn(value, key)) this.say(at, `needs "${key}"`);
    const most = schema["maxProperties"];
    const keys = keysOf(value, typeof most === "number" ? most : MOST_KEYS);
    if (typeof most === "number" && keys.length > most) this.say(at, `must have at most ${most} keys`);
    const depth = this.depth + 1;
    for (const key of keys) {
      if (this.problems.length >= MOST) return;
      const where = at === "" ? key.slice(0, 60) : `${at}.${key.slice(0, 60)}`;
      // Only a key the schema lists itself: every object inherits "constructor" and its like, and none is a key.
      const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (property !== undefined) this.check(value[key], property, where, depth);
      else if (additional === false) this.say(where, "is not a key of the format");
      else if (isObject(additional)) this.check(value[key], additional, where, depth);
    }
  }
}

const TYPE_WORDS: Record<string, string> = { array: "a list", object: "an object", integer: "a whole number", number: "a number", string: "text", boolean: "true or false", null: "null" };

function describeType(type: unknown): string {
  const names: unknown[] = Array.isArray(type) ? type : [type];
  return names.map((one) => TYPE_WORDS[String(one)] ?? String(one)).join(" or ");
}

/** What is wrong with `value` as an instance of `schema`: nothing when it is valid. */
export function checkAgainst(schema: Schema, value: unknown): string[] {
  listed = new WeakMap();
  const checker = new Checker(schema);
  checker.check(value, schema, "");
  listed = new WeakMap();
  return checker.problems;
}
