/**
 * Layered layout of a graph whose nodes may sit in nested groups.
 *
 * Each group is laid out on its own, innermost first, and then stands in its parent as one box. An edge that crosses
 * a group's border gets a port on that border: a point with no size that is laid out with the group's own nodes, so
 * the edge is ordered and routed inside the group like any other and leaves it where it causes the fewest crossings.
 * The parent then meets the group at that port.
 *
 * Inside one group the stages are the usual ones (Sugiyama): edges that close a cycle are turned round; each node
 * gets a layer, the longest path to it; an edge across several layers gets a bend in each; the nodes of each layer
 * are ordered to cross few edges; each gets a place as near its neighbours as the gaps allow. Edges are then routed
 * square in the gaps between layers, each turning on a track of its own.
 *
 * Everything is worked out across (`u`) and along (`v`) the layers and turned to the page at the end: `right` puts the
 * layers side by side, `down` one under another. Every loop that could grow with a hostile graph draws on one budget
 * of work; when it is spent the layout stops improving and returns what it has, which is still a valid picture.
 */
import type { Box } from "./svg.ts";

export interface LayeredNode {
  w: number;
  h: number;
  /** Index of the group it sits in, or -1. */
  group: number;
  /** Room kept clear before it across the layers, for a loop back to itself. */
  lead: number;
}

export interface LayeredGroup {
  parent: number;
  labelWidth: number;
}

export interface LayeredEdge {
  /** A node's index, or `nodes.length` plus a group's index. */
  from: number;
  to: number;
  labelWidth: number;
  labelHeight: number;
}

export interface LayeredInput {
  direction: "right" | "down";
  nodes: readonly LayeredNode[];
  groups: readonly LayeredGroup[];
  edges: readonly LayeredEdge[];
  /** Tighter spacing between layers, for graphs of small nodes. */
  compact: boolean;
  /**
   * The most room across the graph may take, when set: a layer that would be wider is split, its later nodes moving
   * to the next, and layers are kept over each other instead of each lined up with its neighbours. For a graph too
   * wide to read however it is turned (a hub with a dozen spokes).
   */
  maxAcross?: number;
}

export type { Box };

/** One stretch of an edge from a layer to the next: straight, or turning at `bend` (a place along the flow). */
export interface Hop {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  bend: number | undefined;
  /** Whether the edge's label was given room on this stretch. */
  labelled: boolean;
}

export interface LayeredOutput {
  width: number;
  height: number;
  nodes: Box[];
  groups: Box[];
  /** How far from each group's left side its caption starts: wherever no edge enters through it. */
  captions: number[];
  /** Each edge's stretches from its `from` to its `to`; empty for an edge that cannot be drawn. */
  edges: Hop[][];
}

/** Room between neighbours in a layer, and between two edges passing through one. */
const NODE_GAP = 26;
const EDGE_SEP = 14;
/** Room between two tracks in a gap. */
const TRACK = 14;
/** The widest spacing of the edges on one side of a node, and how far from its corner the outermost may sit. */
const PORT_STEP = 30;
/**
 * The same for the edges arriving on a side: closer together than those leaving. Were both spaced alike, two boxes
 * side by side would have ends level with each other, and edges crossing between them would lie on one line.
 */
const PORT_STEP_IN = 12;
const PORT_INSET = 11;
/** Room in a gap before the first track and after the last (the arrowhead needs the latter). */
const ZONE = 22;
/** The least gap between two layers. */
const MIN_GAP = 52;
const MIN_GAP_COMPACT = 40;
/** Padding inside a group, and the height of its caption. */
const GROUP_PAD = 18;
const GROUP_CAPTION = 20;
/** Where a group's caption starts, from the group's side, and the room kept clear between it and an edge. */
const CAPTION_INSET = 16;
const CAPTION_CLEAR = 9;
/** Sweeps of crossing reduction, and rounds of placing. */
const SWEEPS = 8;
const ROUNDS = 3;
/** Runs in one gap beyond which their tracks are not ordered to cross less (the ordering is cubic). */
const MAX_ORDERED_RUNS = 48;
/** The budget of work for one layout: far above what a readable graph needs. */
const WORK = 400_000;
const MAX_BENDS = 1500;

interface Item {
  kind: "node" | "group" | "port" | "bend";
  entity: number;
  su: number;
  sv: number;
  lead: number;
  layer: number;
  order: number;
  u: number;
  v: number;
  ins: number[];
  outs: number[];
  inner: Frame | undefined;
}

interface Link {
  a: number;
  b: number;
  edge: number;
  /** A fixed end is a port of an inner group: where it sits is already decided. */
  aFixed: boolean;
  bFixed: boolean;
  aOff: number;
  bOff: number;
  bend: number;
  labelled: boolean;
  /** A link of an edge turned round to break a cycle: it gives way to the forward flow when places are assigned. */
  weak: boolean;
}

interface Frame {
  container: number;
  items: Item[];
  links: Link[];
  su: number;
  sv: number;
  /** Where each crossing edge meets this frame's border, across. */
  ports: Map<number, number>;
  /** Each edge's links here, in the order of the flow. */
  chains: Map<number, number[]>;
  /** For a group: how far from its left side its caption starts. */
  caption: number;
}

interface Passing {
  edge: number;
  role: "inside" | "leaves" | "enters";
}

interface Plan {
  input: LayeredInput;
  /** Each edge as laid out: `from` and `to` swapped when it closes a cycle. */
  flowFrom: number[];
  flowTo: number[];
  reversed: boolean[];
  usable: boolean[];
  lca: number[];
  passing: Map<number, Passing[]>;
  children: Map<number, number[]>;
  work: number;
  bends: number;
}

function parentOf(input: LayeredInput, entity: number): number {
  const count = input.nodes.length;
  if (entity < count) return input.nodes[entity]?.group ?? -1;
  return input.groups[entity - count]?.parent ?? -1;
}

/** The containers of `entity`, innermost first, ending with the root (-1). */
function containersOf(input: LayeredInput, entity: number): number[] {
  const path: number[] = [];
  let at = parentOf(input, entity);
  // A chain of parents longer than the groups there are would be a cycle; validation refuses one, this stops at it.
  for (let k = 0; k <= input.groups.length && at !== -1; k++) {
    path.push(at);
    at = parentOf(input, input.nodes.length + at);
  }
  path.push(-1);
  return path;
}

