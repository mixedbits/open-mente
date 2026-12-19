import { ID_LENGTH, ID_PATTERN, type ObjectFormat } from "./format.ts";
import { LIMITS } from "./limits.ts";
import { type Bag, textOf, wordOf } from "./read.ts";
import { quoted, type Report } from "./report.ts";

/**
 * One object of a spec as the reader goes through it. Every key the reader takes from a spec is asked for here, by
 * the format's own name for it: the value comes back from whichever spelling the spec used, and a key that is not
 * in the format's table for the object cannot be asked for at all. That is what keeps the reader to the format.
 *
 * As the reader accepts a value it writes it down under the format's key (`put`). What is written down is the spec
 * in the format's own form: exactly what was read, with nothing the reader ignored and nothing it left out. So the
 * strict form of a spec is made by the one reader that draws it, and the two cannot disagree.
 */
export class Entry {
  readonly bag: Bag;
  readonly where: string;
  /** The object in the format's own form, when the reader was asked to write one. */
  readonly canon: Bag | undefined;
  private readonly format: ObjectFormat;
  private readonly out: Report;

  constructor(bag: Bag, format: ObjectFormat, where: string, out: Report, also: readonly string[] = []) {
    this.bag = bag;
    this.format = format;
    this.where = where;
    this.out = out;
    this.canon = out.writes ? {} : undefined;
    out.checkKeys(bag, format, where, also);
  }

  private spellings(key: string): readonly string[] {
    const spellings = this.format.spellings[key];
    if (spellings === undefined) throw new Error(`the reader asked for "${key}", which is not a key of the format here (${this.where})`);
    return spellings;
  }

  /** The value under `key`, or under the first other spelling of it that has one. */
  raw(key: string): unknown {
    for (const spelling of this.spellings(key)) {
      const value = this.bag[spelling];
      if (value !== undefined && value !== null) return value;
    }
    return undefined;
  }

  /** The value under a key of another form of the object: a chart's numbers under `data`, a group's `nodes`. */
  other(key: string): unknown {
    if (!this.format.otherForms.includes(key)) throw new Error(`the reader asked for "${key}", which is not another form of the format here (${this.where})`);
    return this.bag[key] ?? undefined;
  }

  /** The text under `key`, or under the first other spelling of it that has any; written down when there is some. */
  text(key: string, max: number): string {
    for (const spelling of this.spellings(key)) {
      const text = textOf(this.bag[spelling], max);
      if (text === "") continue;
      this.put(key, text);
      return text;
    }
    return "";
  }

  /** The word under `key`, reduced to its letters and digits. */
  word(key: string): string {
    return wordOf(this.raw(key));
  }

  /** Writes down what was read for `key`, in the format's own form. */
  put(key: string, value: unknown): void {
    if (this.canon === undefined || value === undefined) return;
    this.spellings(key);
    this.canon[key] = value;
  }

  /** Writes down a value under a key that goes with this one object: its shape. */
  putShape(key: string, value: unknown): void {
    if (this.canon !== undefined) this.canon[key] = value;
  }
}

const ID = new RegExp(ID_PATTERN);

/** The most of a spec that is looked through for its ids: more values than any spec within the limits has. */
const MOST_VALUES = 50_000;

/** Every id of a spec that is already one of the format's: the text under each `id` key. */
function idsIn(spec: unknown): Set<string> {
  const found = new Set<string>();
  const waiting: unknown[] = [spec];
  for (let seen = 0; waiting.length > 0 && seen < MOST_VALUES; seen++) {
    const value = waiting.pop();
    if (Array.isArray(value)) {
      for (const entry of value) waiting.push(entry);
      continue;
    }
    if (typeof value !== "object" || value === null) continue;
    for (const [key, entry] of Object.entries(value)) {
      if (key === "id" && typeof entry === "string" && ID.test(entry)) found.add(entry);
      else if (typeof entry === "object") waiting.push(entry);
    }
  }
  return found;
}

