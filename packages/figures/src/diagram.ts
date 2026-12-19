import { FLOW_KIND_ALIASES, FLOW_KINDS, STATE_KIND_ALIASES, STATE_KINDS } from "./format.ts";
import type { IconName } from "./icons.ts";
import { type LineMark, mark, markLine, markRing } from "./motion/marks.ts";
import { type Box, type Hop, layoutLayered, type LayeredOutput } from "./layered.ts";
import { arrowHead, caption, captionWidth, cardFace, chip, CHIP, chipWidth, heading, icon, openFigure, textAt } from "./paint.ts";
import { table } from "./read.ts";
import { quoted, type Report } from "./report.ts";
import type { GraphEdge, GraphNode, GraphSpec } from "./spec.ts";
import { n, type Pt, roundedPath, roundedRect } from "./svg.ts";
import { measure, widest, wrap } from "./text.ts";
import { type Hue, type HueName, READABLE, SPACE, type Theme, TYPE } from "./theme.ts";

/**
 * Architecture, state and flow diagrams: three looks over one layout. The spec says what each node is; this file
 * decides its shape, size, icon and colour from that, has the graph laid out, finds a clear place for each edge's
 * label, and paints the result.
 */

interface Role {
  icon: IconName;
  hue: HueName;
}

const ROLES: Readonly<Record<string, Role>> = table({
  service: { icon: "server", hue: "blue" },
  api: { icon: "code", hue: "blue" },
  database: { icon: "database", hue: "green" },
  cache: { icon: "layers", hue: "rose" },
  queue: { icon: "queue", hue: "amber" },
  client: { icon: "window", hue: "slate" },
  user: { icon: "user", hue: "slate" },
  mobile: { icon: "phone", hue: "slate" },
  external: { icon: "globe", hue: "violet" },
  gateway: { icon: "gate", hue: "indigo" },
  loadbalancer: { icon: "split", hue: "indigo" },
  storage: { icon: "bucket", hue: "teal" },
  function: { icon: "bolt", hue: "orange" },
  cdn: { icon: "cloud", hue: "cyan" },
  worker: { icon: "chip", hue: "orange" },
  auth: { icon: "lock", hue: "pink" },
  search: { icon: "search", hue: "cyan" },
  monitor: { icon: "chart", hue: "pink" },
  mail: { icon: "mail", hue: "amber" },
  file: { icon: "file", hue: "slate" },
  scheduler: { icon: "clock", hue: "amber" },
  model: { icon: "spark", hue: "violet" },
});

/** Other words a spec may use for a role, or that give one away in a label. */
export const ROLE_WORDS: Readonly<Record<string, string>> = table({
  server: "service",
  microservice: "service",
  backend: "service",
  app: "service",
  db: "database",
  sql: "database",
  postgres: "database",
  postgresql: "database",
  mysql: "database",
  mongodb: "database",
  datastore: "database",
  replica: "database",
  redis: "cache",
  memcached: "cache",
  kafka: "queue",
  topic: "queue",
  stream: "queue",
  bus: "queue",
  broker: "queue",
  pubsub: "queue",
  sqs: "queue",
  rabbitmq: "queue",
  browser: "client",
  web: "client",
  frontend: "client",
  webapp: "client",
  spa: "client",
  person: "user",
  actor: "user",
  customer: "user",
  learner: "user",
  phone: "mobile",
  ios: "mobile",
  android: "mobile",
  thirdparty: "external",
  saas: "external",
  internet: "external",
  stripe: "external",
  apigateway: "gateway",
  proxy: "gateway",
  router: "gateway",
  ingress: "gateway",
  lb: "loadbalancer",
  balancer: "loadbalancer",
  bucket: "storage",
  s3: "storage",
  blob: "storage",
  objectstorage: "storage",
  objectstore: "storage",
  disk: "storage",
  lambda: "function",
  serverless: "function",
  edge: "cdn",
  job: "worker",
  consumer: "worker",
  processor: "worker",
  identity: "auth",
  idp: "auth",
  login: "auth",
  oauth: "auth",
  index: "search",
  elasticsearch: "search",
  metrics: "monitor",
  logs: "monitor",
  monitoring: "monitor",
  observability: "monitor",
  email: "mail",
  smtp: "mail",
  notification: "mail",
  notifications: "mail",
  document: "file",
  cron: "scheduler",
  timer: "scheduler",
  ml: "model",
  ai: "model",
  llm: "model",
});

/** Whether `kind` names a role: one of the format's list, or another word read as one. */
export function isRoleKind(kind: string): boolean {
  return roleNamed(kind) !== undefined;
}

function roleNamed(word: string): Role | undefined {
  const direct = ROLES[word];
  if (direct !== undefined) return direct;
  const other = ROLE_WORDS[word];
  if (other !== undefined) return ROLES[other];
  return undefined;
}

/** Whether `kind` is a word this type of diagram draws differently, or its plain default. */
function kindKnown(type: GraphSpec["type"], kind: string): boolean {
  if (type === "flow") return (FLOW_KINDS as readonly string[]).includes(kind) || FLOW_KIND_ALIASES[kind] !== undefined;
  if (type === "state") return (STATE_KINDS as readonly string[]).includes(kind) || STATE_KIND_ALIASES[kind] !== undefined;
  return roleNamed(kind) !== undefined;
}

const DEFAULT_KIND = { architecture: "a service, or what its label suggests", flow: "a step", state: "a state" } as const;

/** Warns about each node whose kind is not a word this type of diagram knows; it is drawn as the default. */
function warnUnknownKinds(spec: GraphSpec, report: Report): void {
  for (const node of spec.nodes) {
    if (node.kind === "" || kindKnown(spec.type, node.kind)) continue;
    report.warn(`node "${quoted(node.id)}"`, `kind "${node.kind}" is not known in a ${spec.type} diagram; drawn as ${DEFAULT_KIND[spec.type]}`);
  }
}

