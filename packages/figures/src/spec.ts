import type { HueName } from "./theme.ts";

/**
 * Reading a spec. Whatever comes in (a model's JSON, as text or parsed) is checked into the typed shapes below or
 * refused with messages a model can act on. Nothing later in the engine reads the raw input, so nothing later needs to
 * doubt its types, its sizes or its references: every count is under a limit, every text is cut to a length, every
 * number is finite, and every id an edge names is the index of something that exists.
 */

export const LIMITS = {
  /** Characters of JSON text read at all. */
  input: 200_000,
  nodes: 60,
  edges: 120,
  groups: 16,
  groupDepth: 4,
  label: 80,
  title: 120,
  participants: 12,
  messages: 60,
  series: 6,
  points: 400,
  categories: 40,
  slices: 12,
  histogramValues: 5000,
  functions: 4,
  expression: 120,
} as const;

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
  direction: "right" | "down" | undefined;
  nodes: GraphNode[];
  groups: GraphGroup[];
  edges: GraphEdge[];
}

export interface SequenceParticipant {
  id: string;
  label: string;
  kind: string;
}

export type SequenceStep =
  | { type: "message"; from: number; to: number; label: string; kind: "sync" | "reply" | "async" }
  | { type: "note"; text: string; over: number[] };

export interface SequenceSpec {
  type: "sequence";
  title: string;
  subtitle: string;
  participants: SequenceParticipant[];
  steps: SequenceStep[];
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
}

export type FigureSpec = GraphSpec | SequenceSpec | ChartSpec;

export interface Parsed {
  spec: FigureSpec | undefined;
  errors: string[];
  warnings: string[];
}

type Bag = Record<string, unknown>;

const HUES: readonly string[] = ["blue", "indigo", "violet", "pink", "rose", "orange", "amber", "green", "teal", "cyan", "slate"];
const GRAPH_TYPES: readonly string[] = ["architecture", "state", "flow"];
const CHART_TYPES: readonly string[] = ["bar", "line", "area", "scatter", "pie", "donut", "histogram", "plot"];
const TYPE_ALIASES: Record<string, string> = {
  system: "architecture",
  systemdesign: "architecture",
  statemachine: "state",
  flowchart: "flow",
  process: "flow",
  function: "plot",
  functions: "plot",
  doughnut: "donut",
  column: "bar",
};

function isBag(value: unknown): value is Bag {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return [];
}

/** A text from the spec: numbers are written out, anything else is empty; cut to `max` characters. */
function textOf(value: unknown, max: number): string {
  let text = "";
  if (typeof value === "string") text = value;
  else if (typeof value === "number" && Number.isFinite(value)) text = String(value);
  text = text.replace(/\s+/g, " ").trim();
  const chars = [...text];
  if (chars.length <= max) return text;
  return chars.slice(0, max - 1).join("") + "…";
}

/** The first of `keys` that `bag` has a text for. */
function firstText(bag: Bag, keys: readonly string[], max: number): string {
  for (const key of keys) {
    const text = textOf(bag[key], max);
    if (text !== "") return text;
  }
  return "";
}

function numberOf(value: unknown): number | undefined {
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

function toneOf(value: unknown): HueName | undefined {
  const word = wordOf(value);
  if (HUES.includes(word)) return word as HueName;
  return undefined;
}

function titlesOf(bag: Bag): { title: string; subtitle: string } {
  return { title: textOf(bag["title"], LIMITS.title), subtitle: textOf(bag["subtitle"], LIMITS.title) };
}

function tooMany(errors: string[], what: string, count: number, max: number): boolean {
  if (count <= max) return false;
  errors.push(`Too many ${what}: ${count} (at most ${max}).`);
  return true;
}

function readGroups(bag: Bag, out: Parsed): { groups: GraphGroup[]; members: Map<string, number> } {
  const raw = listOf(bag["groups"]);
  const groups: GraphGroup[] = [];
  const members = new Map<string, number>();
  if (tooMany(out.errors, "groups", raw.length, LIMITS.groups)) return { groups, members };
  const parents: string[] = [];
  const index = new Map<string, number>();
  for (const entry of raw) {
    if (!isBag(entry)) continue;
    const id = textOf(entry["id"], LIMITS.label);
    if (id === "" || index.has(id)) {
      out.warnings.push(`A group without an id of its own was left out.`);
      continue;
    }
    index.set(id, groups.length);
    groups.push({ id, label: firstText(entry, ["label", "name"], LIMITS.label) || id, parent: -1, tone: toneOf(entry["tone"]) });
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
    if (at === undefined) out.warnings.push(`Group "${groups[k]!.id}" names a parent "${parent}" that is not a group.`);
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
      out.errors.push(`Group "${groups[k]!.id}" is nested too deep or inside itself (at most ${LIMITS.groupDepth} levels).`);
      return { groups: [], members };
    }
  }
  return { groups, members };
}

