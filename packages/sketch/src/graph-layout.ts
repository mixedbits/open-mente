import { type Box, boxOf, centre, moveBy, pillSize, union } from "./geometry.ts";
import type { Item, Placement, Pt, Scene } from "./types.ts";

/**
 * `layout graph` and `layout tree`: boxes joined by links put in layers, and the links routed between them.
 *
 * A graph is laid out in stages (Sugiyama). Links that close a cycle are turned round; each shape gets a layer (the
 * longest path to it, a shape nothing points to just before the first it points to); a link longer than one layer
 * gets a bend in each layer it passes. The shapes in each layer are ordered to cross fewer links: a few sweeps that
 * sort each layer by its neighbours' medians, each followed by swapping neighbours that cross less swapped. Then each
 * gets a place as near its neighbours as the gaps allow. A tree is laid out tidily instead (Reingold–Tilford).
 *
 * Links are routed square, in channels: each side of a shape gives its links their own ports, spread evenly and in the
 * order of where they go, so they don't cross at the shape; across each gap between layers, runs that would overlap
 * get tracks of their own, ordered so runs cross as little as they can. A link goes out of its shape, along to its
 * track, across, and on into the next layer, never turning back. It crosses no box, since the gaps hold none, with two
 * exceptions, routed like a loose link instead (straight from shape to shape) and free to cross one: a link left without
 * bends once `MAX_BENDS` are spent, and a tree's link that isn't one of its branches.
 * Labels are placed afterwards, beside their links (`labels.ts`); the gaps are made deep enough for them.
 *
 * Everything is worked out across (`u`) and along (`v`) the layers, then turned to the page: `down` puts layers one
 * under another, `right` side by side.
 */

type Graph = Extract<Placement, { kind: "graph" }>;
type Names = ReadonlyMap<string, Item>;
type Link = Item & { shape: { kind: "link" } };

/** A link's points as laid out, and where its ends were then: if a later line moves them, it is routed afresh. */
export interface Routed {
  pts: Pt[];
  ends: [Pt, Pt];
}

/** Bends of links across layers, in all: a cap on the work, far above any drawing that can be read. */
const MAX_BENDS = 2000;
/**
 * Sweeps of the crossing reduction, and passes of swapping neighbours after each: caps on the work. It also stops
 * once two sweeps in a row find no fewer crossings.
 */
const SWEEPS = 6;
const SWAP_PASSES = 4;
const SWEEPS_WITHOUT_GAIN = 2;
/** Rounds of moving each layer's shapes toward their neighbours. */
const ROUNDS = 4;
/** How far short of a shape a link ends. */
const MARGIN = 2;
/** Space between tracks across a gap, and between runs on one track. */
const TRACK = 8;
/** The widest spacing of a side's ports, and the share of a side they may spread over (less on a round shape). */
const PORT_STEP = 24;
const PORT_SPAN = 0.7;
const ROUND_PORT_SPAN = 0.5;
/** The least distance between two ports on a side. */
const PORT_MIN = 8;
/** How far along its side a link alone there may move to run straight: most of a box's side, none of a round one's. */
const STRAIGHT_REACH = 0.4;
/** Room round a label along a gap, and for an arrowhead and its gap. */
const LABEL_PAD = 4;
const HEAD_ROOM = 14;
/**
 * The least depth of a gap with tracks in it, besides the tracks: a stub out of the shape above and one into the
 * shape below, each long enough for an arrowhead after the turn.
 */
const STUBS = 40;

interface Node {
  /** The shape, or undefined for a bend of a long link. */
  item?: Item;
  /** Its size across the layers and along them. */
  w: number;
  d: number;
  layer: number;
  /** Its centre across the layers. */
  u: number;
  up: number[];
  down: number[];
}

interface Edge {
  link: Link;
  /** The node of the link's `from` end. */
  start: number;
  /** The nodes it passes, from the upper layer to the lower; empty when it isn't laid out. */
  chain: number[];
}

function isLink(item: Item): item is Link {
  return item.shape.kind === "link" && !item.hidden;
}

/** The item a link end names, or the shape it is part of (`api` for `api.box`). */
function shapeOf(name: string, byName: Names): Item | undefined {
  return byName.get(name.split(".")[0]!);
}

/** Every shape with no place that a link joins to another such shape, in the order they were written. */
function looseLinked(scene: Scene, byName: Names): string[] {
  const loose = (name: string): Item | undefined => {
    const it = shapeOf(name, byName);
    return it && !it.placed && !it.hidden ? it : undefined;
  };
  const found = new Set<Item>();
  for (const link of scene.items.filter(isLink)) {
    const a = loose(link.shape.from);
    const b = loose(link.shape.to);
    if (!a || !b || a === b) continue;
    found.add(a);
    found.add(b);
  }
  return scene.items.filter((it) => found.has(it)).map((it) => it.name);
}

function markPlaced(names: string[], byName: Names): void {
  for (const name of names) {
    const it = byName.get(name);
    if (it) it.placed = true;
  }
}

/**
 * Decides what each `layout` line lays out, before anything else is placed. Linked shapes with no place that no
 * line lays out are laid out as a graph anyway, first.
 */