/** The role of an architecture node: the kind it names, else one a word of its label gives away, else a service. */
export function roleOf(kind: string, label: string): Role {
  const named = roleNamed(kind);
  if (named !== undefined) return named;
  const words = label.toLowerCase().split(/[^a-z0-9]+/);
  // The last word that names a role wins: in "Orders DB" and "Auth service" the noun comes last.
  for (let k = words.length - 1; k >= 0; k--) {
    const found = roleNamed(words[k] ?? "");
    if (found !== undefined) return found;
  }
  return ROLES["service"]!;
}

type Shape = "card" | "step" | "pill" | "decision" | "io" | "dot" | "ring";

interface NodeView {
  shape: Shape;
  w: number;
  h: number;
  lines: string[];
  detail: string;
  hue: HueName | undefined;
  icon: IconName | undefined;
  /** Sizes of the labels of the edges from the node to itself. */
  loops: string[];
}

const CARD = { pad: 11, badge: 30, gap: 10, right: 16, maxText: 190 } as const;

function cardView(node: GraphNode): NodeView {
  const role = roleOf(node.kind, node.label);
  const lines = wrap(node.label, CARD.maxText, TYPE.node, 600, node.detail === "" ? 2 : 1);
  const detailLines = node.detail === "" ? [] : wrap(node.detail, CARD.maxText, TYPE.detail, 400, 1);
  const textWidth = Math.max(widest(lines, TYPE.node, 600), widest(detailLines, TYPE.detail));
  const w = Math.max(128, CARD.pad + CARD.badge + CARD.gap + textWidth + CARD.right);
  // Every card is one height, so cards side by side line up and their edges meet at the same levels.
  const h = 54;
  return { shape: "card", w: Math.ceil(w), h, lines, detail: detailLines[0] ?? "", hue: node.tone ?? role.hue, icon: role.icon, loops: [] };
}

interface ShapeText {
  lines: string[];
  detail: string;
  /** Rows of text in the shape: the label's lines, and the detail's when there is one. */
  rows: number;
  width: number;
}

/** A detail is a short phrase where a label is a name: it may run this much wider than a label's line. */
const DETAIL_EXTRA = 80;

/** The text of a flow or state node: its label on two lines, or on one with its detail as a second beneath it. */
function shapeText(node: GraphNode, max: number): ShapeText {
  if (node.detail === "") {
    const lines = wrap(node.label, max, TYPE.node, 600, 2);
    return { lines, detail: "", rows: lines.length, width: widest(lines, TYPE.node, 600) };
  }
  const lines = wrap(node.label, max, TYPE.node, 600, 1);
  const detail = wrap(node.detail, max + DETAIL_EXTRA, TYPE.detail, 400, 1)[0] ?? "";
  return { lines, detail, rows: 2, width: Math.max(widest(lines, TYPE.node, 600), measure(detail, TYPE.detail)) };
}

function flowView(node: GraphNode): NodeView {
  const kind = node.kind;
  let shape: Shape = "step";
  let hue: HueName | undefined;
  if (kind === "start" || kind === "end" || kind === "terminal" || kind === "stop") {
    shape = "pill";
    hue = kind === "start" ? "green" : "slate";
  } else if (kind === "decision" || kind === "condition" || kind === "if" || (kind === "" && node.label.endsWith("?"))) {
    shape = "decision";
    hue = "amber";
  } else if (kind === "io" || kind === "input" || kind === "output" || kind === "data") {
    shape = "io";
    hue = "violet";
  }
  const text = shapeText(node, 170);
  const textWidth = text.width;
  let w = textWidth + 40;
  let h = text.rows > 1 ? 58 : 44;
  if (shape === "decision") {
    // The slanted ends take room the text cannot use.
    h = text.rows > 1 ? 66 : 52;
    w = textWidth + h + 20;
  }
  if (shape === "pill") h = text.rows > 1 ? 54 : 40;
  if (shape === "io") w += 16;
  return { shape, w: Math.ceil(Math.max(shape === "pill" ? 88 : 112, w)), h, lines: text.lines, detail: text.detail, hue: node.tone ?? hue, icon: undefined, loops: [] };
}

function stateView(node: GraphNode): NodeView {
  if (node.kind === "initial" || node.kind === "start") {
    return { shape: "dot", w: 16, h: 16, lines: [], detail: "", hue: undefined, icon: undefined, loops: [] };
  }
  if (node.kind === "final" || node.kind === "end") {
    return { shape: "ring", w: 22, h: 22, lines: [], detail: "", hue: undefined, icon: undefined, loops: [] };
  }
  const text = shapeText(node, 160);
  const w = Math.max(84, text.width + 40);
  const h = text.rows > 1 ? 52 : 38;
  return { shape: "pill", w: Math.ceil(w), h, lines: text.lines, detail: text.detail, hue: node.tone ?? "blue", icon: undefined, loops: [] };
}

function viewOf(spec: GraphSpec, node: GraphNode): NodeView {
  if (spec.type === "architecture") return cardView(node);
  if (spec.type === "flow") return flowView(node);
  return stateView(node);
}

const LOOP = { reach: 24, half: 10 } as const;

/** Room a node keeps clear before it for its loops and their labels. */
function leadOf(view: NodeView, direction: "right" | "down"): number {
  if (view.loops.length === 0) return 0;
  const label = view.loops[0] ?? "";
  if (label === "") return LOOP.reach + 4;
  if (direction === "right") return LOOP.reach + CHIP.height + 6;
  return LOOP.reach + chipWidth(label) + 2;
}

