import { readIllustration } from "./figure/validate.ts";
import type { Figure } from "./figure/types.ts";
import {
  ALL_TYPES,
  ARROWS,
  CHART_TYPES,
  DIRECTION_ALIASES,
  DIRECTIONS,
  EDGE_KIND_ALIASES,
  EDGE_KINDS,
  FORMAT_VERSION,
  GRAPH_TYPES,
  MESSAGE_KIND_ALIASES,
  MESSAGE_KINDS,
  NODE_COLOR_ALIASES,
  NODE_COLORS,
  OBJECTS,
  type ObjectName,
  TYPE_ALIASES,
  VERSIONS_READ,
} from "./format.ts";
import { LIMITS } from "./limits.ts";
import { type Bag, firstText, isBag, listOf, numberOf, textOf, titlesOf, wordOf } from "./read.ts";
import { readJson } from "./repair.ts";
import { quoted, Report } from "./report.ts";
import { type MotionDraft, readMotion } from "./motion/steps.ts";
import type { Scene3 } from "./solid/types.ts";
import { readSolidScene } from "./solid/validate.ts";
import type { HueName } from "./theme.ts";

/**
 * Reading a spec. Whatever comes in (a model's JSON, as text or parsed) is checked into the typed shapes below or
 * refused with messages a model can act on. Nothing later in the engine reads the raw input, so nothing later needs to
 * doubt its types, its sizes or its references: every count is under a limit, every text is cut to a length, every
 * number is finite, and every id an edge names is the index of something that exists.
 *
 * The reader is lenient, the same way for every kind of figure: a key it does not know is ignored, an entry it cannot
 * read is left out, a name outside a closed list is replaced by the default, and each of these is a warning. Only a
 * spec that is not JSON, has no known type, is over a limit, or leaves nothing to draw is refused.
 */

export type GraphType = "architecture" | "state" | "flow";
export type EdgeStyle = "sync" | "async" | "data";

export interface GraphNode {
  id: string;
  label: string;
  detail: string;
  /** The spec's word for what the node is, lower-cased letters only; empty when it gave none. */
  kind: string;
  tone: HueName | undefined;
  /** Index of its group, or -1. */
  group: number;
}

export interface GraphGroup {
  id: string;
  label: string;
  parent: number;
  tone: HueName | undefined;
}

export interface GraphEdge {
  /** A name of its own, for a step to refer to; empty when the spec gave none. */
  id: string;
  /** A node's index, or `nodes.length` plus a group's index. */
  from: number;
  to: number;
  label: string;
  style: EdgeStyle;
  arrows: "end" | "both" | "none";
}

export interface GraphSpec {
  type: GraphType;
  title: string;
  subtitle: string;
  caption: string;
  direction: "right" | "down" | undefined;
  nodes: GraphNode[];
  groups: GraphGroup[];
  edges: GraphEdge[];
  motion?: MotionDraft;
}

export interface SequenceParticipant {
  id: string;
  label: string;
  kind: string;
}

export type SequenceStep =
  | { type: "message"; id: string; from: number; to: number; label: string; kind: "sync" | "reply" | "async" }
  | { type: "note"; id: string; text: string; over: number[] };

export interface SequenceSpec {
  type: "sequence";
  title: string;
  subtitle: string;
  caption: string;
  participants: SequenceParticipant[];
  steps: SequenceStep[];
  motion?: MotionDraft;
}

export type ChartType = "bar" | "line" | "area" | "scatter" | "pie" | "donut" | "histogram" | "plot";

export interface ChartSeries {
  name: string;
  /** For bar, line and area: one value for each place on the x axis, `undefined` where there is none. */
  values: (number | undefined)[];
  /** For scatter, and for a line given as points. */
  points: { x: number; y: number }[];
}

