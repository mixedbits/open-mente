import type { GraphPlace, SavedGraph } from "./api/graphs.ts";

/**
 * Saved graphs as text (GC6). Kept free of the graph reader (and so of mathjs), so the pages that show saved graphs
 * or quote one to the tutor don't load it.
 */

/** A range of x. */
interface Span {
  min: number;
  max: number;
}

/**
 * A graph from the Graph tab as a graph block, the form a tutor's reply and a lesson draw graphs in: its title, the
 * sliders' values as values, its lines, and its range of x. It goes to the tutor with a question about it, and draws
 * a saved graph on a worksheet.
 */
export function graphBlockOf(text: string, range: Span, values: Record<string, number>, title?: string): string {
  return ["```graph", graphBody(text, range, values, title), "```"].join("\n");
}

/** What goes between a graph block's fences. */
function graphBody(text: string, range: Span, values: Record<string, number>, title?: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const given = Object.entries(values).map(([letter, value]) => `${letter} = ${value}`);
  const head = title ? [`title: ${title}`] : [];
  // A polar curve goes once round in the Graph tab, whatever the range: a block's range would draw it over that range.
  const polar = lines.some((l) => /^r\s*(?:\(\s*theta\s*\))?\s*=/.test(l));
  const span = polar ? [] : [`from ${range.min} to ${range.max}`];
  return [...head, ...given, ...lines, ...span].join("\n");
}

/** Is this quote a graph block (a graph asked about)? */
export function isGraphBlock(quote: string | null): boolean {
  return !!quote && quote.trimStart().startsWith("```graph");
}

/** Where a saved graph is kept, in words, as seen from a lesson (or from no lesson). */
export function placeSaid(g: Pick<SavedGraph, "place" | "sessionId">, sessionId: string | null): string {
  const said: Record<GraphPlace, string> = { lesson: "with a lesson", notebook: "in the notebook", goal: "with the goal" };
  if (g.place === "lesson" && sessionId && g.sessionId === sessionId) return "with this lesson";
  return said[g.place];
}

/** A saved graph as the inside of a graph block, to draw it on a worksheet: its sliders at the values they were saved at. */
export function savedBody(g: SavedGraph): string {
  const values = Object.fromEntries(Object.entries(g.sliders).map(([letter, s]) => [letter, s.value]));
  return graphBody(g.text, g.range, values, g.title);
}