/** How far inside its box a shape's outline is, at `off` across from its centre, on the sides edges arrive at. */
function insetOf(view: NodeView, off: number, direction: "right" | "down"): number {
  const across = direction === "right" ? view.h : view.w;
  const along = direction === "right" ? view.w : view.h;
  const d = Math.abs(off);
  if (view.shape === "dot" || view.shape === "ring") {
    const r = across / 2;
    return r - Math.sqrt(Math.max(0, r * r - d * d));
  }
  if (view.shape === "pill") {
    const r = Math.min(across, along) / 2;
    // Only the rounded ends curve away from the box; between them the side is flat.
    const past = direction === "right" ? d : d - (across / 2 - r);
    if (past <= 0) return 0;
    return r - Math.sqrt(Math.max(0, r * r - past * past));
  }
  if (view.shape === "decision") {
    const cap = view.h / 2;
    if (direction === "right") return (d / (view.h / 2)) * cap;
    const flat = view.w / 2 - cap;
    if (d <= flat) return 0;
    return ((d - flat) / cap) * (view.h / 2);
  }
  return 0;
}

interface EdgeView {
  edge: GraphEdge;
  hops: Hop[];
  /** The line as points, for finding room for the label and for telling which lines a label would cover. */
  line: Pt[];
  label: Pt | undefined;
}

/** Moves an edge's two ends from the box of each node onto the node's outline, leaving a hair's gap. */
function trimEnds(hops: Hop[], from: NodeView | undefined, fromBox: Box | undefined, to: NodeView | undefined, toBox: Box | undefined, direction: "right" | "down"): void {
  const first = hops[0];
  const last = hops[hops.length - 1];
  if (first === undefined || last === undefined) return;
  const gap = 2;
  if (from !== undefined && fromBox !== undefined) {
    if (direction === "right") {
      const inset = insetOf(from, first.fromY - (fromBox.y + fromBox.h / 2), direction) - gap;
      first.fromX += first.fromX > fromBox.x + fromBox.w / 2 ? -inset : inset;
    } else {
      const inset = insetOf(from, first.fromX - (fromBox.x + fromBox.w / 2), direction) - gap;
      first.fromY += first.fromY > fromBox.y + fromBox.h / 2 ? -inset : inset;
    }
  }
  if (to !== undefined && toBox !== undefined) {
    if (direction === "right") {
      const inset = insetOf(to, last.toY - (toBox.y + toBox.h / 2), direction) - gap;
      last.toX += last.toX > toBox.x + toBox.w / 2 ? -inset : inset;
    } else {
      const inset = insetOf(to, last.toX - (toBox.x + toBox.w / 2), direction) - gap;
      last.toY += last.toY > toBox.y + toBox.h / 2 ? -inset : inset;
    }
  }
}

function pushPoint(line: Pt[], x: number, y: number): void {
  const last = line[line.length - 1];
  if (last !== undefined && Math.abs(last.x - x) < 0.01 && Math.abs(last.y - y) < 0.01) return;
  const before = line[line.length - 2];
  if (last !== undefined && before !== undefined) {
    // A point in line with the two before it replaces the middle one: one long segment, not two.
    const cross = (last.x - before.x) * (y - before.y) - (last.y - before.y) * (x - before.x);
    if (Math.abs(cross) < 0.01) {
      last.x = x;
      last.y = y;
      return;
    }
  }
  line.push({ x, y });
}

/** The corners of a square-routed edge. */
function squareLine(hops: Hop[], direction: "right" | "down"): Pt[] {
  const line: Pt[] = [];
  for (const hop of hops) {
    pushPoint(line, hop.fromX, hop.fromY);
    if (hop.bend !== undefined) {
      if (direction === "right") {
        pushPoint(line, hop.bend, hop.fromY);
        pushPoint(line, hop.bend, hop.toY);
      } else {
        pushPoint(line, hop.fromX, hop.bend);
        pushPoint(line, hop.toX, hop.bend);
      }
    }
    pushPoint(line, hop.toX, hop.toY);
  }
  return line;
}

interface Curve {
  path: string;
  line: Pt[];
}

/** A curved edge: each stretch that changes place across the flow is an S-curve leaving and arriving along the flow. */
function curveOf(hops: Hop[], direction: "right" | "down"): Curve {
  const parts: string[] = [];
  const line: Pt[] = [];
  const first = hops[0];
  if (first === undefined) return { path: "", line };
  parts.push(`M${n(first.fromX)} ${n(first.fromY)}`);
  line.push({ x: first.fromX, y: first.fromY });
  for (const hop of hops) {
    const straight = direction === "right" ? Math.abs(hop.fromY - hop.toY) < 0.5 : Math.abs(hop.fromX - hop.toX) < 0.5;
    if (straight) {
      parts.push(`L${n(hop.toX)} ${n(hop.toY)}`);
      line.push({ x: hop.toX, y: hop.toY });
      continue;
    }
    let c1: Pt;
    let c2: Pt;
    if (direction === "right") {
      const mid = (hop.fromX + hop.toX) / 2;
      c1 = { x: mid, y: hop.fromY };
      c2 = { x: mid, y: hop.toY };
    } else {
      const mid = (hop.fromY + hop.toY) / 2;
      c1 = { x: hop.fromX, y: mid };
      c2 = { x: hop.toX, y: mid };
    }
    parts.push(`C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(hop.toX)} ${n(hop.toY)}`);
    const steps = 8;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const s = 1 - t;
      line.push({
        x: s * s * s * hop.fromX + 3 * s * s * t * c1.x + 3 * s * t * t * c2.x + t * t * t * hop.toX,
        y: s * s * s * hop.fromY + 3 * s * s * t * c1.y + 3 * s * t * t * c2.y + t * t * t * hop.toY,
      });
    }
  }
  return { path: parts.join(""), line };
}

function lengthOf(line: Pt[]): number {
  let total = 0;
  for (let k = 1; k < line.length; k++) total += Math.hypot(line[k]!.x - line[k - 1]!.x, line[k]!.y - line[k - 1]!.y);
  return total;
}

