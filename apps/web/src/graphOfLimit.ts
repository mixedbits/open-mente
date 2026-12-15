import { type MathNode } from "mathjs";
import { approaches, approachesExactly, type limitOf } from "./graphLimit.ts";
import { drawable, fn, said, texOf, variables, type Fn } from "./graphMath.ts";
import { asMath, isTex } from "./graphTex.ts";
import { parseInert } from "./graphSafe.ts";
import type { Approach, Limit, Parsed } from "./graphTypes.ts";

/** A limit as it was written: its letter, what it approaches, the side, and what is inside it. */
type WrittenLimit = NonNullable<ReturnType<typeof limitOf>>;

/** What the values showed on each side, how close they were taken, and whether with a computer's usual sixteen figures only. */
interface Readings {
  left: Approach;
  right: Approach;
  reach: number;
  sixteen: boolean;
}

const UNREAD = "the values don't settle on a number that can be read off them";
const FAR = /^([+-]?)\s*(\\infty|infinity|inf|∞|oo)$/i;

const definite = (a: Approach): a is number => typeof a === "number";
const approachSays = (a: number) => (Number.isFinite(a) ? `approaches ${said(a)}` : `grows without bound (→ ${said(a)})`);

/** A limit: the curve of what is inside it, near the point approached, with what its values approach there. */
export function limitGraph(lim: WrittenLimit, scope: Record<string, number>, written: [string, string][]): Parsed {
  const v = lim.variable;
  let body: MathNode;
  try {
    body = parseInert(asMath(lim.body));
  } catch (err) {
    throw new Error(`What is inside the limit can't be read as math: ${(err as Error).message}`);
  }
  const others = variables(body, scope).filter((n) => n !== v);
  if (others.length) throw new Error(`The limit is in ${v}, and what is inside it also has ${others.join(", ")}. A letter needs a value first, on a line of its own (a = 1); a function named by a letter, such as f, has to be written out.`);
  const far = FAR.test(lim.to);
  const at = pointApproached(lim, scope);
  const f = fn(body, [v], scope);
  drawable(f, pointsNear(at));
  const readings = readApproach(lim, written, f, at, far);
  const limit: Limit = { at, side: Number.isFinite(at) ? lim.side : null, left: readings.left, right: readings.right };
  const says = limitSays(v, limit, f);
  const tex = limitTex(lim, body, limit, far);
  return { graph: { kind: "curve", x: v, y: v === "y" ? "value" : "y", f, swap: false, limit }, says, tex, scope, basis: basisOf(v, at, readings) };
}

/** The point the limit approaches: an infinity, or a number worked out with the values given. */
function pointApproached(lim: WrittenLimit, scope: Record<string, number>): number {
  const far = FAR.exec(lim.to);
  if (far) return far[1] === "-" ? -Infinity : Infinity;
  let value: unknown;
  try {
    value = parseInert(asMath(lim.to)).compile().evaluate({ ...scope }) as unknown;
  } catch {
    value = null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`"${lim.to}" isn't a number: a limit is taken as ${lim.variable} approaches a number, or infinity.`);
  return value;
}

/** A few points on each side of the point approached (or ever further out), to see that the function can be drawn. */
function pointsNear(at: number): number[][] {
  if (Number.isFinite(at)) return [0.3, 0.1, 0.01, -0.01, -0.1, -0.3].map((h) => [at + h * Math.max(1, Math.abs(at))]);
  return [1, 2, 5, 10, 100, 1000].map((x) => [at > 0 ? x : -x]);
}

/** What the values approach on each side: to a hundred figures where that can be had, with the usual sixteen otherwise. */
function readApproach(lim: WrittenLimit, written: [string, string][], f: Fn, at: number, far: boolean): Readings {
  // (Said with the result: sixteen figures can mislead where the formula is a difference of nearly equal numbers.)
  const plainly = (): Readings => ({ ...approaches(f, at), reach: Number.isFinite(at) ? 1e-5 * Math.max(1, Math.abs(at)) : 1e6, sixteen: true });
  try {
    const exact = approachesExactly(asMath(lim.body), lim.variable, written, far ? at : asMath(lim.to), f);
    // No values at all to a hundred figures (a function the long arithmetic doesn't have, such as gamma): the ordinary reading.
    if (exact.left === "none" && exact.right === "none") return plainly();
    return { left: exact.left, right: exact.right, reach: exact.reach, sixteen: false };
  } catch {
    // Too slow to a hundred figures, or not something that arithmetic takes: the ordinary reading, with sixteen.
    return plainly();
  }
}

