import { MATERIAL_NAMES, type MaterialName } from "../figure/materials.ts";
import type { Figure, LinkEnd, Part, Scene } from "../figure/types.ts";
import { MATERIAL_ALIASES, VIEW_ALIASES } from "../format.ts";
import { LIMITS } from "../limits.ts";
import { quoted, type Report } from "../report.ts";
import type { ChartSpec, FigureSpec, GraphSpec, SequenceSpec } from "../spec.ts";
import { type Scene3, VIEW_NAMES, type ViewName, VIEWS } from "../solid/types.ts";
import type { MotionDraft, Offset, StepDraft, ViewDraft } from "./steps.ts";

/**
 * From the spec's steps to a plan: every name a step wrote is looked up and replaced by a key the engine made
 * (`n3`, `e5`, `p2`…), so nothing later carries the spec's text except captions. A name that is nothing in the figure
 * is left out with a note. What the spec left unsaid is filled in here: an edge appears with the nodes it joins, a
 * group with its first member, and a figure asked to `animate` without steps is revealed in its natural order.
 */

/** Where a part is, from where it was drawn: an offset in the figure's units, a turn in degrees, a size as a factor. */
export interface Pose {
  /** The offsets it passes through on the way; the last is where it stays. */
  way: Offset[];
  rot: number;
  scale: number;
}

export interface PlanRun {
  key: string;
  /** Against the way the line was drawn: a reply along an edge. */
  reverse: boolean;
  /** What is lit while it runs: itself and what it joins. */
  lit: string[];
  /** The node it arrives at, which is marked as where things are now. */
  dest: string | undefined;
}

export interface PlanSwap {
  /** The part that changes material. */
  part: string;
  /** What shows from now on and what showed until now: each the part itself or a copy of it in another material. */
  to: string;
  from: string;
  /** Whether the new one is drawn over the old: then it fades in, else the old fades away. */
  above: boolean;
}

export interface PlanStep {
  caption: string;
  show: string[];
  hide: string[];
  /** What stays lit while everything else dims, when the step asks for it or something runs. */
  focus: string[];
  run: PlanRun[];
  pose: Map<string, Pose>;
  swap: PlanSwap[];
  /** For a 3D figure: where the camera stands from this step on, in degrees round and up. */
  view?: { azimuth: number; elevation: number };
}

export interface Plan {
  steps: PlanStep[];
  /** What is not there before the first step. */
  hidden: Set<string>;
  /** Lines that are drawn in, lines something runs along, and nodes something arrives at: each needs extra markup. */
  draw: Set<string>;
  pulse: Set<string>;
  ring: Set<string>;
  /** A 3D figure: its solids move in space, which is drawn again for every frame instead of being slid on the page. */
  solid: boolean;
}

interface Target {
  key: string;
  reverse?: boolean;
  /** For a line something can run along: the keys of what it joins, from its start to its end. */
  ends?: [string | undefined, string | undefined];
  /** A thing that moves, turns, grows or changes material: only an illustration's part. */
  part?: number;
}

type Lookup = (ref: string) => Target | undefined;

function emptyStep(caption: string): PlanStep {
  return { caption, show: [], hide: [], focus: [], run: [], pose: new Map(), swap: [] };
}

function addOnce(list: string[], key: string): void {
  if (!list.includes(key)) list.push(key);
}

const ARROWS = /\s*(?:->|=>|→|>)\s*/;

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------
// Diagrams

function graphEndKey(spec: GraphSpec, end: number): string {
  if (end < spec.nodes.length) return `n${end}`;
  return `g${end - spec.nodes.length}`;
}

