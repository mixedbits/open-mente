import { parseGeometry, type Figure } from "../../draw/geometry.ts";
import { geometryBlocks } from "../../draw/geometry-blocks.ts";
import type { MathItem } from "./items.ts";

/**
 * A problem's figure (GM2): a geometry block in its prompt gives what the problem gives, never its answer. A figure
 * that can't be read drops the problem (its words are likely to point at a figure that wouldn't be there), and so
 * does one with the answer among its labels, as a problem whose proof fails is dropped.
 */

/** Every piece of text a figure shows: its title, the labels of its marks, and its solids' dimensions. */
function figureTexts(fig: Figure): string[] {
  const texts = [fig.title];
  for (const item of fig.items) {
    if ("label" in item) texts.push(item.label);
  }
  for (const solid of fig.solids) {
    for (const value of Object.values(solid)) {
      if (typeof value === "object" && value !== null && "label" in value) texts.push(value.label);
    }
  }
  return texts.filter(Boolean);
}

/** Text compared as math is written: case, multiplication signs, a square root's brackets, LaTeX's markers and names for π and √ set aside. */
function normal(text: string): string {
  return text
    .toLowerCase()
    .replace(/\\pi\b|\bpi\b/g, "π")
    .replace(/\\sqrt\b|\bsqrt\b/g, "√")
    .replace(/√\((\w+)\)/g, "√$1")
    .replace(/\*\*/g, "^")
    .replace(/−/g, "-")
    .replace(/[$\\{}*×·]/g, "");
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/** The forms the item's answer is written in: the answer, or the correct option and its value. */
function answerForms(item: MathItem): string[] {
  if (item.type === "code") return [];
  if (item.type === "choice") return [item.options[item.correct] ?? "", item.values?.[item.correct] ?? ""];
  return [item.answer];
}

/** A number a label holds, or the answer is: "9", "9.0", "-2.5". */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

/** Whether `inner` stands in `outer` on its own: not a part of a longer number or word ("9" in "19 cm" isn't). */
function standsIn(outer: string, inner: string): boolean {
  let at = outer.indexOf(inner);
  while (at >= 0) {
    const before = outer[at - 1] ?? "";
    const after = outer[at + inner.length] ?? "";
    if (!/[\p{L}\p{N}.]/u.test(before) && !/[\p{L}\p{N}.]/u.test(after)) return true;
    at = outer.indexOf(inner, at + 1);
  }
  return false;
}

/** Whether a figure's label gives away an answer written this way. */
function labelGives(label: string, answer: string): boolean {
  const form = withoutSpaces(normal(answer));
  // A single letter is how a figure names a side or a point ("a", "x"): not a giveaway.
  if (!form || /^\p{L}$/u.test(form)) return false;
  // Spaces kept, a unit after the answer stands apart from it ("3/4 m"); taken out, "x + 1" is "x+1".
  const shown = normal(label);
  if (standsIn(shown, form) || standsIn(withoutSpaces(shown), form)) return true;
  // A number written another way: "9.0 cm" gives an answer of 9.
  if (!/^-?\d+(?:\.\d+)?$/.test(form)) return false;
  return numbersIn(normal(label)).includes(Number(form));
}

/** Why the figure in an item's prompt drops the item, or null when it has none or it is fine. */
export function figureProblem(item: MathItem): string | null {
  const forms = answerForms(item).filter(Boolean);
  for (const block of geometryBlocks(item.prompt)) {
    const fig = parseGeometry(block);
    if (!fig) return "the figure in the problem can't be drawn";
    for (const label of figureTexts(fig)) {
      if (forms.some((form) => labelGives(label, form))) return `the figure gives the answer away ("${label}")`;
    }
  }
  return null;
}
