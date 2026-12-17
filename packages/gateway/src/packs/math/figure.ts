import { figureDisagreements, parseGeometry, type Figure } from "../../draw/geometry.ts";
import { geometryBlocks } from "../../draw/geometry-blocks.ts";
import type { MathItem } from "./items.ts";

/**
 * A problem's figure (GM2): a geometry block in its prompt gives what the problem gives, never its answer. A figure
 * that can't be read drops the problem (its words are likely to point at a figure that wouldn't be there), and so
 * does one with the answer among its labels, as a problem whose proof fails is dropped. So does one not drawn as it is
 * labelled (GM3): a side labelled 8 cm drawn as long as one labelled 4 cm.
 */

/** A figure's text: its title and free text, and the labels of its marks and solids' dimensions. */
interface FigureTexts {
  /** The title and `text` labels: what the figure says outright. */
  said: string[];
  /** The labels of sides, heights, angles, radii, arcs and sectors, and the solids' dimensions. */
  marks: string[];
}

/** A title's number for the figure itself ("Figure 1", "Fig. 2"): not a value the figure gives. */
const FIGURE_NUMBER = /^(?:figure|fig\.?|diagram)\s*\d+\b/i;

function figureTexts(fig: Figure): FigureTexts {
  const said = [fig.title.replace(FIGURE_NUMBER, "")];
  const marks: string[] = [];
  for (const item of fig.items) {
    if (item.kind === "text") said.push(item.label);
    else if ("label" in item) marks.push(item.label);
  }
  for (const solid of fig.solids) {
    for (const value of Object.values(solid)) {
      if (typeof value === "object" && value !== null && "label" in value) marks.push(value.label);
    }
  }
  return { said: said.filter(Boolean), marks: marks.filter(Boolean) };
}

/** A mark that names the unknown: a question mark, or a lone letter that isn't one of the figure's points ("x", "θ"). */
function namesUnknown(label: string, fig: Figure): boolean {
  const text = label.trim();
  if (text.includes("?")) return true;
  return /^\p{L}$/u.test(text) && !fig.points.has(text);
}

/**
 * The labels the answer is looked for in. When the figure marks the unknown, a given value equal to the answer is
 * the problem's own (the other base angle of an isosceles triangle, an equal side, a radius): only what the figure
 * says outright is looked at. Otherwise every label is.
 */
function labelsToCheck(fig: Figure): string[] {
  const { said, marks } = figureTexts(fig);
  const unknownMarked = [...said, ...marks].some((label) => namesUnknown(label, fig));
  if (unknownMarked) return said;
  return [...said, ...marks];
}