function graphLookup(spec: GraphSpec): Lookup {
  const names = new Map<string, string>();
  spec.groups.forEach((group, g) => names.set(group.id, `g${g}`));
  spec.nodes.forEach((node, k) => names.set(node.id, `n${k}`));
  const edgeTarget = (e: number, reverse: boolean): Target => {
    const edge = spec.edges[e]!;
    return { key: `e${e}`, reverse, ends: [graphEndKey(spec, edge.from), graphEndKey(spec, edge.to)] };
  };
  return (ref) => {
    const own = spec.edges.findIndex((edge) => edge.id !== "" && edge.id === ref);
    if (own !== -1) return edgeTarget(own, false);
    const key = names.get(ref);
    if (key !== undefined) return { key };
    const ends = ref.split(ARROWS);
    if (ends.length === 2) {
      const from = names.get(ends[0]!.trim());
      const to = names.get(ends[1]!.trim());
      const along = spec.edges.findIndex((edge) => graphEndKey(spec, edge.from) === from && graphEndKey(spec, edge.to) === to);
      if (along !== -1) return edgeTarget(along, false);
      const against = spec.edges.findIndex((edge) => graphEndKey(spec, edge.from) === to && graphEndKey(spec, edge.to) === from);
      if (against !== -1) return edgeTarget(against, true);
      return undefined;
    }
    const labelled = spec.nodes.findIndex((node) => sameName(node.label, ref));
    if (labelled !== -1) return { key: `n${labelled}` };
    return undefined;
  };
}

/** The nodes inside a group, and inside the groups inside it. */
function groupMembers(spec: GraphSpec, group: number): number[] {
  const members: number[] = [];
  spec.nodes.forEach((node, k) => {
    let at = node.group;
    // A chain of parents is never longer than the groups there are.
    for (let depth = 0; at !== -1 && depth <= spec.groups.length; depth++) {
      if (at === group) members.push(k);
      at = spec.groups[at]!.parent;
    }
  });
  return members;
}

/**
 * What a diagram's steps leave unsaid. An edge no step names is there exactly while both its ends are; a group no
 * step names appears with the first of its nodes. Without this a spec would have to list every line twice.
 */
function completeGraph(spec: GraphSpec, plan: Plan): void {
  const named = new Set<string>();
  for (const step of plan.steps) {
    for (const key of [...step.show, ...step.hide]) named.add(key);
  }
  const visible = new Set<string>();
  spec.nodes.forEach((_, k) => visible.add(`n${k}`));
  spec.groups.forEach((_, g) => visible.add(`g${g}`));
  for (const key of plan.hidden) visible.delete(key);

  const groups = spec.groups.map((_, g) => ({ key: `g${g}`, members: groupMembers(spec, g).map((k) => `n${k}`) }));
  const followers = groups.filter((group) => !named.has(group.key) && group.members.length > 0);
  for (const group of followers) {
    if (group.members.every((member) => !visible.has(member))) {
      visible.delete(group.key);
      plan.hidden.add(group.key);
    }
  }
  const edges = spec.edges.map((edge, e) => ({ key: `e${e}`, from: graphEndKey(spec, edge.from), to: graphEndKey(spec, edge.to) }));
  const unnamed = edges.filter((edge) => !named.has(edge.key));
  const shown = new Set<string>();
  for (const edge of unnamed) {
    if (visible.has(edge.from) && visible.has(edge.to)) shown.add(edge.key);
    else plan.hidden.add(edge.key);
  }
  for (const step of plan.steps) {
    for (const key of step.show) visible.add(key);
    for (const key of step.hide) visible.delete(key);
    for (const group of followers) {
      if (!visible.has(group.key) && group.members.some((member) => visible.has(member))) {
        visible.add(group.key);
        step.show.unshift(group.key);
      }
    }
    for (const edge of unnamed) {
      const both = visible.has(edge.from) && visible.has(edge.to);
      if (both && !shown.has(edge.key)) {
        shown.add(edge.key);
        step.show.push(edge.key);
      }
      if (!both && shown.has(edge.key)) {
        shown.delete(edge.key);
        step.hide.push(edge.key);
      }
    }
  }
}

/** How far each node is from where the diagram starts, by the fewest edges; a node nothing leads to starts it. */
function graphDepths(spec: GraphSpec): number[] {
  const count = spec.nodes.length;
  const depth: number[] = new Array<number>(count).fill(-1);
  const hasIncoming = new Set<number>();
  for (const edge of spec.edges) {
    if (edge.to < count && edge.from !== edge.to) hasIncoming.add(edge.to);
  }
  let frontier: number[] = [];
  for (let k = 0; k < count; k++) {
    if (!hasIncoming.has(k)) frontier.push(k);
  }
  if (frontier.length === 0) frontier = [0];
  for (const k of frontier) depth[k] = 0;
  // Each node is visited once, so the walk ends however the edges loop.
  for (let level = 1; frontier.length > 0; level++) {
    const next: number[] = [];
    for (const edge of spec.edges) {
      if (edge.from >= count || edge.to >= count) continue;
      if (frontier.includes(edge.from) && depth[edge.to] === -1) {
        depth[edge.to] = level;
        next.push(edge.to);
      }
    }
    frontier = next;
  }
  return depth.map((value) => Math.max(0, value));
}