export function prepareGraphs(scene: Scene, byName: Names): void {
  for (const p of scene.placements) {
    if (p.kind !== "graph") continue;
    if (!p.names.length) p.names = looseLinked(scene, byName);
    markPlaced(p.names, byName);
  }
  const rest = looseLinked(scene, byName);
  if (!rest.length) return;
  scene.placements.unshift({ kind: "graph", tree: false, dir: "right", names: rest, gap: 20 });
  markPlaced(rest, byName);
}

/** The nodes for the named shapes, and the links between two of them. */
function build(p: Graph, scene: Scene, byName: Names): { nodes: Node[]; edges: Edge[]; boxes: Box[] } {
  const nodes: Node[] = [];
  const boxes: Box[] = [];
  const index = new Map<Item, number>();
  for (const name of p.names) {
    const item = byName.get(name);
    const box = item && boxOf(item, byName);
    if (!item || !box || index.has(item)) continue;
    index.set(item, nodes.length);
    boxes.push(box);
    const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
    const across = p.dir === "down" ? w : h;
    const along = p.dir === "down" ? h : w;
    nodes.push({ item, w: across, d: along, layer: 0, u: 0, up: [], down: [] });
  }
  const nodeOf = (name: string): number | undefined => {
    const exact = byName.get(name);
    if (exact && index.has(exact)) return index.get(exact);
    const whole = shapeOf(name, byName);
    return whole && index.get(whole);
  };
  const edges: Edge[] = [];
  for (const link of scene.items.filter(isLink)) {
    const a = nodeOf(link.shape.from);
    const b = nodeOf(link.shape.to);
    if (a === undefined || b === undefined || a === b) continue;
    // `a <- b` points from b to a.
    const chain = link.shape.heads === "start" ? [b, a] : [a, b];
    edges.push({ link, start: a, chain });
  }
  return { nodes, edges, boxes };
}

function outgoing(nodes: Node[], edges: Edge[]): number[][] {
  const outs: number[][] = nodes.map(() => []);
  edges.forEach((e, k) => outs[e.chain[0]!]!.push(k));
  return outs;
}

/** Turns round the edges that close a cycle (found walking depth first), so the rest point one way. */
function breakCycles(nodes: Node[], edges: Edge[]): void {
  const outs = outgoing(nodes, edges);
  const state = nodes.map(() => 0);
  const visit = (n: number): void => {
    state[n] = 1;
    for (const k of outs[n]!) {
      const edge = edges[k]!;
      const to = edge.chain[1]!;
      if (state[to] === 1) edge.chain.reverse();
      else if (state[to] === 0) visit(to);
    }
    state[n] = 2;
  };
  nodes.forEach((_, n) => {
    if (state[n] === 0) visit(n);
  });
}

/**
 * Each node's layer: one past the furthest layer pointing at it. Then a node nothing points to moves down to just
 * before the first node it points to, so its links are no longer than they must be.
 */
function assignLayers(nodes: Node[], edges: Edge[]): void {
  const outs = outgoing(nodes, edges);
  const waiting = nodes.map(() => 0);
  for (const e of edges) waiting[e.chain[1]!]!++;
  const queue = nodes.map((_, n) => n).filter((n) => waiting[n] === 0);
  for (let at = 0; at < queue.length; at++) {
    const n = queue[at]!;
    for (const k of outs[n]!) {
      const to = edges[k]!.chain[1]!;
      nodes[to]!.layer = Math.max(nodes[to]!.layer, nodes[n]!.layer + 1);
      if (--waiting[to]! === 0) queue.push(to);
    }
  }
  const pointedAt = new Set(edges.map((e) => e.chain[1]!));
  nodes.forEach((node, n) => {
    if (pointedAt.has(n) || !outs[n]!.length) return;
    node.layer = Math.min(...outs[n]!.map((k) => nodes[edges[k]!.chain[1]!]!.layer)) - 1;
  });
}

/** Puts a bend in each layer a long edge passes; an edge past the cap is left out, to be drawn straight. */
function addBends(nodes: Node[], edges: Edge[]): void {
  let bends = 0;
  for (const edge of edges) {
    const [a, b] = edge.chain as [number, number];
    const span = nodes[b]!.layer - nodes[a]!.layer;
    if (bends + span - 1 > MAX_BENDS) {
      edge.chain = [];
      continue;
    }
    bends += span - 1;
    const chain = [a];
    for (let layer = nodes[a]!.layer + 1; layer < nodes[b]!.layer; layer++) {
      chain.push(nodes.length);
      nodes.push({ w: 0, d: 0, layer, u: 0, up: [], down: [] });
    }
    chain.push(b);
    edge.chain = chain;
  }
}

function connect(nodes: Node[], edges: Edge[]): void {
  for (const { chain } of edges) {
    for (let k = 1; k < chain.length; k++) {
      nodes[chain[k - 1]!]!.down.push(chain[k]!);
      nodes[chain[k]!]!.up.push(chain[k - 1]!);
    }
  }
}

