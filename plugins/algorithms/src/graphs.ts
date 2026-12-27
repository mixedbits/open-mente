import type { Asked } from "./block.ts";
import { Recorder, row, times, type Mark, type Net, type Run } from "./record.ts";

type Graph = Extract<Asked, { run: "bfs" | "dfs" | "dijkstra" | "bellman-ford" }>;
interface Arc { from: string; to: string; weight: number }
/** Each edge as the code has it: one with no direction is there both ways. */
export const arcsOf = ({ edges }: Pick<Graph, "edges">): Arc[] =>
  edges.flatMap(({ from, to, weight, isOneWay }) => [{ from, to, weight }, ...(isOneWay ? [] : [{ from: to, to: from, weight }])]);
const nearOf = (graph: Graph) => {
  const arcs = arcsOf(graph);
  return (node: string) => arcs.filter(({ from }) => from === node).sort((a, b) => graph.nodes.indexOf(a.to) - graph.nodes.indexOf(b.to));
};

/** The nodes in a ring from the start on, in an order in which as few edges cross as can be, and those are short. */
function ring({ nodes, edges, start }: Graph): string[] {
  const n = nodes.length;
  const ends = edges.map(({ from, to }) => [nodes.indexOf(from), nodes.indexOf(to)] as const);
  const at: number[] = [];
  const order = [nodes.indexOf(start)];
  let [best, least] = [order, Infinity];
  const cost = () => {
    order.forEach((node, i) => (at[node] = i));
    let sum = 0;
    ends.forEach(([a, b], i) => {
      const [low, high] = [Math.min(at[a]!, at[b]!), Math.max(at[a]!, at[b]!)];
      sum += Math.min(high - low, n - high + low);
      const isInside = (end: number) => at[end]! > low && at[end]! < high;
      const isEnd = (end: number) => at[end] === low || at[end] === high;
      for (const [c, d] of ends.slice(0, i)) if (!isEnd(c) && !isEnd(d) && isInside(c) !== isInside(d)) sum += 100;
    });
    return sum;
  };
  const go = () => {
    if (order.length === n) {
      // The other way round is the same ring.
      const now = n > 2 && order[1]! > order[n - 1]! ? Infinity : cost();
      if (now < least) [best, least] = [[...order], now];
      return;
    }
    for (let node = 0; node < n; node++) {
      if (order.includes(node)) continue;
      order.push(node);
      go();
      order.pop();
    }
  };
  go();
  return best.map((i) => nodes[i]!);
}

/** Where each node stands: its number, and its place in the ring as a share of the room. */
export function spotsOf(graph: Graph): { id: number; value: string; x: number; y: number }[] {
  const order = ring(graph);
  return graph.nodes.map((node, id) => {
    const turn = Math.PI * (1 + (2 * order.indexOf(node)) / order.length);
    return { id, value: node, x: order.length === 1 ? 0.5 : 0.5 + Math.cos(turn) / 2, y: order.length === 1 ? 0.5 : 0.5 + Math.sin(turn) / 2 };
  });
}

/** Draws the graph at a step: what is in hand, what is done with, and the edges that led to a node. */
function drawer(graph: Graph, isWeighted: boolean) {
  const spots = spotsOf(graph);
  return (lit: string[], done: Iterable<string>, ledBy: Map<string, string>, looked?: Arc, dist?: Map<string, number>): Net => {
    const isDone = new Set(done);
    const isOn = (edge: Graph["edges"][number], from: string | undefined, to: string) => (edge.from === from && edge.to === to) || (!edge.isOneWay && edge.to === from && edge.from === to);
    return {
      as: "graph", name: "graph",
      nodes: spots.map((spot) => ({ ...spot, mark: lit.includes(spot.value) ? "lit" : isDone.has(spot.value) ? "done" : undefined, ...(dist ? { note: said(dist.get(spot.value)!), isTaken: isDone.has(spot.value) } : {}) })),
      links: graph.edges.map((edge) => {
        const mark: Mark | undefined = looked && isOn(edge, looked.from, looked.to) ? "lit" : [...ledBy].some(([to, from]) => isOn(edge, from, to)) ? "done" : undefined;
        return { from: graph.nodes.indexOf(edge.from), to: graph.nodes.indexOf(edge.to), mark, ...(edge.isOneWay ? { isOneWay: true } : {}), ...(isWeighted ? { weight: edge.weight } : {}) };
      }),
    };
  };
}
const said = (n: number) => (n === Infinity ? "∞" : String(n));
const padded = (graph: Graph, name: string, cells: string[], lit?: string) => row(name, graph.nodes.map((_, i) => cells[i] ?? null), { lit: (i) => cells[i] !== undefined && cells[i] === lit });
const NAMED = "Neighbors are looked at in the order of their names.";

