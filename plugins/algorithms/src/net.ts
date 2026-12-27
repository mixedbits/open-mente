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
    const a = placeOf.get(from)!;
    const b = to === null ? (side === "left" ? -1 : nodes.length) : placeOf.get(to)!;
    if (to === null) nones.add(b);
    const color = mark === "done" ? c.doneEdge : mark === "dim" ? c.edge : c.muted;
    const way = Math.sign(b - a);
    svg += `<g data-k="e:${from}-${to}">${Math.abs(b - a) > 1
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
    svg += `<g data-k="p:${each}">${k ? "" : `<path d="M${middle(x)} ${top + BOX + 4}l4 6h-8z" fill="${c.accent}"/>`}${text(middle(x), top + BOX + 22 + k * 14, Math.min(12, cell * 0.3), c.accent, each, 'text-anchor="middle" font-weight="700"')}</g>`;
  }
  for (const x of nones) svg += text(middle(x), top + BOX / 2 + 4, Math.min(12, cell * 0.3), c.muted, "None", 'text-anchor="middle"');
  return { svg, height: 38 + BOX + 46 };
}

/** Circles, each under its parent. In a search tree no two are above each other: from the left they are in order. */
function drawTree({ as, name, nodes, links }: Net, most: number, levels: number, y: number, width: number, c: Colors) {
  const isHeap = as === "heap";
  const wide = isHeap ? Math.min(width, 2 ** levels * 30) : width;
  const cell = isHeap ? wide / 2 ** Math.max(0, levels - 1) : Math.min(46, width / Math.max(1, most));
  const radius = Math.min(17, isHeap ? cell / 2 - 1 : cell - 2);
  const gap = levels > 6 ? 34 : 46;
  const left = (width - (isHeap ? wide : cell * nodes.length)) / 2;
  const points = new Map(nodes.map((node) => [node.id, { x: Math.round(left + (isHeap ? node.x * wide : (node.x + 0.5) * cell)), y: y + 34 + node.y * gap }]));
  let svg = text(3, y + 11, 12, c.muted, name, 'font-weight="600"');
  if (!nodes.length) svg += text(width / 2, y + 38, 13, c.muted, "empty", 'text-anchor="middle"');
  for (const { from, to } of links) {
    const [a, b] = [points.get(from)!, points.get(to!)!];
    svg += `<path data-k="e:${from}-${to}" d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${c.muted}" stroke-width="1.6"/>`;
  }
  for (const { id, value, mark, note } of nodes) {
    const at = points.get(id)!;
    const [fill, edge] = mark === "lit" ? [c.lit, c.litEdge] : mark === "done" ? [c.done, c.doneEdge] : mark === "dim" ? [c.stage, c.edge] : [c.tile, c.edge];
    const size = Math.min(15, (2 * radius - 6) / (0.62 * String(value).length));
    svg += `<g data-k="n:${id}"><circle data-s="n:${id}" cx="${at.x}" cy="${at.y}" r="${radius}" fill="${fill}" stroke="${edge}" stroke-width="${mark === "lit" ? 2 : 1.3}"${mark === "dim" ? ' stroke-dasharray="2 3"' : ""}/>` +
      `${text(at.x, at.y + size * 0.36, Math.round(size * 10) / 10, mark === "dim" ? c.muted : c.text, value, 'text-anchor="middle" font-weight="600"')}</g>`;
    // On the side its own link doesn't come from.
    const isLeft = links.some(({ from, to }) => to === id && points.get(from)!.x > at.x);
    if (note) svg += `<g data-k="h:${id}">${text(at.x + (isLeft ? -1 : 1) * (radius + 1), at.y - radius + 5, 11, c.accent, note, `text-anchor="${isLeft ? "end" : "start"}" font-weight="700"`)}</g>`;
  }
  return { svg, height: 34 + Math.max(0, levels - 1) * gap + 28 };
}

/** `all` are those it must have the same room as. */
export function drawNet(net: Net, all: Net[], y: number, width: number, c: Colors): { svg: string; height: number } {
  const most = Math.max(...all.map(({ nodes }) => nodes.length));
  return net.as === "chain" ? drawChain(net, most, y, width, c) : drawTree(net, most, 1 + Math.max(0, ...all.flatMap(({ nodes }) => nodes.map((node) => node.y))), y, width, c);
}

/** A list as its links, a tree as `8 (3 (1, -), 10)`: under each node its left and its right. */
export function netInWords({ as, name, nodes, links, at = {} }: Net): string {
  const node = (id: number | null) => nodes.find((each) => each.id === id);
  const said = (id: number | null) => node(id)?.value ?? "None";
  const names = Object.entries(at).map(([each, id]) => `, ${each} = ${said(id)}`).join("");
  if (as === "chain") {
    const isOut = (id: number) => node(id)!.mark === "dim";
    const out = nodes.filter(({ id }) => isOut(id)).map(({ value }) => ` Out of it: ${value}.`).join("");
    return `${name}: ${links.filter(({ from }) => !isOut(from)).map(({ from, to }) => `${said(from)} to ${said(to)}`).join(", ") || "empty"}${names}.${out}`;
  }
  const under = (id: number): string => {
    const children = links.filter(({ from }) => from === id).map(({ to }) => node(to)!);
    const side = (isLeft: boolean) => children.find(({ x }) => x < node(id)!.x === isLeft);
    const [left, right] = [side(true), side(false)];
    return `${node(id)!.value}${children.length ? ` (${left ? under(left.id) : "-"}, ${right ? under(right.id) : "-"})` : ""}`;
  };
  const top = nodes.find(({ y }) => y === 0);
  return `${name}: ${top ? under(top.id) : "empty"}.`;
}