export interface ChartSpec {
  type: ChartType;
  title: string;
  subtitle: string;
  caption: string;
  source: string;
  xLabel: string;
  yLabel: string;
  /** A unit written with each value: a currency sign goes before, anything else after. */
  unit: string;
  /** Names along the x axis, when it is one of categories. */
  categories: string[];
  /** Numbers along the x axis, when the spec gave numbers for `x`. */
  xValues: number[];
  series: ChartSeries[];
  stacked: boolean;
  trend: boolean;
  slices: { label: string; value: number }[];
  values: number[];
  bins: number | undefined;
  functions: { label: string; expr: string }[];
  domain: [number, number];
  range: [number, number] | undefined;
  motion?: MotionDraft;
}

export type FigureSpec = GraphSpec | SequenceSpec | ChartSpec | Figure | Scene3;

export interface Parsed {
  spec: FigureSpec | undefined;
  errors: string[];
  warnings: string[];
}


/** The theme's hue for each tint a node or a group may ask for. */
const HUE_OF: Record<(typeof NODE_COLORS)[number], HueName> = {
  red: "rose",
  orange: "orange",
  yellow: "amber",
  green: "green",
  teal: "teal",
  cyan: "cyan",
  blue: "blue",
  indigo: "indigo",
  purple: "violet",
  pink: "pink",
  grey: "slate",
};

function checkKeys(bag: Bag, kind: ObjectName, where: string, out: Report): void {
  out.checkKeys(bag, OBJECTS[kind], where);
}

/**
 * A name from a closed list: the word itself, another word read as one of the list, or nothing. A word that is
 * neither is said, with the names there are, and what is drawn in its place.
 */
function nameOf<T extends string>(value: unknown, names: readonly T[], aliases: Readonly<Record<string, string>>, where: string, instead: string, out: Report): T | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const word = wordOf(value);
  const name = names.find((entry) => entry === word) ?? names.find((entry) => entry === aliases[word]);
  if (name !== undefined) return name;
  const given = typeof value === "string" ? `"${quoted(value)}"` : "it";
  out.warn(where, `${given} is not one of: ${names.join(", ")}; ${instead}`);
  return undefined;
}

function toneOf(entry: Bag, where: string, out: Report): HueName | undefined {
  const color = nameOf(entry["color"] ?? entry["tone"], NODE_COLORS, NODE_COLOR_ALIASES, `${where}.color`, "the usual tint is used", out);
  if (color === undefined) return undefined;
  return HUE_OF[color];
}

function readGroups(bag: Bag, out: Report): { groups: GraphGroup[]; members: Map<string, number> } {
  const raw = listOf(bag["groups"]);
  const groups: GraphGroup[] = [];
  const members = new Map<string, number>();
  if (out.tooMany("groups", raw.length, LIMITS.groups)) return { groups, members };
  const parents: string[] = [];
  const index = new Map<string, number>();
  for (let k = 0; k < raw.length; k++) {
    const entry = raw[k];
    const where = `groups[${k}]`;
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "group", where, out);
    const id = textOf(entry["id"], LIMITS.label);
    if (id === "" || index.has(id)) {
      out.leftOut(where, "has no id of its own; left out");
      continue;
    }
    index.set(id, groups.length);
    groups.push({ id, label: firstText(entry, ["label", "name"], LIMITS.label) || id, parent: -1, tone: toneOf(entry, where, out) });
    parents.push(textOf(entry["parent"], LIMITS.label));
    // A group may list its members instead of each node naming its group.
    for (const member of listOf(entry["nodes"])) {
      const name = textOf(member, LIMITS.label);
      if (name !== "") members.set(name, groups.length - 1);
    }
  }
  for (let k = 0; k < groups.length; k++) {
    const parent = parents[k] ?? "";
    if (parent === "") continue;
    const at = index.get(parent);
    if (at === undefined) out.warn(`group "${quoted(groups[k]!.id)}"`, `its parent "${quoted(parent)}" is not a group; ignored`);
    else if (at !== k) groups[k]!.parent = at;
  }
  for (let k = 0; k < groups.length; k++) {
    let depth = 1;
    let at = groups[k]!.parent;
    while (at !== -1 && depth <= groups.length) {
      depth += 1;
      at = groups[at]!.parent;
    }
    if (depth > LIMITS.groupDepth || at !== -1) {
      out.error(`group "${quoted(groups[k]!.id)}"`, `is nested inside itself or more than ${LIMITS.groupDepth} levels deep`);
      return { groups: [], members };
    }
  }
  return { groups, members };
}