/** Text compared as math is written: case, multiplication signs, LaTeX's markers, and names for π, √ and ° set aside. */
function normal(text: string): string {
  return text
    .toLowerCase()
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2")
    .replace(/\^\{?\\circ\}?/g, "°")
    .replace(/\\pi\b|\bpi\b/g, "π")
    .replace(/\\sqrt\b|\bsqrt\b/g, "√")
    .replace(/√\((\w+)\)/g, "√$1")
    .replace(/\*\*/g, "^")
    .replace(/−/g, "-")
    .replace(/\\cdot|\\times/g, "")
    .replace(/[$\\{}*×·]/g, "");
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/** The forms the item's answer is written in: the answer, or the correct option and its value. */
function answerForms(item: MathItem): string[] {
  if (item.type === "code") return [];
  if (item.type === "choice") return [item.options[item.correct] ?? "", item.values?.[item.correct] ?? ""];
  return [item.answer];
}

const VULGAR: Record<string, number> = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅕": 1 / 5, "⅖": 2 / 5, "⅗": 3 / 5, "⅘": 4 / 5, "⅙": 1 / 6, "⅚": 5 / 6, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8 };

/**
 * A number token's value: "9", "-2.5", ".5", "2,5", "15/2", "¾", "1½". Null for anything else, as for a token with
 * √, π or ^ in it ("4√2", "π/3"): a different number than its digits.
 */
function numberValue(token: string): number | null {
  const sign = token.startsWith("-") ? -1 : 1;
  const t = sign < 0 ? token.slice(1) : token;
  if (/^\d*[.,]?\d+$/.test(t)) return sign * Number(t.replace(",", "."));
  const fraction = /^(\d+)\/(\d+)$/.exec(t);
  if (fraction) {
    const below = Number(fraction[2]);
    return below === 0 ? null : (sign * Number(fraction[1])) / below;
  }
  const vulgar = /^(\d*)(.)$/u.exec(t);
  if (vulgar && vulgar[2]! in VULGAR) return sign * (Number(vulgar[1] || "0") + VULGAR[vulgar[2]!]!);
  return null;
}

/**
 * The numbers a label shows, each read whole: a token runs over digits, a decimal point or comma between digits, a
 * leading "-", "/", "√", "π", "^" and the vulgar fractions, so "4√2" is no 2 and "-2" no 2.
 */
const NUMBER_TOKEN = /-?(?:[\d¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞√π^/]|[.,](?=\d))+/gu;

function numbersIn(label: string): number[] {
  const values: number[] = [];
  for (const m of label.matchAll(NUMBER_TOKEN)) {
    const value = numberValue(m[0]);
    if (value !== null) values.push(value);
  }
  return values;
}

function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** What may not stand right before an answer starting with a letter, digit, π or √: it would be part of it. */
const JOINS_BEFORE = /[a-z0-9.,π√^/-]/;
/** What may not follow an answer ending with a digit or π (a unit's letters may: "4π cm²"). */
const JOINS_NUMBER_AFTER = /[0-9.,π√^/]/;
/** What may not follow an answer ending with a Latin letter ("x" in "xy"). */
const JOINS_LETTER_AFTER = /[a-z0-9]/;

/**
 * Whether `answer` stands in `text` on its own, not as part of something longer. The edges are looked at only on a
 * side where the answer itself starts or ends with a letter, digit, π or √: "(4,2)" stands in "m(4,2)".
 */
function standsIn(text: string, answer: string): boolean {
  const first = answer[0] ?? "";
  const last = answer[answer.length - 1] ?? "";
  const checkBefore = /[a-z0-9π√]/.test(first);
  let afterJoins: RegExp | null = null;
  if (/[a-z]/.test(last)) afterJoins = JOINS_LETTER_AFTER;
  else if (/[0-9π]/.test(last)) afterJoins = JOINS_NUMBER_AFTER;
  let at = text.indexOf(answer);
  while (at >= 0) {
    const before = text[at - 1] ?? "";
    const after = text[at + answer.length] ?? "";
    const joinedBefore = checkBefore && before !== "" && JOINS_BEFORE.test(before);
    const joinedAfter = afterJoins !== null && after !== "" && afterJoins.test(after);
    if (!joinedBefore && !joinedAfter) return true;
    at = text.indexOf(answer, at + 1);
  }
  return false;
}

/** Whether a figure's label gives away an answer written this way. */
function labelGives(label: string, answer: string): boolean {
  const form = withoutSpaces(normal(answer));
  // A single Latin letter is how a figure names a side or a point ("a", "x"): not a giveaway. (π is a value.)
  if (!form || /^[a-z]$/.test(form)) return false;
  const shown = normal(label);
  // A number is compared by value, however it is written: "1/2" and "0.5 m", "2.5" and "2,5 cm".
  const value = numberValue(form);
  if (value !== null) return numbersIn(shown).some((n) => sameValue(n, value));
  // Anything else as written. Spaces kept, a unit after the answer stands apart from it; taken out, "x + 1" is "x+1".
  return standsIn(shown, form) || standsIn(withoutSpaces(shown), form);
}

/** Why the figure in an item's prompt drops the item, or null when it has none or it is fine. */
export function figureProblem(item: MathItem): string | null {
  const forms = answerForms(item).filter(Boolean);
  for (const block of geometryBlocks(item.prompt)) {
    const fig = parseGeometry(block);
    if (!fig) return "the figure in the problem can't be drawn";
    for (const label of labelsToCheck(fig)) {
      if (forms.some((form) => labelGives(label, form))) return `the figure gives the answer away ("${label}")`;
    }
    const disagreements = figureDisagreements(fig);
    if (disagreements.length) return `the figure isn't drawn as it is labelled: ${disagreements.join("; ")}`;
  }
  return null;
}
