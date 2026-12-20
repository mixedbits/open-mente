import type { ObjectFormat } from "./format.ts";
import { LIMITS } from "./limits.ts";
import { Ids } from "./reading.ts";
import { wellFormed } from "./text.ts";

/**
 * What the engine has to say about one spec, in one format for every kind of figure: `where: what`. `where` is the
 * place in the spec (`nodes[2].kind`, `parts[0].material`) or the thing in the picture (`label "Crust"`).
 *
 * - An error refuses the spec: it is not JSON, has no known type, is over a limit, or leaves nothing to draw.
 * - A warning is something in the spec that was ignored, left out or replaced; the figure is drawn all the same.
 * - A note is about the picture as it came out: what a second look would catch and a revised spec could fix.
 *
 * Notes and warnings come in two classes. `mustFix` holds what makes the picture wrong to show as it is: something
 * the spec asked for is not there, is cut or is hidden, or the text is too small to read. `advice` holds the rest:
 * what could be better in a picture that can be shown. Only the first is worth another round with the writer.
 *
 * Each list is capped, so a spec that is wrong a thousand times says so a few dozen times.
 */
export class Report {
  /**
   * Whether the reader writes the spec down in the format's own form as it reads it (`spec`). Off for a figure
   * that is only drawn, which then costs nothing for it.
   */
  writes = false;
  /** The spec in the format's own form, when `writes` is on and the spec was read. */
  spec: Record<string, unknown> | undefined;
  private everyId: Ids | undefined;

  /** The ids of the spec being read. */
  get ids(): Ids {
    this.everyId ??= new Ids();
    return this.everyId;
  }

  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  readonly mustFix: string[] = [];
  readonly advice: string[] = [];

  error(where: string, message: string): void {
    if (this.errors.length < LIMITS.errors) this.errors.push(`${placed(where)}: ${message}`);
  }

  warn(where: string, message: string): void {
    if (this.warnings.length < LIMITS.warnings) this.warnings.push(`${placed(where)}: ${message}`);
  }

  /** A warning for something the spec asked for that is not in the picture: it also needs fixing. */
  leftOut(where: string, message: string): void {
    this.warn(where, message);
    this.must(where, message);
  }

  /** A note that the picture should not be shown as it is. */
  must(where: string, message: string): void {
    // What has to be fixed is never crowded out by advice: the last piece of advice gives way to it.
    if (this.noteCount >= LIMITS.notes && this.advice.length > 0) this.advice.pop();
    if (this.noteCount < LIMITS.notes) this.mustFix.push(`${placed(where)}: ${message}`);
  }

  /** A note of advice: the picture can be shown, and could be better. */
  note(where: string, message: string): void {
    if (this.noteCount < LIMITS.notes) this.advice.push(`${placed(where)}: ${message}`);
  }

  private get noteCount(): number {
    return this.mustFix.length + this.advice.length;
  }

  /** Every warning and note once, warnings first: all a revised spec could fix. */
  get notes(): string[] {
    return [...new Set([...this.warnings, ...this.mustFix, ...this.advice])];
  }

  get failed(): boolean {
    return this.errors.length > 0;
  }

  /** Refuses a list longer than its limit. */
  tooMany(where: string, count: number, limit: number): boolean {
    if (count <= limit) return false;
    this.error(where, `has ${count} entries; the limit is ${limit}`);
    return true;
  }

  /** The spellings from before the format was fixed that this spec has been told about already. */
  private told: Set<string> | undefined;

  /**
   * Checks the keys of `bag` against the format of the object it is. A key of the format, or one of `also` (the
   * keys that go with this one object, such as its shape's), passes. Another spelling of a key is read without
   * comment. A spelling from before the format was fixed is read too, and said once for the whole spec. Anything
   * else is ignored with a warning that names the keys there are.
   */
  checkKeys(bag: Record<string, unknown>, format: ObjectFormat, where: string, also: readonly string[] = []): void {
    let unknown = "";
    for (const key of Object.keys(bag)) {
      if (format.keys.includes(key) || also.includes(key)) continue;
      if (format.aliases[key] !== undefined || format.otherForms.includes(key) || format.style.includes(key)) continue;
      const now = format.renamed[key];
      if (now !== undefined) {
        this.renamed(where, key, now);
        continue;
      }
      this.unknownKeyCount += 1;
      if (unknown !== "") unknown += ", ";
      unknown += `"${quoted(key)}"`;
    }
    if (unknown === "") return;
    const known = also.length === 0 ? format.keys : [...format.keys, ...also];
    this.warn(where, `unknown key ${unknown} ignored (known: ${known.join(", ")})`);
  }

  /** How many keys this spec had that the format does not: what a spec in its canonical form has none of. */
  unknownKeyCount = 0;

  /** Says, once for each spelling, that `old` is read as the key the format has for it. */
  renamed(where: string, old: string, now: string): void {
    const pair = `${old}>${now}`;
    this.told ??= new Set();
    if (this.told.has(pair)) return;
    this.told.add(pair);
    this.warn(where, `"${old}" is read as "${now}": write "${now}"`);
  }
}

/** The most of a spec's own text a message quotes: a key, an id, a name. */
const QUOTED = 40;

/** Where a message is about, kept to one line of sound text: it may hold an id or a key of the spec's. */
function placed(where: string): string {
  if (where.length <= 120 && /^[\x20-\x7e]*$/.test(where)) return where;
  return wellFormed(where.slice(0, 120)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
}

/** A piece of the spec's own text as it is shown inside a message: short, on one line, without quotes of its own. */
export function quoted(text: string): string {
  // Cut first, so a very long text costs no more than a long one.
  const plain = wellFormed(text.slice(0, 4 * QUOTED)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029"]/g, " ").trim();
  const chars = [...plain];
  if (chars.length <= QUOTED) return plain;
  return chars.slice(0, QUOTED - 1).join("") + "…";
}

/** Any value of a spec as a message shows it: text and numbers cut short, anything else by a word for it. */
export function shown(value: unknown): string {
  if (typeof value === "string") return quoted(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  return `a${typeof value === "object" ? "n" : ""} ${typeof value}`;
}
