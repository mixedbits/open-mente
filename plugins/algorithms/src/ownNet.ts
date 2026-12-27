import type { Asked } from "./block.ts";
import { spotsOf } from "./graphs.ts";
import type { Cell, Linked, Shown } from "./own.ts";
import type { Mark, Net } from "./record.ts";

type Names = Record<string, Shown>;
const nodeOf = (value: Shown | undefined) => (typeof value === "object" && "node" in value ? value.node : undefined);
/** The nodes that names lead to. The first name a function takes is left out where there are others: it leads to the whole. */
function pointed(now: Names): [name: string, id: number][] {
  const all = Object.entries(now).flatMap(([name, value]) => { const id = nodeOf(value); return id === undefined ? [] : [[name, id] as [string, number]]; });
  return all.length > 1 && nodeOf(Object.values(now)[0]) !== undefined ? all.slice(1) : all;
}
const value = (key: Cell) => key ?? "None";

/** Nodes in a line, each before the one it leads to; one that was cut out stays where it was. */
function chain(nodes: Linked[], now: Names, isFixed: boolean): Net {
  const next = new Map(nodes.map(([id, , [to]]) => [id, typeof to === "number" ? to : null]));
  let order: number[] = [];
  if (isFixed) order = nodes.map(([id]) => id);
  else {
    const wayFrom = (start: number) => {
      const way: number[] = [];
      let at: number | null | undefined = start;
      while (typeof at === "number" && next.has(at) && !way.includes(at) && !order.includes(at)) way.push(at), (at = next.get(at));
      return { way, end: at };
    };
    const led = new Set(next.values());
    // The whole list first, by the name a function takes it by; then what was cut out of it.
    const main = nodeOf(Object.values(now)[0]);
    const starts = [...next.keys()].filter((id) => !led.has(id)).sort((a, b) => Number(b === main) - Number(a === main) || wayFrom(b).way.length - wayFrom(a).way.length);
    for (const start of [...starts, ...next.keys()]) {
      const { way, end } = wayFrom(start);
      const at = typeof end === "number" ? order.indexOf(end) : -1;
      order.splice(at < 0 ? order.length : at, 0, ...way);
    }
  }
  const names = pointed(now);
  const at: Record<string, number> = {};
  // There is room for two under a node; every name is told beside the picture too.
  for (const [name, id] of Object.entries(now).flatMap(([name, value]) => { const id = nodeOf(value); return id === undefined ? [] : [[name, id] as const]; })) if (Object.values(at).filter((each) => each === id).length < 2) at[name] = id;
  const marks = new Set(names.map(([, id]) => id));
  return {
    as: "chain", name: nodes.length ? "list" : "list: empty", at,
    nodes: order.map((id, x) => ({ id, value: value(nodes.find(([each]) => each === id)![1]), x, y: 0, mark: marks.has(id) ? "lit" : id < 0 ? "dim" : undefined })),
    links: order.flatMap((id, x) => {
      const to = next.get(id) ?? null;
      return to !== null && !next.has(to) ? [] : [{ from: id, to, ...(to === null ? { side: x === 0 && order.length > 1 ? ("left" as const) : ("right" as const) } : {}) }];
    }),
  };
}

/** Trees side by side: while links change there may be more than one. `since` is the step at which each link was made. */
function tree(nodes: Linked[], now: Names, hasHeights: boolean, since: Map<string, number>): Net {
  const all = new Map(nodes.map((node) => [node[0], node]));
  const names = pointed(now);
  const lit = new Set(names.map(([, id]) => id));
  const links = nodes.flatMap(([from, , [left, right]]) => ([["left", left], ["right", right]] as const).flatMap(([side, to]) => (typeof to === "number" && all.has(to) ? [{ from, to, side }] : [])));
  // A node with two above it stands under the one that took it last.
  const over = new Map<number, (typeof links)[number]>();
  for (const link of links) {
    const other = over.get(link.to);
    if (link.from !== link.to && (!other || since.get(keyOf(link))! > since.get(keyOf(other))!)) over.set(link.to, link);
  }
  const seen = new Set<number>();
  type Placed = { id: number; y: number };
  const walk = (id: number, y: number): Placed[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    const under = (side: string) => links.flatMap((link) => (link.from === id && link.side === side && over.get(link.to) === link ? walk(link.to, y + 1) : []));
    return [...under("left"), { id, y }, ...under("right")];
  };
  // What goes round in a circle has no top.
  const pieces = [...nodes.filter(([id]) => !over.has(id)), ...nodes].map(([id]) => walk(id, 0)).filter((piece) => piece.length);
  // A tree that is linked to from another stands on the side of that link.
  for (const { from, to, side } of links) {
    const [a, b] = [from, to].map((id) => pieces.find((piece) => piece.some((each) => each.id === id))!);
    if (a === b) continue;
    pieces.splice(pieces.indexOf(b!), 1);
    pieces.splice(pieces.indexOf(a!) + (side === "left" ? 0 : 1), 0, b!);
  }
  let x = -1;
  return {
    as: "tree", name: "tree", links,
    nodes: pieces.flatMap((piece, i) => {
      if (i) x++;
      return piece.map(({ id, y }) => {
        const [, key, , height] = all.get(id)!;
        const note = hasHeights ? String(height ?? "") : names.filter(([, each]) => each === id).map(([name]) => name).join(", ");
        return { id, value: value(key), x: ++x, y, mark: lit.has(id) ? ("lit" as const) : id < 0 ? ("dim" as const) : undefined, ...(note ? { note } : {}) };
      });
    }),
  };
}
const keyOf = ({ from, to, side }: { from: number; to: number; side: string }) => `${from} ${side} ${to}`;
/** What a link leads to that isn't a node stands there as one that is dim. */
const withOdd = (nodes: Linked[]): Linked[] => nodes.flatMap(([id, key, links, height]) => {
  const odd = links.flatMap((to, i): Linked[] => (typeof to === "string" ? [[-2 * id - i - 1, to, links.map(() => null), null]] : []));
  return [[id, key, links.map((to, i) => (typeof to === "string" ? -2 * id - i - 1 : to)), height] as Linked, ...odd];
});

