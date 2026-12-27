import type { Net } from "./record.ts";
import type { Colors } from "./theme.ts";
import { BOX, place, text } from "./tiles.ts";

interface Point { x: number; y: number }
/** A line that ends in an arrowhead at `to`; `bend` is how far above it it goes. */
function arrow(from: Point, to: Point, color: string, bend = 0): string {
  const over = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - bend };
  const start = bend ? over : from;
  const far = Math.hypot(to.x - start.x, to.y - start.y) || 1;
  const [dx, dy] = [(to.x - start.x) / far, (to.y - start.y) / far];
  const at = (back: number, side: number) => `${(to.x - dx * back - dy * side).toFixed(1)} ${(to.y - dy * back + dx * side).toFixed(1)}`;
  return `<path d="M${from.x} ${from.y}${bend ? `Q${over.x} ${over.y} ` : "L"}${at(4, 0)}" fill="none" stroke="${color}" stroke-width="1.8"/><path d="M${to.x} ${to.y}L${at(6, 3.5)}L${at(6, -3.5)}z" fill="${color}"/>`;
}

/** From a node round to itself. */
const loop = (x: number, y: number, color: string) => `<path d="M${x - 6} ${y}C${x - 18} ${y - 24} ${x + 18} ${y - 24} ${x + 7} ${y - 4}" fill="none" stroke="${color}" stroke-width="1.8"/><path d="M${x + 6} ${y}l-1 -7l6 3z" fill="${color}"/>`;
const shortened = (name: string, most: number) => (name.length > most ? `${name.slice(0, most - 1)}…` : name);

/** Boxes in a line, with a place for None at both ends. Under them the code's names, two at one node at most. */
function drawChain({ name, nodes, links, at = {} }: Net, most: number, y: number, width: number, c: Colors) {
  const cell = Math.min(64, Math.floor(width / (most + 2)));
  const left = Math.floor((width - cell * (most + 2)) / 2);
  const top = y + 38;
  const middle = (x: number) => left + (x + 1.5) * cell;
  const half = Math.round(cell * 0.35);
  const placeOf = new Map(nodes.map(({ id, x }) => [id, x]));
  const nones = new Set<number>();
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  for (const { from, to, side, mark } of links) {
    if (from === to) {
      svg += `<g data-k="e:${from}-${to}">${loop(middle(placeOf.get(from)!), top - 1, c.muted)}</g>`;
      continue;
    }
    const a = placeOf.get(from)!;
    const b = to === null ? (side === "left" ? -1 : nodes.length) : placeOf.get(to)!;
    if (to === null) nones.add(b);
    const color = mark === "done" ? c.doneEdge : mark === "dim" ? c.edge : c.muted;
    const way = Math.sign(b - a);
    svg += `<g data-k="e:${from}-${to}">${Math.abs(b - a) > 1 || (way < 0 && links.some((other) => other.from === to && other.to === from))
      ? arrow({ x: middle(a), y: top - 1 }, { x: middle(b) - (way * half) / 2, y: top - 1 }, color, 30)
      : arrow({ x: middle(a) + way * half, y: top + BOX / 2 }, { x: middle(b) - way * (half + 1), y: top + BOX / 2 }, color)}</g>`;
  }
  nodes.forEach(({ id, value, x, mark }) => (svg += place(`n:${id}`, middle(x) - half - 2, top, 2 * half + 4, value, mark, c)));
  const names = new Map<number, number>();
  for (const [each, id] of Object.entries(at)) {
    const x = id === null ? (each === "before" ? -1 : nodes.length) : placeOf.get(id)!;
    if (id === null) nones.add(x);
    const k = names.get(x) ?? 0;
    names.set(x, k + 1);
    svg += `<g data-k="p:${each}">${k ? "" : `<path d="M${middle(x)} ${top + BOX + 4}l4 6h-8z" fill="${c.accent}"/>`}${text(middle(x), top + BOX + 22 + k * 14, Math.min(12, cell * 0.3), c.accent, shortened(each, 6), 'text-anchor="middle" font-weight="700"')}</g>`;
  }
  for (const x of nones) svg += text(middle(x), top + BOX / 2 + 4, Math.min(12, cell * 0.3), c.muted, "None", 'text-anchor="middle"');
  return { svg, height: 38 + BOX + 46 };
}