function layersOf(nodes: Node[]): number[][] {
  const layers: number[][] = [];
  nodes.forEach((node, n) => (layers[node.layer] ??= []).push(n));
  return Array.from(layers, (layer) => layer ?? []);
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** The middle value; for an even count, the mean of the two middle ones. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Orders a layer by the median place of each node's neighbours on one side; a node with none keeps its place. */
function sortByMedian(layer: number[], nodes: Node[], side: "up" | "down", place: number[]): void {
  const key = new Map<number, number>();
  for (const n of layer) {
    const near = nodes[n]![side];
    key.set(n, near.length ? median(near.map((m) => place[m]!)) : place[n]!);
  }
  layer.sort((a, b) => key.get(a)! - key.get(b)! || place[a]! - place[b]!);
  layer.forEach((n, i) => (place[n] = i));
}

function placesOf(layers: number[][], count: number): number[] {
  const place: number[] = new Array(count).fill(0);
  for (const layer of layers) layer.forEach((n, i) => (place[n] = i));
  return place;
}

/** How many pairs of edge segments cross between each layer and the next. */
function crossings(layers: number[][], nodes: Node[]): number {
  const place = placesOf(layers, nodes.length);
  let count = 0;
  for (const layer of layers) {
    const segments: [number, number][] = [];
    for (const n of layer) for (const m of nodes[n]!.down) segments.push([place[n]!, place[m]!]);
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const [a, b] = [segments[i]!, segments[j]!];
        if ((a[0] - b[0]) * (a[1] - b[1]) < 0) count++;
      }
    }
  }
  return count;
}

/** How many of two neighbours' links to one side cross, with `a` before `b`. */
function pairCrossings(a: number, b: number, nodes: Node[], side: "up" | "down", place: number[]): number {
  let count = 0;
  for (const p of nodes[a]![side]) for (const q of nodes[b]![side]) if (place[p]! > place[q]!) count++;
  return count;
}

/** Swaps each pair of neighbours in a layer whose links cross less swapped; true if any were. */
function swapNeighbours(layer: number[], nodes: Node[], place: number[]): boolean {
  let swapped = false;
  for (let i = 0; i + 1 < layer.length; i++) {
    const a = layer[i]!;
    const b = layer[i + 1]!;
    const now = pairCrossings(a, b, nodes, "up", place) + pairCrossings(a, b, nodes, "down", place);
    const after = pairCrossings(b, a, nodes, "up", place) + pairCrossings(b, a, nodes, "down", place);
    if (after >= now) continue;
    layer[i] = b;
    layer[i + 1] = a;
    place[a] = i + 1;
    place[b] = i;
    swapped = true;
  }
  return swapped;
}

/**
 * Orders each layer to cross fewer links: sweeps down and up in turn, sorting by medians, each sweep followed by a few
 * passes of swapping neighbours. Keeps the order with the fewest crossings.
 */
function reduceCrossings(layers: number[][], nodes: Node[]): number[][] {
  let best = layers.map((layer) => [...layer]);
  let fewest = crossings(best, nodes);
  const current = layers.map((layer) => [...layer]);
  const place = placesOf(current, nodes.length);
  let sinceGain = 0;
  for (let sweep = 0; sweep < SWEEPS && fewest > 0 && sinceGain < SWEEPS_WITHOUT_GAIN; sweep++) {
    if (sweep % 2 === 0) for (let k = 1; k < current.length; k++) sortByMedian(current[k]!, nodes, "up", place);
    else for (let k = current.length - 2; k >= 0; k--) sortByMedian(current[k]!, nodes, "down", place);
    for (let pass = 0; pass < SWAP_PASSES; pass++) {
      let swapped = false;
      for (const layer of current) if (swapNeighbours(layer, nodes, place)) swapped = true;
      if (!swapped) break;
    }
    const count = crossings(current, nodes);
    sinceGain++;
    if (count < fewest) {
      fewest = count;
      best = current.map((layer) => [...layer]);
      sinceGain = 0;
    }
  }
  return best;
}

/** The least distance between two neighbours' centres in a layer. */
function separation(a: Node, b: Node, gap: number): number {
  const bothShapes = a.item && b.item;
  // A bend keeps clear of its neighbours however small the gap, so its link never grazes a box.
  return (a.w + b.w) / 2 + (bothShapes ? gap : Math.max(gap / 2, TRACK));
}

/**
 * The places nearest the wished ones that keep each node its separation from the one before: least squares under
 * those limits, by pooling neighbours that would be too close (pool adjacent violators).
 */
function nearestPlaces(wished: number[], seps: number[], weights: number[]): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const sep of seps) {
    offset += sep;
    offsets.push(offset);
  }
  const pools: { weight: number; sum: number; count: number }[] = [];
  wished.forEach((w, i) => {
    pools.push({ weight: weights[i]!, sum: weights[i]! * (w - offsets[i]!), count: 1 });
    while (pools.length > 1) {
      const last = pools[pools.length - 1]!;
      const before = pools[pools.length - 2]!;
      if (before.sum / before.weight <= last.sum / last.weight) break;
      pools.pop();
      before.weight += last.weight;
      before.sum += last.sum;
      before.count += last.count;
    }
  });
  const places: number[] = [];
  for (const pool of pools) {
    const mean = pool.sum / pool.weight;
    for (let k = 0; k < pool.count; k++) places.push(mean + offsets[places.length]!);
  }
  return places;
}