function styleOf(entry: Bag, where: string, out: Report): EdgeStyle {
  const written = entry["kind"] ?? entry["style"] ?? entry["type"];
  return nameOf(written, EDGE_KINDS, EDGE_KIND_ALIASES, `${where}.kind`, '"sync" used', out) ?? "sync";
}

function arrowsOf(entry: Bag, where: string, out: Report): GraphEdge["arrows"] {
  return nameOf(entry["arrows"], ARROWS, {}, `${where}.arrows`, '"end" used', out) ?? "end";
}

function readGraph(type: GraphType, bag: Bag, out: Report): GraphSpec | undefined {
  checkKeys(bag, "graph", "spec", out);
  const rawNodes = listOf(bag["nodes"] ?? bag["states"] ?? bag["steps"]);
  const rawEdges = listOf(bag["edges"] ?? bag["transitions"] ?? bag["links"]);
  if (out.tooMany("nodes", rawNodes.length, LIMITS.nodes)) return undefined;
  if (out.tooMany("edges", rawEdges.length, LIMITS.edges)) return undefined;
  const { groups, members } = readGroups(bag, out);
  if (out.failed) return undefined;
  const groupIndex = new Map<string, number>();
  for (let k = 0; k < groups.length; k++) groupIndex.set(groups[k]!.id, k);

  const nodes: GraphNode[] = [];
  const nodeIndex = new Map<string, number>();
  const addNode = (id: string, label: string, detail: string, kind: string, tone: HueName | undefined, group: number): number => {
    nodeIndex.set(id, nodes.length);
    nodes.push({ id, label, detail, kind, tone, group });
    return nodes.length - 1;
  };
  for (let k = 0; k < rawNodes.length; k++) {
    const entry = rawNodes[k];
    const where = `nodes[${k}]`;
    if (typeof entry === "string") {
      const id = textOf(entry, LIMITS.label);
      if (id !== "" && !nodeIndex.has(id)) addNode(id, id, "", "", undefined, members.get(id) ?? -1);
      continue;
    }
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "node", where, out);
    const id = textOf(entry["id"], LIMITS.label) || firstText(entry, ["label", "name"], LIMITS.label);
    if (id === "") {
      out.leftOut(where, "has no id and no label; left out");
      continue;
    }
    if (nodeIndex.has(id) || groupIndex.has(id)) {
      out.leftOut(where, `the id "${quoted(id)}" is already used; left out`);
      continue;
    }
    const groupName = textOf(entry["group"], LIMITS.label);
    let group = members.get(id) ?? -1;
    if (groupName !== "") {
      const at = groupIndex.get(groupName);
      if (at === undefined) out.warn(`${where}.group`, `"${quoted(groupName)}" is not a group; ignored`);
      else group = at;
    }
    const label = firstText(entry, ["label", "name"], LIMITS.label) || id;
    const detail = firstText(entry, ["note", "detail", "subtitle", "description"], LIMITS.label);
    addNode(id, label, detail, wordOf(entry["kind"] ?? entry["type"]), toneOf(entry, where, out), group);
  }

  const edges: GraphEdge[] = [];
  /** The index of what `name` stands for at one end of an edge, making a node for a name not seen before. */
  const endOf = (name: string, end: "from" | "to", where: string): number | undefined => {
    if (type === "state" && (name === "*" || name === "[*]")) {
      const id = end === "from" ? "[initial]" : "[final]";
      const kind = end === "from" ? "initial" : "final";
      return nodeIndex.get(id) ?? addNode(id, "", "", kind, undefined, -1);
    }
    const node = nodeIndex.get(name);
    if (node !== undefined) return node;
    const group = groupIndex.get(name);
    // A group's end is kept negative until the nodes are counted: nodes can still be added.
    if (group !== undefined) return -(group + 1);
    if (nodes.length >= LIMITS.nodes) return undefined;
    out.warn(`${where}.${end}`, `"${quoted(name)}" is not a node; one was made for it`);
    return addNode(name, name, "", "", undefined, -1);
  };
  for (let k = 0; k < rawEdges.length; k++) {
    const entry = rawEdges[k];
    const where = `edges[${k}]`;
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "edge", where, out);
    const fromName = firstText(entry, ["from", "source"], LIMITS.label);
    const toName = firstText(entry, ["to", "target"], LIMITS.label);
    if (fromName === "" || toName === "") {
      out.leftOut(where, 'needs both "from" and "to"; left out');
      continue;
    }
    const from = endOf(fromName, "from", where);
    const to = endOf(toName, "to", where);
    if (from === undefined || to === undefined) continue;
    edges.push({ id: textOf(entry["id"], LIMITS.label), from, to, label: firstText(entry, ["label", "text", "on"], LIMITS.label), style: styleOf(entry, where, out), arrows: arrowsOf(entry, where, out) });
  }
  for (const edge of edges) {
    edge.from = settleEnd(edge.from, nodes.length);
    edge.to = settleEnd(edge.to, nodes.length);
  }
  if (nodes.length === 0) {
    out.error("nodes", `a ${type} diagram needs a list of { "id", "label" }`);
    return undefined;
  }
  const direction = nameOf(bag["direction"], DIRECTIONS, DIRECTION_ALIASES, "direction", "the engine chooses", out);
  return { type, ...titlesOf(bag), direction, nodes, groups, edges };
}