/** The point `distance` along `line`. */
function pointAlong(line: Pt[], distance: number): Pt {
  let left = distance;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!;
    const b = line[k]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= length && length > 0) {
      const t = left / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= length;
  }
  return line[line.length - 1] ?? { x: 0, y: 0 };
}

interface Candidate {
  at: Pt;
  /** A cost before any collision: how far from where the label would ideally sit. */
  cost: number;
}

/** How far a label set beside a curved line sits from it. */
const BESIDE = 7;
/**
 * How far over its own line a label set to one side of a straight one reaches: the line runs under the label's end,
 * so the label reads as on it, and the label stays clear of a parallel line a track away.
 */
const TUCK = 8;

/**
 * Places a square-routed edge's label could sit: on each segment long enough for it (its middle first), and beside
 * each segment that runs across the label's short side, for when lines run too close to sit on one.
 */
function squareCandidates(line: Pt[], w: number, h: number): Candidate[] {
  const out: Candidate[] = [];
  const total = lengthOf(line);
  let before = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!;
    const b = line[k]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const flat = Math.abs(a.y - b.y) < 0.5;
    const need = (flat ? w : h) + 20;
    // The last segment carries the arrowhead; a label there must leave it showing.
    const usable = k === line.length - 1 ? length - 10 : length;
    if (usable >= need) {
      for (const share of [0.5, 0.3, 0.7, 0.1, 0.9]) {
        const along = need / 2 + (usable - need) * share;
        const t = along / length;
        const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const cost = Math.abs(before + along - total / 2) * 0.02 + (share === 0.5 ? 0 : 1);
        out.push({ at, cost });
        if (!flat) {
          out.push({ at: { x: at.x + w / 2 - TUCK, y: at.y }, cost: cost + 3 });
          out.push({ at: { x: at.x - w / 2 + TUCK, y: at.y }, cost: cost + 3.5 });
        }
      }
    }
    before += length;
  }
  if (out.length === 0) out.push({ at: pointAlong(line, total / 2), cost: 20 });
  return out;
}

function curveCandidates(line: Pt[], w: number, h: number, direction: "right" | "down"): Candidate[] {
  const total = lengthOf(line);
  const out: Candidate[] = [];
  for (const share of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const at = pointAlong(line, total * share);
    const cost = Math.abs(share - 0.5) * 30;
    out.push({ at, cost });
    if (direction === "down") {
      out.push({ at: { x: at.x + w / 2 + BESIDE, y: at.y }, cost: cost + 3 });
      out.push({ at: { x: at.x - w / 2 - BESIDE, y: at.y }, cost: cost + 3.5 });
    } else {
      out.push({ at: { x: at.x, y: at.y - h / 2 - BESIDE }, cost: cost + 3 });
      out.push({ at: { x: at.x, y: at.y + h / 2 + BESIDE }, cost: cost + 3.5 });
    }
  }
  return out;
}

function boxesOverlap(a: Box, b: Box, margin: number): boolean {
  return a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin;
}

