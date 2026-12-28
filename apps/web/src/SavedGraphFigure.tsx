import { useCallback } from "react";
import type { SavedGraph } from "./api/graphs.ts";
import { readGraphs } from "./graph.ts";
import type { GraphBlock } from "./graphBlock.ts";
import GraphFigure from "./GraphFigure.tsx";
import { savedBody } from "./graphSaved.ts";
import { sliderLetters, withSliders } from "./graphSliders.ts";

/**
 * A saved graph drawn where the Graph tab isn't (on a worksheet, GC6): read as the Graph tab reads it (it is the
 * learner's own text, so inequalities, restrictions, f'(x) and the rest are drawn), with its sliders at the values it
 * was saved at, and drawn as a tutor's graph is. What can't be read is shown as written.
 */
export function savedSpec(g: SavedGraph): GraphBlock | null {
  const values = Object.fromEntries(Object.entries(g.sliders).map(([letter, s]) => [letter, s]));
  let items: GraphBlock["items"];
  try {
    items = readGraphs(withSliders(g.text, sliderLetters(g.text), values));
  } catch {
    return null;
  }
  const first = items[0]!.parsed.graph;
  let kind: GraphBlock["kind"] = "plane";
  if (first.kind === "polar") kind = "polar";
  else if (first.kind === "surface" || first.kind === "implicit3") kind = "space";
  return { title: g.title, range: g.range, ranged: false, kind, items, left: [] };
}

export default function SavedGraphFigure({ graph }: { graph: SavedGraph }) {
  const read = useCallback(() => savedSpec(graph), [graph]);
  return <GraphFigure block={savedBody(graph)} read={read} />;
}
