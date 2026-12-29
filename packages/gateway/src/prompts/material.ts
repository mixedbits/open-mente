import { createHash } from "node:crypto";

/**
 * Someone's words put in a prompt as material, as they are, between marks they can't close: the marks' name is made
 * from the words themselves, so the same words have the same marks (and the start of a prompt stays cached).
 */
export function fenced(name: string, words: string): string {
  const mark = `${name}_${createHash("sha256").update(words).digest("hex").slice(0, 16)}`;
  return `<<<${mark}\n${words}\n${mark}>>>`;
}