/** Whether the segment from `a` to `b` passes through `box` (Liang–Barsky clipping). */
function segmentHitsBox(a: Pt, b: Pt, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

const ON_AN_EDGE = "sits on another edge";

/** The budget of collision tests for placing all labels of one diagram. */
const LABEL_WORK = 250_000;

/**
 * Chooses a place for each edge's label: of the candidates along its own line, the one that covers no node, no other
 * label and as few other lines as it can. Labels are placed in the spec's order, each seeing those before it.
 */
function placeLabels(views: EdgeView[], obstacles: Box[], curved: boolean, direction: "right" | "down", report: Report): void {
  const placed: Box[] = [];
  let work = LABEL_WORK;
  for (const view of views) {
    if (view.edge.label === "" || view.line.length < 2) continue;
    const w = chipWidth(view.edge.label);
    const h = CHIP.height;
    const candidates = curved ? curveCandidates(view.line, w, h, direction) : squareCandidates(view.line, w, h);
    let best: Candidate | undefined;
    let bestCost = Number.POSITIVE_INFINITY;
    let bestCovers = "";
    for (const candidate of candidates) {
      const box: Box = { x: candidate.at.x - w / 2, y: candidate.at.y - h / 2, w, h };
      let cost = candidate.cost;
      // The worst thing this place would cover, for the note if no better place is found.
      let covers = "";
      for (const other of views) {
        if (other === view || work <= 0) continue;
        work -= other.line.length;
        for (let k = 1; k < other.line.length; k++) {
          if (segmentHitsBox(other.line[k - 1]!, other.line[k]!, box)) {
            cost += 150;
            covers = ON_AN_EDGE;
            break;
          }
        }
      }
      for (const other of placed) {
        if (!boxesOverlap(box, other, 4)) continue;
        cost += 500;
        covers = "overlaps another edge's label";
      }
      for (const obstacle of obstacles) {
        if (!boxesOverlap(box, obstacle, 3)) continue;
        cost += 1000;
        covers = "overlaps a node";
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
        bestCovers = covers;
      }
    }
    if (best === undefined) continue;
    if (bestCovers !== "") {
      const where = `edge label "${quoted(view.edge.label)}"`;
      const message = `${bestCovers}: no clear place along its edge; shorten or drop it`;
      // A label over a line still reads; one over a node or another label hides part of it.
      if (bestCovers === ON_AN_EDGE) report.note(where, message);
      else report.must(where, message);
    }
    view.label = best.at;
    placed.push({ x: best.at.x - w / 2, y: best.at.y - h / 2, w, h });
  }
}

function dashOf(edge: GraphEdge): string {
  if (edge.style === "async") return ' stroke-dasharray="5 4"';
  if (edge.style === "data") return ' stroke-dasharray="1.5 4"';
  return "";
}

const HEAD = 8;

/** Pulls a line's end back by the arrowhead's length, so the stroke stops at the head's back and the tip stays sharp. */
function shortenEnd(line: Pt[], atStart: boolean): { tip: Pt; angle: number } | undefined {
  if (line.length < 2) return undefined;
  const end = atStart ? line[0]! : line[line.length - 1]!;
  const prev = atStart ? line[1]! : line[line.length - 2]!;
  const length = Math.hypot(end.x - prev.x, end.y - prev.y);
  if (length < 1) return undefined;
  const tip = { x: end.x, y: end.y };
  const pull = Math.min(HEAD - 2, length - 1);
  end.x -= ((end.x - prev.x) / length) * pull;
  end.y -= ((end.y - prev.y) / length) * pull;
  return { tip, angle: Math.atan2(tip.y - prev.y, tip.x - prev.x) };
}

/** The angle of an arrowhead pointing along the flow (`sign` 1) or against it (-1). */
function angleAlong(direction: "right" | "down", sign: number): number {
  if (direction === "right") return sign < 0 ? Math.PI : 0;
  return sign < 0 ? -Math.PI / 2 : Math.PI / 2;
}

function paintEdge(theme: Theme, view: EdgeView, curved: boolean, direction: "right" | "down"): string {
  const { edge, hops } = view;
  if (hops.length === 0) return "";
  const heads: string[] = [];
  let path: string;
  if (curved) {
    // The ends of a curve run along the flow, so the head points along it and the hop itself is shortened.
    const first = hops[0]!;
    const last = hops[hops.length - 1]!;
    if (edge.arrows !== "none") {
      const sign = direction === "right" ? Math.sign(last.toX - last.fromX) : Math.sign(last.toY - last.fromY);
      heads.push(arrowHead(last.toX, last.toY, angleAlong(direction, sign), theme.edge));
      if (direction === "right") last.toX -= sign * (HEAD - 2);
      else last.toY -= sign * (HEAD - 2);
    }
    if (edge.arrows === "both") {
      const sign = direction === "right" ? Math.sign(first.fromX - first.toX) : Math.sign(first.fromY - first.toY);
      heads.push(arrowHead(first.fromX, first.fromY, angleAlong(direction, sign), theme.edge));
      if (direction === "right") first.fromX -= sign * (HEAD - 2);
      else first.fromY -= sign * (HEAD - 2);
    }
    path = curveOf(hops, direction).path;
  } else {
    const line = view.line.map((p) => ({ x: p.x, y: p.y }));
    if (edge.arrows !== "none") {
      const end = shortenEnd(line, false);
      if (end !== undefined) heads.push(arrowHead(end.tip.x, end.tip.y, end.angle, theme.edge));
    }
    if (edge.arrows === "both") {
      const start = shortenEnd(line, true);
      if (start !== undefined) heads.push(arrowHead(start.tip.x, start.tip.y, start.angle, theme.edge));
    }
    path = roundedPath(line, 9);
  }
  const cap = edge.style === "data" ? ' stroke-linecap="round"' : "";
  return `<path d="${path}" fill="none" stroke="${theme.edge}" stroke-width="1.5"${dashOf(edge)}${cap}/>` + heads.join("");
}

/** A cubic curve as a few points along it, to measure it and to box it. */
function cubicPoints(p0: Pt, c1: Pt, c2: Pt, p1: Pt): Pt[] {
  const points: Pt[] = [];
  const pieces = 12;
  for (let k = 0; k <= pieces; k++) {
    const t = k / pieces;
    const u = 1 - t;
    points.push({
      x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y,
    });
  }
  return points;
}

/**
 * A loop from a node back to itself, drawn in the room the layout kept before the node, with its label beyond it.
 * `points` follow its curve, for something to run round it.
 */
function paintLoop(theme: Theme, box: Box, label: string, direction: "right" | "down"): { line: string; label: string; d: string; points: Pt[] } {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let curve: [Pt, Pt, Pt, Pt];
  let head: string;
  let labelSvg = "";
  if (direction === "right") {
    const top = box.y - 2;
    const x0 = cx - LOOP.half;
    const x1 = cx + LOOP.half;
    curve = [{ x: x0, y: top }, { x: x0 - 14, y: top - LOOP.reach - 6 }, { x: x1 + 14, y: top - LOOP.reach - 6 }, { x: x1 + 1.5, y: top - 6 }];
    head = arrowHead(x1, top, Math.PI / 2 - 0.25, theme.edge);
    if (label !== "") labelSvg = chip(theme, cx, top - LOOP.reach - CHIP.height / 2 + 2, label);
  } else {
    const left = box.x - 2;
    const y0 = cy - LOOP.half;
    const y1 = cy + LOOP.half;
    curve = [{ x: left, y: y0 }, { x: left - LOOP.reach - 6, y: y0 - 14 }, { x: left - LOOP.reach - 6, y: y1 + 14 }, { x: left - 6, y: y1 + 1.5 }];
    head = arrowHead(left, y1, -0.25, theme.edge);
    if (label !== "") labelSvg = chip(theme, left - LOOP.reach - chipWidth(label) / 2 + 4, cy, label);
  }
  const [p0, c1, c2, p1] = curve;
  const d = `M${n(p0.x)} ${n(p0.y)}C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(p1.x)} ${n(p1.y)}`;
  const line = `<path d="${d}" fill="none" stroke="${theme.edge}" stroke-width="1.5"/>` + head;
  return { line, label: labelSvg, d, points: cubicPoints(p0, c1, c2, p1) };
}

function hueOf(theme: Theme, name: HueName | undefined): Hue | undefined {
  if (name === undefined) return undefined;
  return theme.hues[name];
}

function paintLines(theme: Theme, view: NodeView, cx: number, cy: number, anchor: "start" | "middle", fill: string): string {
  const lineHeight = TYPE.node + 4;
  const top = cy - ((view.lines.length - 1) * lineHeight) / 2;
  let out = "";
  for (let k = 0; k < view.lines.length; k++) {
    out += textAt(cx, top + k * lineHeight, view.lines[k] ?? "", { size: TYPE.node, weight: 600, fill, anchor });
  }
  return out;
}

function paintNode(theme: Theme, id: string, view: NodeView, box: Box): string {
  const { x, y, w, h } = box;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hue = hueOf(theme, view.hue);
  if (view.shape === "dot") {
    return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(w / 2 - 1)}" fill="${theme.text}"/>`;
  }
  if (view.shape === "ring") {
    return (
      `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(w / 2 - 1)}" fill="${theme.cardTop}" stroke="${theme.text}" stroke-width="1.5"/>` +
      `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(w / 2 - 5.5)}" fill="${theme.text}"/>`
    );
  }
  if (view.shape === "card") {
    const badgeX = x + CARD.pad;
    const badgeY = cy - CARD.badge / 2;
    const textX = badgeX + CARD.badge + CARD.gap;
    let out = cardFace(theme, id, x, y, w, h, hue, SPACE.radius);
    if (hue !== undefined && view.icon !== undefined) {
      out += `<path d="${roundedRect(badgeX, badgeY, CARD.badge, CARD.badge, 8)}" fill="${hue.tint}"/>`;
      out += icon(view.icon, badgeX + 6, badgeY + 6, 18, hue.ink);
    }
    if (view.detail === "") return out + paintLines(theme, view, textX, cy, "start", theme.text);
    out += textAt(textX, cy - 8.5, view.lines[0] ?? "", { size: TYPE.node, weight: 600, fill: theme.text });
    out += textAt(textX, cy + 9, view.detail, { size: TYPE.detail, fill: theme.textMuted });
    return out;
  }
  let outline = roundedRect(x, y, w, h, SPACE.radius);
  if (view.shape === "pill") outline = roundedRect(x, y, w, h, h / 2);
  if (view.shape === "decision") {
    const cap = h / 2;
    outline = roundedPath(
      [
        { x, y: cy },
        { x: x + cap, y },
        { x: x + w - cap, y },
        { x: x + w, y: cy },
        { x: x + w - cap, y: y + h },
        { x: x + cap, y: y + h },
      ],
      6,
      true,
    );
  }
  if (view.shape === "io") {
    const lean = 12;
    outline = roundedPath(
      [
        { x: x + lean, y },
        { x: x + w, y },
        { x: x + w - lean, y: y + h },
        { x, y: y + h },
      ],
      6,
      true,
    );
  }
  const fill = hue === undefined ? `url(#${id}-card)` : hue.tint;
  const border = hue === undefined ? theme.cardBorder : hue.border;
  const ink = hue === undefined ? theme.text : hue.ink;
  const textFill = theme.name === "dark" && hue !== undefined ? ink : theme.text;
  const face = `<path d="${outline}" fill="${fill}" stroke="${border}" stroke-width="1.25"/>`;
  if (view.detail === "") return face + paintLines(theme, view, cx, cy, "middle", textFill);
  const detailFill = theme.name === "dark" && hue !== undefined ? ink : theme.textMuted;
  return (
    face +
    textAt(cx, cy - 8, view.lines[0] ?? "", { size: TYPE.node, weight: 600, fill: textFill, anchor: "middle" }) +
    textAt(cx, cy + 8.5, view.detail, { size: TYPE.detail, fill: detailFill, anchor: "middle" })
  );
}