function listCaption(labels: string[]): string {
  const named = labels.filter((label) => label !== "");
  if (named.length <= 3) return named.join(", ");
  return `${named.slice(0, 3).join(", ")} and ${named.length - 3} more`;
}

function autoGraph(spec: GraphSpec): StepDraft[] {
  const depths = graphDepths(spec);
  const layers: number[][] = [];
  depths.forEach((depth, k) => {
    const layer = Math.min(depth, LIMITS.steps - 1);
    (layers[layer] ??= []).push(k);
  });
  const steps: StepDraft[] = [];
  for (const layer of layers) {
    if (layer === undefined || layer.length === 0) continue;
    const step = draftStep(listCaption(layer.map((k) => spec.nodes[k]!.label)));
    step.show = layer.map((k) => spec.nodes[k]!.id);
    steps.push(step);
  }
  return steps;
}

// ---------------------------------------------------------------------------------------------------------------
// Sequences

function sequenceLookup(spec: SequenceSpec): Lookup {
  return (ref) => {
    const own = spec.steps.findIndex((step) => step.id !== "" && step.id === ref);
    if (own !== -1) return sequenceTarget(spec, own);
    if (ref.startsWith(ENTRY_MARK)) return sequenceTarget(spec, Number(ref.slice(1)));
    if (/^\d{1,3}$/.test(ref)) {
      // A message's number counts the calls from the first: a note has no number.
      const at = nthCall(spec, Number(ref));
      if (at !== undefined) return sequenceTarget(spec, at);
      return undefined;
    }
    const who = spec.participants.findIndex((participant) => participant.id === ref);
    if (who !== -1) return { key: `q${who}` };
    const labelled = spec.steps.findIndex((step) => step.type === "message" && sameName(step.label, ref));
    if (labelled !== -1) return sequenceTarget(spec, labelled);
    return undefined;
  };
}

/** Where in a sequence's steps its `number`th call is, counting from 1. */
function nthCall(spec: SequenceSpec, number: number): number | undefined {
  let calls = 0;
  for (let k = 0; k < spec.steps.length; k++) {
    if (spec.steps[k]!.type !== "message") continue;
    calls += 1;
    if (calls === number) return k;
  }
  return undefined;
}

function sequenceTarget(spec: SequenceSpec, at: number): Target {
  const step = spec.steps[at]!;
  if (step.type === "note") return { key: `m${at}` };
  return { key: `m${at}`, ends: [`q${step.from}`, `q${step.to}`] };
}

/**
 * How the engine's own steps name an entry of a sequence, call or note, by its place: a name no spec can write,
 * since a spec's text never holds the character it starts with.
 */
const ENTRY_MARK = "\u0000";

function entryRef(index: number): string {
  return `${ENTRY_MARK}${index}`;
}

function autoSequence(spec: SequenceSpec): StepDraft[] {
  const steps: StepDraft[] = [];
  spec.steps.forEach((entry, k) => {
    const last = steps[steps.length - 1];
    const full = steps.length >= LIMITS.steps;
    // A note says something about the message before it, so it arrives with it.
    if (last !== undefined && (entry.type === "note" || full)) {
      last.show.push(entryRef(k));
      return;
    }
    const step = draftStep(entry.type === "message" ? entry.label : entry.text);
    step.show = [entryRef(k)];
    steps.push(step);
  });
  return steps;
}

// ---------------------------------------------------------------------------------------------------------------
// Charts

function chartNames(spec: ChartSpec): string[] {
  if (spec.type === "pie" || spec.type === "donut") return spec.slices.map((slice) => slice.label);
  if (spec.type === "plot") return spec.functions.map((fn) => fn.label);
  if (spec.type === "histogram") return [""];
  return spec.series.map((series) => series.name);
}

