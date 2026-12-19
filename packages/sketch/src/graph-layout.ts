import { type Box, boxOf, centre, moveBy, pillSize, union } from "./geometry.ts";
import type { Item, Placement, Pt, Scene } from "./types.ts";

/**
 * `layout graph` and `layout tree`: boxes joined by links put in layers, and the links routed around them.
 *
 * A graph is laid out in four stages (Sugiyama): links that close a cycle are turned round, each shape gets a layer
 * (the longest path to it), the shapes in each layer are ordered to cross fewer links (barycentres, a few sweeps), and
 * then given places as near their neighbours as the gaps allow. A tree is laid out tidily instead (Reingold–Tilford):
 * each subtree as close to the one before as their outlines allow, each parent centred over its children.
 *
 * Everything is worked out across (`u`) and along (`v`) the layers, then turned to the page: `down` puts layers one
 * under another, `right` side by side. A link longer than one layer passes its in-between layers through a bend, a
 * slot of its own, so it never crosses a box; its corners are in the gaps between layers, which hold no box.
 */

type Graph = Extract<Placement, { kind: "graph" }>;
type Names = ReadonlyMap<string, Item>;
type Link = Item & { shape: { kind: "link" } };

/** A link's points as laid out, and where its ends were then: if a later line moves them, it is routed afresh. */
export interface Routed {
  pts: Pt[];
  labelAt?: Pt;
  ends: [Pt, Pt];
}

/** Bends of links across layers, in all: a cap on the work, far above any drawing that can be read. */
const MAX_BENDS = 2000;
const SWEEPS = 4;
const ROUNDS = 4;
const MARGIN = 2;
const LABEL_PAD = 4;
/** Room a label on its link leaves before the gap's far end, for an arrowhead and its gap. */
const HEAD_ROOM = 14;
/** Space between runs across a gap, and the least room a port needs on a side shared with others. */
const TRACK = 8;
const PORT_ROOM = 8;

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

/** Each node's layer: one past the furthest layer pointing at it. */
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