function alignLayer(layer: number[], nodes: Node[], side: "up" | "down", gap: number): void {
  const wished = layer.map((n) => {
    const near = nodes[n]![side];
    return near.length ? mean(near.map((m) => nodes[m]!.u)) : nodes[n]!.u;
  });
  // A bend weighs more, so long links run straight.
  const weights = layer.map((n) => (nodes[n]!.item ? 1 : 2));
  const seps = layer.map((n, i) => (i ? separation(nodes[layer[i - 1]!]!, nodes[n]!, gap) : 0));
  const places = nearestPlaces(wished, seps, weights);
  layer.forEach((n, i) => (nodes[n]!.u = places[i]!));
}

/** Each node's place across its layer: packed, then moved toward its neighbours, a few times down and up. */
function assignPlaces(layers: number[][], nodes: Node[], gap: number): void {
  for (const layer of layers) {
    let u = 0;
    layer.forEach((n, i) => {
      if (i) u += separation(nodes[layer[i - 1]!]!, nodes[n]!, gap);
      nodes[n]!.u = u;
    });
  }
  for (let round = 0; round < ROUNDS; round++) {
    for (let k = 1; k < layers.length; k++) alignLayer(layers[k]!, nodes, "up", gap);
    for (let k = layers.length - 2; k >= 0; k--) alignLayer(layers[k]!, nodes, "down", gap);
  }
}

/** A graph's layers and places. */
function layoutGraph(nodes: Node[], edges: Edge[], gap: number): number[][] {
  breakCycles(nodes, edges);
  assignLayers(nodes, edges);
  addBends(nodes, edges);
  connect(nodes, edges);
  const layers = reduceCrossings(layersOf(nodes), nodes);
  assignPlaces(layers, nodes, gap);
  return layers;
}

/** A subtree's outline: its left and right edge at each depth, from its root's centre. */
interface Outline {
  left: number[];
  right: number[];
}

/** Sets subtrees side by side, each as close to those before as their outlines allow; returns their offsets. */
function packSubtrees(outlines: Outline[], gap: number): { offsets: number[]; outline: Outline } {
  const first = outlines[0]!;
  const outline: Outline = { left: [...first.left], right: [...first.right] };
  const offsets = [0];
  for (const next of outlines.slice(1)) {
    let offset = -Infinity;
    const shared = Math.min(outline.right.length, next.left.length);
    for (let d = 0; d < shared; d++) offset = Math.max(offset, outline.right[d]! - next.left[d]! + gap);
    offsets.push(offset);
    next.left.forEach((left, d) => {
      const right = next.right[d]!;
      if (d < outline.left.length) {
        outline.left[d] = Math.min(outline.left[d]!, offset + left);
        outline.right[d] = Math.max(outline.right[d]!, offset + right);
      } else {
        outline.left.push(offset + left);
        outline.right.push(offset + right);
      }
    });
  }
  return { offsets, outline };
}

/**
 * A tree's layers and places. Each shape's parent is the first to reach it going breadth first from the shapes
 * nothing points to; links that aren't part of that tree are drawn straight.
 */
function layoutTree(nodes: Node[], edges: Edge[], gap: number): number[][] {
  const outs = outgoing(nodes, edges);
  const pointed = edges.map((e) => e.chain);
  for (const e of edges) e.chain = [];
  const children: number[][] = nodes.map(() => []);
  const reached = nodes.map(() => false);
  const roots: number[] = [];
  const pointedAt = new Set(pointed.map((chain) => chain[1]!));
  const unpointed = [...nodes.keys()].filter((n) => !pointedAt.has(n));
  // Shapes nothing points to start trees; then any shape still unreached (in a cycle) starts one.
  for (const start of [...unpointed, ...nodes.keys()]) {
    if (reached[start]) continue;
    reached[start] = true;
    roots.push(start);
    const queue = [start];
    for (let at = 0; at < queue.length; at++) {
      const n = queue[at]!;
      for (const k of outs[n]!) {
        const to = pointed[k]![1]!;
        if (reached[to]) continue;
        reached[to] = true;
        nodes[to]!.layer = nodes[n]!.layer + 1;
        children[n]!.push(to);
        edges[k]!.chain = [n, to];
        queue.push(to);
      }
    }
  }
  const offsetFromParent = nodes.map(() => 0);
  const outlineOf = (n: number): Outline => {
    const half = nodes[n]!.w / 2;
    const kids = children[n]!;
    if (!kids.length) return { left: [-half], right: [half] };
    const { offsets, outline } = packSubtrees(kids.map(outlineOf), gap);
    const shift = (offsets[0]! + offsets[offsets.length - 1]!) / 2;
    kids.forEach((kid, i) => (offsetFromParent[kid] = offsets[i]! - shift));
    return { left: [-half, ...outline.left.map((v) => v - shift)], right: [half, ...outline.right.map((v) => v - shift)] };
  };
  const { offsets } = packSubtrees(roots.map(outlineOf), gap);
  const placeFrom = (n: number, u: number): void => {
    nodes[n]!.u = u;
    for (const kid of children[n]!) placeFrom(kid, u + offsetFromParent[kid]!);
  };
  roots.forEach((root, i) => placeFrom(root, offsets[i]!));
  return layersOf(nodes);
}