/** A list as the tree it stands for: under place i are 2i + 1 and 2i + 2. */
function heap(cells: Cell[], marks: (Mark | undefined)[]): Net {
  const level = (i: number) => Math.floor(Math.log2(i + 1));
  return {
    as: "heap", name: "heap, as a tree",
    nodes: cells.map((each, i) => ({ id: i, value: value(each), x: (i + 1 - 2 ** level(i) + 0.5) / 2 ** level(i), y: level(i), mark: marks[i] })),
    links: cells.flatMap((_, i) => (i ? [{ from: Math.floor((i - 1) / 2), to: i }] : [])),
  };
}

/** True and False by place, and not nodes called T and F. */
const areFlags = (row: Cell[]) => new Set(row).size < row.length && row.every((each) => each === "T" || each === "F");
type Graph = Extract<Asked, { edges: unknown }>;
const FOUND = /^(seen|visited|done|found|known|order|out|result|path)/i;
/** The graph with what the code knows of it: the nodes its names stand for, those it has seen, and its distances. */
function graph(asked: Graph): (now: Names, notes: boolean) => Net {
  const spots = spotsOf(asked);
  const isWeighted = asked.run === "dijkstra" || asked.run === "bellman-ford";
  return (now, notes) => {
    const all = Object.entries(now);
    const lit = new Set(all.flatMap(([name, each]) => (typeof each === "string" && name !== "start" ? [each.replace(/^'(.*)'$/, "$1")] : [])));
    const [doneName, done] = all.filter(([name]) => FOUND.test(name)).flatMap(([name, each]) => (typeof each === "object" ? ("set" in each ? [[name, each.set] as const] : "row" in each && !areFlags(each.row) ? [[name, each.row] as const] : "dict" in each ? [[name, each.dict.flatMap(([key, is]) => (is === null || is === "F" || is === "∞" ? [] : [key]))] as const] : []) : []))[0] ?? ["", []];
    const far = distances(asked, now);
    return {
      as: "graph", name: ["graph", ...(doneName ? [`${doneName} in green`] : []), ...(far ? [`${far.name} beside`] : [])].join(", "),
      nodes: spots.map((spot) => ({ ...spot, mark: lit.has(spot.value) ? "lit" : done.includes(spot.value) ? "done" : undefined, ...(notes ? { note: String(far?.of.get(spot.value) ?? " ") } : {}) })),
      links: asked.edges.map(({ from, to, isOneWay, weight }) => ({ from: asked.nodes.indexOf(from), to: asked.nodes.indexOf(to), mark: lit.has(from) && lit.has(to) ? "lit" : undefined, ...(isOneWay ? { isOneWay } : {}), ...(isWeighted ? { weight } : {}) })),
    };
  };
}
/** The first dict that gives nodes a number. */
function distances(asked: Graph, now: Names): { name: string; of: Map<Cell, Cell> } | undefined {
  if (asked.run !== "dijkstra" && asked.run !== "bellman-ford" && asked.run !== "bfs") return;
  for (const [name, each] of Object.entries(now)) {
    if (typeof each === "object" && "dict" in each && each.dict.length && each.dict.every(([key, to]) => asked.nodes.includes(String(key)) && (typeof to === "number" || to === "∞"))) return { name, of: new Map(each.dict) };
  }
}

/** The picture of nodes at each step, for the runs that have one. */
export function netsOf(asked: Asked, steps: { now: Names; nodes: Linked[]; marks: (Mark | undefined)[] }[]): Net[] | null {
  if ("edges" in asked) {
    const draw = graph(asked);
    const notes = steps.some(({ now }) => distances(asked, now));
    return steps.map(({ now }) => draw(now, notes));
  }
  if (asked.run === "heap") {
    return steps.map(({ nodes, marks }) => heap(nodes.map(([, key]) => key), marks));
  }
  if (asked.run === "bst" || asked.run === "avl") {
    let since = new Map<string, number>();
    return steps.map(({ nodes, now }, i) => {
      const all = withOdd(nodes);
      since = new Map(all.flatMap(([from, , links]) => links.flatMap((to, k) => { const key = `${from} ${k ? "right" : "left"} ${to}`; return to === null ? [] : [[key, since.get(key) ?? i] as const]; })));
      return tree(all, now, asked.run === "avl", since);
    });
  }
  if (asked.run === "linked-list" || asked.run === "reverse-list") return steps.map(({ nodes, now }) => chain(withOdd(nodes), now, asked.run === "reverse-list"));
  return null;
}