/** Orders a layer by the mean place of each node's neighbours on one side; a node with none keeps its place. */
function sortByBarycentre(layer: number[], nodes: Node[], side: "up" | "down", place: number[]): void {
  const key = new Map<number, number>();
  for (const n of layer) {
    const near = nodes[n]![side];
    key.set(n, near.length ? mean(near.map((m) => place[m]!)) : place[n]!);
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

/** Sweeps down and up the layers a few times, keeping the order with the fewest crossings. */
function reduceCrossings(layers: number[][], nodes: Node[]): number[][] {
  let best = layers.map((layer) => [...layer]);
  let fewest = crossings(best, nodes);
  const current = layers.map((layer) => [...layer]);
  const place = placesOf(current, nodes.length);
  for (let round = 0; round < SWEEPS && fewest > 0; round++) {
    for (let k = 1; k < current.length; k++) sortByBarycentre(current[k]!, nodes, "up", place);
    for (let k = current.length - 2; k >= 0; k--) sortByBarycentre(current[k]!, nodes, "down", place);
    const count = crossings(current, nodes);
    if (count < fewest) {
      fewest = count;
      best = current.map((layer) => [...layer]);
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
  for (const pool of pools) for (let k = 0; k < pool.count; k++) places.push(pool.sum / pool.weight + offsets[places.length]!);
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

interface Band {
  v0: number;
  v1: number;
}

/** One stretch of an edge, across the gap after `layer`: down from `from` to the gap, across, and on at `to`. */
interface Stretch {
  layer: number;
  from: number;
  to: number;
  /** Which of the gap's tracks its run across is on; −1 when it goes straight on. */
  track: number;
}

/** A label's size across and along the layers. */
function labelSize(link: Link, dir: Graph["dir"]): [number, number] {
  if (!link.label) return [0, 0];
  const [w, h] = pillSize(link);
  return dir === "down" ? [w, h] : [h, w];
}

/** Spreads the ends of a shape's edges on one side along it, in the order of where they go, if there's room. */
function spreadPorts(node: Node, list: number[], ends: number[], toward: (k: number) => number): void {
  const span = node.w * 0.6;
  if (list.length < 2 || span / list.length < PORT_ROOM) return;
  list.sort((a, b) => toward(a) - toward(b) || a - b);
  list.forEach((k, i) => (ends[k] = node.u - span / 2 + (span * (i + 0.5)) / list.length));
}

/** Edges joining the same two shapes would be drawn on top of each other: each gets its own way, a little apart. */
function separateParallel(nodes: Node[], edges: Edge[], out: number[], into: number[]): void {
  const groups = new Map<string, number[]>();
  edges.forEach((e, k) => {
    if (e.chain.length < 2) return;
    const key = `${e.chain[0]} ${e.chain[e.chain.length - 1]}`;
    groups.set(key, [...(groups.get(key) ?? []), k]);
  });
  for (const list of groups.values()) {
    const apart = new Set(list.map((k) => out[k])).size === list.length;
    if (apart) continue;
    const first = edges[list[0]!]!.chain;
    const from = nodes[first[0]!]!;
    const to = nodes[first[first.length - 1]!]!;
    const step = Math.min(PORT_ROOM, (Math.min(from.w, to.w) * 0.8) / list.length);
    list.forEach((k, i) => {
      const shift = (i - (list.length - 1) / 2) * step;
      out[k] = from.u + shift;
      into[k] = to.u + shift;
    });
  }
}

/** Where each edge leaves and enters its shapes. */
function ports(nodes: Node[], edges: Edge[], spread: boolean): { out: number[]; into: number[] } {
  const out = edges.map((e) => nodes[e.chain[0] ?? 0]!.u);
  const into = edges.map((e) => nodes[e.chain[e.chain.length - 1] ?? 0]!.u);
  const leaving: number[][] = nodes.map(() => []);
  const entering: number[][] = nodes.map(() => []);
  edges.forEach(({ chain }, k) => {
    if (chain.length < 2) return;
    leaving[chain[0]!]!.push(k);
    entering[chain[chain.length - 1]!]!.push(k);
  });
  if (spread) {
    const next = (k: number) => nodes[edges[k]!.chain[1]!]!.u;
    const before = (k: number) => nodes[edges[k]!.chain[edges[k]!.chain.length - 2]!]!.u;
    nodes.forEach((node, n) => {
      spreadPorts(node, leaving[n]!, out, next);
      spreadPorts(node, entering[n]!, into, before);
    });
  }
  separateParallel(nodes, edges, out, into);
  clearOfLeaving(nodes, edges, out, into);
  return { out, into };
}

/**
 * A link arriving where another leaves the layer above would run along it across the gap: its end on the shape moves
 * to the nearest place on that side at least a track's width from every link leaving there, and from the shape's
 * other ends, behind the link it met if it can (so the two don't cross); it stays where it was when the side has no
 * such place. One that would only jog a little goes straight.
 */
function clearOfLeaving(nodes: Node[], edges: Edge[], out: number[], into: number[]): void {
  edges.forEach(({ chain }, k) => {
    if (chain.length < 2) return;
    const last = chain[chain.length - 1]!;
    const target = nodes[last]!;
    const layer = nodes[chain[chain.length - 2]!]!.layer;
    const leaving: { u: number; heading: number }[] = [];
    const arriving: number[] = [];
    edges.forEach((other, j) => {
      if (j === k || other.chain.length < 2) return;
      if (nodes[other.chain[0]!]!.layer === layer) leaving.push({ u: out[j]!, heading: Math.sign(nodes[other.chain[1]!]!.u - out[j]!) });
      if (other.chain[other.chain.length - 1] === last) arriving.push(into[j]!);
    });
    const was = into[k]!;
    // Clear of the links leaving, and of the shape's other ends, keeping its place among them.
    const clear = (u: number) =>
      leaving.every((l) => Math.abs(l.u - u) >= TRACK) && arriving.every((v) => Math.abs(v - u) >= PORT_ROOM && Math.sign(v - u) === Math.sign(v - was));
    // A round shape is met at its middle: off it, a link would meet its curve at a slant.
    const round = ["circle", "ellipse", "dot"].includes(target.item?.shape.kind ?? "");
    const reach = round ? 0 : target.w * 0.4;
    // A link that would jog a little is drawn straight, where its shape's side allows.
    const straight = out[k]!;
    const jogs = chain.length === 2 && Math.abs(straight - into[k]!) < 2 * TRACK;
    if (jogs && Math.abs(straight - target.u) <= reach && clear(straight)) into[k] = straight;
    if (clear(into[k]!)) return;
    // Best behind the link it meets, away from where that one heads, so the two don't cross; else the nearest place.
    const met = leaving.find((l) => Math.abs(l.u - into[k]!) < TRACK);
    const behind = (u: number) => !met || met.heading === 0 || Math.sign(u - met.u) !== met.heading;
    const best = nearestClear(into[k]!, target.u - reach, target.u + reach, (u) => clear(u) && behind(u)) ?? nearestClear(into[k]!, target.u - reach, target.u + reach, clear);
    if (best !== undefined) into[k] = best;
  });
}

/** The place between `lo` and `hi`, a unit at a time, nearest `from` that passes `ok`. */
function nearestClear(from: number, lo: number, hi: number, ok: (u: number) => boolean): number | undefined {
  let best: number | undefined;
  for (let u = lo; u <= hi; u += 1) {
    if (ok(u) && (best === undefined || Math.abs(u - from) < Math.abs(best - from))) best = u;
  }
  return best;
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

/** Gives each run across a gap a track, so runs that would overlap don't (fewest tracks, first fit); returns each gap's count. */
function assignTracks(all: Stretch[], layerCount: number): number[] {
  const counts = new Array<number>(layerCount).fill(0);
  const runs = all.filter((s) => Math.abs(s.from - s.to) > 1e-6);
  const span = (s: Stretch): [number, number] => [Math.min(s.from, s.to), Math.max(s.from, s.to)];
  runs.sort((a, b) => a.layer - b.layer || span(a)[0] - span(b)[0] || span(a)[1] - span(b)[1]);
  let ends: number[] = [];
  let layer = -1;
  for (const run of runs) {
    if (run.layer !== layer) {
      ends = [];
      layer = run.layer;
    }
    const [lo, hi] = span(run);
    let track = ends.findIndex((end) => end < lo - TRACK);
    if (track < 0) track = ends.length;
    ends[track] = hi;
    run.track = track;
    counts[layer] = ends.length;
  }
  untangleStubs(runs);
  return counts;
}

/** A run's span across the layers, padded by a track's room. */
function spanOf(s: Stretch): [number, number] {
  return [Math.min(s.from, s.to) - TRACK, Math.max(s.from, s.to) + TRACK];
}

/** Whether a run could take a track: it overlaps no other run on it. */
function fitsOn(run: Stretch, track: number, runs: Stretch[], besides: Stretch): boolean {
  const [lo, hi] = spanOf(run);
  return runs.every((other) => {
    if (other === run || other === besides || other.track !== track) return true;
    const [olo, ohi] = spanOf(other);
    return ohi <= lo || hi <= olo;
  });
}

/**
 * A run leaves its shape along the gap to its track, and the next run arrives along the gap from its own track: when
 * one leaves where another arrives, the one leaving must be on the nearer track, or the two would be drawn on top of
 * each other. Swaps the two runs' tracks where that's so and both still fit.
 */
function untangleStubs(runs: Stretch[]): void {
  const byLayer = new Map<number, Stretch[]>();
  for (const run of runs) byLayer.set(run.layer, [...(byLayer.get(run.layer) ?? []), run]);
  for (const gap of byLayer.values()) untangleGap(gap);
}

function untangleGap(runs: Stretch[]): void {
  for (const leaving of runs) {
    for (const arriving of runs) {
      if (leaving === arriving) continue;
      const meet = Math.abs(leaving.from - arriving.to) < TRACK;
      if (!meet || leaving.track <= arriving.track) continue;
      const [a, b] = [leaving.track, arriving.track];
      if (!fitsOn(leaving, b, runs, arriving) || !fitsOn(arriving, a, runs, leaving)) continue;
      leaving.track = b;
      arriving.track = a;
    }
  }
}

/** Where each layer lies along the layout: each gap deep enough for its tracks and, below them, its labels. */
function bandsOf(layers: number[][], nodes: Node[], tracks: number[], labels: { layer: number; along: number }[], p: Graph): Band[] {
  const gaps = layers.map((_, k) => Math.max(p.gap + 20, tracksDepth(tracks[k]!) + 16));
  for (const { layer, along } of labels) gaps[layer] = Math.max(gaps[layer]!, tracksDepth(tracks[layer]!) + 2 * (along + 2 * LABEL_PAD + HEAD_ROOM));
  let v = 0;
  return layers.map((layer, k) => {
    const depth = Math.max(0, ...layer.map((n) => nodes[n]!.d));
    const band = { v0: v, v1: v + depth };
    v += depth + gaps[k]!;
    return band;
  });
}

function tracksDepth(count: number): number {
  return Math.max(0, count - 1) * TRACK;
}

/** Where a node's outline is crossed at `u`, on its far side (+1) or near side (−1). */
function border(node: Node, band: Band, u: number, side: 1 | -1): number {
  const mid = (band.v0 + band.v1) / 2;
  const kind = node.item?.shape.kind;
  const half = node.d / 2;
  if (kind !== "circle" && kind !== "ellipse" && kind !== "dot") return mid + side * half;
  const along = (u - node.u) / (node.w / 2 || 1);
  return mid + side * half * Math.sqrt(Math.max(0, 1 - along * along));
}

/** Drops repeated points and points in the middle of a straight run. */
function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue;
    const before = out[out.length - 2];
    const straight = before && last && ((before[0] === last[0] && last[0] === p[0]) || (before[1] === last[1] && last[1] === p[1]));
    if (straight) out.pop();
    out.push(p);
  }
  return out;
}

/** The middle of the gap after a layer, and how far its tracks reach either side of it. */
function gapOf(bands: Band[], layer: number, tracks: number[]): { mid: number; reach: number; end: number } {
  const start = bands[layer]!.v1;
  const end = bands[layer + 1]!.v0;
  return { mid: (start + end) / 2, reach: tracksDepth(tracks[layer]!) / 2, end };
}

/** An edge's points across and along the layers: out of its shape, across each gap on its track, into the other shape. */
function routeEdge(edge: Edge, nodes: Node[], bands: Band[], stretches: Stretch[], tracks: number[]): Pt[] {
  const first = nodes[edge.chain[0]!]!;
  const last = nodes[edge.chain[edge.chain.length - 1]!]!;
  const outU = stretches[0]!.from;
  const intoU = stretches[stretches.length - 1]!.to;
  const pts: Pt[] = [[outU, border(first, bands[first.layer]!, outU, 1) + MARGIN]];
  for (const s of stretches) {
    const { mid, reach } = gapOf(bands, s.layer, tracks);
    const v = s.track < 0 ? mid : mid - reach + s.track * TRACK;
    pts.push([s.from, v], [s.to, v]);
  }
  pts.push([intoU, border(last, bands[last.layer]!, intoU, -1) - MARGIN]);
  return simplify(pts);
}

/** Which side of its link a label goes: the side with more room; on a tie, above a link drawn across the page. */
function sideOf(left: number, right: number, aboveFirst: boolean): 1 | -1 {
  if (left === right) return aboveFirst ? -1 : 1;
  return right > left ? 1 : -1;
}

/**
 * A label's box beside its link's first stretch, just past the tracks (by its middle when nothing turns in that gap), on the side with more room before the next link
 * coming down that gap, and further out past any label already there. The gap was made deep enough for it, so it
 * never covers a shape.
 */
function labelBox(first: Stretch, size: [number, number], bands: Band[], tracks: number[], lanes: Stretch[], taken: Box[], aboveFirst: boolean, headAtTop: boolean): Box {
  const onLine = headAtTop ? undefined : onLineBox(first, size, bands, tracks, lanes, taken);
  if (onLine) {
    taken.push(onLine);
    return onLine;
  }
  const { mid, reach } = gapOf(bands, first.layer, tracks);
  const u = first.to;
  let right = Infinity;
  let left = Infinity;
  for (const lane of lanes) {
    if (lane === first) continue;
    if (lane.to > u + 1e-6) right = Math.min(right, lane.to - u);
    if (lane.to < u - 1e-6) left = Math.min(left, u - lane.to);
  }
  const side = sideOf(left, right, aboveFirst);
  // A link straight across a gap no other link turns in has its label by its middle; else it goes past the turns.
  const straight = first.track < 0 && tracks[first.layer] === 0;
  const v0 = straight ? mid - size[1] / 2 : mid + reach + LABEL_PAD;
  let u0 = side > 0 ? u + 5 : u - 5 - size[0];
  // Past each label in the way, nearest first: all of a gap's labels share their depth.
  const inTheWay = [...taken].sort((a, b) => (side > 0 ? a.x0 - b.x0 : b.x1 - a.x1));
  for (const other of inTheWay) {
    const overlaps = other.x0 < u0 + size[0] && u0 < other.x1;
    if (!overlaps) continue;
    u0 = side > 0 ? other.x1 + 2 : other.x0 - 2 - size[0];
  }
  const box = { x0: u0, y0: v0, x1: u0 + size[0], y1: v0 + size[1] };
  taken.push(box);
  return box;
}

function overlap(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/**
 * A label's box on its own link: by the middle of a gap no link turns in; else on the stretch before its turn, or
 * failing that the stretch after it. None when each would cover another link there, another label, a turn or the
 * arrowhead: it then goes beside its link.
 */
function onLineBox(first: Stretch, size: [number, number], bands: Band[], tracks: number[], lanes: Stretch[], taken: Box[]): Box | undefined {
  const { mid, reach, end } = gapOf(bands, first.layer, tracks);
  const start = bands[first.layer]!.v1;
  const others = lanes.filter((lane) => lane !== first);
  if (first.track < 0 && tracks[first.layer] === 0) {
    return labelOnStretch(first.from, [start + 2, end - HEAD_ROOM], mid, size, taken, (lane) => [lane.from, lane.to], others);
  }
  const before = labelOnStretch(first.from, [start + 2, mid - reach - 2], undefined, size, taken, (lane) => [lane.from], others);
  return before ?? labelOnStretch(first.to, [mid + reach + 2, end - HEAD_ROOM], undefined, size, taken, (lane) => [lane.to], others);
}

/**
 * A label's box centred on a stretch of link at `u` running between `room`'s two ends (by `at`, or their middle):
 * none when it doesn't fit there, or would cover a label taken or another link running there.
 */
function labelOnStretch(u: number, room: [number, number], at: number | undefined, size: [number, number], taken: Box[], runsOf: (lane: Stretch) => number[], others: Stretch[]): Box | undefined {
  const along = at ?? (room[0] + room[1]) / 2;
  const box = { x0: u - size[0] / 2, y0: along - size[1] / 2, x1: u + size[0] / 2, y1: along + size[1] / 2 };
  if (box.y0 < room[0] || box.y1 > room[1]) return undefined;
  const near = (v: number) => v > box.x0 - 3 && v < box.x1 + 3;
  if (others.some((lane) => runsOf(lane).some(near))) return undefined;
  if (taken.some((other) => overlap(other, box))) return undefined;
  return box;
}

/** Whether a link's head is at the end that leaves the upper layer (it points up, or it was turned round). */
function headAtTop(edge: Edge): boolean {
  const heads = edge.link.shape.heads;
  const turned = edge.chain[0] !== edge.start;
  if (heads === "both") return true;
  return turned ? heads === "end" : heads === "start";
}

function centreOf(name: string, byName: Names): Pt | undefined {
  const item = byName.get(name);
  const box = item && boxOf(item, byName);
  return box && centre(box);
}

/** How far to move the laid-out picture: centred on `at`, or under what is already laid out, or on the canvas. */
function placement(extent: Box, p: Graph, scene: Scene, above: Box | undefined): Pt {
  const [cx, cy] = centre(extent);
  if (p.at) return [p.at[0] - cx, p.at[1] - cy];
  if (above) return [scene.width / 2 - cx, above.y1 + 24 - extent.y0];
  return [scene.width / 2 - cx, scene.height / 2 - cy];
}

/** Each labelled edge's label box, across and along the layers. */
function labelBoxes(edges: Edge[], stretches: Stretch[][], bands: Band[], tracks: number[], dir: Graph["dir"]): Map<number, Box> {
  const lanes = new Map<number, Stretch[]>();
  for (const s of stretches.flat()) lanes.set(s.layer, [...(lanes.get(s.layer) ?? []), s]);
  const taken = new Map<number, Box[]>();
  const boxes = new Map<number, Box>();
  edges.forEach((edge, k) => {
    const first = stretches[k]![0];
    if (!first || !edge.link.label) return;
    const inGap = taken.get(first.layer) ?? [];
    taken.set(first.layer, inGap);
    boxes.set(k, labelBox(first, labelSize(edge.link, dir), bands, tracks, lanes.get(first.layer)!, inGap, dir !== "down", headAtTop(edge)));
  });
  return boxes;
}

/**
 * Lays out one `layout` line's shapes and records its links' routes. Returns what it covers on the page: shapes,
 * bends and labels.
 */
export function arrangeGraph(p: Graph, scene: Scene, byName: Names, above: Box | undefined, routes: Map<string, Routed>): Box | undefined {
  const { nodes, edges, boxes } = build(p, scene, byName);
  if (!nodes.length) return undefined;
  const layers = p.tree ? layoutTree(nodes, edges, p.gap) : layoutGraph(nodes, edges, p.gap);
  const { out, into } = ports(nodes, edges, !p.tree);
  const stretches = edges.map((edge, k) => stretchesOf(edge, nodes, out[k]!, into[k]!));
  const tracks = assignTracks(stretches.flat(), layers.length);
  const labelled = edges.flatMap((edge, k) => {
    const first = stretches[k]![0];
    return first && edge.link.label ? [{ layer: first.layer, along: labelSize(edge.link, p.dir)[1] }] : [];
  });
  const bands = bandsOf(layers, nodes, tracks, labelled, p);
  const labels = labelBoxes(edges, stretches, bands, tracks, p.dir);

  // Everything worked out across and along the layers, turned to the page and moved as one.
  const toPage = (q: Pt): Pt => (p.dir === "down" ? q : [q[1], q[0]]);
  const pageBox = (b: Box): Box => {
    const [x0, y0] = toPage([b.x0, b.y0]);
    const [x1, y1] = toPage([b.x1, b.y1]);
    return { x0, y0, x1, y1 };
  };
  const covered = nodes.map((node) => {
    const band = bands[node.layer]!;
    return pageBox({ x0: node.u - node.w / 2, y0: band.v0, x1: node.u + node.w / 2, y1: band.v1 });
  });
  const extent = union([...covered, ...[...labels.values()].map(pageBox)])!;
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
    const label = labels.get(k);
    const labelAt = label && onPage(centre(label));
    if (a && b) routes.set(edge.link.name, { pts, labelAt, ends: [a, b] });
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
  link.shape.labelAt = routed.labelAt;
  return true;
}