function addPassing(plan: Plan, container: number, edge: number, role: Passing["role"]): void {
  const list = plan.passing.get(container);
  if (list === undefined) plan.passing.set(container, [{ edge, role }]);
  else list.push({ edge, role });
}

/** The child of `container` that is, or holds, `entity`. */
function childIn(plan: Plan, container: number, entity: number): number {
  let at = entity;
  for (let k = 0; k <= plan.input.groups.length; k++) {
    const parent = parentOf(plan.input, at);
    if (parent === container) return at;
    if (parent === -1) break;
    at = plan.input.nodes.length + parent;
  }
  return at;
}

/** Finds each edge's innermost common container, and drops an edge between a group and something inside it. */
function findCommonContainers(plan: Plan): void {
  const { input } = plan;
  const count = input.nodes.length;
  for (let e = 0; e < input.edges.length; e++) {
    const edge = input.edges[e]!;
    const total = count + input.groups.length;
    const valid = edge.from >= 0 && edge.to >= 0 && edge.from < total && edge.to < total && edge.from !== edge.to;
    if (!valid) continue;
    const fromPath = containersOf(input, edge.from);
    const toPath = containersOf(input, edge.to);
    const fromHoldsTo = edge.from >= count && toPath.includes(edge.from - count);
    const toHoldsFrom = edge.to >= count && fromPath.includes(edge.to - count);
    if (fromHoldsTo || toHoldsFrom) continue;
    const common = fromPath.find((c) => toPath.includes(c)) ?? -1;
    plan.lca[e] = common;
    plan.usable[e] = true;
  }
}

/** Turns round the edges that close a cycle among the children of each container (depth-first, in the spec's order). */
function breakCycles(plan: Plan): void {
  const byContainer = new Map<number, number[]>();
  for (let e = 0; e < plan.input.edges.length; e++) {
    if (!plan.usable[e]) continue;
    const common = plan.lca[e] ?? -1;
    const list = byContainer.get(common);
    if (list === undefined) byContainer.set(common, [e]);
    else list.push(e);
  }
  for (const [container, edges] of byContainer) {
    const outs = new Map<number, number[]>();
    for (const e of edges) {
      const from = childIn(plan, container, plan.flowFrom[e]!);
      const list = outs.get(from);
      if (list === undefined) outs.set(from, [e]);
      else list.push(e);
    }
    // 1 while a child is on the path being walked, 2 once it is done.
    const state = new Map<number, number>();
    for (const start of plan.children.get(container) ?? []) {
      if (state.has(start)) continue;
      const stack: { child: number; next: number }[] = [{ child: start, next: 0 }];
      state.set(start, 1);
      while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        const list = outs.get(top.child) ?? [];
        if (top.next >= list.length) {
          state.set(top.child, 2);
          stack.pop();
          continue;
        }
        const e = list[top.next]!;
        top.next += 1;
        const to = childIn(plan, container, plan.input.edges[e]!.to);
        const seen = state.get(to);
        if (seen === 1) {
          plan.reversed[e] = true;
        } else if (seen === undefined) {
          state.set(to, 1);
          stack.push({ child: to, next: 0 });
        }
      }
    }
    for (const e of edges) {
      if (!plan.reversed[e]) continue;
      const edge = plan.input.edges[e]!;
      plan.flowFrom[e] = edge.to;
      plan.flowTo[e] = edge.from;
    }
  }
}

/** Notes, for each container, the edges that run inside it, leave it or enter it. */
function findPassings(plan: Plan): void {
  for (let e = 0; e < plan.input.edges.length; e++) {
    if (!plan.usable[e]) continue;
    const common = plan.lca[e] ?? -1;
    addPassing(plan, common, e, "inside");
    for (const container of containersOf(plan.input, plan.flowFrom[e]!)) {
      if (container === common) break;
      addPassing(plan, container, e, "leaves");
    }
    for (const container of containersOf(plan.input, plan.flowTo[e]!)) {
      if (container === common) break;
      addPassing(plan, container, e, "enters");
    }
  }
}

function newItem(kind: Item["kind"], entity: number, su: number, sv: number): Item {
  return { kind, entity, su, sv, lead: 0, layer: 0, order: 0, u: 0, v: 0, ins: [], outs: [], inner: undefined };
}

function addLink(frame: Frame, a: number, b: number, edge: number, weak: boolean): Link {
  const link: Link = { a, b, edge, aFixed: false, bFixed: false, aOff: 0, bOff: 0, bend: Number.NaN, labelled: false, weak };
  const index = frame.links.length;
  frame.links.push(link);
  frame.items[a]!.outs.push(index);
  frame.items[b]!.ins.push(index);
  return link;
}

/** The padding of a group's frame before and after its content, across and along, turned from the page's sides. */
function paddingOf(plan: Plan, container: number): { u0: number; u1: number; v0: number; v1: number } {
  if (container === -1) return { u0: 0, u1: 0, v0: 0, v1: 0 };
  const top = GROUP_PAD + GROUP_CAPTION;
  if (plan.input.direction === "right") return { u0: top, u1: GROUP_PAD, v0: GROUP_PAD, v1: GROUP_PAD };
  return { u0: GROUP_PAD, u1: GROUP_PAD, v0: top, v1: GROUP_PAD };
}

