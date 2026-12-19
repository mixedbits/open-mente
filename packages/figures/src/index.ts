import { renderChart } from "./charts.ts";
import { renderDiagram } from "./diagram.ts";
import { renderIllustration } from "./figure/render.ts";
import { Report } from "./report.ts";
import { renderSequence } from "./sequence.ts";
import { renderSolid } from "./solid/render.ts";
import { type FigureSpec, readSpec } from "./spec.ts";
import { hashId, isPlainId } from "./svg.ts";
import { READABLE, type Theme, themeOf, TYPE } from "./theme.ts";

/**
 * Figures from a JSON spec: diagrams (architecture, state, flow, sequence), charts, and illustrations, all drawn
 * from one theme as one SVG string. `README.md` is the spec as a model is told to write it; `help.ts` has the same
 * text as a string for a prompt.
 */
export { FIGURES_BRIEF, FIGURES_HELP } from "./help.ts";
export { LIMITS } from "./limits.ts";
export { mountSolid } from "./solid/mount.ts";
export type { Mounted, MountOptions, TurnHost } from "./solid/mount.ts";
export { parseSpec } from "./spec.ts";
export type { FigureSpec } from "./spec.ts";
export { DARK, LIGHT } from "./theme.ts";
export type { Theme } from "./theme.ts";

export interface RenderOptions {
  theme?: "light" | "dark";
  /**
   * The width the figure will be shown at, 860 by default. A diagram too wide for it is laid out the other way if
   * that is narrower, a chart is drawn narrower, and an illustration is laid out to it exactly (under 560 its labels
   * go in a numbered key below).
   */
  maxWidth?: number;
  /** A prefix for the ids inside the SVG; by default one made from the spec, so figures on one page do not clash. */
  id?: string;
}

export type RenderResult =
  | {
      ok: true;
      svg: string;
      width: number;
      height: number;
      /** What in the spec was ignored, left out, replaced or repaired. */
      warnings: string[];
      /**
       * What makes the picture wrong to show as it is: something the spec asked for was left out, is cut or is
       * hidden, or the text is too small to read at `maxWidth`.
       */
      mustFix: string[];
      /** What could be better in a picture that can be shown as it is. */
      advice: string[];
      /** Every warning and note once: all a revised spec could fix. */
      notes: string[];
    }
  | { ok: false; errors: string[]; warnings: string[] };

interface Drawn {
  svg: string;
  width: number;
  height: number;
}

const DEFAULT_WIDTH = 860;

function drawSpec(spec: FigureSpec, theme: Theme, id: string, maxWidth: number, report: Report): Drawn {
  if (spec.type === "figure") return renderIllustration(spec, theme, id, maxWidth, report);
  if (spec.type === "solid") return renderSolid(spec, theme, id, maxWidth, report);
  if ("nodes" in spec) return renderDiagram(spec, theme, id, maxWidth, report);
  if ("participants" in spec) return renderSequence(spec, theme, id, maxWidth, report);
  return renderChart(spec, theme, id, maxWidth, report);
}

const TOO_WIDE_ADVICE = {
  graph: "use fewer nodes or shorter labels",
  sequence: "use fewer participants or shorter labels",
  other: "simplify it",
} as const;

function tooWideAdvice(spec: FigureSpec): string {
  if ("nodes" in spec) return TOO_WIDE_ADVICE.graph;
  if ("participants" in spec) return TOO_WIDE_ADVICE.sequence;
  return TOO_WIDE_ADVICE.other;
}

/**
 * A figure wider than the width it will be shown at is scaled down to fit, and its text with it. Says so when a
 * node's label would come out too small to read.
 */
function noteIfShrunk(spec: FigureSpec, drawn: Drawn, maxWidth: number, report: Report): void {
  if (drawn.width <= maxWidth) return;
  const shown = (TYPE.node * maxWidth) / drawn.width;
  if (shown >= READABLE) return;
  const size = Math.round(shown * 10) / 10;
  report.must("figure", `is ${Math.round(drawn.width)} px wide; shown at ${maxWidth} px its text would be ${size} px (under ${READABLE} px): ${tooWideAdvice(spec)}`);
}

/** A figure more than this many times as tall as the width it is shown at runs well past one screen. */
const TALL = 1.75;

/** Says when a figure, fitted to the width it is shown at, is much taller than a card. */
function noteIfTall(spec: FigureSpec, drawn: Drawn, maxWidth: number, report: Report): void {
  const shownHeight = drawn.height * Math.min(1, maxWidth / drawn.width);
  if (shownHeight <= maxWidth * TALL) return;
  report.note("figure", `is ${Math.round(shownHeight)} px tall at ${maxWidth} px wide, more than a screen: ${tooTallAdvice(spec)}`);
}

function tooTallAdvice(spec: FigureSpec): string {
  if (spec.type === "figure") return "use fewer panels or fewer labels";
  if ("nodes" in spec) return "use fewer nodes, or split it into two diagrams";
  if ("participants" in spec) return "use fewer messages, or split it into two diagrams";
  return "simplify it";
}

function widthOf(options: RenderOptions): number {
  const given = options.maxWidth;
  if (given === undefined || !Number.isFinite(given) || given <= 0) return DEFAULT_WIDTH;
  return Math.round(given);
}

/**
 * Draws a figure of any kind from a spec (JSON text, or the value parsed from it) as an SVG string. Never throws on
 * a bad spec: it answers with the errors, worded for whoever wrote the spec to fix it.
 */
export function renderFigure(input: unknown, options: RenderOptions = {}): RenderResult {
  const report = new Report();
  const spec = readSpec(input, report);
  if (spec === undefined) return { ok: false, errors: report.errors, warnings: report.warnings };
  const themeName = options.theme === "dark" ? "dark" : "light";
  let id = options.id;
  if (id === undefined || !isPlainId(id)) {
    const source = typeof input === "string" ? input : JSON.stringify(input);
    id = hashId(source + themeName);
  }
  const maxWidth = widthOf(options);
  const drawn = drawSpec(spec, themeOf(themeName), id, maxWidth, report);
  noteIfShrunk(spec, drawn, maxWidth, report);
  noteIfTall(spec, drawn, maxWidth, report);
  const { svg, width, height } = drawn;
  const { warnings, mustFix, advice, notes } = report;
  return { ok: true, svg, width, height, warnings, mustFix, advice, notes };
}

/**
 * Whether a figure should go back to whoever wrote its spec: it was refused, or it was drawn but is wrong to show
 * as it is. Advice alone is not worth another round: a live run with a real model showed revising on it changes
 * little and sometimes loses content.
 */
export function needsRevision(result: RenderResult): boolean {
  if (!result.ok) return true;
  return result.mustFix.length > 0;
}