function settleEnd(end: number, nodeCount: number): number {
  if (end >= 0) return end;
  return nodeCount + (-end - 1);
}

function readSequence(bag: Bag, out: Report): SequenceSpec | undefined {
  checkKeys(bag, "sequence", "spec", out);
  const rawParticipants = listOf(bag["participants"] ?? bag["actors"]);
  const rawSteps = listOf(bag["messages"] ?? bag["steps"]);
  if (out.tooMany("participants", rawParticipants.length, LIMITS.participants)) return undefined;
  if (out.tooMany("messages", rawSteps.length, LIMITS.messages)) return undefined;
  const participants: SequenceParticipant[] = [];
  const index = new Map<string, number>();
  const add = (id: string, label: string, kind: string): number => {
    index.set(id, participants.length);
    participants.push({ id, label, kind });
    return participants.length - 1;
  };
  for (let k = 0; k < rawParticipants.length; k++) {
    const entry = rawParticipants[k];
    const where = `participants[${k}]`;
    if (typeof entry === "string") {
      const id = textOf(entry, LIMITS.label);
      if (id !== "" && !index.has(id)) add(id, id, "");
      continue;
    }
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "participant", where, out);
    const id = textOf(entry["id"], LIMITS.label) || firstText(entry, ["label", "name"], LIMITS.label);
    if (id === "" || index.has(id)) {
      out.leftOut(where, "has no id of its own; left out");
      continue;
    }
    add(id, firstText(entry, ["label", "name"], LIMITS.label) || id, wordOf(entry["kind"] ?? entry["type"]));
  }
  const find = (name: string, where: string): number | undefined => {
    const at = index.get(name);
    if (at !== undefined) return at;
    if (name === "" || participants.length >= LIMITS.participants) return undefined;
    out.warn(where, `"${quoted(name)}" is not a participant; one was made for it`);
    return add(name, name, "");
  };
  const steps: SequenceStep[] = [];
  for (let k = 0; k < rawSteps.length; k++) {
    const entry = rawSteps[k];
    const where = `messages[${k}]`;
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "message", where, out);
    const note = textOf(entry["note"], LIMITS.note);
    if (note !== "") {
      const over: number[] = [];
      const names = Array.isArray(entry["over"]) ? entry["over"] : [entry["over"]];
      for (const name of names) {
        const at = find(textOf(name, LIMITS.label), `${where}.over`);
        if (at !== undefined && !over.includes(at)) over.push(at);
      }
      steps.push({ type: "note", id: textOf(entry["id"], LIMITS.label), text: note, over });
      continue;
    }
    const from = find(firstText(entry, ["from", "source"], LIMITS.label), `${where}.from`);
    const to = find(firstText(entry, ["to", "target"], LIMITS.label), `${where}.to`);
    if (from === undefined || to === undefined) {
      out.leftOut(where, 'needs both "from" and "to"; left out');
      continue;
    }
    const written = entry["kind"] ?? entry["type"] ?? entry["style"];
    const kind = nameOf(written, MESSAGE_KINDS, MESSAGE_KIND_ALIASES, `${where}.kind`, '"sync" used', out) ?? "sync";
    steps.push({ type: "message", id: textOf(entry["id"], LIMITS.label), from, to, label: firstText(entry, ["label", "text"], LIMITS.label), kind });
  }
  if (participants.length === 0) {
    out.error("participants", 'a sequence diagram needs participants and "messages": [{ "from", "to", "label" }]');
    return undefined;
  }
  return { type: "sequence", ...titlesOf(bag), participants, steps };
}