// ── Ports ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where each edge leaves its first node and enters its last, across the layers. */
interface Ports {
  out: number[];
  into: number[];
}

function isRound(node: Node): boolean {
  const kind = node.item?.shape.kind;
  return kind === "circle" || kind === "ellipse";
}

/** Whether a node is met at its middle only: a bend, a dot, or a round shape (off its middle, a link meets its curve at a slant). */
function metAtMiddle(node: Node): boolean {
  return !node.item || node.item.shape.kind === "dot" || isRound(node);
}

/** How much of a node's side its ports may spread over: none on a bend or a dot. */
function portSpan(node: Node): number {
  if (!node.item || node.item.shape.kind === "dot") return 0;
  return node.w * (isRound(node) ? ROUND_PORT_SPAN : PORT_SPAN);
}

/** Spreads the edges on one side of a node evenly along it, in the order of where each goes, so none cross at the node. */
function spreadSide(node: Node, list: number[], ends: number[], toward: (k: number) => number): void {
  list.sort((a, b) => toward(a) - toward(b) || a - b);
  const step = list.length > 1 ? Math.min(PORT_STEP, portSpan(node) / (list.length - 1)) : 0;
  list.forEach((k, i) => (ends[k] = node.u + (i - (list.length - 1) / 2) * step));
}

/**
 * Where along its side an end may move, keeping clear of the side's other ends and its order among them: most of a
 * box's side; a round shape, a dot or a bend stays where it is.
 */
function freeRange(node: Node, at: number, side: number[], ends: number[], self: number): [number, number] {
  if (metAtMiddle(node)) return [at, at];
  const reach = node.w * STRAIGHT_REACH;
  const [below, above] = neighbours(at, side, ends, self);
  return [Math.max(node.u - reach, below + PORT_MIN), Math.min(node.u + reach, above - PORT_MIN)];
}

/** The nearest ends below and above `at` among a side's edges other than `self` (±Infinity when there is none). */
function neighbours(at: number, side: number[], ends: number[], self: number): [number, number] {
  let below = -Infinity;
  let above = Infinity;
  for (const j of side) {
    if (j === self) continue;
    const u = ends[j]!;
    if (u < at) below = Math.max(below, u);
    if (u > at) above = Math.min(above, u);
  }
  return [below, above];
}

/** The place in both ranges nearest `wish`, if they meet. */
function meetIn(a: [number, number], b: [number, number], wish: number): number | undefined {
  const lo = Math.max(a[0], b[0]);
  const hi = Math.min(a[1], b[1]);
  if (lo > hi + 1e-9) return undefined;
  return Math.min(hi, Math.max(lo, wish));
}

/**
 * A link that would jog across a gap runs straight instead where its ends can move along their sides to meet: each
 * keeps clear of its side's other ends and its order among them. One that can't keeps its place, so its side stays
 * evenly spread.
 */
function straighten(nodes: Node[], edges: Edge[], ports: Ports, leaving: number[][], entering: number[][]): void {
  edges.forEach(({ chain }, k) => {
    if (chain.length < 2) return;
    const first = chain[0]!;
    const last = chain[chain.length - 1]!;
    const short = chain.length === 2;
    // The first gap: from the first node to the next, where a bend's place is fixed.
    const nextAt = short ? ports.into[k]! : nodes[chain[1]!]!.u;
    const a = freeRange(nodes[first]!, ports.out[k]!, leaving[first]!, ports.out, k);
    const b = short ? freeRange(nodes[last]!, nextAt, entering[last]!, ports.into, k) : ([nextAt, nextAt] as [number, number]);
    const shared = meetIn(a, b, (ports.out[k]! + nextAt) / 2);
    if (shared !== undefined) {
      ports.out[k] = shared;
      if (short) ports.into[k] = shared;
    }
    if (short) return;
    // The last gap: from the bend before the last node into it.
    const beforeAt = nodes[chain[chain.length - 2]!]!.u;
    const c = freeRange(nodes[last]!, ports.into[k]!, entering[last]!, ports.into, k);
    const into = meetIn([beforeAt, beforeAt], c, beforeAt);
    if (into !== undefined) ports.into[k] = into;
  });
}