function styleOf(entry: Bag): EdgeStyle {
  const word = wordOf(entry["style"] ?? entry["kind"] ?? entry["type"]);
  if (word === "async" || word === "dashed" || word === "event" || word === "asynchronous") return "async";
  if (word === "data" || word === "dotted") return "data";
  return "sync";
}

function arrowsOf(entry: Bag): GraphEdge["arrows"] {
  const word = wordOf(entry["arrows"]);
  if (word === "both") return "both";
  if (word === "none") return "none";
  return "end";
}

function readGraph(type: GraphType, bag: Bag, out: Parsed): GraphSpec | undefined {
  const rawNodes = listOf(bag["nodes"] ?? bag["states"] ?? bag["steps"]);
  const rawEdges = listOf(bag["edges"] ?? bag["transitions"] ?? bag["links"]);
  if (tooMany(out.errors, "nodes", rawNodes.length, LIMITS.nodes)) return undefined;
  if (tooMany(out.errors, "edges", rawEdges.length, LIMITS.edges)) return undefined;
  const { groups, members } = readGroups(bag, out);
  if (out.errors.length > 0) return undefined;
  const groupIndex = new Map<string, number>();
  for (let k = 0; k < groups.length; k++) groupIndex.set(groups[k]!.id, k);

  const nodes: GraphNode[] = [];
  const nodeIndex = new Map<string, number>();
  const addNode = (id: string, label: string, detail: string, kind: string, tone: HueName | undefined, group: number): number => {
    nodeIndex.set(id, nodes.length);
    nodes.push({ id, label, detail, kind, tone, group });
    return nodes.length - 1;
  };
  for (const entry of rawNodes) {
    if (typeof entry === "string") {
      const id = textOf(entry, LIMITS.label);
      if (id !== "" && !nodeIndex.has(id)) addNode(id, id, "", "", undefined, members.get(id) ?? -1);
      continue;
    }
    if (!isBag(entry)) continue;
    const id = textOf(entry["id"], LIMITS.label) || firstText(entry, ["label", "name"], LIMITS.label);
    if (id === "") {
      out.warnings.push("A node with no id and no label was left out.");
      continue;
    }
    if (nodeIndex.has(id) || groupIndex.has(id)) {
      out.warnings.push(`The id "${id}" is used twice; the second was left out.`);
      continue;
    }
    const groupName = textOf(entry["group"], LIMITS.label);
    let group = members.get(id) ?? -1;
    if (groupName !== "") {
      const at = groupIndex.get(groupName);
      if (at === undefined) out.warnings.push(`Node "${id}" names a group "${groupName}" that does not exist.`);
      else group = at;
    }
    const label = firstText(entry, ["label", "name"], LIMITS.label) || id;
    const detail = firstText(entry, ["detail", "subtitle", "description"], LIMITS.label);
    addNode(id, label, detail, wordOf(entry["kind"] ?? entry["type"]), toneOf(entry["tone"]), group);
  }

  const edges: GraphEdge[] = [];
  /** The index of what `name` stands for at one end of an edge, making a node for a name not seen before. */
  const endOf = (name: string, end: "from" | "to"): number | undefined => {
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
    out.warnings.push(`"${name}" is not a node; one was made for it.`);
    return addNode(name, name, "", "", undefined, -1);
  };
  for (const entry of rawEdges) {
    if (!isBag(entry)) continue;
    const fromName = firstText(entry, ["from", "source"], LIMITS.label);
    const toName = firstText(entry, ["to", "target"], LIMITS.label);
    if (fromName === "" || toName === "") {
      out.warnings.push("An edge without both `from` and `to` was left out.");
      continue;
    }
    const from = endOf(fromName, "from");
    const to = endOf(toName, "to");
    if (from === undefined || to === undefined) continue;
    edges.push({ from, to, label: firstText(entry, ["label", "text", "on"], LIMITS.label), style: styleOf(entry), arrows: arrowsOf(entry) });
  }
  for (const edge of edges) {
    edge.from = settleEnd(edge.from, nodes.length);
    edge.to = settleEnd(edge.to, nodes.length);
  }
  if (nodes.length === 0) {
    out.errors.push(`A ${type} diagram needs \`nodes\`: a list of { "id", "label" }.`);
    return undefined;
  }
  const direction = directionOf(bag["direction"]);
  return { type, ...titlesOf(bag), direction, nodes, groups, edges };
}