const GROUP_TRACKING = 0.07;

interface GroupLook {
  fill: string;
  border: string;
  ink: string;
  opacity: string;
}

function groupLook(theme: Theme, tone: HueName | undefined, depth: number): GroupLook {
  const hue = hueOf(theme, tone);
  if (hue !== undefined) return { fill: hue.tint, border: hue.border, ink: hue.ink, opacity: ' fill-opacity="0.4"' };
  // Nested groups alternate between the wash and the page, so each reads against its parent.
  const fill = depth % 2 === 0 ? theme.groupFill : theme.canvas;
  return { fill, border: theme.groupBorder, ink: theme.groupLabel, opacity: "" };
}

function paintGroup(theme: Theme, box: Box, tone: HueName | undefined, depth: number): string {
  const look = groupLook(theme, tone, depth);
  const outline = roundedRect(box.x, box.y, box.w, box.h, SPACE.groupRadius);
  return `<path d="${outline}" fill="${look.fill}"${look.opacity} stroke="${look.border}" stroke-width="1"/>`;
}

/** A group's caption, painted after the edges on a halo of the group's colour: an edge entering under it stops short. */
function paintCaption(theme: Theme, box: Box, inset: number, label: string, tone: HueName | undefined, depth: number): string {
  const look = groupLook(theme, tone, depth);
  const halo = tone === undefined ? look.fill : theme.canvas;
  return textAt(box.x + inset, box.y + 19, label.toUpperCase(), { size: TYPE.group, weight: 600, fill: look.ink, tracking: GROUP_TRACKING, halo });
}

/** Room between a diagram and a caption under it. */
export const CAPTION_GAP = 16;

export interface Rendered {
  svg: string;
  width: number;
  height: number;
}

interface Laid {
  direction: "right" | "down";
  out: LayeredOutput;
}

function layOut(spec: GraphSpec, views: NodeView[], direction: "right" | "down", maxAcross?: number): Laid {
  const out = layoutLayered({
    direction,
    compact: spec.type !== "architecture",
    maxAcross,
    nodes: views.map((view, k) => ({ w: view.w, h: view.h, group: spec.nodes[k]!.group, lead: leadOf(view, direction) })),
    groups: spec.groups.map((group) => ({ parent: group.parent, labelWidth: captionWidth(group.label, TYPE.group, GROUP_TRACKING) })),
    edges: spec.edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      labelWidth: edge.label === "" ? 0 : chipWidth(edge.label),
      labelHeight: edge.label === "" ? 0 : CHIP.height,
    })),
  });
  return { direction, out };
}