const NO_MORE = "None: no more join";
export function breadthFirst(graph: Graph): Run {
  const r = new Recorder("bfs", "Edges looked at");
  const draw = drawer(graph, false);
  const near = nearOf(graph);
  const [order, queue, seen, ledBy] = [[] as string[], [graph.start], new Set([graph.start]), new Map<string, string>()];
  const show = (line: string, say: string, lit: string[] = [], looked?: Arc) =>
    r.step(line, say, [padded(graph, "queue", queue, lit[1]), padded(graph, "order", order, lit[0])], { net: draw(lit, order, ledBy, looked) });
  show("start", `Go out from ${graph.start}, nearest nodes first. The nodes that were seen wait in a queue. ${NAMED}`);
  while (queue.length) {
    if (queue.length > 1) r.decide({ ask: "Which node is taken next? Tap it.", pick: "n", right: `n:${graph.nodes.indexOf(queue[0]!)}`, rule: "A queue gives back the one that has waited longest." });
    const node = queue.shift()!;
    order.push(node);
    show("take", `${node} is first in the queue: it is taken out, and goes in the order.`, [node]);
    const all = near(node);
    const askNext = (from: number) => {
      const next = all.slice(from).find(({ to }) => !seen.has(to));
      if (from < all.length) r.decide({ ask: `Which node next to ${node} joins the queue${from ? " after that" : " first"}? Tap it.`, pick: "n", options: [NO_MORE], right: next ? `n:${graph.nodes.indexOf(next.to)}` : NO_MORE, rule: `Only a neighbor of ${node} that was never in the queue joins it. ${NAMED}` });
    };
    askNext(0);
    for (const [i, arc] of all.entries()) {
      r.count("Edges looked at");
      const isNew = !seen.has(arc.to);
      show("look", `Is ${arc.to} new? ${isNew ? "Yes." : "No, it was seen before."}`, [node, arc.to], arc);
      if (!isNew) continue;
      seen.add(arc.to);
      queue.push(arc.to);
      ledBy.set(arc.to, node);
      show("add", `${arc.to} joins the end of the queue.`, [node, arc.to]);
      askNext(i + 1);
    }
  }
  show("done", order.length < graph.nodes.length ? `The queue is empty. No path leads from ${graph.start} to the ${times(graph.nodes.length - order.length, "node")} left.` : "The queue is empty: every node was reached.");
  return { steps: r.steps, decisions: r.decisions, result: order.join(" ") };
}