function circle({ id, value, mark }: Net["nodes"][number], { x, y }: Point, radius: number, c: Colors): string {
  const [fill, edge] = mark === "lit" ? [c.lit, c.litEdge] : mark === "done" ? [c.done, c.doneEdge] : mark === "dim" ? [c.stage, c.edge] : [c.tile, c.edge];
  const size = Math.min(15, (2 * radius - 6) / (0.62 * String(value).length));
  return `<g data-k="n:${id}"><circle data-s="n:${id}" cx="${x}" cy="${y}" r="${radius}" fill="${fill}" stroke="${edge}" stroke-width="${mark === "lit" ? 2 : 1.3}"${mark === "dim" ? ' stroke-dasharray="2 3"' : ""}/>` +
    `${text(x, y + size * 0.36, Math.round(size * 10) / 10, mark === "dim" ? c.muted : c.text, value, 'text-anchor="middle" font-weight="600"')}</g>`;
}

/** Circles, each under its parent. In a search tree no two are above each other: from the left they are in order. */
const spanOf = ({ nodes }: Net) => Math.max(nodes.length, ...nodes.map(({ x }) => x + 1));
function drawTree(net: Net, most: number, levels: number, y: number, width: number, c: Colors) {
  const { as, name, nodes, links } = net;
  const isHeap = as === "heap";
  const wide = isHeap ? Math.min(width, 2 ** levels * 30) : width;
  const cell = isHeap ? wide / 2 ** Math.max(0, levels - 1) : Math.min(46, (width - 24) / Math.max(1, most));
  const radius = Math.min(17, isHeap ? cell / 2 - 1 : cell - 2);
  const gap = levels > 6 ? 34 : 46;
  const left = (width - (isHeap ? wide : cell * spanOf(net))) / 2;
  const points = new Map(nodes.map((node) => [node.id, { x: Math.round(left + (isHeap ? node.x * wide : (node.x + 0.5) * cell)), y: y + 34 + node.y * gap }]));
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  if (!nodes.length) svg += text(width / 2, y + 38, 13, c.muted, "empty", 'text-anchor="middle"');
  for (const { from, to } of links) {
    const [a, b] = [points.get(from)!, points.get(to!)!];
    svg += from === to ? `<g data-k="e:${from}-${to}">${loop(a.x, a.y - radius + 1, c.muted)}</g>` : `<path data-k="e:${from}-${to}" d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${c.muted}" stroke-width="1.6"/>`;
  }
  for (const node of nodes) {
    const { id, note } = node;
    const at = points.get(id)!;
    svg += circle(node, at, radius, c);
    // Between the links to its children.
    if (!note) continue;
    // Two on a level are two places apart; and none goes over the side.
    const said = shortened(note, Math.max(3, Math.floor((2 * cell) / 7) - 1));
    const half = said.length * 3.5;
    svg += `<g data-k="h:${id}">${text(Math.max(half, Math.min(width - half, at.x)), at.y + radius + 11, 11, c.accent, said, 'text-anchor="middle" font-weight="700"')}</g>`;
  }
  return { svg, height: 34 + Math.max(0, levels - 1) * gap + 32 };
}

/** Calls, each under the one that made it, with what it gave back below it. */
function drawCalls({ name, nodes, links }: Net, all: Net[], y: number, width: number, c: Colors) {
  const every = all.flatMap((net) => net.nodes);
  const [least, most] = [Math.min(...every.map(({ x }) => x)), Math.max(...every.map(({ x }) => x))];
  const cell = Math.min(46, (width - 8) / (most - least + 1));
  const radius = Math.min(16, cell / 2 - 1);
  const left = (width - cell * (most - least + 1)) / 2;
  const points = new Map(nodes.map(({ id, x, y: level }) => [id, { x: Math.round(left + (x - least + 0.5) * cell), y: y + 34 + level * 48 }]));
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  for (const { from, to } of links) {
    const [a, b] = [points.get(from)!, points.get(to!)!];
    svg += `<path data-k="e:${from}-${to}" d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${c.muted}" stroke-width="1.6"/>`;
  }
  for (const node of nodes) {
    const at = points.get(node.id)!;
    svg += circle(node, at, radius, c);
    if (node.note) svg += `<g data-k="h:${node.id}">${text(at.x, at.y + radius + 12, 12, c.accent, node.note, 'text-anchor="middle" font-weight="700"')}</g>`;
  }
  return { svg, height: 34 + Math.max(...every.map((node) => node.y)) * 48 + 36 };
}