/** The size a node's text is shown at when a layout `width` wide is fitted into `room`. */
function shownText(width: number, room: number): number {
  return TYPE.node * Math.min(1, room / width);
}

/**
 * Lays the graph out so that it can be read at `maxWidth`. The direction a spec asks for is a wish: it is kept while
 * the text stays readable, and a spec that asks for none gets the direction that fits. A graph too wide both ways
 * goes downward with its widest layers split in two or more.
 */
function chooseLayout(spec: GraphSpec, views: NodeView[], maxWidth: number, report: Report): Laid {
  const room = maxWidth - 2 * SPACE.margin;
  const first: "right" | "down" = spec.direction ?? (spec.type === "flow" ? "down" : "right");
  const second: "right" | "down" = first === "right" ? "down" : "right";
  const laid = layOut(spec, views, first);
  const readable = shownText(laid.out.width, room) >= READABLE;
  const fits = laid.out.width <= room;
  if (spec.direction !== undefined && readable) return laid;
  if (fits) return laid;
  let best = laid;
  const other = layOut(spec, views, second);
  if (other.out.width < best.out.width) best = other;
  if (best.out.width > room) {
    const tight = layOut(spec, views, "down", room);
    if (tight.out.width < best.out.width) best = tight;
  }
  if (spec.direction !== undefined && best.direction !== spec.direction) {
    const size = Math.round(shownText(laid.out.width, room) * 10) / 10;
    report.note("direction", `"${spec.direction}" would make the text ${size} px at ${maxWidth} px wide, so the diagram is laid out ${best.direction === "down" ? "downward" : "rightward"}; leave "direction" out`);
  }
  return best;
}

/** Says when an edge runs through a group's caption all the same: the layout keeps them apart only where it can. */
function noteStruckCaption(spec: GraphSpec, group: number, caption: Box, edges: readonly EdgeView[], report: Report): void {
  for (const view of edges) {
    for (let k = 1; k < view.line.length; k++) {
      if (!segmentHitsBox(view.line[k - 1]!, view.line[k]!, caption)) continue;
      const name = `edge "${quoted(endName(spec, view.edge.from))}" to "${quoted(endName(spec, view.edge.to))}"`;
      report.note(name, `runs through the title of group "${quoted(spec.groups[group]!.id)}"; shorten the title or move a node out of the group`);
      return;
    }
  }
}

/** Widens `reach` to hold a box centred on `(cx, cy)`. */
function growTo(reach: Box, cx: number, cy: number, halfW: number, halfH: number): void {
  const right = Math.max(reach.x + reach.w, cx + halfW);
  const bottom = Math.max(reach.y + reach.h, cy + halfH);
  reach.x = Math.min(reach.x, cx - halfW);
  reach.y = Math.min(reach.y, cy - halfH);
  reach.w = right - reach.x;
  reach.h = bottom - reach.y;
}

function groupDepth(spec: GraphSpec, index: number): number {
  let depth = 0;
  let at = spec.groups[index]?.parent ?? -1;
  while (at !== -1 && depth < spec.groups.length) {
    depth += 1;
    at = spec.groups[at]?.parent ?? -1;
  }
  return depth;
}

/** Says which nodes lost part of their text to the width a node may have, and which have loops that are not drawn. */
function noteNodes(spec: GraphSpec, views: NodeView[], report: Report): void {
  for (let k = 0; k < views.length; k++) {
    const view = views[k]!;
    const node = spec.nodes[k]!;
    // A dot or a ring shows no text at all; any other node that does not say its whole label had it cut.
    const cut = view.lines.length > 0 && view.lines.join(" ") !== node.label;
    if (cut) report.must(`node "${quoted(node.id)}"`, "its label is too long for the node and was cut; shorten it");
    if (view.detail !== "" && view.detail !== node.detail) report.must(`node "${quoted(node.id)}"`, "its detail is too long for one line and was cut; shorten it");
    if (view.loops.length > 1) report.must(`node "${quoted(node.id)}"`, `has ${view.loops.length} edges to itself; only the first is drawn`);
  }
}

/** What an edge's end is called in a note. */
function endName(spec: GraphSpec, end: number): string {
  const node = spec.nodes[end];
  if (node !== undefined) return node.id;
  return spec.groups[end - spec.nodes.length]?.id ?? "";
}

/** How wide a stroke along an edge covers its line and its arrowheads, for the mask that draws it in. */
const EDGE_COVER = 16;

/** An edge as a line something can be drawn along or run along: its path from end to end, tips included. */
function guideOf(view: EdgeView, curved: boolean, direction: "right" | "down"): LineMark {
  let d = roundedPath(view.line, 9);
  // A curved edge is followed along the curve itself, as it was painted, not along the points it was measured by.
  if (curved) d = curveOf(view.hops, direction).path;
  return guideAlong(d, view.line);
}

/** What the motion needs to know of a line painted as `d`, which runs through `line`. */
function guideAlong(d: string, line: Pt[]): LineMark {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const p of line) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  if (line.length === 0) return { d: "", length: 0, cover: EDGE_COVER, box: { x: 0, y: 0, w: 0, h: 0 } };
  return { d, length: lengthOf(line), cover: EDGE_COVER, box: { x: left, y: top, w: right - left, h: bottom - top } };
}

/** The outline just outside a node that marks it as where things are now. */
function ringOf(view: NodeView, box: Box): string {
  const gap = 3.5;
  const round = view.shape === "pill" || view.shape === "dot" || view.shape === "ring";
  const radius = round ? box.h / 2 + gap : SPACE.radius + gap;
  return roundedRect(box.x - gap, box.y - gap, box.w + 2 * gap, box.h + 2 * gap, radius);
}