/** Where each edge leaves and enters its shapes: spread on each side and straightened (in a tree, from each middle). */
function portsOf(nodes: Node[], edges: Edge[], spread: boolean): Ports {
  const out = edges.map((e) => nodes[e.chain[0] ?? 0]!.u);
  const into = edges.map((e) => nodes[e.chain[e.chain.length - 1] ?? 0]!.u);
  if (!spread) return { out, into };
  const leaving: number[][] = nodes.map(() => []);
  const entering: number[][] = nodes.map(() => []);
  edges.forEach(({ chain }, k) => {
    if (chain.length < 2) return;
    leaving[chain[0]!]!.push(k);
    entering[chain[chain.length - 1]!]!.push(k);
  });
  const next = (k: number) => nodes[edges[k]!.chain[1]!]!.u;
  const before = (k: number) => nodes[edges[k]!.chain[edges[k]!.chain.length - 2]!]!.u;
  nodes.forEach((node, n) => {
    spreadSide(node, leaving[n]!, out, next);
    spreadSide(node, entering[n]!, into, before);
  });
  const ports = { out, into };
  straighten(nodes, edges, ports, leaving, entering);
  return ports;
}

// ── Channels ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** One stretch of an edge, across the gap after `layer`: down from `from` to its track, across, and on at `to`. */
interface Stretch {
  layer: number;
  from: number;
  to: number;
  /** Which of the gap's tracks its run across is on, counted from the upper layer; −1 when it goes straight on. */
  track: number;
}

/** An edge's stretches, one for each gap it crosses. */
function stretchesOf(edge: Edge, nodes: Node[], outU: number, intoU: number): Stretch[] {
  const { chain } = edge;
  const list: Stretch[] = [];
  let from = outU;
  for (let k = 1; k < chain.length; k++) {
    const to = k === chain.length - 1 ? intoU : nodes[chain[k]!]!.u;
    list.push({ layer: nodes[chain[k - 1]!]!.layer, from, to, track: -1 });
    from = to;
  }
  return list;
}

function byGap(stretches: Stretch[]): Map<number, Stretch[]> {
  const gaps = new Map<number, Stretch[]>();
  for (const s of stretches) {
    const inGap = gaps.get(s.layer);
    if (inGap) inGap.push(s);
    else gaps.set(s.layer, [s]);
  }
  return gaps;
}

/**
 * A run's end on a shape in line with a run leaving the layer above: the two would be drawn one over the other. The
 * end moves along its side to the nearest place clear of every run leaving, between the side's neighbouring ports so
 * their order stays; it stays put when there is no such place.
 */
function clearOfLeaving(gap: Stretch[], arriving: Stretch, range: [number, number], side: number[], ends: number[], self: number): number {
  const clear = (u: number): boolean => gap.every((other) => other === arriving || Math.abs(other.from - u) >= TRACK);
  if (clear(arriving.to)) return arriving.to;
  const [below, above] = neighbours(arriving.to, side, ends, self);
  const lo = Math.max(range[0], below + TRACK);
  const hi = Math.min(range[1], above - TRACK);
  let best: number | undefined;
  for (let u = Math.ceil(lo); u <= hi; u += 1) {
    const nearer = best === undefined || Math.abs(u - arriving.to) < Math.abs(best - arriving.to);
    if (nearer && clear(u)) best = u;
  }
  return best ?? arriving.to;
}

/** Moves each link's end on its last shape clear of the runs leaving the layer above, its stretch with it. */
function separateEnds(nodes: Node[], edges: Edge[], ports: Ports, stretches: Stretch[][]): void {
  const gaps = byGap(stretches.flat());
  const entering: number[][] = nodes.map(() => []);
  edges.forEach(({ chain }, k) => {
    if (chain.length >= 2) entering[chain[chain.length - 1]!]!.push(k);
  });
  edges.forEach(({ chain }, k) => {
    if (chain.length < 2) return;
    const last = chain[chain.length - 1]!;
    const node = nodes[last]!;
    if (metAtMiddle(node)) return;
    const arriving = stretches[k]![stretches[k]!.length - 1]!;
    const reach = node.w * STRAIGHT_REACH;
    const range: [number, number] = [node.u - reach, node.u + reach];
    const u = clearOfLeaving(gaps.get(arriving.layer)!, arriving, range, entering[last]!, ports.into, k);
    ports.into[k] = u;
    arriving.to = u;
  });
}

/** How many crossings two runs across a gap make with `a` on a track above `b`; a run drawn over another counts double. */
function crossingsAbove(a: Stretch, b: Stretch): number {
  const aLo = Math.min(a.from, a.to);
  const aHi = Math.max(a.from, a.to);
  const bLo = Math.min(b.from, b.to);
  const bHi = Math.max(b.from, b.to);
  let count = 0;
  // `b` comes down past `a`'s track to its own; `a` goes on down past `b`'s.
  if (b.from > aLo && b.from < aHi) count++;
  if (a.to > bLo && a.to < bHi) count++;
  // `a` going on down where `b` comes down: one drawn over the other.
  if (Math.abs(a.to - b.from) < TRACK / 2) count += 2;
  return count;
}

/** Whether two runs need tracks of their own: their spans meet, unless they share an end (drawn as one there). */
function needApart(a: Stretch, b: Stretch): boolean {
  if (Math.abs(a.from - b.from) < 1e-6 || Math.abs(a.to - b.to) < 1e-6) return false;
  const aLo = Math.min(a.from, a.to);
  const aHi = Math.max(a.from, a.to);
  const bLo = Math.min(b.from, b.to);
  const bHi = Math.max(b.from, b.to);
  return aLo < bHi + TRACK && bLo < aHi + TRACK;
}

