import { readIllustration } from "./figure/validate.ts";
import type { Figure } from "./figure/types.ts";
import {
  ALL_TYPES,
  ARROWS,
  BOUNDS,
  CHART_TYPES,
  COLOR_ALIASES,
  COLORS,
  DIRECTION_ALIASES,
  DIRECTIONS,
  EDGE_KIND_ALIASES,
  EDGE_KINDS,
  FLOW_KIND_ALIASES,
  FLOW_KINDS,
  FORMAT_VERSION,
  GRAPH_TYPES,
  MESSAGE_KIND_ALIASES,
  MESSAGE_KINDS,
  OBJECTS,
  type ObjectName,
  ROLE_KIND_ALIASES,
  ROLE_KINDS,
  STATE_KIND_ALIASES,
  STATE_KINDS,
  TYPE_ALIASES,
  VERSIONS_READ,
} from "./format.ts";
import { LIMITS } from "./limits.ts";
import { type Bag, isBag, listOf, numberOf, textOf, wordOf } from "./read.ts";
import { clamped, Entry, NO_ALIASES, readName, titlesOf } from "./reading.ts";
import { readJson } from "./repair.ts";
import { quoted, Report, shown } from "./report.ts";
import { type MotionDraft, readMotion } from "./motion/steps.ts";
import type { Scene3 } from "./solid/types.ts";
import { readSolidScene } from "./solid/validate.ts";
import { HUE_OF, type HueName } from "./theme.ts";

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
  | { type: "message"; id: string; from: number; to: number; label: string; /** A line of smaller text under the label. */ note: string; kind: "sync" | "reply" | "async" }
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
  /** The hue the spec asked for; the theme's next one when it asked for none. */
  hue: HueName | undefined;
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


function open(bag: Bag, kind: ObjectName, where: string, out: Report): Entry {
  return new Entry(bag, OBJECTS[kind], where, out);
}

function colorOf(entry: Entry, out: Report): HueName | undefined {
  const color = readName(entry, "color", COLORS, COLOR_ALIASES, "the usual colour is used", out);
  if (color === undefined) return undefined;
  return HUE_OF[color];
}

const KIND_LISTS = {
  architecture: { names: ROLE_KINDS, aliases: ROLE_KIND_ALIASES, instead: "drawn as a service, or what its label suggests" },
  flow: { names: FLOW_KINDS, aliases: FLOW_KIND_ALIASES, instead: "drawn as a step" },
  state: { names: STATE_KINDS, aliases: STATE_KIND_ALIASES, instead: "drawn as a state" },
} as const;

/** What a node is, as one of the names its type of diagram has; nothing for a word that is none of them. */
function nodeKindOf(entry: Entry, type: GraphType, out: Report): string {
  const list = KIND_LISTS[type];
  return readName<string>(entry, "kind", list.names, list.aliases, list.instead, out) ?? "";
}

function roleKindOf(entry: Entry, out: Report): string {
  return readName<string>(entry, "kind", ROLE_KINDS, ROLE_KIND_ALIASES, KIND_LISTS.architecture.instead, out) ?? "";
}

/**
 * Writes down the id of a node, a group or a participant. Where it has no label its id is its label: an id that
 * had to be respelt to be one is then written as the label too, so the name that is drawn stays the one given.
 */
function putId(entry: Entry, id: string, out: Report): void {
  const written = out.ids.declare(id);
  entry.put("id", written);
  if (written !== id && entry.text("label", LIMITS.label) === "") entry.put("label", id);
}