/** Nodes in a ring, so that no edge goes through one, with their notes on its outside. */
function drawGraph({ name, nodes, links }: Net, y: number, width: number, c: Colors) {
  const radius = 17;
  const hasNotes = nodes.some(({ note }) => note);
  const [wide, high] = [Math.min(width, 440) - (hasNotes ? 100 : 44), 190];
  const above = hasNotes ? 46 : 34;
  const points = nodes.map(({ x, y: down }) => ({ x: width / 2 + (x - 0.5) * wide, y: y + above + down * high }));
  const lines = links.map(({ from, to, isOneWay }) => {
    const [a, b] = [points[from]!, points[to!]!];
    const far = Math.hypot(b.x - a.x, b.y - a.y);
    const [dx, dy] = [(b.x - a.x) / far, (b.y - a.y) / far];
    // Two that go opposite ways lie side by side.
    const aside = isOneWay && links.some((other) => other.from === to && other.to === from) ? 6 : 0;
    const end = (at: Point, way: number) => ({ x: at.x + dx * way * (radius + 1) - dy * aside, y: at.y + dy * way * (radius + 1) + dx * aside });
    return { from: end(a, 1), to: end(b, -1) };
  });
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  links.forEach(({ from, to, mark, isOneWay }, i) => {
    const color = mark === "lit" ? c.litEdge : mark === "done" ? c.doneEdge : c.edge;
    const { from: a, to: b } = lines[i]!;
    svg += `<g data-k="e:${from}-${to}">${isOneWay ? arrow(a, b, color) : `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${color}" stroke-width="1.8"/>`}</g>`;
  });
  // Each weight on its edge, or beside one that is too short, where it covers no node, arrowhead or other weight and is far from other edges.
  const placed: Box[] = [];
  links.forEach(({ weight, mark }, i) => {
    if (weight === undefined) return;
    const { from: a, to: b } = lines[i]!;
    const [wideHalf, highHalf] = [4 + 3.6 * String(weight).length, 8];
    const far = Math.hypot(b.x - a.x, b.y - a.y);
    const [dx, dy] = [(b.x - a.x) / far, (b.y - a.y) / far];
    const beside = wideHalf * Math.abs(dy) + highHalf * Math.abs(dx) + 2;
    const others = [...placed, ...points.map(({ x, y: down }) => ({ x, y: down, wideHalf: radius, highHalf: radius }))];
    const [best] = [0, 1, -1].flatMap((side) => [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82].map((share) => {
      const box = { x: a.x + (b.x - a.x) * share - dy * side * beside, y: a.y + (b.y - a.y) * share + dx * side * beside, wideHalf, highHalf };
      const covers = others.reduce((sum, other) => sum + covered(box, other), 0) + (side ? 0 : covered(box, { x: b.x - dx * 4, y: b.y - dy * 4, wideHalf: 4, highHalf: 4 }));
      const room = Math.min(16, ...lines.flatMap((line, k) => (k === i ? [] : [apart(box, line.from, line.to)])));
      return { box, score: room - (covers ? 100 + covers : 0) - (side ? 12 : 0) - Math.abs(share - 0.5) };
    })).sort((one, other) => other.score - one.score);
    const { box } = best!;
    placed.push(box);
    svg += `<rect data-w="${weight}" x="${box.x - wideHalf}" y="${box.y - highHalf}" width="${2 * wideHalf}" height="${2 * highHalf}" rx="5" fill="${c.stage}"/>${text(box.x, box.y + 4, 12, mark === "lit" ? c.accent : c.text, weight, 'text-anchor="middle" font-weight="600"')}`;
  });
  nodes.forEach((node, i) => {
    const at = points[i]!;
    svg += circle(node, at, radius, c);
    if (!node.note) return;
    // Out from the middle of the ring.
    const [x, down] = [node.x - 0.5, node.y - 0.5];
    const far = Math.hypot(x, down) || 1;
    const side = Math.abs(x / far) < 0.3 ? "middle" : x < 0 ? "end" : "start";
    svg += `<g data-k="h:${node.id}">${text(at.x + (x / far) * (radius + 5), at.y + (down / far) * (radius + 10) + 4, Math.min(13, 44 / node.note.length), c.accent, node.note, `text-anchor="${side}" font-weight="700"`)}</g>`;
  });
  return { svg, height: above + high + (hasNotes ? 40 : 28) };
}
interface Box extends Point { wideHalf: number; highHalf: number }
/** How much of one box is under another. */
const covered = (one: Box, other: Box) => Math.max(0, one.wideHalf + other.wideHalf - Math.abs(one.x - other.x)) * Math.max(0, one.highHalf + other.highHalf - Math.abs(one.y - other.y));
/** How far a point is from a line between two others. */
function apart(at: Point, from: Point, to: Point): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const share = Math.max(0, Math.min(1, ((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(at.x - from.x - share * dx, at.y - from.y - share * dy);
}

/** `all` are those it must have the same room as. */
export function drawNet(net: Net, all: Net[], y: number, width: number, c: Colors): { svg: string; height: number } {
  if (net.as === "graph") return drawGraph(net, y, width, c);
  if (net.as === "calls") return drawCalls(net, all, y, width, c);
  const most = Math.max(...all.map(spanOf));
  return net.as === "chain" ? drawChain(net, most, y, width, c) : drawTree(net, most, 1 + Math.max(0, ...all.flatMap(({ nodes }) => nodes.map((node) => node.y))), y, width, c);
}

/** A list as its links, a tree as `8 (3 (1, -), 10)`: under each node its left and its right. An AVL tree's heights too: `8 [height 3]`. A graph as its edges, and its distances: `A-B 4, B>C 2; A 0, B 4, C ∞`. Calls as those under way, and what others gave back. */
export function netInWords({ as, name, nodes, links, at = {} }: Net): string {
  const node = (id: number | null) => nodes.find((each) => each.id === id);
  const said = (id: number | null) => node(id)?.value ?? "None";
  const names = Object.entries(at).map(([each, id]) => `, ${each} = ${said(id)}`).join("");
  if (as === "graph") {
    const edges = links.map(({ from, to, isOneWay, weight }) => `${said(from)}${isOneWay ? ">" : "-"}${said(to)}${weight === undefined ? "" : ` ${weight}`}`).join(", ");
    const taken = nodes.filter(({ isTaken }) => isTaken).map(({ value }) => value).join(" ");
    return `${name}: ${edges}${nodes.some(({ note }) => note?.trim()) ? `; distances ${nodes.map(({ value, note }) => `${value} ${note}`).join(", ")}` : ""}${taken ? `; taken: ${taken}` : ""}.`;
  }
  if (as === "calls") {
    const open = nodes.filter(({ mark }) => mark !== "done").map(({ value }) => value);
    const given = nodes.filter(({ mark, note }) => mark === "done" && note).map(({ value, note }) => `${value} gave ${note}`);
    return `${name} under way, each made by the one before it: ${open.join(", ") || "none"}.${given.length ? ` Done: ${given.join(", ")}.` : ""}`;
  }
  if (as === "chain") {
    const isOut = (id: number) => node(id)!.mark === "dim";
    const out = nodes.filter(({ id }) => isOut(id)).map(({ value }) => ` Out of it: ${value}.`).join("");
    return `${name}: ${links.filter(({ from }) => !isOut(from)).map(({ from, to }) => `${said(from)} to ${said(to)}`).join(", ") || "empty"}${names}.${out}`;
  }
  // A learner's own links may go round in a circle.
  const told = new Set<number>();
  const under = (id: number): string => {
    if (told.has(id)) return `${said(id)} again`;
    told.add(id);
    const children = links.filter(({ from }) => from === id).map((link) => ({ ...node(link.to)!, isLeft: link.side ? link.side === "left" : node(link.to)!.x < node(id)!.x }));
    const side = (isLeft: boolean) => children.find((child) => child.isLeft === isLeft);
    const [left, right] = [side(true), side(false)];
    const { value, note } = node(id)!;
    return `${value}${note ? ` [${isNaN(Number(note)) ? "" : "height "}${note}]` : ""}${children.length ? ` (${left ? under(left.id) : "-"}, ${right ? under(right.id) : "-"})` : ""}`;
  };
  return `${name}: ${nodes.filter(({ y }) => y === 0).map(({ id }) => under(id)).join(" and ") || "empty"}.`;
}
