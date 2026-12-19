import { LIMITS } from "./limits.ts";

/**
 * What the engine has to say about one spec, in one format for every kind of figure: `where: what`. `where` is the
 * place in the spec (`nodes[2].kind`, `parts[0].material`) or the thing in the picture (`label "Crust"`).
 *
 * - An error refuses the spec: it is not JSON, has no known type, is over a limit, or leaves nothing to draw.
 * - A warning is something in the spec that was ignored, left out or replaced; the figure is drawn all the same.
 * - A note is about the picture as it came out: what a second look would catch and a revised spec could fix.
 *
 * Each list is capped, so a spec that is wrong a thousand times says so a few dozen times.
 */
export class Report {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  readonly notes: string[] = [];

  error(where: string, message: string): void {
    if (this.errors.length < LIMITS.errors) this.errors.push(`${where}: ${message}`);
  }

  warn(where: string, message: string): void {
    if (this.warnings.length < LIMITS.warnings) this.warnings.push(`${where}: ${message}`);
  }

  note(where: string, message: string): void {
    if (this.notes.length < LIMITS.notes) this.notes.push(`${where}: ${message}`);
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

  /**
   * Warns about the keys of `bag` that are in neither list. `keys` are the ones a spec is told to write and are
   * named in the warning; `alsoRead` are other spellings the reader accepts without comment.
   */
  unknownKeys(bag: Record<string, unknown>, keys: readonly string[], alsoRead: readonly string[], where: string): void {
    let unknown = "";
    for (const key of Object.keys(bag)) {
      if (keys.includes(key) || alsoRead.includes(key)) continue;
      if (unknown !== "") unknown += ", ";
      unknown += `"${quoted(key)}"`;
    }
    if (unknown !== "") this.warn(where, `unknown key ${unknown} ignored (known: ${keys.join(", ")})`);
  }
}

/** A piece of the spec's own text as it is shown inside a message: short, on one line, without quotes of its own. */
export function quoted(text: string): string {
  const plain = text.replace(/[\u0000-\u001f\u007f"]/g, " ").trim();
  const chars = [...plain];
  if (chars.length <= 30) return plain;
  return chars.slice(0, 29).join("") + "…";
}