/**
 * The runs across one gap, ordered from the top track down: each pair that needs tracks apart votes for the order
 * that crosses less, and runs are ranked by their votes (Copeland), ties left to right.
 */
function rankRuns(runs: Stretch[]): Stretch[] {
  const score = runs.map(() => 0);
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i]!;
      const b = runs[j]!;
      if (!needApart(a, b)) continue;
      const aFirst = crossingsAbove(a, b);
      const bFirst = crossingsAbove(b, a);
      if (aFirst < bFirst) score[i]!++;
      if (bFirst < aFirst) score[j]!++;
    }
  }
  const left = (s: Stretch) => Math.min(s.from, s.to);
  const order = runs.map((_, i) => i);
  order.sort((i, j) => score[j]! - score[i]! || left(runs[i]!) - left(runs[j]!) || i - j);
  return order.map((i) => runs[i]!);
}

/** Gives each run across a gap a track below every run ranked before it that it must be apart from; returns the count. */
function assignGapTracks(runs: Stretch[]): number {
  const placed: Stretch[] = [];
  let count = 0;
  for (const run of rankRuns(runs)) {
    let track = 0;
    for (const other of placed) if (needApart(run, other)) track = Math.max(track, other.track + 1);
    run.track = track;
    count = Math.max(count, track + 1);
    placed.push(run);
  }
  return count;
}

/** Gives the runs of every gap their tracks; a stretch that goes straight on needs none. Returns each gap's count. */
function assignTracks(all: Stretch[], layerCount: number): number[] {
  const counts = new Array<number>(layerCount).fill(0);
  const runs = all.filter((s) => Math.abs(s.from - s.to) >= 0.5);
  for (const [layer, inGap] of byGap(runs)) counts[layer] = assignGapTracks(inGap);
  return counts;
}

// ── Routes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Band {
  v0: number;
  v1: number;
}

function tracksDepth(count: number): number {
  return Math.max(0, count - 1) * TRACK;
}

/** The room a label takes along the layers. */
function labelAlong(link: Link, dir: Graph["dir"]): number {
  if (!link.label) return 0;
  const [w, h] = pillSize(link);
  return dir === "down" ? h : w;
}

/** The most labels of links between the same two shapes a gap is made deep enough to stack one past another. */
const MAX_STACK = 8;

/**
 * How deep each gap is: enough for its tracks and a stub out of each shape; with a label, enough for it beside its
 * link clear of an arrowhead: by the middle of a link straight across, or beside a stub past the tracks. Labelled
 * links between the same two shapes run close together, too close for their labels side by side: the gap is deep
 * enough for those labels one past another (up to `MAX_STACK`).
 */
function gapDepths(layerCount: number, tracks: number[], edges: Edge[], stretches: Stretch[][], p: Graph): number[] {
  const gaps = Array.from({ length: layerCount }, (_, k) => Math.max(p.gap + 20, tracksDepth(tracks[k]!) + STUBS));
  const sharing = new Map<string, number>();
  const keyOf = (edge: Edge) => `${edge.chain[0]} ${edge.chain[1]}`;
  edges.forEach((edge) => {
    if (edge.chain.length >= 2 && edge.link.label) sharing.set(keyOf(edge), (sharing.get(keyOf(edge)) ?? 0) + 1);
  });
  edges.forEach((edge, k) => {
    const first = stretches[k]![0];
    const along = labelAlong(edge.link, p.dir);
    if (!first || !along) return;
    const stack = Math.min(sharing.get(keyOf(edge)) ?? 1, MAX_STACK);
    const beside = along + 2 * LABEL_PAD;
    const straight = stack * beside + 2 * HEAD_ROOM;
    const turning = tracksDepth(tracks[first.layer]!) + (stack + 1) * beside + HEAD_ROOM;
    gaps[first.layer] = Math.max(gaps[first.layer]!, first.track < 0 ? straight : turning);
  });
  return gaps;
}

/** Where each layer lies along the layout. */
function bandsOf(layers: number[][], nodes: Node[], gaps: number[]): Band[] {
  let v = 0;
  return layers.map((layer, k) => {
    const depth = Math.max(0, ...layer.map((n) => nodes[n]!.d));
    const band = { v0: v, v1: v + depth };
    v += depth + gaps[k]!;
    return band;
  });
}

/** Where a node's outline is crossed at `u`, on its far side (+1) or near side (−1). */
function border(node: Node, band: Band, u: number, side: 1 | -1): number {
  const mid = (band.v0 + band.v1) / 2;
  const half = node.d / 2;
  const curved = isRound(node) || node.item?.shape.kind === "dot";
  if (!curved) return mid + side * half;
  const along = (u - node.u) / (node.w / 2 || 1);
  return mid + side * half * Math.sqrt(Math.max(0, 1 - along * along));
}

/** Whether three points lie on one line down or across the page. */
function inLine(a: Pt, b: Pt, c: Pt): boolean {
  const down = a[0] === b[0] && b[0] === c[0];
  const across = a[1] === b[1] && b[1] === c[1];
  return down || across;
}