/** Where the values were read from, said under what they showed. */
function basisOf(v: string, at: number, readings: Readings): string {
  // (As a power of ten: 10⁻²⁰.)
  const power = `10${String(Math.round(Math.log10(readings.reach))).replace(/./g, (c) => "⁻⁰¹²³⁴⁵⁶⁷⁸⁹"["-0123456789".indexOf(c)] ?? c)}`;
  const how = readings.sixteen ? " (with a computer's usual sixteen figures: the longer arithmetic isn't to be had for this function, or took too long)" : "";
  if (Number.isFinite(at)) {
    return `Read from values of the function ever closer to ${v} = ${said(at)}, to within about ${power} of it${how}, not proved: anything it does closer than that isn't seen.`;
  }
  return `Read from values of the function ever further out, to about ${v} = ${at < 0 ? "−" : ""}${power}${how}, not proved: anything it does beyond that isn't seen.`;
}

/** In words, what the values approach. */
function limitSays(v: string, limit: Limit, f: Fn): string {
  const { at, left, right } = limit;
  const where = `${v} → ${said(at)}`;
  // What is on the upright axis: "y", unless the limit's own letter is y.
  const out = v === "y" ? "the value" : "y";
  const there = `${v} = ${said(at)}`;
  if (!Number.isFinite(at)) {
    if (definite(left)) return `As ${where}, ${out} ${approachSays(left)}.`;
    return `As ${where}, ${UNREAD}.`;
  }
  if (limit.side) return oneSideSays(where, out, limit.side, limit.side === "+" ? right : left);
  if (definite(left) && left === right) {
    const noValueThere = Number.isFinite(left) && !Number.isFinite(f(at));
    return `As ${where}, ${out} ${approachSays(left)}${noValueThere ? ` (the function has no value at ${there} itself)` : ""}.`;
  }
  if (definite(left) && definite(right)) {
    return `As ${where}, ${out} ${approachSays(left)} from the left and ${approachSays(right)} from the right: the two sides differ, so there is no limit.`;
  }
  if (left === "none" && right === "none") return `As ${where}: no values of the function could be worked out near ${there} (they may be too large to hold).`;
  if (left === "none" || right === "none") {
    const a = left === "none" ? right : left;
    const missing = left === "none" ? "left" : "right";
    const note = ` (no values were found to the ${missing} of ${there})`;
    if (definite(a)) return `As ${where}, ${out} ${approachSays(a)}${note}.`;
    return `As ${where}, ${UNREAD}${note}.`;
  }
  if (left === null && right === null) return `As ${where}, ${UNREAD}.`;
  if (definite(left)) return `As ${where}, ${out} ${approachSays(left)} from the left; from the right, ${UNREAD}.`;
  return `As ${where}, ${out} ${approachSays(right as number)} from the right; from the left, ${UNREAD}.`;
}

/** A limit written one-sided: what the values approach on that side. */
function oneSideSays(where: string, out: string, side: "+" | "-", a: Approach): string {
  const from = side === "+" ? "from the right" : "from the left";
  if (definite(a)) return `As ${where} ${from}, ${out} ${approachSays(a)}.`;
  if (a === "none") return `As ${where} ${from}: no values were found on that side.`;
  return `As ${where} ${from}, ${UNREAD}.`;
}

/** The limit as TeX, to show it typeset; empty when what is inside it can't be written out. */
function limitTex(lim: WrittenLimit, body: MathNode, limit: Limit, far: boolean): string {
  const v = lim.variable;
  let inside = "";
  try {
    inside = isTex(lim.body) ? lim.body : texOf(body);
  } catch {
    inside = "";
  }
  if (!inside) return "";
  let target = said(limit.at).replace("−", "-");
  if (far) target = `${limit.at < 0 ? "-" : ""}\\infty`;
  else if (isTex(lim.to)) target = lim.to;
  return `\\lim_{${v.length > 1 ? `\\${v}` : v} \\to ${target}${limit.side ? `^{${limit.side}}` : ""}} ${inside}`;
}