/**
 * The ids of one spec. An id is letters, digits, `_` and `-`, so that it can never be taken for a reference with a
 * dot or an arrow in it. A spec whose ids are anything else is still read by them as they are; where the spec is
 * written down in the format's own form, each such id is given a name that is one, the same wherever it is used,
 * and the spec is told once.
 */
export class Ids {
  private readonly names = new Map<string, string>();
  private readonly taken = new Set<string>();
  private readonly respelt: string[] = [];
  /** The spec being read, looked through for the ids it has the first time one of them has to be respelt. */
  source: unknown;
  private reserved: Set<string> | undefined;

  /** Whether `raw` is an id something in the spec has. */
  has(raw: string): boolean {
    return this.names.has(raw);
  }

  /** The id something has, as the format writes it. */
  declare(raw: string): string {
    const known = this.names.get(raw);
    if (known !== undefined) return known;
    const name = this.free(raw);
    this.names.set(raw, name);
    this.taken.add(name);
    if (name !== raw) this.respelt.push(raw);
    return name;
  }

  /** A reference to an id, as the format writes it: the name its id was given, or one that names nothing. */
  ref(raw: string): string {
    return this.names.get(raw) ?? this.free(raw);
  }

  /** `raw` as an id no other id has: what is not a letter, a digit, `_` or `-` becomes `_`. */
  private free(raw: string): string {
    let base = raw;
    if (!ID.test(raw)) base = raw.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, ID_LENGTH - 4) || "id";
    // A name given to an id that had to be respelt is never one another id of the spec already is.
    const mine = ID.test(raw);
    if (!mine) this.reserved ??= idsIn(this.source);
    let name = base;
    for (let k = 2; this.taken.has(name) || (!mine && this.reserved?.has(name) === true); k++) name = `${base}_${k}`;
    return name;
  }

  /** Says, once, which ids are not ids of the format. */
  report(out: Report): void {
    const first = this.respelt[0];
    if (first === undefined) return;
    const more = this.respelt.length > 1 ? ` and ${this.respelt.length - 1} more` : "";
    out.warn("ids", `"${quoted(first)}"${more}: an id is letters, digits, _ and - (at most ${ID_LENGTH}); read as written, and "${this.names.get(first)}" in the format's own form`);
  }
}

export const NO_ALIASES: Readonly<Record<string, string>> = Object.freeze(Object.create(null) as Record<string, string>);

/**
 * A name from a closed list, read from `key` of an object and written down: the word itself, or another word read
 * as one of the list. A word that is neither is said, with the names there are and what is done instead, and
 * nothing is written down.
 */
export function readName<T extends string>(entry: Entry, key: string, names: readonly T[], aliases: Readonly<Record<string, string>>, instead: string, out: Report): T | undefined {
  const value = entry.raw(key);
  if (value === undefined || value === "") return undefined;
  const name = nameIn(value, names, aliases);
  if (name !== undefined) {
    entry.put(key, name);
    return name;
  }
  const given = typeof value === "string" ? `"${quoted(value)}"` : "it";
  out.warn(`${entry.where}.${key}`, `${given} is not one of: ${names.join(", ")}; ${instead}`);
  return undefined;
}

/** The name of `names` a value is: the word itself, or another word read as one. */
export function nameIn<T extends string>(value: unknown, names: readonly T[], aliases: Readonly<Record<string, string>>): T | undefined {
  const word = wordOf(value);
  return names.find((name) => name === word) ?? names.find((name) => name === aliases[word]);
}

/** A number brought back inside its bounds, with a word about it when it was outside. */
export function clamped(value: number, bounds: readonly [number, number], where: string, out: Report): number {
  const [least, most] = bounds;
  if (value >= least && value <= most) return value;
  const kept = Math.max(least, Math.min(most, value));
  out.warn(where, `${value} is outside ${least} to ${most}; ${kept} used`);
  return kept;
}

/** The title, subtitle and caption every kind of figure may carry, written down as they are read. */
export function titlesOf(top: Entry): { title: string; subtitle: string; caption: string } {
  return {
    title: top.text("title", LIMITS.title),
    subtitle: top.text("subtitle", LIMITS.title),
    caption: top.text("caption", LIMITS.caption),
  };
}

