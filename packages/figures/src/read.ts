import { LIMITS } from "./limits.ts";
import { cleanText } from "./text.ts";

/**
 * The small readers every kind of spec is read with: each turns one untrusted JSON value into a text, a number or a
 * word of known shape, or into nothing.
 */

export type Bag = Record<string, unknown>;

export function isBag(value: unknown): value is Bag {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return [];
}

/** A text from the spec: numbers are written out, anything else is empty; cleaned and cut to `max` characters. */
export function textOf(value: unknown, max: number): string {
  if (typeof value === "string") return cleanText(value, max);
  // A number written where text goes is that number as text, and is cut to its place like any other.
  if (typeof value === "number" && Number.isFinite(value)) return cleanText(String(value), max);
  return "";
}

/** The first of `keys` that `bag` has a text for. */
export function firstText(bag: Bag, keys: readonly string[], max: number): string {
  for (const key of keys) {
    const text = textOf(bag[key], max);
    if (text !== "") return text;
  }
  return "";
}

export function numberOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** A word reduced to its lower-case letters and digits, so `Load-Balancer` and `load_balancer` read the same. */
export function wordOf(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.toLowerCase().replace(/[^a-z0-9*]/g, "").slice(0, 40);
}

/** The texts every kind of figure may carry: a title and subtitle above it, a caption beneath. */
export function titlesOf(bag: Bag): { title: string; subtitle: string; caption: string } {
  return {
    title: textOf(bag["title"], LIMITS.title),
    subtitle: textOf(bag["subtitle"], LIMITS.title),
    caption: textOf(bag["caption"], LIMITS.caption),
  };
}


/**
 * A table to look a spec's own words up in. It inherits nothing, so a word that every object happens to have
 * ("constructor", "toString") is not in it unless it was put there.
 */
export function table<T>(entries: Record<string, T>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, entries));
}