function readSeries(bag: Bag, out: Report): ChartSeries[] {
  const raw = listOf(bag["series"]);
  if (out.tooMany("series", raw.length, LIMITS.series)) return [];
  const series: ChartSeries[] = [];
  let dropped = 0;
  for (let k = 0; k < raw.length; k++) {
    const entry = raw[k];
    const where = `series[${k}]`;
    if (!isBag(entry)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    checkKeys(entry, "series", where, out);
    const name = firstText(entry, ["label", "name"], LIMITS.label);
    const rawValues = listOf(entry["values"] ?? entry["data"]);
    const rawPoints = listOf(entry["points"] ?? entry["data"]);
    if (out.tooMany(`${where}.values`, Math.max(rawValues.length, rawPoints.length), LIMITS.points)) return [];
    const values: (number | undefined)[] = [];
    const points: { x: number; y: number }[] = [];
    for (const value of rawValues) {
      if (Array.isArray(value) || isBag(value)) break;
      const number = numberOf(value);
      if (number === undefined && value !== null) dropped += 1;
      values.push(number);
    }
    for (const point of rawPoints) {
      let x: number | undefined;
      let y: number | undefined;
      if (Array.isArray(point)) {
        x = numberOf(point[0]);
        y = numberOf(point[1]);
      } else if (isBag(point)) {
        x = numberOf(point["x"]);
        y = numberOf(point["y"]);
      } else {
        break;
      }
      if (x === undefined || y === undefined) dropped += 1;
      else points.push({ x, y });
    }
    series.push({ name, values, points });
  }
  if (dropped > 0) out.leftOut("series", `${dropped} value(s) are not finite numbers; left out`);
  return series;
}

function pairOf(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value)) return undefined;
  const low = numberOf(value[0]);
  const high = numberOf(value[1]);
  if (low === undefined || high === undefined || !(low < high)) return undefined;
  return [low, high];
}