/** Makes the frame's items (its nodes, its groups already laid out, a port for each crossing edge) and their links. */
function buildFrame(plan: Plan, container: number, inner: Map<number, Frame>): Frame {
  const { input } = plan;
  const count = input.nodes.length;
  const frame: Frame = { container, items: [], links: [], su: 0, sv: 0, ports: new Map(), chains: new Map(), caption: CAPTION_INSET };
  const itemOf = new Map<number, number>();
  for (const child of plan.children.get(container) ?? []) {
    let item: Item;
    if (child < count) {
      const node = input.nodes[child]!;
      const across = input.direction === "right" ? node.h : node.w;
      const along = input.direction === "right" ? node.w : node.h;
      item = newItem("node", child, across, along);
      item.lead = node.lead;
    } else {
      const childFrame = inner.get(child - count)!;
      item = newItem("group", child, childFrame.su, childFrame.sv);
      item.inner = childFrame;
    }
    itemOf.set(child, frame.items.length);
    frame.items.push(item);
  }
  for (const passing of plan.passing.get(container) ?? []) {
    const e = passing.edge;
    let a: number;
    let b: number;
    if (passing.role === "enters") {
      a = frame.items.length;
      frame.items.push(newItem("port", -1, 0, 0));
      frame.items[a]!.layer = -1;
    } else {
      a = itemOf.get(childIn(plan, container, plan.flowFrom[e]!)) ?? -1;
    }
    if (passing.role === "leaves") {
      b = frame.items.length;
      frame.items.push(newItem("port", -1, 0, 0));
      frame.items[b]!.layer = -2;
    } else {
      b = itemOf.get(childIn(plan, container, plan.flowTo[e]!)) ?? -1;
    }
    if (a < 0 || b < 0 || a === b) continue;
    const link = addLink(frame, a, b, e, plan.reversed[e] === true);
    const aInner = frame.items[a]!.inner;
    const bInner = frame.items[b]!.inner;
    const aPort = aInner?.ports.get(e);
    const bPort = bInner?.ports.get(e);
    if (aInner !== undefined && aPort !== undefined) {
      link.aFixed = true;
      link.aOff = aPort - aInner.su / 2;
    }
    if (bInner !== undefined && bPort !== undefined) {
      link.bFixed = true;
      link.bOff = bPort - bInner.su / 2;
    }
  }
  return frame;
}

/**
 * How far past the room a layer may run before it is split: a figure a little too wide is shown a little smaller and
 * still reads, and keeps its shape.
 */
const WRAP_SLACK = 1.15;

/**
 * Moves items to later layers so that no layer is wider across than `limit`. Items are taken in the order of the
 * flow, each going to the first layer after everything that points to it that still has room for it.
 */
function wrapLayers(frame: Frame, layer: number[], order: readonly number[], base: number, limit: number): void {
  const taken = new Map<number, number>();
  for (const at of order) {
    const item = frame.items[at]!;
    if (item.kind === "port") continue;
    let want = base;
    for (const l of item.ins) want = Math.max(want, layer[frame.links[l]!.a]! + 1);
    const size = item.su + item.lead + NODE_GAP;
    // A layer that is still empty takes any item, however wide.
    while ((taken.get(want) ?? 0) > 0 && (taken.get(want) ?? 0) + size > limit * WRAP_SLACK + NODE_GAP) want += 1;
    layer[at] = want;
    taken.set(want, (taken.get(want) ?? 0) + size);
  }
}

/** Gives each item a layer: entering ports first, then the longest path to each item, leaving ports last. */
function assignLayers(frame: Frame, maxAcross: number | undefined): void {
  const { items, links } = frame;
  const hasEntering = items.some((item) => item.layer === -1);
  const base: number = hasEntering ? 1 : 0;
  const waiting = items.map((item) => item.ins.length);
  const queue: number[] = [];
  const layer = items.map(() => base);
  for (let k = 0; k < items.length; k++) {
    if (waiting[k] === 0) queue.push(k);
    if (items[k]!.layer === -1) layer[k] = 0;
  }
  const order: number[] = [];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    order.push(at);
    for (const l of items[at]!.outs) {
      const to = links[l]!.b;
      layer[to] = Math.max(layer[to]!, layer[at]! + 1);
      waiting[to] = waiting[to]! - 1;
      if (waiting[to] === 0) queue.push(to);
    }
  }
  if (maxAcross !== undefined) wrapLayers(frame, layer, order, base, maxAcross);
  // An item nothing points to sits just before the first it points to, not at the far start.
  for (const at of order) {
    const item = items[at]!;
    // When layers are being kept narrow, moving an item would undo it.
    if (maxAcross !== undefined) break;
    if (item.kind === "port" || item.ins.length > 0 || item.outs.length === 0) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const l of item.outs) {
      const to = items[links[l]!.b]!;
      if (to.layer !== -2) nearest = Math.min(nearest, layer[links[l]!.b]!);
    }
    if (Number.isFinite(nearest)) layer[at] = Math.max(base, nearest - 1);
  }
  let last = base;
  for (let k = 0; k < items.length; k++) {
    if (items[k]!.layer !== -2) last = Math.max(last, layer[k]!);
  }
  for (let k = 0; k < items.length; k++) {
    const leaving = items[k]!.layer === -2;
    items[k]!.layer = leaving ? last + 1 : layer[k]!;
  }
}

/** Splits each link across several layers into links between neighbours, with a bend in each layer passed. */
function addBends(plan: Plan, frame: Frame): void {
  const original = frame.links.length;
  for (let l = 0; l < original; l++) {
    const link = frame.links[l]!;
    const chain = [l];
    frame.chains.set(link.edge, chain);
    const from = frame.items[link.a]!.layer;
    const to = frame.items[link.b]!.layer;
    if (to - from <= 1) continue;
    if (plan.bends + (to - from - 1) > MAX_BENDS) continue;
    plan.bends += to - from - 1;
    const end = link.b;
    const endFixed = link.bFixed;
    const endOff = link.bOff;
    const endIns = frame.items[end]!.ins;
    endIns.splice(endIns.indexOf(l), 1);
    let tail = link;
    for (let layer = from + 1; layer < to; layer++) {
      const bend = newItem("bend", -1, 0, 0);
      bend.layer = layer;
      const index = frame.items.length;
      frame.items.push(bend);
      tail.b = index;
      tail.bFixed = false;
      tail.bOff = 0;
      bend.ins.push(frame.links.indexOf(tail));
      const next: Link = { ...link, a: index, b: end, aFixed: false, aOff: 0, bFixed: false, bOff: 0 };
      bend.outs.push(frame.links.length);
      chain.push(frame.links.length);
      frame.links.push(next);
      tail = next;
    }
    tail.b = end;
    tail.bFixed = endFixed;
    tail.bOff = endOff;
    endIns.push(frame.links.indexOf(tail));
  }
}