const OVER = "None: it is over";
export function depthFirst(graph: Graph): Run {
  const r = new Recorder("dfs", "Edges looked at");
  const draw = drawer(graph, false);
  const near = nearOf(graph);
  const [order, calls, ledBy] = [[] as string[], [] as string[], new Map<string, string>()];
  const show = (line: string, say: string, lit: string[] = [], looked?: Arc) =>
    r.step(line, say, [padded(graph, "calls", calls, lit[0]), padded(graph, "order", order, lit[0])], { net: draw(lit, order, ledBy, looked) });
  /** What is visited next, worked out before the run goes there. */
  const nextOf = () => calls.toReversed().flatMap((node) => near(node)).find(({ to }) => !order.includes(to))?.to;
  const visit = (node: string) => {
    const from = calls.at(-1);
    calls.push(node);
    order.push(node);
    if (from) ledBy.set(node, from);
    show("visit", `${from ? `On to ${node}` : `Begin at ${node}`}: it goes in the order.`, [node]);
    if (graph.nodes.length > 1) {
      const next = nextOf();
      r.decide({ ask: `Which node is visited after ${node}? Tap it.`, pick: "n", options: [OVER], right: next ? `n:${graph.nodes.indexOf(next)}` : OVER, rule: `It goes on to the first neighbor of ${node} that isn't in the order yet. If there is none, it goes back to the call before, and looks there.` });
    }
    for (const arc of near(node)) {
      r.count("Edges looked at");
      const isNew = !order.includes(arc.to);
      show("look", `Is ${arc.to} new? ${isNew ? "Yes: go there at once, and see to the rest later." : "No, it is in the order."}`, [node, arc.to], arc);
      if (isNew) visit(arc.to);
    }
    show("back", from ? `Nothing new is left next to ${node}: back to ${from}.` : `Nothing new is left next to ${node}, where it began: it is over.${order.length < graph.nodes.length ? ` No path leads to the ${times(graph.nodes.length - order.length, "node")} left.` : ""}`, [node]);
    calls.pop();
  };
  show("start", `Go as deep as you can from ${graph.start}, then come back. calls has the nodes it will come back to. ${NAMED}`);
  visit(graph.start);
  return { steps: r.steps, decisions: r.decisions, result: order.join(" ") };
}

const distances = (dist: Map<string, number>) => [...dist].map(([node, n]) => `${node} ${n === Infinity ? "inf" : n}`).join(", ");
const CUT_OFF = "None: no path leads to the rest";
export function dijkstra(graph: Graph): Run {
  const r = new Recorder("dijkstra", "Edges looked at");
  const draw = drawer(graph, true);
  const near = nearOf(graph);
  const dist = new Map(graph.nodes.map((node) => [node, node === graph.start ? 0 : Infinity]));
  const left = [...graph.nodes];
  const ledBy = new Map<string, string>();
  const show = (line: string, say: string, lit: string[] = [], looked?: Arc) => r.step(line, say, [], { net: draw(lit, graph.nodes.filter((node) => !left.includes(node)), ledBy, looked, dist) });
  show("start", `Find how far each node is from ${graph.start}. The number beside a node is the shortest way found so far: 0 for ${graph.start}, ∞ for the others.`);
  while (left.length) {
    const least = Math.min(...left.map((node) => dist.get(node)!));
    const node = left.find((each) => dist.get(each) === least)!;
    if (left.length < graph.nodes.length) {
      const others = least === Infinity ? [] : left.filter((each) => each !== node && dist.get(each) === least).map((each) => `n:${graph.nodes.indexOf(each)}`);
      r.decide({ ask: "Which node is taken next? Tap it.", pick: "n", options: [CUT_OFF], right: least === Infinity ? CUT_OFF : `n:${graph.nodes.indexOf(node)}`, ...(others.length ? { fine: others, note: "It is just as near. The code takes the first by name." } : {}), rule: "Of the nodes not taken yet, the one with the least distance. ∞ means that no way there was found." });
    }
    if (least === Infinity) {
      show("cut", `What is left can't be reached from ${graph.start}: it stops.`);
      break;
    }
    left.splice(left.indexOf(node), 1);
    show("nearest", `Of the nodes left, ${node} is the nearest, at ${least}. No other way there can be shorter, so that is final.`, [node]);
    for (const arc of near(node)) {
      const old = dist.get(arc.to)!;
      const now = least + arc.weight;
      if (left.includes(arc.to) && old !== Infinity) {
        const options = [...new Set([old, now, arc.weight])].sort((a, b) => a - b).map(String);
        if (options.length > 1) r.decide({ ask: `Next: the edge from ${node} to ${arc.to}. What is the distance of ${arc.to} after it?`, options, right: String(Math.min(old, now)), rule: `Add the weight of the edge to the distance of ${node}. It counts only if that is less than what ${arc.to} has.` });
      }
      r.count("Edges looked at");
      show("compare", `Is ${least} + ${arc.weight} = ${now} less than the ${said(old)} of ${arc.to}? ${now < old ? "Yes." : "No."}`, [node, arc.to], arc);
      if (now >= old) continue;
      dist.set(arc.to, now);
      ledBy.set(arc.to, node);
      show("better", `The shortest way to ${arc.to} so far is through ${node}: ${now}.`, [node, arc.to]);
    }
  }
  if (!left.length) show("done", "Every node is taken, so every distance is final.");
  return { steps: r.steps, decisions: r.decisions, result: distances(dist) };
}