function settleEnd(end: number, nodeCount: number): number {
  if (end >= 0) return end;
  return nodeCount + (-end - 1);
}

function directionOf(value: unknown): "right" | "down" | undefined {
  const word = wordOf(value);
  if (word === "right" || word === "lr" || word === "horizontal" || word === "leftright") return "right";
  if (word === "down" || word === "tb" || word === "td" || word === "vertical" || word === "topbottom") return "down";
  return undefined;
}

function readSequence(bag: Bag, out: Parsed): SequenceSpec | undefined {
  const rawParticipants = listOf(bag["participants"] ?? bag["actors"]);
  const rawSteps = listOf(bag["messages"] ?? bag["steps"]);
  if (tooMany(out.errors, "participants", rawParticipants.length, LIMITS.participants)) return undefined;
  if (tooMany(out.errors, "messages", rawSteps.length, LIMITS.messages)) return undefined;
  const participants: SequenceParticipant[] = [];
  const index = new Map<string, number>();
  const add = (id: string, label: string, kind: string): number => {
    index.set(id, participants.length);
    participants.push({ id, label, kind });
    return participants.length - 1;
  };
  for (const entry of rawParticipants) {
    if (typeof entry === "string") {
      const id = textOf(entry, LIMITS.label);
      if (id !== "" && !index.has(id)) add(id, id, "");
      continue;
    }
    if (!isBag(entry)) continue;
    const id = textOf(entry["id"], LIMITS.label) || firstText(entry, ["label", "name"], LIMITS.label);
    if (id === "" || index.has(id)) continue;
    add(id, firstText(entry, ["label", "name"], LIMITS.label) || id, wordOf(entry["kind"] ?? entry["type"]));
  }
  const find = (name: string): number | undefined => {
    const at = index.get(name);
    if (at !== undefined) return at;
    if (name === "" || participants.length >= LIMITS.participants) return undefined;
    out.warnings.push(`"${name}" is not a participant; one was made for it.`);
    return add(name, name, "");
  };
  const steps: SequenceStep[] = [];
  for (const entry of rawSteps) {
    if (!isBag(entry)) continue;
    const note = textOf(entry["note"], LIMITS.title);
    if (note !== "") {
      const over: number[] = [];
      const names = Array.isArray(entry["over"]) ? entry["over"] : [entry["over"]];
      for (const name of names) {
        const at = find(textOf(name, LIMITS.label));
        if (at !== undefined && !over.includes(at)) over.push(at);
      }
      steps.push({ type: "note", text: note, over });
      continue;
    }
    const from = find(firstText(entry, ["from", "source"], LIMITS.label));
    const to = find(firstText(entry, ["to", "target"], LIMITS.label));
    if (from === undefined || to === undefined) {
      out.warnings.push("A message without both `from` and `to` was left out.");
      continue;
    }
    const word = wordOf(entry["kind"] ?? entry["type"] ?? entry["style"]);
    let kind: "sync" | "reply" | "async" = "sync";
    if (word === "reply" || word === "return" || word === "response" || word === "dashed") kind = "reply";
    if (word === "async" || word === "event") kind = "async";
    steps.push({ type: "message", from, to, label: firstText(entry, ["label", "text"], LIMITS.label), kind });
  }
  if (participants.length === 0) {
    out.errors.push('A sequence diagram needs `participants` and `messages`: [{ "from", "to", "label" }].');
    return undefined;
  }
  return { type: "sequence", ...titlesOf(bag), participants, steps };
}

function readSeries(bag: Bag, out: Parsed): ChartSeries[] {
  const raw = listOf(bag["series"]);
  if (tooMany(out.errors, "series", raw.length, LIMITS.series)) return [];
  const series: ChartSeries[] = [];
  let dropped = 0;
  for (const entry of raw) {
    if (!isBag(entry)) continue;
    const name = firstText(entry, ["name", "label"], LIMITS.label);
    const rawValues = listOf(entry["values"] ?? entry["data"]);
    const rawPoints = listOf(entry["points"] ?? entry["data"]);
    if (tooMany(out.errors, `values in series "${name}"`, Math.max(rawValues.length, rawPoints.length), LIMITS.points)) return [];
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
  if (dropped > 0) out.warnings.push(`${dropped} value(s) that are not finite numbers were left out.`);
  return series;
}

function pairOf(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value)) return undefined;
  const low = numberOf(value[0]);
  const high = numberOf(value[1]);
  if (low === undefined || high === undefined || !(low < high)) return undefined;
  return [low, high];
}