/** The layers as lists of items, first ordered by a walk along the links so joined items start near each other. */
function initialLayers(frame: Frame): number[][] {
  const layers: number[][] = [];
  for (const item of frame.items) {
    while (layers.length <= item.layer) layers.push([]);
  }
  const seen = frame.items.map(() => false);
  for (let start = 0; start < frame.items.length; start++) {
    if (seen[start]) continue;
    const stack = [start];
    while (stack.length > 0) {
      const at = stack.pop()!;
      if (seen[at]) continue;
      seen[at] = true;
      const item = frame.items[at]!;
      layers[item.layer]!.push(at);
      for (let k = item.outs.length - 1; k >= 0; k--) stack.push(frame.links[item.outs[k]!]!.b);
    }
  }
  setOrders(frame, layers);
  return layers;
}

function setOrders(frame: Frame, layers: number[][]): void {
  for (const layer of layers) {
    for (let k = 0; k < layer.length; k++) frame.items[layer[k]!]!.order = k;
  }
}

/** Where a link's end counts as sitting in its layer's order: its item's rank, nudged by a fixed port's side. */
function rankOfEnd(item: Item, fixed: boolean, off: number): number {
  if (!fixed || item.su <= 0) return item.order;
  return item.order + (off / item.su) * 0.8;
}

function rankA(frame: Frame, link: Link): number {
  return rankOfEnd(frame.items[link.a]!, link.aFixed, link.aOff);
}

function rankB(frame: Frame, link: Link): number {
  return rankOfEnd(frame.items[link.b]!, link.bFixed, link.bOff);
}

/** How many pairs of links cross between layer `index` and the next. */
function crossingsAfter(plan: Plan, frame: Frame, layers: number[][], index: number): number {
  const ends: { a: number; b: number }[] = [];
  for (const at of layers[index] ?? []) {
    for (const l of frame.items[at]!.outs) {
      const link = frame.links[l]!;
      ends.push({ a: rankA(frame, link), b: rankB(frame, link) });
    }
  }
  plan.work -= ends.length * ends.length;
  let total = 0;
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const p = ends[i]!;
      const q = ends[j]!;
      if ((p.a - q.a) * (p.b - q.b) < 0) total += 1;
    }
  }
  return total;
}

function totalCrossings(plan: Plan, frame: Frame, layers: number[][]): number {
  let total = 0;
  for (let k = 0; k + 1 < layers.length; k++) total += crossingsAfter(plan, frame, layers, k);
  return total;
}

/** Sorts a layer by the mean rank of each item's neighbours on one side; an item with none keeps its place. */
function sortLayer(frame: Frame, layer: number[], side: "ins" | "outs"): void {
  const keys = new Map<number, number>();
  for (const at of layer) {
    const item = frame.items[at]!;
    const list = side === "ins" ? item.ins : item.outs;
    if (list.length === 0) {
      keys.set(at, item.order);
      continue;
    }
    let sum = 0;
    for (const l of list) {
      const link = frame.links[l]!;
      sum += side === "ins" ? rankA(frame, link) : rankB(frame, link);
    }
    keys.set(at, sum / list.length);
  }
  layer.sort((p, q) => keys.get(p)! - keys.get(q)! || frame.items[p]!.order - frame.items[q]!.order);
  for (let k = 0; k < layer.length; k++) frame.items[layer[k]!]!.order = k;
}

/** Crossings between the links of two neighbours in a layer, were `first` placed before `second`. */
function pairCrossings(frame: Frame, first: Item, second: Item): number {
  let total = 0;
  for (const p of first.ins) {
    for (const q of second.ins) {
      if (rankA(frame, frame.links[p]!) > rankA(frame, frame.links[q]!)) total += 1;
    }
  }
  for (const p of first.outs) {
    for (const q of second.outs) {
      if (rankB(frame, frame.links[p]!) > rankB(frame, frame.links[q]!)) total += 1;
    }
  }
  return total;
}

/** Swaps neighbours in each layer wherever the swap crosses fewer links. */
function swapNeighbours(plan: Plan, frame: Frame, layers: number[][]): void {
  for (const layer of layers) {
    for (let k = 0; k + 1 < layer.length; k++) {
      const first = frame.items[layer[k]!]!;
      const second = frame.items[layer[k + 1]!]!;
      plan.work -= (first.ins.length + first.outs.length) * (second.ins.length + second.outs.length) + 1;
      if (plan.work < 0) return;
      if (pairCrossings(frame, second, first) < pairCrossings(frame, first, second)) {
        const held = layer[k]!;
        layer[k] = layer[k + 1]!;
        layer[k + 1] = held;
        first.order = k + 1;
        second.order = k;
      }
    }
  }
}

/** Orders each layer to cross few links: sweeps down and up, keeping the best order seen. */
function reduceCrossings(plan: Plan, frame: Frame, layers: number[][]): void {
  let best = layers.map((layer) => [...layer]);
  let bestCount = totalCrossings(plan, frame, layers);
  let stale = 0;
  for (let sweep = 0; sweep < SWEEPS && bestCount > 0 && plan.work > 0 && stale < 3; sweep++) {
    if (sweep % 2 === 0) {
      for (let k = 1; k < layers.length; k++) sortLayer(frame, layers[k]!, "ins");
    } else {
      for (let k = layers.length - 2; k >= 0; k--) sortLayer(frame, layers[k]!, "outs");
    }
    swapNeighbours(plan, frame, layers);
    const count = totalCrossings(plan, frame, layers);
    if (count < bestCount) {
      bestCount = count;
      best = layers.map((layer) => [...layer]);
      stale = 0;
    } else {
      stale += 1;
    }
  }
  for (let k = 0; k < layers.length; k++) layers[k] = best[k]!;
  setOrders(frame, layers);
}

/** Spreads the free ends on each side of each item in the order of where they go, so they do not cross at the item. */
function assignPorts(frame: Frame): void {
  for (const item of frame.items) {
    if (item.kind === "bend" || item.kind === "port") continue;
    spreadSide(frame, item, item.outs, "a");
    spreadSide(frame, item, item.ins, "b");
  }
}