function readGroups(top: Entry, out: Report): { groups: GraphGroup[]; members: Map<string, number>; written: Bag[] } {
  const raw = listOf(top.raw("groups"));
  const groups: GraphGroup[] = [];
  const written: Bag[] = [];
  const members = new Map<string, number>();
  if (out.tooMany("groups", raw.length, LIMITS.groups)) return { groups, members, written };
  const parents: string[] = [];
  const entries: Entry[] = [];
  const index = new Map<string, number>();
  for (let k = 0; k < raw.length; k++) {
    const bag = raw[k];
    const where = `groups[${k}]`;
    if (!isBag(bag)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(bag, "group", where, out);
    const id = textOf(entry.raw("id"), LIMITS.label);
    if (id === "" || index.has(id)) {
      out.leftOut(where, "has no id of its own; left out");
      continue;
    }
    putId(entry, id, out);
    index.set(id, groups.length);
    groups.push({ id, label: entry.text("label", LIMITS.label) || id, parent: -1, tone: colorOf(entry, out) });
    parents.push(textOf(entry.raw("parent"), LIMITS.label));
    entries.push(entry);
    if (entry.canon !== undefined) written.push(entry.canon);
    // A group may list its members instead of each node naming its group.
    for (const member of listOf(entry.other("nodes"))) {
      const name = textOf(member, LIMITS.label);
      if (name !== "") members.set(name, groups.length - 1);
    }
  }
  for (let k = 0; k < groups.length; k++) {
    const parent = parents[k] ?? "";
    if (parent === "") continue;
    const at = index.get(parent);
    if (at === undefined) out.warn(`group "${quoted(groups[k]!.id)}"`, `its parent "${quoted(parent)}" is not a group; ignored`);
    else if (at !== k) {
      groups[k]!.parent = at;
      entries[k]!.put("parent", out.ids.declare(parent));
    }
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
      return { groups: [], members, written: [] };
    }
  }
  return { groups, members, written };
}

/**
 * In a diagram `steps` is also read as another word for its nodes, and in a sequence for its messages: only when
 * the figure has no list under the list's own name.
 */
function listOrSteps(top: Entry, key: string): unknown[] {
  const own = top.raw(key);
  if (own !== undefined) return listOf(own);
  return listOf(top.bag["steps"]);
}