function chartLookup(spec: ChartSpec): Lookup {
  const names = chartNames(spec);
  return (ref) => {
    const named = names.findIndex((name) => name !== "" && sameName(name, ref));
    if (named !== -1) return { key: `s${named}` };
    if (/^\d{1,2}$/.test(ref) && names[Number(ref) - 1] !== undefined) return { key: `s${Number(ref) - 1}` };
    return undefined;
  };
}

function autoChart(spec: ChartSpec): StepDraft[] {
  const names = chartNames(spec);
  const together = spec.type === "pie" || spec.type === "donut" || names.length === 1;
  if (together) {
    const step = draftStep("");
    step.show = names.map((_, k) => String(k + 1));
    return [step];
  }
  return names.map((name, k) => {
    const step = draftStep(name);
    step.show = [String(k + 1)];
    return step;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Illustrations

/** The key of the body a part is drawn in: its own, or that of the part it is fused to. */
export function bodyKey(parts: readonly Part[], index: number): string {
  return `p${parts[index]!.fuse ?? index}`;
}

function figureLookup(scene: Scene): Lookup {
  return (ref) => {
    let part = scene.parts.findIndex((entry) => entry.id === ref);
    if (part === -1) part = scene.parts.findIndex((entry) => entry.label !== undefined && sameName(entry.label, ref));
    if (part !== -1) return { key: bodyKey(scene.parts, part), part };
    let flow = scene.flows.findIndex((entry) => entry.id === ref);
    if (flow === -1) flow = scene.flows.findIndex((entry) => entry.label !== undefined && sameName(entry.label, ref));
    if (flow !== -1) return { key: `f${flow}`, ends: [undefined, undefined] };
    return undefined;
  };
}

function autoFigure(scene: Scene): StepDraft[] {
  const steps: StepDraft[] = [];
  const parts = draftStep("");
  scene.parts.forEach((part, k) => {
    if (part.id === undefined) part.id = `part ${k + 1}`;
    parts.show.push(part.id);
  });
  if (parts.show.length > 0) steps.push(parts);
  scene.flows.forEach((flow, k) => {
    if (flow.id === undefined) flow.id = `flow ${k + 1}`;
    const last = steps[steps.length - 1];
    if (last !== undefined && steps.length >= LIMITS.steps) {
      last.show.push(flow.id);
      return;
    }
    const step = draftStep(flow.label ?? "");
    step.show = [flow.id];
    steps.push(step);
  });
  return steps;
}

function isSingleBody(parts: readonly Part[], index: number): boolean {
  if (parts[index]!.fuse !== undefined) return false;
  return !parts.some((part) => part.fuse === index);
}

function shiftedEnd(end: LinkEnd, at: number): LinkEnd {
  if (end.part === undefined || end.part <= at) return end;
  return { ...end, part: end.part + 1 };
}

/** Moves every reference to a part after `at` one place on, for a part put in just after it. */
function shiftReferences(parts: Part[], at: number): void {
  for (const part of parts) {
    if (part.inside !== undefined && part.inside > at) part.inside += 1;
    if (part.fuse !== undefined && part.fuse > at) part.fuse += 1;
    if (part.repeat?.mode === "inside" && part.repeat.target > at) part.repeat = { ...part.repeat, target: part.repeat.target + 1 };
    if (part.link !== undefined) part.link = { from: shiftedEnd(part.link.from, at), to: shiftedEnd(part.link.to, at) };
  }
}

/**
 * A part that changes material is drawn once in each: copies of it, unlabelled, straight after it, of which one
 * shows at a time. The copies are made before anything is looked up, so every index after them is already final.
 */
function addVariants(scene: Scene, drafts: readonly StepDraft[], out: Report): void {
  const wanted = new Map<Part, MaterialName[]>();
  const lookup = figureLookup(scene);
  drafts.forEach((draft, k) => {
    for (const change of draft.set) {
      const target = lookup(change.ref);
      const material = MATERIAL_NAMES.find((name) => name === change.material) ?? MATERIAL_NAMES.find((name) => name === MATERIAL_ALIASES[change.material]);
      const where = `steps[${k}].set.${quoted(change.ref)}`;
      if (target?.part === undefined) continue;
      if (material === undefined) {
        out.warn(where, `"${quoted(change.material)}" is not a material; ignored`);
        continue;
      }
      if (!isSingleBody(scene.parts, target.part)) {
        out.warn(where, "a part fused with others can't change material; ignored");
        continue;
      }
      const part = scene.parts[target.part]!;
      const list = wanted.get(part) ?? [];
      if (material !== part.material && !list.includes(material)) list.push(material);
      wanted.set(part, list);
    }
  });
  for (const [part, materials] of wanted) {
    for (const material of materials) {
      if (scene.parts.length >= LIMITS.parts) {
        out.warn("steps", `changes of material would make more than ${LIMITS.parts} parts; some are ignored`);
        return;
      }
      const at = scene.parts.indexOf(part);
      const variants = scene.parts.filter((entry) => entry.variantOf === part).length;
      shiftReferences(scene.parts, at + variants);
      scene.parts.splice(at + variants + 1, 0, { ...part, material, id: undefined, label: undefined, note: undefined, variantOf: part });
    }
  }
}

/** The key of `part` drawn in `material`: its own, or one of its copies. */
function variantKey(scene: Scene, part: Part, material: string): { key: string; index: number } | undefined {
  const index = scene.parts.findIndex((entry) => (entry === part || entry.variantOf === part) && entry.material === material);
  if (index === -1) return undefined;
  return { key: `p${index}`, index };
}

// ---------------------------------------------------------------------------------------------------------------
// Solids

/** The key of each kind of thing in a 3D scene: a solid, a vector, a line, a point, an angle, a dimension. */
const SOLID_KEYS = { solids: "o", arrows: "v", segments: "w", dots: "d", angles: "a", dimensions: "m" } as const;

function solidLookup(scene: Scene3): Lookup {
  const find = (list: readonly { id?: string; label?: string }[], ref: string): number => {
    const byId = list.findIndex((entry) => entry.id === ref);
    if (byId !== -1) return byId;
    return list.findIndex((entry) => entry.label !== undefined && entry.label !== "" && sameName(entry.label, ref));
  };
  return (ref) => {
    const solid = find(scene.solids, ref);
    if (solid !== -1) return { key: `${SOLID_KEYS.solids}${solid}`, part: solid };
    const arrow = find(scene.arrows, ref);
    // Something can run along a vector, from its tail to its tip.
    if (arrow !== -1) return { key: `${SOLID_KEYS.arrows}${arrow}`, ends: [undefined, undefined] };
    for (const kind of ["segments", "dots", "angles", "dimensions"] as const) {
      const index = find(scene[kind], ref);
      if (index !== -1) return { key: `${SOLID_KEYS[kind]}${index}` };
    }
    return undefined;
  };
}

/** Everything in a scene gets a name a step can use, as an illustration's parts do. */
function autoSolid(scene: Scene3): StepDraft[] {
  const steps: StepDraft[] = [];
  const solids = draftStep("");
  scene.solids.forEach((solid, k) => {
    if (solid.id === undefined) solid.id = `solid ${k + 1}`;
    solids.show.push(solid.id);
  });
  if (solids.show.length > 0) steps.push(solids);
  const marks = draftStep("");
  for (const kind of ["segments", "dimensions", "angles", "arrows", "dots"] as const) {
    scene[kind].forEach((mark, k) => {
      if (mark.id === undefined) mark.id = `${kind} ${k + 1}`;
      marks.show.push(mark.id);
    });
  }
  if (marks.show.length > 0) steps.push(marks);
  return steps;
}

function viewOf(draft: ViewDraft, scene: Scene3, where: string, out: Report): { azimuth: number; elevation: number } | undefined {
  if (scene.threeViews || scene.net !== undefined) {
    out.warn(where, "a figure drawn with three views or a net is not turned; ignored");
    return undefined;
  }
  if ("azimuth" in draft) return { azimuth: draft.azimuth, elevation: draft.elevation };
  const name = VIEW_NAMES.find((view) => view === draft.name) ?? VIEW_NAMES.find((view) => view === VIEW_ALIASES[draft.name]);
  if (name === undefined) {
    out.warn(where, `must be one of: ${VIEW_NAMES.join(", ")}, or [degrees round, degrees up]; ignored`);
    return undefined;
  }
  const [azimuth, elevation] = VIEWS[name satisfies ViewName];
  // The scene's own view is the camera the engine chose for it, which may be turned a little from the named one.
  if (name === scene.view) return scene.camera;
  return { azimuth, elevation };
}

// ---------------------------------------------------------------------------------------------------------------
// Every kind

function draftStep(caption: string): StepDraft {
  return { caption, show: [], hide: [], focus: [], run: [], move: [], turn: [], grow: [], set: [] };
}

function isGraph(spec: FigureSpec): spec is GraphSpec {
  return "nodes" in spec;
}

function isSequence(spec: FigureSpec): spec is SequenceSpec {
  return "participants" in spec;
}

function isIllustration(spec: FigureSpec): spec is Figure {
  return spec.type === "figure";
}

function autoSteps(spec: FigureSpec): StepDraft[] {
  if (spec.type === "solid") return autoSolid(spec);
  if (isIllustration(spec)) return autoFigure(spec.scenes[0]!);
  if (isGraph(spec)) return autoGraph(spec);
  if (isSequence(spec)) return autoSequence(spec);
  return autoChart(spec);
}

function lookupFor(spec: FigureSpec): Lookup {
  if (spec.type === "solid") return solidLookup(spec);
  if (isIllustration(spec)) return figureLookup(spec.scenes[0]!);
  if (isGraph(spec)) return graphLookup(spec);
  if (isSequence(spec)) return sequenceLookup(spec);
  return chartLookup(spec);
}

const NOT_THERE = "is not the id of anything in this figure; left out of the step";
const PARTS_ONLY = "only a part of a figure or a solid can move, turn or grow; ignored";
const MATERIAL_ONLY = "only a part of a figure can change material; ignored";
const VECTORS_ONLY = "in a 3D figure only a vector can be run along; ignored";

/** The plan for a spec's motion, or nothing when it asks for none or none of it can be played. */
export function planMotion(spec: FigureSpec, motion: MotionDraft | undefined, out: Report): Plan | undefined {
  if (motion === undefined) return undefined;
  if (isIllustration(spec) && spec.panelled) {
    out.warn("steps", "a figure with panels is not played in steps; ignored (leave the panels out and let the steps show the stages)");
    return undefined;
  }
  let drafts = motion.steps;
  if (drafts.length === 0) drafts = autoSteps(spec);
  if (drafts.length === 0) return undefined;
  const scene = isIllustration(spec) ? spec.scenes[0]! : undefined;
  if (scene !== undefined) addVariants(scene, drafts, out);
  const lookup = lookupFor(spec);

  const solid = spec.type === "solid" ? spec : undefined;
  const plan: Plan = { steps: [], hidden: new Set(), draw: new Set(), pulse: new Set(), ring: new Set(), solid: solid !== undefined };
  const seen = new Set<string>();
  const poses = new Map<string, Pose>();
  const materials = new Map<Part, string>();

  drafts.forEach((draft, k) => {
    const step = emptyStep(draft.caption);
    const find = (ref: string, verb: string): Target | undefined => {
      const target = lookup(ref);
      if (target === undefined) out.leftOut(`steps[${k}].${verb}`, `"${quoted(ref)}" ${NOT_THERE}`);
      return target;
    };
    for (const ref of draft.show) {
      const target = find(ref, "show");
      if (target === undefined) continue;
      addOnce(step.show, target.key);
      if (!seen.has(target.key)) plan.hidden.add(target.key);
      seen.add(target.key);
      plan.draw.add(target.key);
    }
    for (const ref of draft.hide) {
      const target = find(ref, "hide");
      if (target === undefined) continue;
      addOnce(step.hide, target.key);
      seen.add(target.key);
    }
    for (const ref of draft.focus) {
      const target = find(ref, "focus");
      if (target !== undefined) addOnce(step.focus, target.key);
    }
    for (const ref of draft.run) {
      const target = find(ref, "run");
      if (target === undefined) continue;
      if (solid !== undefined && target.ends === undefined) {
        out.warn(`steps[${k}].run`, VECTORS_ONLY);
        continue;
      }
      const lit = [target.key];
      let dest: string | undefined;
      if (target.ends !== undefined) {
        const [from, to] = target.ends;
        dest = target.reverse === true ? from : to;
        if (from !== undefined) lit.push(from);
        if (to !== undefined) lit.push(to);
        plan.pulse.add(target.key);
      } else if (target.key.startsWith("n")) {
        dest = target.key;
      }
      if (dest !== undefined && dest.startsWith("n")) plan.ring.add(dest);
      else dest = undefined;
      step.run.push({ key: target.key, reverse: target.reverse === true, lit, dest });
    }
    // Along a diagram's line, something running is what the step is about: it and what it joins stay lit with
    // whatever the step focuses on. In a picture the flows run among everything else, which stays as it is.
    if (step.run.length > 0 && !isIllustration(spec) && solid === undefined) {
      for (const run of step.run) {
        for (const key of run.lit) addOnce(step.focus, key);
      }
    }

    const poseOf = (ref: string, verb: string): { key: string; pose: Pose } | undefined => {
      const target = find(ref, verb);
      if (target === undefined) return undefined;
      if (target.part === undefined) {
        out.warn(`steps[${k}].${verb}`, PARTS_ONLY);
        return undefined;
      }
      if (scene?.parts[target.part]?.link !== undefined) {
        out.warn(`steps[${k}].${verb}`, `"${quoted(ref)}" is a link: it goes where its ends go; ignored`);
        return undefined;
      }
      const pose = step.pose.get(target.key) ?? { ...(poses.get(target.key) ?? { way: [{ x: 0, y: 0 }], rot: 0, scale: 1 }) };
      step.pose.set(target.key, pose);
      return { key: target.key, pose };
    };
    for (const move of draft.move) {
      const found = poseOf(move.ref, "move");
      if (found !== undefined) found.pose.way = move.way;
    }
    for (const turn of draft.turn) {
      const found = poseOf(turn.ref, "turn");
      if (found === undefined) continue;
      // A turn is anticlockwise, as every angle of the format is. A part is turned on the page, where the SVG
      // counts clockwise; a solid is turned in space about its own upright, where the two agree.
      found.pose.rot = solid === undefined ? -turn.degrees : turn.degrees;
    }
    for (const grow of draft.grow) {
      const found = poseOf(grow.ref, "grow");
      if (found !== undefined) found.pose.scale = grow.factor;
    }
    if (scene !== undefined) {
      // A part's copies in other materials are wherever it is.
      for (const [key, pose] of [...step.pose]) {
        for (const variant of variantKeys(scene, key)) step.pose.set(variant, pose);
      }
    }
    for (const [key, pose] of step.pose) {
      const last = pose.way[pose.way.length - 1]!;
      poses.set(key, { way: [last], rot: pose.rot, scale: pose.scale });
    }

    if (scene !== undefined) {
      for (const change of draft.set) {
        const target = lookup(change.ref);
        if (target?.part === undefined) continue;
        const part = scene.parts[target.part]!;
        const now = materials.get(part) ?? part.material;
        const from = variantKey(scene, part, now);
        const to = variantKey(scene, part, change.material);
        if (from === undefined || to === undefined || from.key === to.key) continue;
        materials.set(part, change.material);
        step.swap.push({ part: `p${target.part}`, from: from.key, to: to.key, above: to.index > from.index });
      }
    } else if (draft.set.length > 0) {
      out.warn(`steps[${k}].set`, MATERIAL_ONLY);
    }
    if (draft.view !== undefined) {
      const view = solid === undefined ? undefined : viewOf(draft.view, solid, `steps[${k}].view`, out);
      if (solid === undefined) out.warn(`steps[${k}].view`, "only a 3D figure has a view; ignored");
      if (view !== undefined) step.view = view;
    }
    plan.steps.push(step);
  });

  if (scene !== undefined) {
    scene.parts.forEach((part, index) => {
      if (part.variantOf !== undefined) plan.hidden.add(`p${index}`);
    });
  }
  if (isGraph(spec)) {
    completeGraph(spec, plan);
    for (const step of plan.steps) {
      for (const key of step.show) plan.draw.add(key);
    }
  }
  return plan;
}

/** The keys that follow a part's pose without being named: the copies of it in other materials. */
export function variantKeys(scene: Scene, key: string): string[] {
  const index = Number(key.slice(1));
  const part = scene.parts[index];
  if (part === undefined) return [];
  const keys: string[] = [];
  scene.parts.forEach((entry, at) => {
    if (entry.variantOf === part) keys.push(`p${at}`);
  });
  return keys;
}