function spreadSide(frame: Frame, item: Item, list: number[], end: "a" | "b"): void {
  const free = list.filter((l) => !(end === "a" ? frame.links[l]!.aFixed : frame.links[l]!.bFixed));
  if (free.length === 0) return;
  const farRank = (l: number): number => {
    const link = frame.links[l]!;
    return end === "a" ? rankB(frame, link) : rankA(frame, link);
  };
  const byRank = (p: number, q: number): number => farRank(p) - farRank(q) || frame.links[p]!.edge - frame.links[q]!.edge;
  // The forward flow takes the middle of the side; backward edges go outside it, on the side they head for.
  let forward = free.filter((l) => !frame.links[l]!.weak);
  const backward = free.filter((l) => frame.links[l]!.weak);
  if (forward.length === 0) forward = backward.splice(0, backward.length);
  forward.sort(byRank);
  let middle = 0;
  for (const l of forward) middle += farRank(l) / forward.length;
  const before = backward.filter((l) => farRank(l) < middle).sort(byRank);
  const after = backward.filter((l) => farRank(l) >= middle).sort(byRank);
  const room = Math.max(0, item.su - 2 * PORT_INSET);
  const widest = Math.max(forward.length - 1 + 2 * Math.max(before.length, after.length), 1);
  const step = Math.min(end === "a" ? PORT_STEP : PORT_STEP_IN, room / widest);
  const setOff = (l: number, off: number): void => {
    const link = frame.links[l]!;
    if (end === "a") link.aOff = off;
    else link.bOff = off;
  };
  const half = ((forward.length - 1) / 2) * step;
  for (let k = 0; k < forward.length; k++) setOff(forward[k]!, k * step - half);
  for (let k = 0; k < before.length; k++) setOff(before[k]!, -half - (before.length - k) * step);
  for (let k = 0; k < after.length; k++) setOff(after[k]!, half + (k + 1) * step);
}

function gapBetween(first: Item, second: Item): number {
  const firstThin = first.kind === "bend" || first.kind === "port";
  const secondThin = second.kind === "bend" || second.kind === "port";
  if (firstThin && secondThin) return EDGE_SEP;
  if (firstThin || secondThin) return (EDGE_SEP + NODE_GAP) / 2;
  return NODE_GAP;
}

/**
 * Places a layer's items, in their order and no closer than their gaps, as near their wished places as their weights
 * allow: the least-squares answer, found by pooling neighbours that would otherwise overlap.
 */
function settleLayer(frame: Frame, layer: number[], wish: number[], weight: number[]): void {
  const offsets: number[] = [];
  let run = 0;
  for (let k = 0; k < layer.length; k++) {
    const item = frame.items[layer[k]!]!;
    if (k > 0) {
      const before = frame.items[layer[k - 1]!]!;
      run += before.su / 2 + item.su / 2 + item.lead + gapBetween(before, item);
    }
    offsets.push(run);
  }
  const blocks: { sum: number; weight: number; count: number }[] = [];
  for (let k = 0; k < layer.length; k++) {
    blocks.push({ sum: (wish[k]! - offsets[k]!) * weight[k]!, weight: weight[k]!, count: 1 });
    while (blocks.length > 1) {
      const top = blocks[blocks.length - 1]!;
      const under = blocks[blocks.length - 2]!;
      if (under.sum / under.weight <= top.sum / top.weight) break;
      under.sum += top.sum;
      under.weight += top.weight;
      under.count += top.count;
      blocks.pop();
    }
  }
  let k = 0;
  for (const block of blocks) {
    const base = block.sum / block.weight;
    for (let c = 0; c < block.count; c++) {
      frame.items[layer[k]!]!.u = base + offsets[k]!;
      k += 1;
    }
  }
}

function isThin(item: Item): boolean {
  return item.kind === "bend";
}

/** How hard a link pulls its ends into line: a long edge's bends hardest, so it runs straight. */
function pullOf(frame: Frame, link: Link): number {
  const a = isThin(frame.items[link.a]!);
  const b = isThin(frame.items[link.b]!);
  if (a && b) return 8;
  // A backward edge is routed round the forward flow, so it does not pull the nodes it joins out of line.
  if (link.weak) return 0.03;
  if (a || b) return 2;
  return 1;
}

/** Moves a layer toward where its links on the given sides would run straight. */
function alignLayer(frame: Frame, layer: number[], useIns: boolean, useOuts: boolean): void {
  const wish: number[] = [];
  const weight: number[] = [];
  for (const at of layer) {
    const item = frame.items[at]!;
    let sum = 0;
    let total = 0;
    if (useIns) {
      for (const l of item.ins) {
        const link = frame.links[l]!;
        const pull = pullOf(frame, link);
        sum += (frame.items[link.a]!.u + link.aOff - link.bOff) * pull;
        total += pull;
      }
    }
    if (useOuts) {
      for (const l of item.outs) {
        const link = frame.links[l]!;
        const pull = pullOf(frame, link);
        sum += (frame.items[link.b]!.u + link.bOff - link.aOff) * pull;
        total += pull;
      }
    }
    if (total === 0) {
      wish.push(item.u);
      weight.push(0.02);
    } else {
      wish.push(sum / total);
      weight.push(total);
    }
  }
  settleLayer(frame, layer, wish, weight);
}

/** Gives each item its place across the layers. */
function assignPlaces(frame: Frame, layers: number[][]): void {
  for (const layer of layers) {
    settleLayer(
      frame,
      layer,
      layer.map(() => 0),
      layer.map(() => 1),
    );
  }
  for (let round = 0; round < ROUNDS; round++) {
    for (let k = 1; k < layers.length; k++) alignLayer(frame, layers[k]!, true, false);
    for (let k = layers.length - 2; k >= 0; k--) alignLayer(frame, layers[k]!, false, true);
  }
  for (let round = 0; round < ROUNDS; round++) {
    for (let k = 0; k < layers.length; k++) alignLayer(frame, layers[k]!, true, true);
    for (let k = layers.length - 1; k >= 0; k--) alignLayer(frame, layers[k]!, true, true);
  }
}

/** How far a layer's boxes reach across, lead included: from the first one's near side to the last one's far side. */
function layerExtent(frame: Frame, layer: readonly number[]): { low: number; high: number } {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const at of layer) {
    const item = frame.items[at]!;
    low = Math.min(low, item.u - item.su / 2 - item.lead);
    high = Math.max(high, item.u + item.su / 2);
  }
  return { low, high };
}

/**
 * Brings the layers back over each other when lining nodes up with their neighbours has spread them wider than
 * `limit`: each layer is slid, whole, into a band `limit` wide around the widest one. Lines bend a little more; the
 * graph is no wider than its widest layer needs.
 */
