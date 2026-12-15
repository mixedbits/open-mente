import { parse, type MathNode } from "mathjs";
import { equationSides, inequalityOf, pairsOf, piecewise, plainRelations, restrictionOf } from "./graphForms.ts";
import { integralOf, statsOf, withDefinitions } from "./graphCalculus.ts";
import { limitOf } from "./graphLimit.ts";
import { variables } from "./graphMath.ts";
import { valuesAndFunctions } from "./graphRead.ts";
import { asMath } from "./graphTex.ts";

/**
 * Sliders in the Graph tab (GC1): a letter that is given no value gets one, so a family of curves can be explored by
 * dragging (y = a*x^2 with a from −10 to 10). The slider's value is given to the reader as a line of its own
 * ("a = 1.5") ahead of what was typed, so it reads exactly as a value typed there would.
 */
export interface Slider {
  value: number;
  min: number;
  max: number;
  step: number;
}

/** Where a new slider starts. */
export const SLIDER: Slider = { value: 1, min: -10, max: 10, step: 0.1 };

/** Letters that are always axes; r and t are axes of a polar curve, and t is the variable of a curve with no x in it. */
const AXES = ["x", "y", "z", "theta", "θ"];

/** The lines typed, as the reader splits them (a line, or parts split by ";", but not TeX's "\;" space). */
function linesOf(input: string): string[] {
  return input
    .split(/\n|(?<!\\);/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** The letters of a formula that are variables, or none when it can't be read. */
function lettersIn(text: string): string[] {
  try {
    return variables(parse(text), {});
  } catch {
    return [];
  }
}

/** The name of a formula that is a single letter (y in y = x^2), or null. */
function nameOf(node: MathNode): string | null {
  if (node.type !== "SymbolNode") return null;
  return (node as unknown as { name: string }).name;
}

/** The letters of a function's line that aren't its axes: they need a value. */
function freeIn(line: string): string[] {
  if (limitOf(line)) return [];
  // An area (GC5): the letters of what is under it, other than its variable, and of its ends.
  const integral = integralOf(line);
  if (integral) {
    const parts = [integral.body, integral.from, integral.to].flatMap((p) => lettersIn(asMath(p)));
    return [...new Set(parts)].filter((l) => l !== integral.variable && !AXES.includes(l));
  }
  // A list for a histogram or a box plot: the letters of its values.
  const stats = statsOf(line);
  if (stats) return [...new Set(stats.values.flatMap((v) => lettersIn(asMath(v))))];
  let nodes: MathNode[];
  let condition: MathNode | null = null;
  let inequality = false;
  try {
    // A restriction at the end, an inequality, piecewise functions (GC3): their letters too.
    const restriction = restrictionOf(plainRelations(asMath(line)));
    // Points and a curve traced by t, (cos(t), a*sin(t)): the letters of their coordinates, other than t.
    const pairs = pairsOf(restriction.body);
    if (pairs) {
      const letters = pairs.flatMap((pair) => pair.flatMap((c) => variables(parse(piecewise(c)), {})));
      if (restriction.condition) letters.push(...variables(parse(piecewise(restriction.condition)), {}));
      return [...new Set(letters)].filter((v) => v !== "t" && !AXES.includes(v));
    }
    const compared = inequalityOf(restriction.body);
    inequality = compared !== null;
    const sides = compared ? [compared.lhs, compared.rhs] : equationSides(restriction.body);
    if (sides.length > 2) return [];
    nodes = sides.map((s) => parse(piecewise(s)));
    if (restriction.condition) condition = parse(piecewise(restriction.condition));
  } catch {
    return [];
  }
  const all = [...new Set(nodes.flatMap((n) => variables(n, {})))];
  const own = new Set(AXES);
  const name = nodes.length === 2 && !inequality ? nameOf(nodes[0]!) : null;
  if (name === "r") {
    own.add("r");
    own.add("t");
  }
  // What the curve is drawn over: the right side of y = …, or every letter of an equation or an expression.
  const right = variables(nodes.at(-1)!, {});
  const solved = name !== null && !right.includes(name);
  // The name solved for (P in P = k*x) is drawn against the others, never given a value.
  if (solved) own.add(name);
  const over = solved ? right : all;
  // A curve in t (y = sin(t)): t is its variable, not a letter to give a value.
  if (!over.some((v) => own.has(v)) && over.includes("t")) own.add("t");
  const restrictionLetters = condition ? variables(condition, {}) : [];
  return [...new Set([...all, ...restrictionLetters])].filter((v) => !own.has(v));
}

/** The letters with no value in what was typed, in the order they first appear: each gets a slider. */
export function sliderLetters(input: string): string[] {
  // Functions defined by name are written out first (GC5): f in f'(x) is a function, not a letter to give a value.
  let lines = linesOf(input);
  try {
    lines = withDefinitions(lines);
  } catch {
    // The reader says what is wrong with them.
  }
  const { values, functions } = valuesAndFunctions(lines);
  const given = new Set(values.map((v) => v.slice(0, v.indexOf("=")).trim()));
  const found = new Set<string>();
  for (const v of values) lettersIn(asMath(v.slice(v.indexOf("=") + 1))).forEach((l) => found.add(l));
  for (const f of functions) freeIn(f).forEach((l) => found.add(l));
  return [...found].filter((l) => !given.has(l));
}

/** What the reader is given: a line for each slider's value, then what was typed. */
export function withSliders(input: string, letters: string[], sliders: Record<string, Slider>): string {
  if (letters.length === 0) return input;
  const lines = letters.map((l) => `${l} = ${(sliders[l] ?? SLIDER).value}`);
  return [...lines, input].join("\n");
}

/** How many decimal places a step has (0.25 has two). */
function placesOf(step: number): number {
  const fraction = String(step).split(".")[1] ?? "";
  return Math.min(fraction.length, 10);
}

/** A value on the slider: kept within its ends, on a step from its start. */
export function snapped(s: Slider, v: number): number {
  const inside = Math.min(s.max, Math.max(s.min, v));
  const steps = Math.round((inside - s.min) / s.step);
  const on = Math.min(s.max, s.min + steps * s.step);
  return Number(on.toFixed(placesOf(s.step) + placesOf(s.min)));
}

/**
 * The next value while a slider plays: it goes from one end to the other in about a hundred moves (or one step a
 * move, when its steps are coarser), and turns back at each end.
 */
export function played(s: Slider, direction: 1 | -1): { value: number; direction: 1 | -1 } {
  const move = Math.max(1, Math.round((s.max - s.min) / 100 / s.step)) * s.step;
  const next = s.value + direction * move;
  if (next >= s.max) return { value: s.max, direction: -1 };
  if (next <= s.min) return { value: s.min, direction: 1 };
  return { value: snapped(s, next), direction };
}

/** A slider with new ends or step, if they make sense (the start below the end, a step that fits); its value kept inside. */
export function reshaped(s: Slider, change: Partial<Pick<Slider, "min" | "max" | "step">>): Slider | null {
  const next = { ...s, ...change };
  const sensible = Number.isFinite(next.min) && Number.isFinite(next.max) && Number.isFinite(next.step);
  if (!sensible || next.min >= next.max || next.step <= 0 || next.step > next.max - next.min) return null;
  return { ...next, value: snapped(next, next.value) };
}