export function renderDiagram(spec: GraphSpec, theme: Theme, id: string, maxWidth: number, report: Report): Rendered {
  warnUnknownKinds(spec, report);
  const views = spec.nodes.map((node) => viewOf(spec, node));
  const count = spec.nodes.length;
  for (const edge of spec.edges) {
    if (edge.from === edge.to && edge.from < count) views[edge.from]!.loops.push(edge.label);
  }
  noteNodes(spec, views, report);
  const { direction, out } = chooseLayout(spec, views, maxWidth, report);
  const curved = spec.type === "state";

  // Laid out from the origin first; the page is sized once the labels, which may reach past the nodes, are placed.
  const nodeBoxes = out.nodes;
  const groupBoxes = out.groups;

  const edgeViews: EdgeView[] = [];
  for (let e = 0; e < spec.edges.length; e++) {
    const edge = spec.edges[e]!;
    const hops = (out.edges[e] ?? []).map((hop) => ({ ...hop }));
    trimEnds(hops, views[edge.from], nodeBoxes[edge.from], views[edge.to], nodeBoxes[edge.to], direction);
    const line = curved ? curveOf(hops, direction).line : squareLine(hops, direction);
    edgeViews.push({ edge, hops, line, label: undefined });
    if (line.length < 2 && edge.from !== edge.to) {
      report.must(`edge "${quoted(endName(spec, edge.from))}" to "${quoted(endName(spec, edge.to))}"`, "could not be drawn: an edge can't join a group and something inside it");
    }
  }
  const obstacles: Box[] = [...nodeBoxes];
  for (let g = 0; g < groupBoxes.length; g++) {
    const box = groupBoxes[g]!;
    const captionW = captionWidth(spec.groups[g]!.label, TYPE.group, GROUP_TRACKING);
    const caption = { x: box.x + (out.captions[g] ?? 16) - 4, y: box.y + 8, w: captionW + 8, h: 22 };
    obstacles.push(caption);
    noteStruckCaption(spec, g, caption, edgeViews, report);
  }
  placeLabels(edgeViews, obstacles, curved, direction, report);

  const loops: (ReturnType<typeof paintLoop> & { edge: number })[] = [];
  const reach: Box = { x: 0, y: 0, w: out.width, h: out.height };
  for (const view of edgeViews) {
    if (view.label !== undefined) growTo(reach, view.label.x, view.label.y, chipWidth(view.edge.label) / 2 + 2, CHIP.height / 2 + 2);
  }
  for (let k = 0; k < count; k++) {
    const label = views[k]!.loops[0];
    if (label === undefined) continue;
    const box = nodeBoxes[k]!;
    const loopEdge = spec.edges.findIndex((edge) => edge.from === k && edge.to === k);
    loops.push({ ...paintLoop(theme, box, label, direction), edge: loopEdge });
    const lead = leadOf(views[k]!, direction);
    if (direction === "right") growTo(reach, box.x + box.w / 2, box.y - lead / 2, chipWidth(label) / 2 + 2, lead / 2);
    else growTo(reach, box.x - lead / 2, box.y + box.h / 2, lead / 2, CHIP.height / 2 + 2);
  }

  const head = heading(theme, spec.title, spec.subtitle, SPACE.margin, SPACE.margin);
  const width = Math.max(reach.w, head.width) + 2 * SPACE.margin;
  const footTop = SPACE.margin + head.height + reach.h + CAPTION_GAP;
  const foot = caption(theme, spec.caption, SPACE.margin, footTop, width - 2 * SPACE.margin);
  let height = reach.h + head.height + 2 * SPACE.margin;
  if (foot.height > 0) height += CAPTION_GAP + foot.height;
  // Content narrower than the heading is centred under it.
  const dx = SPACE.margin + (width - 2 * SPACE.margin - reach.w) / 2 - reach.x;
  const dy = SPACE.margin + head.height - reach.y;

  const parts: string[] = [];
  parts.push(openFigure(theme, { id, width, height, dots: true, label: spec.title || `${spec.type} diagram` }));
  parts.push(head.svg);
  parts.push(foot.svg);
  parts.push(`<g transform="translate(${n(dx)} ${n(dy)})">`);
  // Outer groups first, so an inner one is drawn over its parent.
  const order = spec.groups.map((_, g) => g).sort((p, q) => groupDepth(spec, p) - groupDepth(spec, q));
  for (const g of order) {
    parts.push(mark(`g${g}`, paintGroup(theme, groupBoxes[g]!, spec.groups[g]!.tone, groupDepth(spec, g))));
  }
  edgeViews.forEach((view, e) => {
    parts.push(markLine(`e${e}`, paintEdge(theme, view, curved, direction), guideOf(view, curved, direction)));
  });
  for (const g of order) {
    const groupCaption = paintCaption(theme, groupBoxes[g]!, out.captions[g] ?? 16, spec.groups[g]!.label, spec.groups[g]!.tone, groupDepth(spec, g));
    parts.push(mark(`g${g}`, groupCaption));
  }
  // A loop is a line like any other: it can be drawn in, and something can run round it.
  for (const loop of loops) parts.push(markLine(`e${loop.edge}`, loop.line, guideAlong(loop.d, loop.points)));
  parts.push(`<g filter="url(#${id}-lift)">`);
  for (let k = 0; k < count; k++) parts.push(mark(`n${k}`, paintNode(theme, id, views[k]!, nodeBoxes[k]!), { reveal: "rise" }));
  parts.push("</g>");
  for (let k = 0; k < count; k++) parts.push(markRing(`n${k}`, ringOf(views[k]!, nodeBoxes[k]!)));
  edgeViews.forEach((view, e) => {
    if (view.label !== undefined) parts.push(mark(`e${e}~t`, chip(theme, view.label.x, view.label.y, view.edge.label), { parent: `e${e}`, when: "after" }));
  });
  for (const loop of loops) parts.push(mark(`e${loop.edge}~t`, loop.label, { parent: `e${loop.edge}`, when: "after" }));
  parts.push("</g></svg>");
  return { svg: parts.join(""), width, height };
}