function squeezeLayers(frame: Frame, layers: readonly number[][], limit: number): void {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  let widest = { low: 0, high: 0 };
  for (const layer of layers) {
    if (layer.length === 0) continue;
    const extent = layerExtent(frame, layer);
    low = Math.min(low, extent.low);
    high = Math.max(high, extent.high);
    if (extent.high - extent.low > widest.high - widest.low) widest = extent;
  }
  if (high - low <= limit) return;
  const spare = Math.max(0, limit - (widest.high - widest.low));
  const bandLow = widest.low - spare / 2;
  const bandHigh = widest.high + spare / 2;
  for (const layer of layers) {
    if (layer.length === 0) continue;
    const extent = layerExtent(frame, layer);
    let shift = 0;
    if (extent.high > bandHigh) shift = bandHigh - extent.high;
    if (extent.low + shift < bandLow) shift = bandLow - extent.low;
    if (shift === 0) continue;
    for (const at of layer) frame.items[at]!.u += shift;
  }
}

/** The least room between two ends on one side of a box once they are slid to straighten their links. */
const PORT_MIN = 10;

/** How far the end of `link` at `item` may slide each way: to the box's corners, or to the ends beside it. */
function slideRange(frame: Frame, item: Item, link: Link, end: "a" | "b"): [number, number] {
  const own = end === "a" ? link.aOff : link.bOff;
  let low = -(item.su / 2 - PORT_INSET);
  let high = item.su / 2 - PORT_INSET;
  for (const l of end === "a" ? item.outs : item.ins) {
    const other = frame.links[l]!;
    if (other === link) continue;
    const off = end === "a" ? other.aOff : other.bOff;
    if (off <= own) low = Math.max(low, off + PORT_MIN);
    else high = Math.min(high, off - PORT_MIN);
  }
  return [low, high];
}

/** Slides the free ends of links along their boxes, as far as their neighbours allow, so the links run straight. */
function straightenEnds(frame: Frame): void {
  for (const link of frame.links) {
    const a = frame.items[link.a]!;
    const b = frame.items[link.b]!;
    const delta = b.u + link.bOff - (a.u + link.aOff);
    if (Math.abs(delta) < 0.01) continue;
    if (!link.aFixed && (a.kind === "node" || a.kind === "group")) {
      const [low, high] = slideRange(frame, a, link, "a");
      if (link.aOff + delta >= low && link.aOff + delta <= high) {
        link.aOff += delta;
        continue;
      }
    }
    if (!link.bFixed && (b.kind === "node" || b.kind === "group")) {
      const [low, high] = slideRange(frame, b, link, "b");
      if (link.bOff - delta >= low && link.bOff - delta <= high) link.bOff -= delta;
    }
  }
}

/** Moves a bend into line with the end `toward` it, if its neighbours in the layer leave room. */
function alignBend(frame: Frame, layer: number[], at: number, wish: number): void {
  const item = frame.items[layer[at]!]!;
  const before = frame.items[layer[at - 1] ?? -1];
  const after = frame.items[layer[at + 1] ?? -1];
  let low = Number.NEGATIVE_INFINITY;
  let high = Number.POSITIVE_INFINITY;
  if (before !== undefined) low = before.u + before.su / 2 + gapBetween(before, item);
  if (after !== undefined) high = after.u - after.su / 2 - after.lead - gapBetween(item, after);
  if (wish >= low && wish <= high) item.u = wish;
}

/**
 * Takes the last small wobbles out of long edges: each bend, and each port on the frame's border, moves into line
 * with what comes before it, then with what comes after it.
 */
function straightenBends(frame: Frame, layers: number[][]): void {
  for (let k = 1; k < layers.length; k++) {
    const layer = layers[k]!;
    for (let at = 0; at < layer.length; at++) {
      const item = frame.items[layer[at]!]!;
      if (item.kind !== "bend" && item.kind !== "port") continue;
      const link = frame.links[item.ins[0] ?? -1];
      if (link !== undefined) alignBend(frame, layer, at, frame.items[link.a]!.u + link.aOff);
    }
  }
  for (let k = layers.length - 2; k >= 0; k--) {
    const layer = layers[k]!;
    for (let at = 0; at < layer.length; at++) {
      const item = frame.items[layer[at]!]!;
      if (item.kind !== "bend" && item.kind !== "port") continue;
      const link = frame.links[item.outs[0] ?? -1];
      if (link === undefined) continue;
      const next = frame.items[link.b]!;
      // A bend follows only another bend backwards: following a box's end would undo the forward pass. A port has
      // nothing before it, so it follows whatever it leads to.
      if (item.kind === "port" || next.kind === "bend" || next.kind === "port") alignBend(frame, layer, at, next.u + link.bOff);
    }
  }
}

interface Run {
  link: Link;
  from: number;
  to: number;
  low: number;
  high: number;
  track: number;
}

function strictlyInside(value: number, run: Run): boolean {
  return value > run.low + 0.5 && value < run.high - 0.5;
}

/** Crossings between two runs in one gap when `first` turns nearer the layer they leave. */
function runCrossings(first: Run, second: Run): number {
  let total = 0;
  if (strictlyInside(second.from, first)) total += 1;
  if (strictlyInside(first.to, second)) total += 1;
  // Worse than a crossing: the first arrives level with where the second leaves, so between their two turns the
  // lines would lie on each other and read as one edge.
  if (Math.abs(first.to - second.from) < 6) total += 4;
  return total;
}

/** Orders a gap's runs so they cross little, then gives overlapping runs tracks of their own. Returns the tracks used. */
function assignTracks(plan: Plan, runs: Run[]): number {
  runs.sort((p, q) => p.low - q.low || p.high - q.high);
  let ordered: Run[] = runs;
  if (runs.length <= MAX_ORDERED_RUNS && plan.work > 0) {
    ordered = [];
    for (const run of runs) {
      let bestAt = 0;
      let bestCost = Number.POSITIVE_INFINITY;
      for (let at = 0; at <= ordered.length; at++) {
        let cost = 0;
        for (let k = 0; k < ordered.length; k++) {
          cost += k < at ? runCrossings(ordered[k]!, run) : runCrossings(run, ordered[k]!);
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestAt = at;
        }
      }
      plan.work -= ordered.length * ordered.length;
      ordered.splice(bestAt, 0, run);
    }
  }
  let used = 0;
  for (let k = 0; k < ordered.length; k++) {
    const run = ordered[k]!;
    let track = 0;
    for (let j = 0; j < k; j++) {
      const other = ordered[j]!;
      const apart = run.low > other.high + TRACK || other.low > run.high + TRACK;
      if (!apart) track = Math.max(track, other.track + 1);
    }
    run.track = track;
    used = Math.max(used, track + 1);
  }
  return used;
}