const SETTLED = "None: nothing more changes in this pass";
export function bellmanFord(graph: Graph): Run {
  const r = new Recorder("bellman-ford", "Edges looked at", "Passes");
  const draw = drawer(graph, true);
  const arcs = arcsOf(graph);
  const todo = arcs.map(({ from, to, weight }) => `${from}>${to} ${weight}`);
  const dist = new Map(graph.nodes.map((node) => [node, node === graph.start ? 0 : Infinity]));
  const ledBy = new Map<string, string>();
  const show = (line: string, say: string, lit: string[] = [], looked?: Arc) => r.step(line, say, [], { net: draw(lit, [], ledBy, looked, dist) });
  show("start", `Find how far each node is from ${graph.start}, where a weight may be less than 0. Each pass goes through every edge, in the order above.`);
  for (const pass of graph.nodes.keys()) {
    r.doing = undefined;
    r.count("Passes");
    show("pass", `Pass ${pass + 1}: go through every edge${pass ? " again, since the last pass changed something" : ""}.`);
    const askNext = (from: number) => {
      const next = arcs.slice(from).find((arc) => dist.get(arc.from)! + arc.weight < dist.get(arc.to)!);
      r.decide({ ask: `Which node's distance changes ${from ? "next" : "first"} in this pass? Tap it.`, pick: "n", options: [SETTLED], right: next ? `n:${graph.nodes.indexOf(next.to)}` : SETTLED, rule: "Go through the edges in their order. An edge changes the distance of the node it leads to if the way through it is shorter. From ∞ no way goes on." });
    };
    askNext(0);
    let isChanged = false;
    for (const [i, arc] of arcs.entries()) {
      r.doing = i;
      const [from, old] = [dist.get(arc.from)!, dist.get(arc.to)!];
      const now = from + arc.weight;
      r.count("Edges looked at");
      show("compare", `Is ${said(from)} ${arc.weight < 0 ? "-" : "+"} ${Math.abs(arc.weight)}${from === Infinity ? "" : ` = ${now}`} less than the ${said(old)} of ${arc.to}? ${now < old ? "Yes." : "No."}`, [arc.from, arc.to], arc);
      if (now >= old) continue;
      isChanged = true;
      dist.set(arc.to, now);
      ledBy.set(arc.to, arc.from);
      show("better", `The shortest way to ${arc.to} so far is through ${arc.from}: ${now}.`, [arc.from, arc.to]);
      if (i + 1 < arcs.length) askNext(i + 1);
    }
    r.doing = undefined;
    if (!isChanged) {
      show("done", "This pass changed nothing, so every distance is final.");
      return { steps: r.steps, decisions: r.decisions, result: distances(dist), todo };
    }
  }
  show("cycle", `Pass ${graph.nodes.length}, as many as there are nodes, and it still changed something. Some cycle adds up to less than 0: going round it again is always shorter, so the nodes it leads to have no shortest way.`);
  return { steps: r.steps, decisions: r.decisions, result: "None", todo };
}
