import { renderChart } from "./charts.ts";
import { renderDiagram } from "./diagram.ts";
import { renderSequence } from "./sequence.ts";
import { type FigureSpec, parseSpec } from "./spec.ts";
import { hashId } from "./svg.ts";
import { themeOf } from "./theme.ts";

export { LIMITS, parseSpec } from "./spec.ts";
export type { FigureSpec } from "./spec.ts";
export { DARK, LIGHT } from "./theme.ts";
export type { Theme } from "./theme.ts";

export interface RenderOptions {
  theme?: "light" | "dark";
  /** The width the figure will be shown at: a diagram too wide for it is laid out the other way if that is narrower. */
  maxWidth?: number;
  /** A prefix for the ids inside the SVG; by default one made from the spec, so figures on one page do not clash. */
  id?: string;
}

export type RenderResult =
  | { ok: true; svg: string; width: number; height: number; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

function renderSpec(spec: FigureSpec, options: RenderOptions, id: string, warnings: string[]): { svg: string; width: number; height: number } {
  const theme = themeOf(options.theme ?? "light");
  const maxWidth = options.maxWidth ?? 860;
  if ("nodes" in spec) return renderDiagram(spec, theme, id, maxWidth);
  if ("participants" in spec) return renderSequence(spec, theme, id);
  return renderChart(spec, theme, id, maxWidth, warnings);
}

/**
 * Draws a figure from a spec (JSON text, or the value parsed from it) as an SVG string. Never throws on a bad spec:
 * it answers with the errors, worded for whoever wrote the spec to fix it.
 */
export function renderFigure(input: unknown, options: RenderOptions = {}): RenderResult {
  const parsed = parseSpec(input);
  if (parsed.spec === undefined) return { ok: false, errors: parsed.errors, warnings: parsed.warnings };
  let seed = "";
  if (options.id === undefined) seed = typeof input === "string" ? input : JSON.stringify(input);
  const id = options.id ?? hashId(seed + (options.theme ?? "light"));
  const drawn = renderSpec(parsed.spec, options, id, parsed.warnings);
  return { ok: true, ...drawn, warnings: parsed.warnings };
}