/** Sizes each gap for its tracks and labels, places the layers along the flow, and fixes where each run turns. */
function placeLayers(plan: Plan, frame: Frame, layers: number[][], pad: { v0: number; v1: number }): void {
  const { input } = plan;
  const hasEntering = frame.items.some((item) => item.kind === "port" && item.ins.length === 0);
  const hasLeaving = frame.items.some((item) => item.kind === "port" && item.outs.length === 0);
  const minGap = input.compact ? MIN_GAP_COMPACT : MIN_GAP;
  let at = hasEntering ? 0 : pad.v0;
  for (let k = 0; k < layers.length; k++) {
    let depth = 0;
    for (const index of layers[k]!) depth = Math.max(depth, frame.items[index]!.sv);
    for (const index of layers[k]!) {
      const item = frame.items[index]!;
      // Going down, groups side by side start level, their captions in one line; anything else is centred.
      const level = item.kind === "group" && input.direction === "down";
      item.v = level ? at + item.sv / 2 : at + depth / 2;
    }
    at += depth;
    if (k === layers.length - 1) break;
    const runs: Run[] = [];
    let labelRoom = 0;
    for (const index of layers[k]!) {
      for (const l of frame.items[index]!.outs) {
        const link = frame.links[l]!;
        const from = frame.items[link.a]!.u + link.aOff;
        const to = frame.items[link.b]!.u + link.bOff;
        if (link.labelled) {
          const edge = input.edges[link.edge]!;
          const along = input.direction === "right" ? edge.labelWidth + 28 : edge.labelHeight + 14;
          labelRoom = Math.max(labelRoom, along);
        }
        if (Math.abs(from - to) <= 0.5) continue;
        runs.push({ link, from, to, low: Math.min(from, to), high: Math.max(from, to), track: 0 });
      }
    }
    const tracks = assignTracks(plan, runs);
    const atBorder = (k === 0 && hasEntering) || (k === layers.length - 2 && hasLeaving);
    let lead = ZONE;
    let tail = ZONE;
    let least = minGap;
    if (atBorder) {
      // The gap just inside a group's border is its padding: no arrowhead lands there, so it can be tight.
      const entering = k === 0 && hasEntering;
      least = entering ? pad.v0 : pad.v1;
      // Going down, the caption is in the entering gap: runs turn below it.
      lead = entering && input.direction === "down" ? pad.v0 - 8 : 12;
      tail = 12;
    }
    lead = Math.max(lead, labelRoom);
    let gap = Math.max(least, labelRoom + 2 * 12);
    if (tracks > 0) gap = Math.max(gap, lead + (tracks - 1) * TRACK + tail);
    // Tracks sit after the room kept for labels, centred in what is left.
    const spare = gap - lead - tail - Math.max(0, tracks - 1) * TRACK;
    for (const run of runs) run.link.bend = at + lead + spare / 2 + run.track * TRACK;
    at += gap;
  }
  frame.sv = hasLeaving ? at : at + pad.v1;
}

/** Marks, for each labelled edge inside this frame, the middle link of its chain: where its label is given room. */
function markLabelLinks(plan: Plan, frame: Frame): void {
  for (const [edge, chain] of frame.chains) {
    if ((plan.lca[edge] ?? -1) !== frame.container) continue;
    if ((plan.input.edges[edge]?.labelWidth ?? 0) <= 0) continue;
    const middle = chain[Math.floor((chain.length - 1) / 2)];
    if (middle !== undefined) frame.links[middle]!.labelled = true;
  }
}

/** Shifts the items so the frame starts at 0 across, and sets its size across. */
function fitAcross(plan: Plan, frame: Frame, pad: { u0: number; u1: number }): void {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const item of frame.items) {
    low = Math.min(low, item.u - item.su / 2 - item.lead);
    high = Math.max(high, item.u + item.su / 2);
  }
  if (!Number.isFinite(low)) {
    low = 0;
    high = 24;
  }
  let shift = pad.u0 - low;
  let size = high - low + pad.u0 + pad.u1;
  const group = plan.input.groups[frame.container];
  if (group !== undefined) {
    // A group is at least as wide as its caption.
    const least = group.labelWidth + 2 * GROUP_PAD;
    if (plan.input.direction === "down" && size < least) {
      shift += (least - size) / 2;
      size = least;
    }
    if (plan.input.direction === "right" && frame.sv < least) {
      const grow = least - frame.sv;
      for (const item of frame.items) {
        if (item.kind !== "port") item.v += grow / 2;
        else if (item.outs.length === 0) item.v += grow;
      }
      for (const link of frame.links) link.bend += grow / 2;
      frame.sv = least;
    }
  }
  for (const item of frame.items) item.u += shift;
  frame.su = size;
  for (const item of frame.items) {
    if (item.kind !== "port") continue;
    const link = frame.links[item.ins[0] ?? item.outs[0] ?? -1];
    if (link !== undefined) frame.ports.set(link.edge, item.u);
  }
  if (group !== undefined && plan.input.direction === "down") placeCaption(frame, group.labelWidth);
}

/** Whether an edge entering the frame at one of `ports` would run through a caption from `start` to `start + width`. */
function captionStruck(ports: readonly number[], start: number, width: number): boolean {
  return ports.some((u) => u > start - CAPTION_CLEAR && u < start + width + CAPTION_CLEAR);
}

/**
 * Puts a group's caption where no edge runs through it. Going down, edges enter a group through its top, where the
 * caption is: it sits at the left if nothing enters there, else at the right, and if edges enter through both the
 * group is widened so the caption has the right-hand end of the strip to itself.
 */