/** Drops repeated points and points in the middle of a straight run. */
function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue;
    const before = out[out.length - 2];
    if (before && last && inLine(before, last, p)) out.pop();
    out.push(p);
  }
  return out;
}

/** An edge's points across and along the layers: out of its shape, across each gap on its track, into the other shape. */
function routeEdge(edge: Edge, nodes: Node[], bands: Band[], stretches: Stretch[], tracks: number[]): Pt[] {
  const first = nodes[edge.chain[0]!]!;
  const last = nodes[edge.chain[edge.chain.length - 1]!]!;
  const outU = stretches[0]!.from;
  const intoU = stretches[stretches.length - 1]!.to;
  const pts: Pt[] = [[outU, border(first, bands[first.layer]!, outU, 1) + MARGIN]];
  for (const s of stretches) {
    const mid = (bands[s.layer]!.v1 + bands[s.layer + 1]!.v0) / 2;
    const v = s.track < 0 ? mid : mid - tracksDepth(tracks[s.layer]!) / 2 + s.track * TRACK;
    pts.push([s.from, v], [s.to, v]);
  }
  pts.push([intoU, border(last, bands[last.layer]!, intoU, -1) - MARGIN]);
  return simplify(pts);
}

/** How far to move the laid-out picture: centred on `at`, or under what is already laid out, or on the canvas. */
function placement(extent: Box, p: Graph, scene: Scene, above: Box | undefined): Pt {
  const [cx, cy] = centre(extent);
  if (p.at) return [p.at[0] - cx, p.at[1] - cy];
  if (above) return [scene.width / 2 - cx, above.y1 + 24 - extent.y0];
  return [scene.width / 2 - cx, scene.height / 2 - cy];
}

function centreOf(name: string, byName: Names): Pt | undefined {
  const item = byName.get(name);
  const box = item && boxOf(item, byName);
  return box && centre(box);
}

/**
 * Lays out one `layout` line's shapes and records its links' routes. Returns what it covers on the page: its shapes
 * and the gaps between them.
 */
export function arrangeGraph(p: Graph, scene: Scene, byName: Names, above: Box | undefined, routes: Map<string, Routed>): Box | undefined {
  const { nodes, edges, boxes } = build(p, scene, byName);
  if (!nodes.length) return undefined;
  const layers = p.tree ? layoutTree(nodes, edges, p.gap) : layoutGraph(nodes, edges, p.gap);
  const ports = portsOf(nodes, edges, !p.tree);
  const stretches = edges.map((edge, k) => stretchesOf(edge, nodes, ports.out[k]!, ports.into[k]!));
  if (!p.tree) separateEnds(nodes, edges, ports, stretches);
  const tracks = assignTracks(stretches.flat(), layers.length);
  const bands = bandsOf(layers, nodes, gapDepths(layers.length, tracks, edges, stretches, p));

  // Everything worked out across and along the layers, turned to the page and moved as one.
  const toPage = (q: Pt): Pt => (p.dir === "down" ? q : [q[1], q[0]]);
  const covered = nodes.map((node) => {
    const band = bands[node.layer]!;
    const [x0, y0] = toPage([node.u - node.w / 2, band.v0]);
    const [x1, y1] = toPage([node.u + node.w / 2, band.v1]);
    return { x0, y0, x1, y1 };
  });
  const extent = union(covered)!;
  const [dx, dy] = placement(extent, p, scene, above);
  const onPage = (q: Pt): Pt => {
    const [x, y] = toPage(q);
    return [x + dx, y + dy];
  };
  boxes.forEach((box, n) => {
    const band = bands[nodes[n]!.layer]!;
    const [x, y] = onPage([nodes[n]!.u, (band.v0 + band.v1) / 2]);
    const [cx, cy] = centre(box);
    moveBy(nodes[n]!.item!, [x - cx, y - cy], byName);
  });
  edges.forEach((edge, k) => {
    if (edge.chain.length < 2) return;
    const pts = routeEdge(edge, nodes, bands, stretches[k]!, tracks).map(onPage);
    if (edge.chain[0] !== edge.start) pts.reverse();
    const a = centreOf(edge.link.shape.from, byName);
    const b = centreOf(edge.link.shape.to, byName);
    if (a && b) routes.set(edge.link.name, { pts, ends: [a, b] });
  });
  return { x0: extent.x0 + dx, y0: extent.y0 + dy, x1: extent.x1 + dx, y1: extent.y1 + dy };
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}

/** Gives a link its laid-out route, unless a later line moved one of its ends; true if it did. */
export function applyRoute(link: Item, byName: Names, routes: ReadonlyMap<string, Routed>): boolean {
  const routed = routes.get(link.name);
  if (!routed || link.shape.kind !== "link") return false;
  const a = centreOf(link.shape.from, byName);
  const b = centreOf(link.shape.to, byName);
  if (!a || !b || !samePoint(a, routed.ends[0]) || !samePoint(b, routed.ends[1])) return false;
  link.shape.pts = routed.pts;
  return true;
}