function readChart(type: ChartType, bag: Bag, out: Report): ChartSpec | undefined {
  checkKeys(bag, "chart", "spec", out);
  const spec: ChartSpec = {
    type,
    ...titlesOf(bag),
    source: textOf(bag["source"], LIMITS.title),
    xLabel: textOf(bag["xLabel"], LIMITS.label),
    yLabel: textOf(bag["yLabel"], LIMITS.label),
    unit: textOf(bag["unit"], 6),
    categories: [],
    xValues: [],
    series: [],
    stacked: bag["stacked"] === true,
    trend: bag["trend"] === true,
    slices: [],
    values: [],
    bins: undefined,
    functions: [],
    domain: pairOf(bag["domain"]) ?? [-10, 10],
    range: pairOf(bag["range"]),
  };
  const rawX = listOf(bag["x"] ?? bag["categories"]);
  if (out.tooMany("x", rawX.length, type === "bar" ? LIMITS.categories : LIMITS.points)) return undefined;
  const allNumbers = rawX.length > 0 && rawX.every((value) => typeof value === "number" && Number.isFinite(value));
  if (allNumbers && type !== "bar") spec.xValues = rawX as number[];
  else spec.categories = rawX.map((value) => textOf(value, LIMITS.label));
  spec.series = readSeries(bag, out);
  if (out.failed) return undefined;

  if (type === "pie" || type === "donut") {
    const rawSlices = listOf(bag["slices"] ?? bag["data"]);
    if (out.tooMany("slices", rawSlices.length, LIMITS.slices)) return undefined;
    for (let k = 0; k < rawSlices.length; k++) {
      const entry = rawSlices[k];
      if (!isBag(entry)) continue;
      checkKeys(entry, "slice", `slices[${k}]`, out);
      const value = numberOf(entry["value"]);
      if (value === undefined || value <= 0) {
        out.leftOut(`slices[${k}].value`, "must be a number above 0; slice left out");
        continue;
      }
      spec.slices.push({ label: firstText(entry, ["label", "name"], LIMITS.label), value });
    }
    if (spec.slices.length === 0) {
      out.error("slices", `a ${type} chart needs [{ "label", "value" }] with values above 0`);
      return undefined;
    }
    return spec;
  }
  if (type === "histogram") {
    const rawValues = listOf(bag["values"] ?? bag["data"]);
    if (out.tooMany("values", rawValues.length, LIMITS.histogramValues)) return undefined;
    for (const value of rawValues) {
      const number = numberOf(value);
      if (number !== undefined) spec.values.push(number);
    }
    const bins = numberOf(bag["bins"]);
    if (bins !== undefined) spec.bins = Math.max(2, Math.min(40, Math.round(bins)));
    if (spec.values.length === 0) {
      out.error("values", "a histogram needs a list of numbers");
      return undefined;
    }
    return spec;
  }
  if (type === "plot") {
    const rawFunctions = listOf(bag["functions"]);
    if (out.tooMany("functions", rawFunctions.length, LIMITS.functions)) return undefined;
    for (let k = 0; k < rawFunctions.length; k++) {
      const entry = rawFunctions[k];
      let expr = "";
      let label = "";
      if (typeof entry === "string") expr = entry;
      else if (isBag(entry)) {
        checkKeys(entry, "fn", `functions[${k}]`, out);
        expr = typeof entry["expr"] === "string" ? entry["expr"] : "";
        label = firstText(entry, ["label", "name"], LIMITS.label);
      }
      expr = expr.trim();
      if (expr === "") continue;
      if (expr.length > LIMITS.expression) {
        out.leftOut(`functions[${k}].expr`, `is longer than ${LIMITS.expression} characters; left out`);
        continue;
      }
      spec.functions.push({ label: label || expr, expr });
    }
    if (spec.functions.length === 0) {
      out.error("functions", 'a plot needs [{ "label", "expr": "sin(x)" }]');
      return undefined;
    }
    return spec;
  }
  const hasData = spec.series.some((series) => series.values.some((v) => v !== undefined) || series.points.length > 0);
  if (!hasData) {
    out.error("series", `a ${type} chart needs [{ "name", "values": [numbers] }]`);
    return undefined;
  }
  return spec;
}

