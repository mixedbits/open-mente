import { LIMITS } from "../limits.ts";
import { type Bag, isBag, listOf, numberOf, textOf } from "../read.ts";
import type { Report } from "../report.ts";
import type { Pt } from "../svg.ts";

/**
 * Reading `steps`: what happens in a figure, in order, as the spec wrote it. A step names things already in the spec
 * and says what becomes of them; it never says how long anything takes or how it eases, and the only numbers it may
 * give are where a part ends up. Here the names are still the spec's own text: `plan.ts` looks them up.
 */

/** An offset from where a thing was drawn, in the figure's units; `z` only for a solid. */
export type Offset = Pt & { z?: number };

export interface MoveDraft {
  ref: string;
  /** Where the part goes, as offsets from where it was drawn, in the figure's units: one point, or a path of them. */
  way: Offset[];
}

/** Where a 3D figure is seen from after a step: a named view, or degrees round and degrees up. */
export type ViewDraft = { name: string } | { azimuth: number; elevation: number };

export interface StepDraft {
  caption: string;
  show: string[];
  hide: string[];
  focus: string[];
  run: string[];
  move: MoveDraft[];
  turn: { ref: string; degrees: number }[];
  grow: { ref: string; factor: number }[];
  set: { ref: string; material: string }[];
  view?: ViewDraft;
}

export interface MotionDraft {
  steps: StepDraft[];
  /** The spec asked for motion without saying what happens: the engine reveals the figure in its natural order. */
  animate: boolean;
}

const STEP_KEYS = ["caption", "show", "hide", "focus", "run", "move", "turn", "grow", "set", "view"];
const STEP_ALSO = ["text", "title", "highlight"];

/** A step's list of names: one name, or a list of them, cut at the limit. */
function readRefs(value: unknown, where: string, out: Report): string[] {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value) ? value : [value];
  if (raw.length > LIMITS.stepRefs) out.warn(where, `names ${raw.length} things; only the first ${LIMITS.stepRefs} are read`);
  const refs: string[] = [];
  for (const entry of raw.slice(0, LIMITS.stepRefs)) {
    const ref = textOf(entry, LIMITS.label);
    if (ref !== "") refs.push(ref);
  }
  return refs;
}

/** The entries of `{ "name": value }`, cut at the limit. */
function readNamed(value: unknown, where: string, out: Report): [string, unknown][] {
  if (value === undefined || value === null) return [];
  if (!isBag(value)) {
    out.warn(where, 'must be an object of { "id": value }; ignored');
    return [];
  }
  const entries = Object.entries(value);
  if (entries.length > LIMITS.stepRefs) out.warn(where, `names ${entries.length} things; only the first ${LIMITS.stepRefs} are read`);
  return entries.slice(0, LIMITS.stepRefs).map(([name, entry]) => [textOf(name, LIMITS.label), entry]);
}

/** The furthest a step may move a thing: across the canvas of an illustration, or as far as a solid may be placed. */
function reachOf(spec: { type: string }): number {
  if (spec.type === "solid") return LIMITS.solidMax;
  return LIMITS.coordMax - LIMITS.coordMin;
}

function offsetOf(value: unknown, reach: number): Offset | undefined {
  if (!Array.isArray(value)) return undefined;
  const x = numberOf(value[0]);
  const y = numberOf(value[1]);
  if (x === undefined || y === undefined) return undefined;
  if (Math.abs(x) > reach || Math.abs(y) > reach) return undefined;
  if (value.length < 3) return { x, y };
  const z = numberOf(value[2]);
  if (z === undefined || Math.abs(z) > reach) return undefined;
  return { x, y, z };
}

function readWay(value: unknown, reach: number): Offset[] | undefined {
  const single = offsetOf(value, reach);
  if (single !== undefined) return [single];
  const way: Offset[] = [];
  for (const entry of listOf(value).slice(0, LIMITS.movePoints)) {
    const point = offsetOf(entry, reach);
    if (point === undefined) return undefined;
    way.push(point);
  }
  if (way.length === 0) return undefined;
  return way;
}

function readMoves(value: unknown, reach: number, where: string, out: Report): MoveDraft[] {
  const moves: MoveDraft[] = [];
  for (const [ref, entry] of readNamed(value, where, out)) {
    const way = readWay(entry, reach);
    if (ref === "" || way === undefined) out.warn(`${where}.${ref}`, "must be [dx, dy] from where the part was drawn, or a path of them; ignored");
    else moves.push({ ref, way });
  }
  return moves;
}