function placeCaption(frame: Frame, labelWidth: number): void {
  const entering: number[] = [];
  for (const item of frame.items) {
    if (item.kind === "port" && item.ins.length === 0) entering.push(item.u);
  }
  if (labelWidth <= 0 || !captionStruck(entering, CAPTION_INSET, labelWidth)) return;
  const atRight = frame.su - CAPTION_INSET - labelWidth;
  if (!captionStruck(entering, atRight, labelWidth)) {
    frame.caption = atRight;
    return;
  }
  let last = 0;
  for (const u of entering) last = Math.max(last, u);
  frame.caption = last + CAPTION_CLEAR;
  frame.su = Math.max(frame.su, frame.caption + labelWidth + CAPTION_INSET);
}

function layoutFrame(plan: Plan, container: number, done: Map<number, Frame>): Frame {
  const count = plan.input.nodes.length;
  for (const child of plan.children.get(container) ?? []) {
    if (child >= count) done.set(child - count, layoutFrame(plan, child - count, done));
  }
  const frame = buildFrame(plan, container, done);
  const pad = paddingOf(plan, container);
  assignLayers(frame, plan.input.maxAcross);
  addBends(plan, frame);
  markLabelLinks(plan, frame);
  const layers = initialLayers(frame);
  reduceCrossings(plan, frame, layers);
  assignPorts(frame);
  assignPlaces(frame, layers);
  if (plan.input.maxAcross !== undefined) squeezeLayers(frame, layers, plan.input.maxAcross);
  straightenBends(frame, layers);
  straightenEnds(frame);
  placeLayers(plan, frame, layers, pad);
  fitAcross(plan, frame, pad);
  return frame;
}

interface Placed {
  frame: Frame;
  u: number;
  v: number;
}

/** Notes where each frame's corner falls on the whole figure. */
function placeFrames(frame: Frame, u: number, v: number, placed: Map<number, Placed>): void {
  placed.set(frame.container, { frame, u, v });
  for (const item of frame.items) {
    if (item.inner === undefined) continue;
    placeFrames(item.inner, u + item.u - item.su / 2, v + item.v - item.sv / 2, placed);
  }
}

function boxOf(input: LayeredInput, u: number, v: number, su: number, sv: number): Box {
  if (input.direction === "right") return { x: v, y: u, w: sv, h: su };
  return { x: u, y: v, w: su, h: sv };
}

function hopsIn(plan: Plan, placed: Placed, edge: number): Hop[] {
  const hops: Hop[] = [];
  const right = plan.input.direction === "right";
  for (const l of placed.frame.chains.get(edge) ?? []) {
    const link = placed.frame.links[l]!;
    const a = placed.frame.items[link.a]!;
    const b = placed.frame.items[link.b]!;
    const fromU = placed.u + a.u + link.aOff;
    const fromV = placed.v + a.v + a.sv / 2;
    const toU = placed.u + b.u + link.bOff;
    const toV = placed.v + b.v - b.sv / 2;
    const bend = Number.isNaN(link.bend) ? undefined : placed.v + link.bend;
    if (right) hops.push({ fromX: fromV, fromY: fromU, toX: toV, toY: toU, bend, labelled: link.labelled });
    else hops.push({ fromX: fromU, fromY: fromV, toX: toU, toY: toV, bend, labelled: link.labelled });
  }
  return hops;
}

/** An edge's stretches end to end: out through its source's groups, across the common one, in through its target's. */
function routeEdge(plan: Plan, edge: number, placed: Map<number, Placed>): Hop[] {
  if (!plan.usable[edge]) return [];
  const common = plan.lca[edge] ?? -1;
  const hops: Hop[] = [];
  for (const container of containersOf(plan.input, plan.flowFrom[edge]!)) {
    if (container === common) break;
    hops.push(...hopsIn(plan, placed.get(container)!, edge));
  }
  hops.push(...hopsIn(plan, placed.get(common)!, edge));
  const entering: Hop[][] = [];
  for (const container of containersOf(plan.input, plan.flowTo[edge]!)) {
    if (container === common) break;
    entering.push(hopsIn(plan, placed.get(container)!, edge));
  }
  for (let k = entering.length - 1; k >= 0; k--) hops.push(...entering[k]!);
  if (!plan.reversed[edge]) return hops;
  const back: Hop[] = [];
  for (let k = hops.length - 1; k >= 0; k--) {
    const hop = hops[k]!;
    back.push({ ...hop, fromX: hop.toX, fromY: hop.toY, toX: hop.fromX, toY: hop.fromY });
  }
  return back;
}

export function layoutLayered(input: LayeredInput): LayeredOutput {
  const count = input.nodes.length;
  const plan: Plan = {
    input,
    flowFrom: input.edges.map((edge) => edge.from),
    flowTo: input.edges.map((edge) => edge.to),
    reversed: input.edges.map(() => false),
    usable: input.edges.map(() => false),
    lca: input.edges.map(() => -1),
    passing: new Map(),
    children: new Map(),
    work: WORK,
    bends: 0,
  };
  for (let k = 0; k < count + input.groups.length; k++) {
    const parent = parentOf(input, k);
    const list = plan.children.get(parent);
    if (list === undefined) plan.children.set(parent, [k]);
    else list.push(k);
  }
  findCommonContainers(plan);
  breakCycles(plan);
  findPassings(plan);
  const root = layoutFrame(plan, -1, new Map());
  const placed = new Map<number, Placed>();
  placeFrames(root, 0, 0, placed);

  const nodes: Box[] = input.nodes.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const groups: Box[] = input.groups.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const captions: number[] = input.groups.map(() => CAPTION_INSET);
  for (const at of placed.values()) {
    for (const item of at.frame.items) {
      const box = boxOf(input, at.u + item.u - item.su / 2, at.v + item.v - item.sv / 2, item.su, item.sv);
      if (item.kind === "node") nodes[item.entity] = box;
      if (item.kind === "group") groups[item.entity - count] = box;
    }
    if (at.frame.container >= 0) captions[at.frame.container] = at.frame.caption;
  }
  const size = boxOf(input, 0, 0, root.su, root.sv);
  return {
    width: size.w,
    height: size.h,
    nodes,
    groups,
    captions,
    edges: input.edges.map((_, e) => routeEdge(plan, e, placed)),
  };
}