/** The spec's type as one of the engine's own words, or "" when it names none. */
export function typeOf(bag: Bag, out: Report): string {
  let type = wordOf(bag["type"]);
  type = TYPE_ALIASES[type] ?? type;
  if (type === "chart") type = wordOf(bag["chart"]);
  if ((ALL_TYPES as readonly string[]).includes(type)) return type;
  // A spec that forgot its type but has the parts of an illustration can only be one.
  if (type === "" && (Array.isArray(bag["parts"]) || Array.isArray(bag["panels"]))) {
    out.warn("type", 'missing; read as "figure" because the spec has parts');
    return "figure";
  }
  if (type === "" && Array.isArray(bag["solids"])) {
    out.warn("type", 'missing; read as "solid" because the spec has solids');
    return "solid";
  }
  return "";
}

/**
 * Whether this build reads the spec's version of the format. A spec that names none is version 1, as every spec
 * written before the field existed is. A version this build does not know is refused whole: a later format may
 * mean something else by the same keys, and half a figure drawn from a guess is worse than none.
 */
function readVersion(bag: Bag, out: Report): boolean {
  const written = bag["version"];
  if (written === undefined) return true;
  if (typeof written === "number" && VERSIONS_READ.includes(written)) return true;
  const reads = `this build reads version ${VERSIONS_READ.join(", ")}`;
  // The number written as text is still that number; anything else that is text is not a version at all.
  const version = typeof written === "string" && /^\s*\d+(\.0+)?\s*$/.test(written) ? Number(written) : written;
  if (typeof version === "number" && VERSIONS_READ.includes(version)) {
    out.warn("version", `is text; write the number ${version}`);
    return true;
  }
  if (typeof version === "number" && version > FORMAT_VERSION) {
    out.error("version", `${quoted(String(written))} is a later version of the format than this build reads; ${reads}: write the spec as version ${FORMAT_VERSION}, or use a newer build`);
    return false;
  }
  out.error("version", `must be the number ${VERSIONS_READ.join(" or ")}, or left out; ${reads}`);
  return false;
}

/** Reads a spec given as JSON text or as the value parsed from it, saying what it found into `out`. */
export function readSpec(input: unknown, out: Report): FigureSpec | undefined {
  let value = input;
  if (typeof input === "string") {
    if (input.length > LIMITS.input) {
      out.error("spec", `is ${input.length} characters; the limit is ${LIMITS.input}`);
      return undefined;
    }
    const read = readJson(input);
    if (!read.ok) {
      out.error("spec", read.message);
      return undefined;
    }
    for (const repair of read.repairs) out.warn("spec", `repaired: ${repair}`);
    value = read.value;
  }
  if (!isBag(value)) {
    out.error("spec", 'must be a JSON object with a "type"');
    return undefined;
  }
  const type = typeOf(value, out);
  let spec: FigureSpec | undefined;
  if (!readVersion(value, out)) return undefined;
  if ((GRAPH_TYPES as readonly string[]).includes(type)) spec = readGraph(type as GraphType, value, out);
  else if (type === "sequence") spec = readSequence(value, out);
  else if ((CHART_TYPES as readonly string[]).includes(type)) spec = readChart(type as ChartType, value, out);
  else if (type === "figure") spec = readIllustration(value, out);
  else if (type === "solid") spec = readSolidScene(value, out);
  else out.error("type", `must be one of: ${ALL_TYPES.join(", ")}`);
  if (out.failed) return undefined;
  // Motion is read last and never refuses a figure: a step that cannot be read is left out of a still that stands.
  if (spec !== undefined) spec.motion = readMotion(value, spec, out);
  return spec;
}

/** Reads a spec on its own, for a caller that wants to check one without drawing it. */
export function parseSpec(input: unknown): Parsed {
  const out = new Report();
  const spec = readSpec(input, out);
  return { spec, errors: out.errors, warnings: out.warnings };
}