function readAmounts(value: unknown, low: number, high: number, where: string, out: Report): { ref: string; amount: number }[] {
  const amounts: { ref: string; amount: number }[] = [];
  for (const [ref, entry] of readNamed(value, where, out)) {
    const amount = numberOf(entry);
    if (ref === "" || amount === undefined) out.warn(`${where}.${ref}`, "must be a number; ignored");
    else amounts.push({ ref, amount: Math.max(low, Math.min(high, amount)) });
  }
  return amounts;
}

function readView(value: unknown, where: string, out: Report): ViewDraft | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return { name: value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) };
  const azimuth = Array.isArray(value) ? numberOf(value[0]) : undefined;
  const elevation = Array.isArray(value) ? numberOf(value[1]) : undefined;
  if (azimuth === undefined || elevation === undefined) {
    out.warn(where, "must be the name of a view, or [degrees round, degrees up]; ignored");
    return undefined;
  }
  return { azimuth: Math.max(-3600, Math.min(3600, azimuth)), elevation: Math.max(-90, Math.min(90, elevation)) };
}

function readStep(raw: Bag, reach: number, where: string, out: Report): StepDraft {
  out.unknownKeys(raw, STEP_KEYS, STEP_ALSO, where);
  const set: StepDraft["set"] = [];
  for (const [ref, entry] of readNamed(raw["set"], `${where}.set`, out)) {
    const material = typeof entry === "string" ? entry.toLowerCase().replace(/[^a-z]/g, "").slice(0, 20) : "";
    if (ref === "" || material === "") out.warn(`${where}.set.${ref}`, "must name a material; ignored");
    else set.push({ ref, material });
  }
  const view = readView(raw["view"], `${where}.view`, out);
  const step: StepDraft = {
    caption: textOf(raw["caption"] ?? raw["text"] ?? raw["title"], LIMITS.note),
    show: readRefs(raw["show"], `${where}.show`, out),
    hide: readRefs(raw["hide"], `${where}.hide`, out),
    focus: readRefs(raw["focus"] ?? raw["highlight"], `${where}.focus`, out),
    run: readRefs(raw["run"], `${where}.run`, out),
    move: readMoves(raw["move"], reach, `${where}.move`, out),
    turn: readAmounts(raw["turn"], -1080, 1080, `${where}.turn`, out).map(({ ref, amount }) => ({ ref, degrees: amount })),
    grow: readAmounts(raw["grow"], 0.05, 8, `${where}.grow`, out).map(({ ref, amount }) => ({ ref, factor: amount })),
    set,
  };
  if (view !== undefined) step.view = view;
  return step;
}

/**
 * In a diagram `steps` is also read as another word for its nodes, and in a sequence for its messages. It is the list
 * of what happens only when the figure has that list under its own name.
 */
function stepsAreMotion(bag: Bag, spec: { type: string }): boolean {
  if (spec.type === "sequence") return Array.isArray(bag["messages"]);
  if (spec.type === "architecture" || spec.type === "state" || spec.type === "flow") return Array.isArray(bag["nodes"]) || Array.isArray(bag["states"]);
  return true;
}

/** The motion a spec asks for, or nothing when it asks for none. A step that can't be read is left out with a warning. */
export function readMotion(bag: Bag, spec: { type: string }, out: Report): MotionDraft | undefined {
  const animate = bag["animate"] === true;
  const steps: StepDraft[] = [];
  if (stepsAreMotion(bag, spec) && bag["steps"] !== undefined) {
    const raw = listOf(bag["steps"]);
    if (raw.length > LIMITS.steps) out.leftOut("steps", `has ${raw.length} entries; only the first ${LIMITS.steps} are played`);
    for (let k = 0; k < Math.min(raw.length, LIMITS.steps); k++) {
      const entry = raw[k];
      if (isBag(entry)) steps.push(readStep(entry, reachOf(spec), `steps[${k}]`, out));
      else out.leftOut(`steps[${k}]`, "is not an object; left out");
    }
  }
  if (steps.length === 0 && !animate) return undefined;
  return { steps, animate };
}