function readChart(type: ChartType, bag: Bag, out: Parsed): ChartSpec | undefined {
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
  if (tooMany(out.errors, "x values", rawX.length, type === "bar" ? LIMITS.categories : LIMITS.points)) return undefined;
  const allNumbers = rawX.length > 0 && rawX.every((value) => typeof value === "number" && Number.isFinite(value));
  if (allNumbers && type !== "bar") spec.xValues = rawX as number[];
  else spec.categories = rawX.map((value) => textOf(value, LIMITS.label));
  spec.series = readSeries(bag, out);
  if (out.errors.length > 0) return undefined;

  if (type === "pie" || type === "donut") {
    const rawSlices = listOf(bag["slices"] ?? bag["data"]);
    if (tooMany(out.errors, "slices", rawSlices.length, LIMITS.slices)) return undefined;
    for (const entry of rawSlices) {
      if (!isBag(entry)) continue;
      const value = numberOf(entry["value"]);
      if (value === undefined || value <= 0) continue;
      spec.slices.push({ label: firstText(entry, ["label", "name"], LIMITS.label), value });
    }
    if (spec.slices.length === 0) {
      out.errors.push(`A ${type} chart needs \`slices\`: [{ "label", "value" }] with values above 0.`);
      return undefined;
    }
    return spec;
  }
  if (type === "histogram") {
    const rawValues = listOf(bag["values"] ?? bag["data"]);
    if (tooMany(out.errors, "values", rawValues.length, LIMITS.histogramValues)) return undefined;
    for (const value of rawValues) {
      const number = numberOf(value);
      if (number !== undefined) spec.values.push(number);
    }
    const bins = numberOf(bag["bins"]);
    if (bins !== undefined) spec.bins = Math.max(2, Math.min(40, Math.round(bins)));
    if (spec.values.length === 0) {
      out.errors.push("A histogram needs `values`: a list of numbers.");
      return undefined;
    }
    return spec;
  }
  if (type === "plot") {
    const rawFunctions = listOf(bag["functions"]);
    if (tooMany(out.errors, "functions", rawFunctions.length, LIMITS.functions)) return undefined;
    for (const entry of rawFunctions) {
      let expr = "";
      let label = "";
      if (typeof entry === "string") expr = entry;
      else if (isBag(entry)) {
        expr = typeof entry["expr"] === "string" ? entry["expr"] : "";
        label = firstText(entry, ["label", "name"], LIMITS.label);
      }
      expr = expr.trim();
      if (expr === "") continue;
      if (expr.length > LIMITS.expression) {
        out.errors.push(`A function is too long (at most ${LIMITS.expression} characters).`);
        return undefined;
      }
      spec.functions.push({ label: label || expr, expr });
    }
    if (spec.functions.length === 0) {
      out.errors.push('A plot needs `functions`: [{ "label", "expr": "sin(x)" }].');
      return undefined;
    }
    return spec;
  }
  const hasData = spec.series.some((series) => series.values.some((v) => v !== undefined) || series.points.length > 0);
  if (!hasData) {
    out.errors.push(`A ${type} chart needs \`series\`: [{ "name", "values": [numbers] }].`);
    return undefined;
  }
  return spec;
}

/** Reads a spec given as JSON text or as the value parsed from it. */
export function parseSpec(input: unknown): Parsed {
  const out: Parsed = { spec: undefined, errors: [], warnings: [] };
  let value = input;
  if (typeof input === "string") {
    if (input.length > LIMITS.input) {
      out.errors.push(`The spec is too long (at most ${LIMITS.input} characters).`);
      return out;
    }
    try {
      value = JSON.parse(input);
    } catch {
      out.errors.push("The spec is not valid JSON.");
      return out;
    }
  }
  if (!isBag(value)) {
    out.errors.push('A spec is a JSON object with a "type".');
    return out;
  }
  let type = wordOf(value["type"]);
  type = TYPE_ALIASES[type] ?? type;
  if (type === "chart") type = wordOf(value["chart"]);
  if (GRAPH_TYPES.includes(type)) out.spec = readGraph(type as GraphType, value, out);
  else if (type === "sequence") out.spec = readSequence(value, out);
  else if (CHART_TYPES.includes(type)) out.spec = readChart(type as ChartType, value, out);
  else out.errors.push(`Unknown type. Use one of: ${[...GRAPH_TYPES, "sequence", ...CHART_TYPES].join(", ")}.`);
  if (out.errors.length > 0) out.spec = undefined;
  return out;
}