function readGraph(type: GraphType, bag: Bag, out: Report): GraphSpec | undefined {
  const top = open(bag, "graph", "spec", out);
  const rawNodes = listOrSteps(top, "nodes");
  const rawEdges = listOf(top.raw("edges"));
  if (out.tooMany("nodes", rawNodes.length, LIMITS.nodes)) return undefined;
  if (out.tooMany("edges", rawEdges.length, LIMITS.edges)) return undefined;
  const { groups, members, written: writtenGroups } = readGroups(top, out);
  if (out.failed) return undefined;
  const groupIndex = new Map<string, number>();
  for (let k = 0; k < groups.length; k++) groupIndex.set(groups[k]!.id, k);

  const nodes: GraphNode[] = [];
  const writtenNodes: Bag[] = [];
  const nodeIndex = new Map<string, number>();
  const addNode = (node: GraphNode, written: Bag): number => {
    nodeIndex.set(node.id, nodes.length);
    nodes.push(node);
    writtenNodes.push(written);
    return nodes.length - 1;
  };
  /** A node the spec gave only a name for: the name is its id and its label. */
  const addNamed = (name: string, kind: string, group: number): number => {
    const id = out.ids.declare(name);
    const written: Bag = { id };
    if (id !== name) written["label"] = name;
    if (group !== -1) written["group"] = out.ids.declare(groups[group]!.id);
    return addNode({ id: name, label: name, detail: "", kind, tone: undefined, group }, written);
  };
  for (let k = 0; k < rawNodes.length; k++) {
    const raw = rawNodes[k];
    const where = `nodes[${k}]`;
    if (typeof raw === "string") {
      const id = textOf(raw, LIMITS.label);
      if (id !== "" && !nodeIndex.has(id)) addNamed(id, "", members.get(id) ?? -1);
      continue;
    }
    if (!isBag(raw)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(raw, "node", where, out);
    const label = entry.text("label", LIMITS.label);
    const id = textOf(entry.raw("id"), LIMITS.label) || label;
    if (id === "") {
      out.leftOut(where, "has no id and no label; left out");
      continue;
    }
    if (nodeIndex.has(id) || groupIndex.has(id)) {
      out.leftOut(where, `the id "${quoted(id)}" is already used; left out`);
      continue;
    }
    putId(entry, id, out);
    const groupName = textOf(entry.raw("group"), LIMITS.label);
    let group = members.get(id) ?? -1;
    if (groupName !== "") {
      const at = groupIndex.get(groupName);
      if (at === undefined) out.warn(`${where}.group`, `"${quoted(groupName)}" is not a group; ignored`);
      else group = at;
    }
    if (group !== -1) entry.put("group", out.ids.declare(groups[group]!.id));
    const node: GraphNode = { id, label: label || id, detail: entry.text("note", LIMITS.label), kind: nodeKindOf(entry, type, out), tone: colorOf(entry, out), group };
    addNode(node, entry.canon ?? {});
  }

  const edges: GraphEdge[] = [];
  const writtenEdges: Bag[] = [];
  /** The index of what `name` stands for at one end of an edge, making a node for a name not seen before. */
  const endOf = (name: string, end: "from" | "to", where: string): number | undefined => {
    if (type === "state" && (name === "*" || name === "[*]")) {
      const id = end === "from" ? "[initial]" : "[final]";
      const kind = end === "from" ? "initial" : "final";
      const made = nodeIndex.get(id);
      if (made !== undefined) return made;
      // The dot a state diagram starts at and the ring it ends in are made by the engine: no spec lists them.
      nodeIndex.set(id, nodes.length);
      nodes.push({ id, label: "", detail: "", kind, tone: undefined, group: -1 });
      return nodes.length - 1;
    }
    const node = nodeIndex.get(name);
    if (node !== undefined) return node;
    const group = groupIndex.get(name);
    // A group's end is kept negative until the nodes are counted: nodes can still be added.
    if (group !== undefined) return -(group + 1);
    if (nodes.length >= LIMITS.nodes) return undefined;
    out.warn(`${where}.${end}`, `"${quoted(name)}" is not a node; one was made for it`);
    return addNamed(name, "", -1);
  };
  const writtenEnd = (name: string): string => {
    if (type === "state" && (name === "*" || name === "[*]")) return "*";
    return out.ids.declare(name);
  };
  for (let k = 0; k < rawEdges.length; k++) {
    const raw = rawEdges[k];
    const where = `edges[${k}]`;
    if (!isBag(raw)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(raw, "edge", where, out);
    const fromName = textOf(entry.raw("from"), LIMITS.label);
    const toName = textOf(entry.raw("to"), LIMITS.label);
    if (fromName === "" || toName === "") {
      out.leftOut(where, 'needs both "from" and "to"; left out');
      continue;
    }
    const from = endOf(fromName, "from", where);
    const to = endOf(toName, "to", where);
    if (from === undefined || to === undefined) continue;
    entry.put("from", writtenEnd(fromName));
    entry.put("to", writtenEnd(toName));
    const id = textOf(entry.raw("id"), LIMITS.label);
    if (id !== "") entry.put("id", out.ids.declare(id));
    const style = readName(entry, "kind", EDGE_KINDS, EDGE_KIND_ALIASES, '"sync" used', out) ?? "sync";
    const arrows = readName(entry, "arrows", ARROWS, NO_ALIASES, '"end" used', out) ?? "end";
    edges.push({ id, from, to, label: entry.text("label", LIMITS.label), style, arrows });
    if (entry.canon !== undefined) writtenEdges.push(entry.canon);
  }
  engineNodesLast(nodes, edges);
  for (const edge of edges) {
    edge.from = settleEnd(edge.from, nodes.length);
    edge.to = settleEnd(edge.to, nodes.length);
  }
  if (nodes.length === 0) {
    out.error("nodes", `${article(type)} ${type} diagram needs a list of { "id", "label" }`);
    return undefined;
  }
  const direction = readName(top, "direction", DIRECTIONS, DIRECTION_ALIASES, "the engine chooses", out);
  const titles = titlesOf(top);
  top.put("nodes", writtenNodes);
  if (writtenEdges.length > 0) top.put("edges", writtenEdges);
  if (writtenGroups.length > 0) top.put("groups", writtenGroups);
  out.spec = top.canon;
  return { type, ...titles, direction, nodes, groups, edges };
}

/**
 * Puts the dot a state diagram starts at and the ring it ends in after every node of the spec, whenever they were
 * made. A node made for a name an edge used then stands where it would if the spec had listed it, so a spec and
 * its strict form, which does list it, are laid out and painted in one order.
 */
function engineNodesLast(nodes: GraphNode[], edges: GraphEdge[]): void {
  const made = (node: GraphNode): boolean => node.id === "[initial]" || node.id === "[final]";
  const order = [...nodes.keys()].filter((k) => !made(nodes[k]!)).concat([...nodes.keys()].filter((k) => made(nodes[k]!)));
  if (order.every((from, to) => from === to)) return;
  const placeOf = new Map<number, number>();
  order.forEach((from, to) => placeOf.set(from, to));
  const moved = order.map((from) => nodes[from]!);
  nodes.splice(0, nodes.length, ...moved);
  for (const edge of edges) {
    // An end below zero is a group's, settled once the nodes are counted.
    if (edge.from >= 0) edge.from = placeOf.get(edge.from) ?? edge.from;
    if (edge.to >= 0) edge.to = placeOf.get(edge.to) ?? edge.to;
  }
}

export function article(word: string): string {
  if (/^[aeiou]/.test(word)) return "an";
  return "a";
}

function settleEnd(end: number, nodeCount: number): number {
  if (end >= 0) return end;
  return nodeCount + (-end - 1);
}

function readSequence(bag: Bag, out: Report): SequenceSpec | undefined {
  const top = open(bag, "sequence", "spec", out);
  const rawParticipants = listOf(top.raw("participants"));
  const rawSteps = listOrSteps(top, "messages");
  if (out.tooMany("participants", rawParticipants.length, LIMITS.participants)) return undefined;
  if (out.tooMany("messages", rawSteps.length, LIMITS.messages)) return undefined;
  const participants: SequenceParticipant[] = [];
  const writtenParticipants: Bag[] = [];
  const index = new Map<string, number>();
  const add = (who: SequenceParticipant, written: Bag): number => {
    index.set(who.id, participants.length);
    participants.push(who);
    writtenParticipants.push(written);
    return participants.length - 1;
  };
  const addNamed = (name: string): number => {
    const id = out.ids.declare(name);
    const written: Bag = { id };
    if (id !== name) written["label"] = name;
    return add({ id: name, label: name, kind: "" }, written);
  };
  for (let k = 0; k < rawParticipants.length; k++) {
    const raw = rawParticipants[k];
    const where = `participants[${k}]`;
    if (typeof raw === "string") {
      const id = textOf(raw, LIMITS.label);
      if (id !== "" && !index.has(id)) addNamed(id);
      continue;
    }
    if (!isBag(raw)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(raw, "participant", where, out);
    const label = entry.text("label", LIMITS.label);
    const id = textOf(entry.raw("id"), LIMITS.label) || label;
    if (id === "" || index.has(id)) {
      out.leftOut(where, "has no id of its own; left out");
      continue;
    }
    putId(entry, id, out);
    add({ id, label: label || id, kind: roleKindOf(entry, out) }, entry.canon ?? {});
  }
  const find = (name: string, where: string): number | undefined => {
    const at = index.get(name);
    if (at !== undefined) return at;
    if (name === "" || participants.length >= LIMITS.participants) return undefined;
    out.warn(where, `"${quoted(name)}" is not a participant; one was made for it`);
    return addNamed(name);
  };
  const steps: SequenceStep[] = [];
  const writtenSteps: Bag[] = [];
  for (let k = 0; k < rawSteps.length; k++) {
    const raw = rawSteps[k];
    const where = `messages[${k}]`;
    if (!isBag(raw)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(raw, "message", where, out);
    const id = textOf(entry.raw("id"), LIMITS.label);
    const fromName = textOf(entry.raw("from"), LIMITS.label);
    const toName = textOf(entry.raw("to"), LIMITS.label);
    // With both ends it is a call from one to the other, whatever else it carries; a note of its own has neither.
    if (fromName === "" && toName === "") {
      const text = entry.text("note", LIMITS.note);
      if (text === "") {
        out.leftOut(where, 'needs "from" and "to", or a "note"; left out');
        continue;
      }
      const over: number[] = [];
      for (const name of namesOf(entry.raw("over"))) {
        const at = find(name, `${where}.over`);
        if (at !== undefined && !over.includes(at)) over.push(at);
      }
      entry.put("over", over.map((at) => out.ids.declare(participants[at]!.id)));
      if (id !== "") entry.put("id", out.ids.declare(id));
      steps.push({ type: "note", id, text, over });
      if (entry.canon !== undefined) writtenSteps.push(entry.canon);
      continue;
    }
    const from = find(fromName, `${where}.from`);
    const to = find(toName, `${where}.to`);
    if (from === undefined || to === undefined) {
      out.leftOut(where, 'needs both "from" and "to"; left out');
      continue;
    }
    if (entry.raw("over") !== undefined) out.warn(`${where}.over`, 'goes with a note that has no "from" and "to"; ignored');
    entry.put("from", out.ids.declare(participants[from]!.id));
    entry.put("to", out.ids.declare(participants[to]!.id));
    if (id !== "") entry.put("id", out.ids.declare(id));
    const kind = readName(entry, "kind", MESSAGE_KINDS, MESSAGE_KIND_ALIASES, '"sync" used', out) ?? "sync";
    steps.push({ type: "message", id, from, to, label: entry.text("label", LIMITS.label), note: entry.text("note", LIMITS.note), kind });
    if (entry.canon !== undefined) writtenSteps.push(entry.canon);
  }
  if (participants.length === 0) {
    out.error("participants", 'a sequence diagram needs participants and "messages": [{ "from", "to", "label" }]');
    return undefined;
  }
  const titles = titlesOf(top);
  top.put("participants", writtenParticipants);
  if (writtenSteps.length > 0) top.put("messages", writtenSteps);
  out.spec = top.canon;
  return { type: "sequence", ...titles, participants, steps };
}

/** The names in a value that is one name or a list of them. */
function namesOf(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  const names: string[] = [];
  for (const entry of list) {
    const name = textOf(entry, LIMITS.label);
    if (name !== "") names.push(name);
  }
  return names;
}

function readSeries(top: Entry, out: Report): { series: ChartSeries[]; written: Bag[] } {
  const raw = listOf(top.raw("series"));
  if (out.tooMany("series", raw.length, LIMITS.series)) return { series: [], written: [] };
  const series: ChartSeries[] = [];
  const written: Bag[] = [];
  let dropped = 0;
  for (let k = 0; k < raw.length; k++) {
    const bag = raw[k];
    const where = `series[${k}]`;
    if (!isBag(bag)) {
      out.leftOut(where, "is not an object; left out");
      continue;
    }
    const entry = open(bag, "series", where, out);
    const name = entry.text("label", LIMITS.label);
    // A series' numbers may also be under `data`: plain values, or points.
    const rawValues = listOf(entry.raw("values") ?? entry.other("data"));
    const rawPoints = listOf(entry.raw("points") ?? entry.other("data"));
    if (out.tooMany(`${where}.values`, Math.max(rawValues.length, rawPoints.length), LIMITS.points)) return { series: [], written: [] };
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
    if (values.length > 0) entry.put("values", values.map((value) => value ?? null));
    if (points.length > 0) entry.put("points", points.map((point) => [point.x, point.y]));
    series.push({ name, hue: colorOf(entry, out), values, points });
    if (entry.canon !== undefined) written.push(entry.canon);
  }
  if (dropped > 0) out.leftOut("series", `${dropped} value(s) are not finite numbers; left out`);
  return { series, written };
}

/** A span of the x or the y axis as `[low, high]`; nothing, and a word about it, when it is not one. */
function spanOf(top: Entry, key: string, out: Report): [number, number] | undefined {
  const value = top.raw(key);
  if (value === undefined) return undefined;
  const low = Array.isArray(value) ? numberOf(value[0]) : undefined;
  const high = Array.isArray(value) ? numberOf(value[1]) : undefined;
  if (low === undefined || high === undefined) {
    out.warn(key, "must be [low, high]; ignored");
    return undefined;
  }
  if (!(low < high)) {
    out.warn(key, `[${low}, ${high}] does not run from a lower number to a higher one; ignored`);
    return undefined;
  }
  top.put(key, [low, high]);
  return [low, high];
}

function flagOf(top: Entry, key: string): boolean {
  const value = top.raw(key);
  if (typeof value === "boolean") top.put(key, value);
  return value === true;
}

function readChart(type: ChartType, bag: Bag, out: Report): ChartSpec | undefined {
  const top = open(bag, "chart", "spec", out);
  const spec: ChartSpec = {
    type,
    ...titlesOf(top),
    source: top.text("source", LIMITS.title),
    xLabel: top.text("xLabel", LIMITS.label),
    yLabel: top.text("yLabel", LIMITS.label),
    unit: top.text("unit", 6),
    categories: [],
    xValues: [],
    series: [],
    stacked: flagOf(top, "stacked"),
    trend: flagOf(top, "trend"),
    slices: [],
    values: [],
    bins: undefined,
    functions: [],
    domain: spanOf(top, "domain", out) ?? [-10, 10],
    range: spanOf(top, "range", out),
  };
  out.spec = top.canon;
  const rawX = listOf(top.raw("x"));
  if (out.tooMany("x", rawX.length, type === "bar" ? LIMITS.categories : LIMITS.points)) return undefined;
  const allNumbers = rawX.length > 0 && rawX.every((value) => typeof value === "number" && Number.isFinite(value));
  if (allNumbers && type !== "bar") spec.xValues = rawX as number[];
  else spec.categories = rawX.map((value) => textOf(value, LIMITS.label));
  if (rawX.length > 0) top.put("x", spec.xValues.length > 0 ? spec.xValues : spec.categories);
  const { series, written } = readSeries(top, out);
  spec.series = series;
  if (written.length > 0) top.put("series", written);
  if (out.failed) return undefined;

  if (type === "pie" || type === "donut") {
    const rawSlices = listOf(top.raw("slices") ?? top.other("data"));
    if (out.tooMany("slices", rawSlices.length, LIMITS.slices)) return undefined;
    const slices: Bag[] = [];
    for (let k = 0; k < rawSlices.length; k++) {
      const raw = rawSlices[k];
      if (!isBag(raw)) continue;
      const entry = open(raw, "slice", `slices[${k}]`, out);
      const value = numberOf(entry.raw("value"));
      if (value === undefined || value <= 0) {
        out.leftOut(`slices[${k}].value`, "must be a number above 0; slice left out");
        continue;
      }
      entry.put("value", value);
      spec.slices.push({ label: entry.text("label", LIMITS.label), value });
      if (entry.canon !== undefined) slices.push(entry.canon);
    }
    if (spec.slices.length === 0) {
      out.error("slices", `a ${type} chart needs [{ "label", "value" }] with values above 0`);
      return undefined;
    }
    top.put("slices", slices);
    return spec;
  }
  if (type === "histogram") {
    const rawValues = listOf(top.raw("values") ?? top.other("data"));
    if (out.tooMany("values", rawValues.length, LIMITS.histogramValues)) return undefined;
    for (const value of rawValues) {
      const number = numberOf(value);
      if (number !== undefined) spec.values.push(number);
    }
    const bins = numberOf(top.raw("bins"));
    if (bins !== undefined) spec.bins = clamped(Math.round(bins), BOUNDS.bins, "bins", out);
    top.put("bins", spec.bins);
    if (spec.values.length === 0) {
      out.error("values", "a histogram needs a list of numbers");
      return undefined;
    }
    top.put("values", spec.values);
    return spec;
  }
  if (type === "plot") {
    const rawFunctions = listOf(top.raw("functions"));
    if (out.tooMany("functions", rawFunctions.length, LIMITS.functions)) return undefined;
    const functions: Bag[] = [];
    for (let k = 0; k < rawFunctions.length; k++) {
      const raw = rawFunctions[k];
      // A function may be written as its expression alone.
      const entry = isBag(raw) ? open(raw, "fn", `functions[${k}]`, out) : open({ expr: raw }, "fn", `functions[${k}]`, out);
      const given = entry.raw("expr");
      const expr = typeof given === "string" ? given.trim() : "";
      if (expr === "") continue;
      if (expr.length > LIMITS.expression) {
        out.leftOut(`functions[${k}].expr`, `is longer than ${LIMITS.expression} characters; left out`);
        continue;
      }
      entry.put("expr", expr);
      spec.functions.push({ label: entry.text("label", LIMITS.label) || expr, expr });
      if (entry.canon !== undefined) functions.push(entry.canon);
    }
    if (spec.functions.length === 0) {
      out.error("functions", 'a plot needs [{ "label", "expr": "sin(x)" }]');
      return undefined;
    }
    top.put("functions", functions);
    return spec;
  }
  const hasData = spec.series.some((entry) => entry.values.some((v) => v !== undefined) || entry.points.length > 0);
  if (!hasData) {
    out.error("series", `${article(type)} ${type} chart needs [{ "label", "values": [numbers] }]`);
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
    out.warn("type", 'missing; read as "illustration" because the spec has parts');
    return "illustration";
  }
  if (type === "" && Array.isArray(bag["solids"])) {
    out.warn("type", 'missing; read as "solid" because the spec has solids');
    return "solid";
  }
  return "";
}

/** A version written as text: the number, with or without a `v` before it. */
const VERSION_TEXT = /^\s*v?(\d{1,15})\s*$/i;

/**
 * Whether this build reads the spec's version of the format. A spec that names none is version 1, as every spec
 * written before the field existed is. A version is a whole number. One this build does not know is refused whole:
 * a later format may mean something else by the same keys, and half a figure drawn from a guess is worse than none.
 */
function readVersion(bag: Bag, out: Report): boolean {
  let written = bag["version"];
  // The key in any case: a spec of a later format is not read as this one for a capital letter.
  if (written === undefined) {
    for (const key of Object.keys(bag)) if (key.toLowerCase() === "version") written = bag[key];
  }
  if (written === undefined) return true;
  if (typeof written === "number" && VERSIONS_READ.includes(written)) return true;
  const reads = `this build reads version ${VERSIONS_READ.join(", ")}`;
  let version: unknown = written;
  const asText = typeof written === "string" ? VERSION_TEXT.exec(written) : null;
  if (asText !== null) version = Number(asText[1]);
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    out.error("version", `is not a version: a version is a whole number, and ${reads}; write ${FORMAT_VERSION}, or leave it out`);
    return false;
  }
  if (!VERSIONS_READ.includes(version)) {
    out.error("version", `${shown(written)} is a later version of the format than this build reads; ${reads}: write the spec as version ${FORMAT_VERSION}, or use a newer build`);
    return false;
  }
  out.warn("version", `is text; write the number ${version}`);
  return true;
}

/** Every place a version is written in a spec's text, in any case of the key: the number after it. */
const VERSION_IN_TEXT = /"version"\s*:\s*"?\s*v?(\d{1,15})/gi;

/**
 * Whether the text of a spec names a later version anywhere. It is looked for in the text as it came, before
 * anything is parsed or mended: JSON keeps only the last of a key written twice, and the repair pass moves keys,
 * and neither may be a way to have a spec of a later format read as this one.
 */
function namesLaterVersion(text: string, out: Report): boolean {
  if (!/version/i.test(text)) return false;
  for (const match of text.matchAll(VERSION_IN_TEXT)) {
    const version = Number(match[1]);
    if (VERSIONS_READ.includes(version) || version < 1) continue;
    out.error("version", `${version} is a later version of the format than this build reads; this build reads version ${VERSIONS_READ.join(", ")}: write the spec as version ${FORMAT_VERSION}, or use a newer build`);
    return true;
  }
  return false;
}

/** How deep a spec given as a value may nest: no spec nests a fifth as deep. */
const MOST_DEPTH = 64;

/**
 * Holds a spec given as a value to what one given as text is held to: about as many characters as its JSON would
 * be, and no deeper than a spec ever is. A value can be what text cannot: circular, endless, or not data at all.
 * It is walked with a budget and without recursion, so none of those costs more than the limit allows.
 */
function valueFits(value: unknown, out: Report): boolean {
  let size = 0;
  const waiting: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  while (waiting.length > 0) {
    const { value: one, depth } = waiting.pop()!;
    if (typeof one === "string") size += one.length + 2;
    else if (typeof one !== "object" || one === null) size += 4;
    else {
      if (depth >= MOST_DEPTH) {
        out.error("spec", `is nested more than ${MOST_DEPTH} deep`);
        return false;
      }
      // A list or an object of keys: not a date, a map, a buffer or anything else that only looks like data.
      const plain = Array.isArray(one) || Object.prototype.toString.call(one) === "[object Object]";
      if (!plain) {
        out.error("spec", "holds a value that is not JSON: only objects, lists, text, numbers, true, false and null are read");
        return false;
      }
      size += 2;
      if (Array.isArray(one)) {
        size += one.length;
        // Counted before any of it is looked at: a list too long is refused for its length alone.
        if (size <= LIMITS.input) for (const entry of one) waiting.push({ value: entry, depth: depth + 1 });
      } else {
        for (const key of Object.keys(one)) {
          size += key.length + 3;
          if (size > LIMITS.input) break;
          waiting.push({ value: (one as Bag)[key], depth: depth + 1 });
        }
      }
    }
    if (size > LIMITS.input) {
      out.error("spec", `is larger than a spec may be (about ${size} characters as JSON; the limit is ${LIMITS.input})`);
      return false;
    }
  }
  return true;
}

/** Whether a character is white space, or the zero-width space that `trim` does not know. */
function isBlank(character: string): boolean {
  return character === "\u200b" || character.trim() === "";
}

/**
 * `text` without the white space at its two ends. Walked from each end, one character at a time: a pattern that
 * looks for white space "up to the end" is tried again at every space of a long run in the middle.
 */
function trimmed(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && isBlank(text[from]!)) from += 1;
  while (to > from && isBlank(text[to - 1]!)) to -= 1;
  if (from === 0 && to === text.length) return text;
  return text.slice(from, to);
}

/** Reads a spec given as JSON text or as the value parsed from it, saying what it found into `out`. */
export function readSpec(given: unknown, out: Report): FigureSpec | undefined {
  let input = given;
  let value = given;
  if (typeof input === "string") {
    if (input.length > LIMITS.input) {
      out.error("spec", `is ${input.length} characters; the limit is ${LIMITS.input}`);
      return undefined;
    }
    // What stands round the JSON and cannot be seen (a byte-order mark, a no-break space, a line separator) is no
    // part of it; `trim` knows all of those but the zero-width space.
    input = trimmed(input);
    if (namesLaterVersion(input as string, out)) return undefined;
    const read = readJson(input as string);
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
  if (typeof given !== "string" && !valueFits(value, out)) return undefined;
  out.ids.source = value;
  // The version comes first: nothing else of a spec means anything until it is known which format it is in.
  if (!readVersion(value, out)) return undefined;
  const type = typeOf(value, out);
  let spec: FigureSpec | undefined;
  if ((GRAPH_TYPES as readonly string[]).includes(type)) spec = readGraph(type as GraphType, value, out);
  else if (type === "sequence") spec = readSequence(value, out);
  else if ((CHART_TYPES as readonly string[]).includes(type)) spec = readChart(type as ChartType, value, out);
  else if (type === "illustration") spec = readIllustration(value, out);
  else if (type === "solid") spec = readSolidScene(value, out);
  else out.error("type", `must be one of: ${ALL_TYPES.join(", ")}`);
  if (out.failed || spec === undefined) return undefined;
  // Motion is read last and never refuses a figure: a step that cannot be read is left out of a still that stands.
  const motion = readMotion(value, spec, out);
  spec.motion = motion.draft;
  if (out.spec !== undefined) {
    const written: Bag = { version: FORMAT_VERSION, type, ...out.spec };
    if (motion.steps !== undefined) written["steps"] = motion.steps;
    if (motion.draft?.animate === true) written["animate"] = true;
    out.spec = written;
  }
  out.ids.report(out);
  return spec;
}

/** Reads a spec on its own, for a caller that wants to check one without drawing it. */
export function parseSpec(input: unknown): Parsed {
  const out = new Report();
  try {
    const spec = readSpec(input, out);
    return { spec, errors: out.errors, warnings: out.warnings };
  } catch {
    return { spec: undefined, errors: ["spec: could not be read"], warnings: [] };
  }
}
