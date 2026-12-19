import { CAPTION_GAP, type Rendered } from "./diagram.ts";
import { type LineMark, mark, markKey, marking, markLine } from "./motion/marks.ts";
import { compile, type Fn } from "./expr.ts";
import { caption, heading, openFigure, textAt } from "./paint.ts";
import { quoted, type Report } from "./report.ts";
import { formatNumber, formatPlain, niceTicks, type Ticks } from "./scale.ts";
import type { ChartSeries, ChartSpec } from "./spec.ts";
import { n } from "./svg.ts";
import { measure, truncate } from "./text.ts";
import { SPACE, type Theme, TYPE } from "./theme.ts";

/**
 * Charts. The marks follow a few fixed rules so every chart reads as one family: thin bars with a rounded data end
 * and a square foot, 2 px lines, dots ringed in the surface colour, hairline gridlines, text only ever in the text
 * colours (a coloured mark beside it says which series it is), and a legend unless every line is named at its end.
 */

const WIDTH = 680;
const PLOT_HEIGHT = 300;
const BAR_MAX = 26;
const TICK_GAP = 8;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LegendItem {
  name: string;
  colour: string;
  mark: "swatch" | "line" | "dot";
}

interface Shell {
  parts: string[];
  plot: Rect;
  width: number;
  height: number;
}

interface ShellOptions {
  legend: LegendItem[];
  leftRoom: number;
  rightRoom: number;
  /** Whether a line of tick labels runs under the plot. */
  xTicks: boolean;
  plotHeight: number;
  width: number;
}

function colourOf(theme: Theme, index: number): string {
  return theme.series[index] ?? theme.seriesOther;
}

/** The colour of a chart's series: the one it asked for by name, or the theme's next. */
function seriesColour(theme: Theme, series: readonly ChartSeries[], index: number): string {
  const hue = series[index]?.hue;
  if (hue !== undefined) return theme.hues[hue].solid;
  return colourOf(theme, index);
}

function paintLegendMark(item: LegendItem, x: number, y: number): string {
  if (item.mark === "line") {
    return `<path d="M${n(x)} ${n(y)}h14" stroke="${item.colour}" stroke-width="2.5" stroke-linecap="round"/>`;
  }
  if (item.mark === "dot") return `<circle cx="${n(x + 7)}" cy="${n(y)}" r="4.5" fill="${item.colour}"/>`;
  return `<rect x="${n(x + 2)}" y="${n(y - 5)}" width="10" height="10" rx="2.5" fill="${item.colour}"/>`;
}

/** The legend as rows of marks and names, wrapping at `width`. Returns its height. */
function paintLegend(theme: Theme, items: LegendItem[], x: number, y: number, width: number, parts: string[]): number {
  if (items.length === 0) return 0;
  let cx = x;
  let cy = y + 8;
  for (let k = 0; k < items.length; k++) {
    const item = items[k]!;
    const name = truncate(item.name, 180, TYPE.legend);
    const w = 20 + measure(name, TYPE.legend) + 18;
    if (cx > x && cx + w - 18 > x + width) {
      cx = x;
      cy += 20;
    }
    // A legend lists every series in order, so an entry's place is its series'.
    parts.push(mark(`s${k}`, paintLegendMark(item, cx, cy) + textAt(cx + 20, cy, name, { size: TYPE.legend, fill: theme.textMuted })));
    cx += w;
  }
  return cy - y + 8 + 14;
}

/** Opens a chart: heading, legend and the y axis caption, and works out where the plot sits. */
function openShell(spec: ChartSpec, theme: Theme, id: string, options: ShellOptions): Shell {
  const parts: string[] = [];
  const inner = options.width - 2 * SPACE.margin;
  const head = heading(theme, spec.title, spec.subtitle, SPACE.margin, SPACE.margin, inner);
  const body: string[] = [head.svg];
  let y = SPACE.margin + head.height;
  y += paintLegend(theme, options.legend, SPACE.margin, y - 4, inner, body);
  if (spec.yLabel !== "") {
    body.push(textAt(SPACE.margin, y + 5, spec.yLabel, { size: TYPE.caption, weight: 500, fill: theme.textFaint }));
    y += 20;
  }
  y += 6;
  const plot: Rect = {
    x: SPACE.margin + options.leftRoom,
    y,
    w: inner - options.leftRoom - options.rightRoom,
    h: options.plotHeight,
  };
  let bottom = y + options.plotHeight;
  if (options.xTicks) bottom += 24;
  if (spec.xLabel !== "") {
    body.push(textAt(plot.x + plot.w / 2, bottom + 10, spec.xLabel, { size: TYPE.caption, weight: 500, fill: theme.textFaint, anchor: "middle" }));
    bottom += 22;
  }
  if (spec.source !== "") {
    body.push(textAt(SPACE.margin, bottom + 14, truncate(spec.source, inner, TYPE.caption), { size: TYPE.caption, fill: theme.textFaint }));
    bottom += 22;
  }
  const foot = caption(theme, spec.caption, SPACE.margin, bottom + CAPTION_GAP - 4, inner);
  body.push(foot.svg);
  if (foot.height > 0) bottom += CAPTION_GAP + foot.height - 4;
  const height = bottom + SPACE.margin - 4;
  parts.push(openFigure(theme, { id, width: options.width, height, dots: false, label: spec.title || `${spec.type} chart` }));
  parts.push(body.join(""));
  return { parts, plot, width: options.width, height };
}

function closeShell(shell: Shell): Rendered {
  shell.parts.push("</svg>");
  return { svg: shell.parts.join(""), width: shell.width, height: shell.height };
}

interface Scale {
  ticks: Ticks;
  /** Pixels for a value. */
  at: (value: number) => number;
}

function yScaleOf(ticks: Ticks, plot: Rect): Scale {
  const span = ticks.high - ticks.low;
  return { ticks, at: (value) => plot.y + plot.h - ((value - ticks.low) / span) * plot.h };
}

function xScaleOf(ticks: Ticks, plot: Rect): Scale {
  const span = ticks.high - ticks.low;
  return { ticks, at: (value) => plot.x + ((value - ticks.low) / span) * plot.w };
}

function yTickLabels(ticks: Ticks, unit: string): string[] {
  const top = Math.max(Math.abs(ticks.low), Math.abs(ticks.high));
  return ticks.values.map((value) => formatNumber(value, ticks.step, top, unit));
}

function leftRoomFor(labels: string[]): number {
  let widestLabel = 0;
  for (const label of labels) widestLabel = Math.max(widestLabel, measure(label, TYPE.axis));
  return Math.ceil(widestLabel) + TICK_GAP + 2;
}

/** Horizontal gridlines with their values at the left; the line at zero (or the foot of the plot) is the axis. */
function paintYAxis(theme: Theme, shell: Shell, scale: Scale, labels: string[]): void {
  const { plot, parts } = shell;
  const hasZero = scale.ticks.low <= 0 && scale.ticks.high >= 0;
  const base = hasZero ? 0 : scale.ticks.low;
  for (let k = 0; k < scale.ticks.values.length; k++) {
    const value = scale.ticks.values[k]!;
    const y = Math.round(scale.at(value)) + 0.5;
    const isBase = Math.abs(value - base) < scale.ticks.step * 1e-6;
    parts.push(`<path d="M${n(plot.x)} ${n(y)}h${n(plot.w)}" stroke="${isBase ? theme.axis : theme.grid}" stroke-width="1"/>`);
    parts.push(textAt(plot.x - TICK_GAP, y, labels[k] ?? "", { size: TYPE.axis, fill: theme.textMuted, anchor: "end" }));
  }
}

/** Values along the x axis, with a faint vertical gridline at each when `grid` is set. */
function paintXAxis(theme: Theme, shell: Shell, scale: Scale, grid: boolean): void {
  const { plot, parts } = shell;
  for (const value of scale.ticks.values) {
    const x = Math.round(scale.at(value)) + 0.5;
    if (grid) parts.push(`<path d="M${n(x)} ${n(plot.y)}v${n(plot.h)}" stroke="${theme.grid}" stroke-width="1"/>`);
    parts.push(textAt(x, plot.y + plot.h + 14, formatPlain(value, scale.ticks.step), { size: TYPE.axis, fill: theme.textMuted, anchor: "middle" }));
  }
}

/** Category names under their bands; when they would run into each other, only every few are written. */
function paintBandLabels(theme: Theme, shell: Shell, names: string[], centre: (index: number) => number, band: number, report: Report): void {
  let widestName = 0;
  const shown = names.map((name) => truncate(name, 110, TYPE.axis));
  for (const name of shown) widestName = Math.max(widestName, measure(name, TYPE.axis));
  const every = Math.max(1, Math.ceil((widestName + 10) / Math.max(1, band)));
  if (every > 1 && names.length > 1) {
    report.note("x", `the names would run into each other, so only every ${ordinal(every)} is written; use shorter names or fewer of them`);
  }
  for (let k = 0; k < shown.length; k += every) {
    shell.parts.push(
      textAt(centre(k), shell.plot.y + shell.plot.h + 14, shown[k] ?? "", { size: TYPE.axis, fill: theme.textMuted, anchor: "middle" }),
    );
  }
}

function ordinal(count: number): string {
  if (count === 2) return "second";
  if (count === 3) return "third";
  return `${count}th`;
}

function extentOf(values: Iterable<number>): [number, number] {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!Number.isFinite(low)) return [0, 1];
  return [low, high];
}

function namesOf(series: ChartSeries[]): string[] {
  return series.map((entry, k) => entry.name || `Series ${k + 1}`);
}

/** A bar from `from` to `to` (pixels down the page) with its data end rounded and its foot square. */
function barPath(x: number, from: number, to: number, w: number, roundEnd: boolean): string {
  const r = roundEnd ? Math.min(4, w / 2, Math.abs(to - from)) : 0;
  const dir = to < from ? -1 : 1;
  // From the foot's left, along to the data end, round its two corners, and back.
  return (
    `M${n(x)} ${n(from)}V${n(to - dir * r)}Q${n(x)} ${n(to)} ${n(x + r)} ${n(to)}H${n(x + w - r)}` +
    `Q${n(x + w)} ${n(to)} ${n(x + w)} ${n(to - dir * r)}V${n(from)}z`
  );
}

function renderBar(spec: ChartSpec, theme: Theme, id: string, width: number, report: Report): Rendered {
  const series = spec.series;
  const count = Math.max(spec.categories.length, ...series.map((entry) => entry.values.length));
  const categories: string[] = [];
  for (let k = 0; k < count; k++) categories.push(spec.categories[k] ?? String(k + 1));

  // The scale covers each bar, or each stack's two ends when stacked.
  const ends: number[] = [0];
  for (let k = 0; k < count; k++) {
    let up = 0;
    let down = 0;
    for (const entry of series) {
      const value = entry.values[k] ?? 0;
      if (!spec.stacked) ends.push(value);
      else if (value >= 0) up += value;
      else down += value;
    }
    ends.push(up, down);
  }
  const [low, high] = extentOf(ends);
  const ticks = niceTicks(low, high, 5);
  const labels = yTickLabels(ticks, spec.unit);
  const names = namesOf(series);
  const legend: LegendItem[] = series.length > 1 ? names.map((name, k) => ({ name, colour: seriesColour(theme, series, k), mark: "swatch" as const })) : [];
  const shell = openShell(spec, theme, id, { legend, leftRoom: leftRoomFor(labels), rightRoom: 4, xTicks: true, plotHeight: PLOT_HEIGHT, width });
  const { plot, parts } = shell;
  const scale = yScaleOf(ticks, plot);
  paintYAxis(theme, shell, scale, labels);

  const band = plot.w / Math.max(1, count);
  const perBand = spec.stacked ? 1 : Math.max(1, series.length);
  const gap = 2;
  const barWidth = Math.max(2, Math.min(BAR_MAX, (band * 0.72 - gap * (perBand - 1)) / perBand));
  const groupWidth = barWidth * perBand + gap * (perBand - 1);
  const zero = scale.at(0);
  const top = Math.max(Math.abs(ticks.low), Math.abs(ticks.high));
  // Values are written on the bars only when there are few enough to read.
  const labelled = !spec.stacked && count * perBand <= 12;
  const valueLabels: string[] = [];
  for (let s = 0; s < series.length; s++) markKey(`s${s}`);
  for (let k = 0; k < count; k++) {
    const left = plot.x + band * k + (band - groupWidth) / 2;
    let up = zero;
    let down = zero;
    for (let s = 0; s < series.length; s++) {
      const value = series[s]!.values[k];
      if (value === undefined || value === 0) continue;
      const colour = seriesColour(theme, series, s);
      if (spec.stacked) {
        const from = value >= 0 ? up : down;
        const to = from - (value / (ticks.high - ticks.low)) * plot.h;
        if (value >= 0) up = to;
        else down = to;
        // A 2 px gap in the surface colour separates one segment from the next.
        let shrink = 0;
        if (Math.abs(to - from) > 3) shrink = value >= 0 ? 1 : -1;
        const isEnd = isLastOfStack(series, s, k, value >= 0);
        const segment = `<path d="${barPath(left, from - shrink, to + (isEnd ? 0 : shrink), barWidth, isEnd)}" fill="${colour}"/>`;
        // A segment grows from where it stands on the one beneath it.
        parts.push(mark(`s${s}~${k}`, segment, { parent: `s${s}`, when: "with", reveal: "grow", origin: { x: left, y: from } }));
        continue;
      }
      const x = left + s * (barWidth + gap);
      const to = scale.at(value);
      const bar = `<path d="${barPath(x, zero, to, barWidth, true)}" fill="${colour}"/>`;
      // A bar grows from the axis it stands on.
      parts.push(mark(`s${s}~${k}`, bar, { parent: `s${s}`, when: "with", reveal: "grow", origin: { x, y: zero } }));
      if (labelled) {
        const text = formatNumber(value, ticks.step / 10, top, spec.unit);
        const y = value >= 0 ? to - 9 : to + 10;
        if (measure(text, TYPE.caption, 500) <= barWidth + gap + 14) {
          const valueLabel = textAt(x + barWidth / 2, y, text, { size: TYPE.caption, weight: 500, fill: theme.textMuted, anchor: "middle" });
          valueLabels.push(mark(`s${s}~t`, valueLabel, { parent: `s${s}`, when: "after" }));
        }
      }
    }
  }
  if (spec.stacked && count <= 12) {
    // A stack is read by its total; the segments are read against each other.
    for (let k = 0; k < count; k++) {
      let total = 0;
      let up = 0;
      for (const entry of series) {
        const value = entry.values[k] ?? 0;
        total += value;
        if (value > 0) up += value;
      }
      const text = formatNumber(total, ticks.step / 10, top, spec.unit);
      const totalLabel = textAt(plot.x + band * (k + 0.5), scale.at(up) - 9, text, { size: TYPE.caption, weight: 500, fill: theme.textMuted, anchor: "middle" });
      // A total is only true once the last of its stack is there.
      const lastSeries = series.length - 1;
      valueLabels.push(mark(`s${lastSeries}~t`, totalLabel, { parent: `s${lastSeries}`, when: "after" }));
    }
  }
  parts.push(valueLabels.join(""));
  paintBandLabels(theme, shell, categories, (k) => plot.x + band * (k + 0.5), band, report);
  return closeShell(shell);
}

/** Whether series `s` is the last non-empty segment on its side of the stack at `k`: that one gets the rounded end. */
function isLastOfStack(series: ChartSeries[], s: number, k: number, positive: boolean): boolean {
  for (let later = s + 1; later < series.length; later++) {
    const value = series[later]!.values[k];
    if (value === undefined || value === 0) continue;
    if (value > 0 === positive) return false;
  }
  return true;
}

interface Trace {
  name: string;
  colour: string;
  /** Runs of points joined by a line; a gap in the data starts a new run. */
  runs: { x: number; y: number }[][];
}

/** How wide a stroke along a chart's line covers the line and the dots on it. */
const LINE_COVER = 14;

function lengthOfRun(run: { x: number; y: number }[]): number {
  let length = 0;
  for (let k = 1; k < run.length; k++) length += Math.hypot(run[k]!.x - run[k - 1]!.x, run[k]!.y - run[k - 1]!.y);
  return length;
}

function linePath(run: { x: number; y: number }[]): string {
  let path = "";
  for (let k = 0; k < run.length; k++) path += `${k === 0 ? "M" : "L"}${n(run[k]!.x)} ${n(run[k]!.y)}`;
  return path;
}

function lastPoint(trace: Trace): { x: number; y: number } | undefined {
  const run = trace.runs[trace.runs.length - 1];
  return run?.[run.length - 1];
}

/** Whether every trace can be named at its end: few of them, and their ends far enough apart to tell the names apart. */
function endsAreClear(ends: number[]): boolean {
  if (ends.length < 2 || ends.length > 5) return false;
  const sorted = [...ends].sort((p, q) => p - q);
  for (let k = 1; k < sorted.length; k++) {
    if (sorted[k]! - sorted[k - 1]! < 15) return false;
  }
  return true;
}

function paintEndLabels(theme: Theme, shell: Shell, traces: Trace[]): void {
  traces.forEach((trace, s) => {
    const end = lastPoint(trace);
    if (end === undefined) return;
    const y = Math.max(shell.plot.y + 6, Math.min(shell.plot.y + shell.plot.h - 6, end.y));
    const dot = `<circle cx="${n(end.x)}" cy="${n(end.y)}" r="4" fill="${trace.colour}" stroke="${theme.canvas}" stroke-width="2"/>`;
    const name = textAt(end.x + 10, y, trace.name, { size: TYPE.legend, weight: 500, fill: theme.text });
    shell.parts.push(mark(`s${s}~t`, dot + name, { parent: `s${s}`, when: "after" }));
  });
}

function renderLine(spec: ChartSpec, theme: Theme, id: string, width: number, report: Report): Rendered {
  const area = spec.type === "area";
  const stacked = area && spec.stacked;
  const names = namesOf(spec.series);
  const usesPoints = spec.series.every((entry) => entry.values.length === 0) && spec.series.some((entry) => entry.points.length > 0);
  const count = Math.max(spec.categories.length, spec.xValues.length, ...spec.series.map((entry) => entry.values.length));
  const numericX = usesPoints || spec.xValues.length > 0;

  // Each series as (x, y) in data terms, y stacked on those before it when stacked.
  const data: { x: number; y: number; base: number }[][][] = [];
  const running: number[] = [];
  for (const entry of spec.series) {
    const runs: { x: number; y: number; base: number }[][] = [];
    let run: { x: number; y: number; base: number }[] = [];
    if (usesPoints) {
      const sorted = [...entry.points].sort((p, q) => p.x - q.x);
      for (const point of sorted) run.push({ x: point.x, y: point.y, base: 0 });
    } else {
      for (let k = 0; k < count; k++) {
        const value = entry.values[k];
        if (value === undefined) {
          if (run.length > 0) runs.push(run);
          run = [];
          continue;
        }
        const base = stacked ? (running[k] ?? 0) : 0;
        if (stacked) running[k] = base + value;
        run.push({ x: spec.xValues[k] ?? k, y: base + value, base });
      }
    }
    if (run.length > 0) runs.push(run);
    data.push(runs);
  }
  const ys: number[] = [];
  const xs: number[] = [];
  for (const runs of data) {
    for (const run of runs) {
      for (const point of run) {
        ys.push(point.y);
        xs.push(point.x);
      }
    }
  }
  let [low, high] = extentOf(ys);
  // An area is read from zero; a line may leave it out when the values sit far from it.
  if (area || (low > 0 && low < high * 0.6)) low = Math.min(0, low);
  if (area) high = Math.max(0, high);
  const ticks = niceTicks(low, high, 5);
  const labels = yTickLabels(ticks, spec.unit);

  const endYs = data.map((runs) => {
    const run = runs[runs.length - 1];
    const value = run?.[run.length - 1]?.y ?? 0;
    return PLOT_HEIGHT - ((value - ticks.low) / (ticks.high - ticks.low)) * PLOT_HEIGHT;
  });
  const direct = endsAreClear(endYs);
  let rightRoom = 12;
  if (direct) {
    for (const name of names) rightRoom = Math.max(rightRoom, measure(truncate(name, 120, TYPE.legend, 500), TYPE.legend, 500) + 16);
  }
  const legend: LegendItem[] = [];
  if (!direct && spec.series.length > 1) {
    for (let k = 0; k < names.length; k++) legend.push({ name: names[k]!, colour: seriesColour(theme, spec.series, k), mark: area ? "swatch" : "line" });
  }
  const shell = openShell(spec, theme, id, { legend, leftRoom: leftRoomFor(labels), rightRoom, xTicks: true, plotHeight: PLOT_HEIGHT, width });
  const { plot, parts } = shell;
  const yScale = yScaleOf(ticks, plot);
  paintYAxis(theme, shell, yScale, labels);

  let xAt: (value: number) => number;
  if (numericX) {
    const [xLow, xHigh] = extentOf(xs);
    // The line runs edge to edge: the axis covers the data exactly, with round values marked inside it.
    const inside = niceTicks(xLow, xHigh, 6).values.filter((value) => value >= xLow && value <= xHigh);
    const xScale = xScaleOf({ values: inside, low: xLow, high: xHigh > xLow ? xHigh : xLow + 1, step: (inside[1] ?? 1) - (inside[0] ?? 0) || 1 }, plot);
    paintXAxis(theme, shell, xScale, false);
    xAt = xScale.at;
  } else {
    // A little room at each side, so the first dot does not sit on the axis labels.
    const inset = 10;
    const step = count > 1 ? (plot.w - 2 * inset) / (count - 1) : 0;
    xAt = (k) => (count > 1 ? plot.x + inset + step * k : plot.x + plot.w / 2);
    const categories: string[] = [];
    for (let k = 0; k < count; k++) categories.push(spec.categories[k] ?? String(k + 1));
    paintBandLabels(theme, shell, categories, xAt, step, report);
  }

  const traces: Trace[] = [];
  const fills: string[] = [];
  const lines: string[] = [];
  const dots: string[] = [];
  for (let s = 0; s < data.length; s++) {
    const colour = seriesColour(theme, spec.series, s);
    const trace: Trace = { name: truncate(names[s]!, 120, TYPE.legend, 500), colour, runs: [] };
    for (const run of data[s]!) {
      const points = run.map((point) => ({ x: xAt(point.x), y: yScale.at(point.y) }));
      trace.runs.push(points);
      if (area && points.length > 1) {
        let foot = "";
        for (let k = run.length - 1; k >= 0; k--) foot += `L${n(xAt(run[k]!.x))} ${n(yScale.at(run[k]!.base))}`;
        const fill = `<path d="${linePath(points)}${foot}z" fill="${colour}" fill-opacity="${stacked ? 0.28 : 0.12}"/>`;
        fills.push(mark(`s${s}~a`, fill, { parent: `s${s}`, when: "after" }));
      }
      const line = `<path d="${linePath(points)}" fill="none" stroke="${colour}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      let runDots = "";
      // Dots mark the values only while there are few enough to tell apart.
      if (points.length <= 12 && !area) {
        for (const point of points) {
          runDots += `<circle cx="${n(point.x)}" cy="${n(point.y)}" r="3.5" fill="${colour}" stroke="${theme.canvas}" stroke-width="2"/>`;
        }
      }
      if (marking() === undefined) {
        lines.push(line);
        dots.push(runDots);
        continue;
      }
      // Played, a line's dots are drawn in with it, each as the line reaches it.
      lines.push(markLine(`s${s}`, line + runDots, { d: linePath(points), length: lengthOfRun(points), cover: LINE_COVER, box: plot }));
    }
    traces.push(trace);
  }
  parts.push(fills.join(""), lines.join(""), dots.join(""));
  if (direct) paintEndLabels(theme, shell, traces);
  return closeShell(shell);
}

interface Fit {
  slope: number;
  intercept: number;
  r: number;
}

/** The least-squares line through `points`, and how well it fits. */
function fitLine(points: { x: number; y: number }[]): Fit | undefined {
  const count = points.length;
  if (count < 3) return undefined;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const mx = sx / count;
  const my = sy / count;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    sxx += (p.x - mx) * (p.x - mx);
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) * (p.y - my);
  }
  if (sxx === 0 || syy === 0) return undefined;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r: sxy / Math.sqrt(sxx * syy) };
}

function renderScatter(spec: ChartSpec, theme: Theme, id: string, width: number): Rendered {
  const names = namesOf(spec.series);
  const all: { x: number; y: number }[] = [];
  for (const entry of spec.series) all.push(...entry.points);
  const [xLow, xHigh] = extentOf(all.map((p) => p.x));
  const [yLow, yHigh] = extentOf(all.map((p) => p.y));
  const xTicks = niceTicks(xLow, xHigh, 6);
  const yTicks = niceTicks(yLow, yHigh, 5);
  const labels = yTickLabels(yTicks, spec.unit);
  const legend: LegendItem[] = spec.series.length > 1 ? names.map((name, k) => ({ name, colour: seriesColour(theme, spec.series, k), mark: "dot" as const })) : [];
  const shell = openShell(spec, theme, id, { legend, leftRoom: leftRoomFor(labels), rightRoom: 12, xTicks: true, plotHeight: PLOT_HEIGHT, width });
  const { plot, parts } = shell;
  const xScale = xScaleOf(xTicks, plot);
  const yScale = yScaleOf(yTicks, plot);
  paintXAxis(theme, shell, xScale, true);
  paintYAxis(theme, shell, yScale, labels);

  const fit = spec.trend ? fitLine(all) : undefined;
  if (fit !== undefined) {
    // The trend runs over the data's own reach, not the whole axis: it claims nothing beyond the points.
    const x0 = xLow;
    const x1 = xHigh;
    const y0 = fit.intercept + fit.slope * x0;
    const y1 = fit.intercept + fit.slope * x1;
    parts.push(
      `<path d="M${n(xScale.at(x0))} ${n(yScale.at(y0))}L${n(xScale.at(x1))} ${n(yScale.at(y1))}" stroke="${theme.textMuted}" ` +
        `stroke-width="1.5" stroke-dasharray="6 4" fill="none"/>`,
    );
    const above = y1 >= y0 ? -12 : 14;
    const labelY = Math.max(plot.y + 8, Math.min(plot.y + plot.h - 8, yScale.at(y1) + above));
    parts.push(
      textAt(xScale.at(x1), labelY, `Trend, r = ${fit.r.toFixed(2).replace("-", "−")}`, {
        size: TYPE.caption,
        weight: 500,
        fill: theme.textMuted,
        anchor: "end",
        halo: theme.canvas,
      }),
    );
  }
  for (let s = 0; s < spec.series.length; s++) {
    const colour = seriesColour(theme, spec.series, s);
    let points = "";
    for (const point of spec.series[s]!.points) {
      points +=
        `<circle cx="${n(xScale.at(point.x))}" cy="${n(yScale.at(point.y))}" r="4.5" fill="${colour}" fill-opacity="0.85" ` +
        `stroke="${theme.canvas}" stroke-width="1.5"/>`;
    }
    parts.push(mark(`s${s}`, points));
  }
  return closeShell(shell);
}

/** Slices beyond the palette are folded into one "Other", so no colour is ever used twice. */
function foldSlices(spec: ChartSpec, max: number): { label: string; value: number; other: boolean }[] {
  const slices = spec.slices.map((slice) => ({ ...slice, other: false }));
  if (slices.length <= max) return slices;
  const kept = slices.slice(0, max - 1);
  let rest = 0;
  for (const slice of slices.slice(max - 1)) rest += slice.value;
  kept.push({ label: "Other", value: rest, other: true });
  return kept;
}

function renderPie(spec: ChartSpec, theme: Theme, id: string, width: number, report: Report): Rendered {
  const most = theme.series.length + 1;
  const slices = foldSlices(spec, most);
  if (spec.slices.length > most) {
    report.note("slices", `more than ${most}: the last ${spec.slices.length - most + 1} are shown together as "Other"; put the largest first`);
  }
  let total = 0;
  for (const slice of slices) total += slice.value;
  const radius = 104;
  const rowHeight = 26;
  const listHeight = slices.length * rowHeight;
  const plotHeight = Math.max(2 * radius + 8, listHeight);
  const shell = openShell(spec, theme, id, { legend: [], leftRoom: 0, rightRoom: 0, xTicks: false, plotHeight, width: Math.min(width, 600) });
  const { plot, parts } = shell;
  const cx = plot.x + radius + 4;
  const cy = plot.y + plotHeight / 2;
  const inner = spec.type === "donut" ? radius * 0.62 : 0;

  let angle = -Math.PI / 2;
  for (let k = 0; k < slices.length; k++) {
    const slice = slices[k]!;
    const sweep = (slice.value / total) * Math.PI * 2;
    const colour = slice.other ? theme.seriesOther : colourOf(theme, k);
    const drawn = slicePath(cx, cy, radius, inner, angle, angle + sweep, colour, theme.canvas, slices.length > 1);
    parts.push(markLine(`s${k}`, drawn, sliceGuide(cx, cy, radius, inner, angle, sweep)));
    angle += sweep;
  }
  if (spec.type === "donut") {
    const totalText = formatNumber(total, total / 100, total, spec.unit);
    parts.push(textAt(cx, cy - 6, totalText, { size: 22, weight: 600, fill: theme.text, anchor: "middle" }));
    parts.push(textAt(cx, cy + 15, "Total", { size: TYPE.caption, fill: theme.textFaint, anchor: "middle" }));
  }
  // The list beside it names each slice and gives its share: the colour is never the only way to tell.
  const listX = cx + radius + 36;
  const listRight = plot.x + plot.w;
  let rowY = cy - listHeight / 2 + rowHeight / 2;
  for (let k = 0; k < slices.length; k++) {
    const slice = slices[k]!;
    const colour = slice.other ? theme.seriesOther : colourOf(theme, k);
    const share = `${((slice.value / total) * 100).toFixed(total > 0 && slice.value / total < 0.1 ? 1 : 0)}%`;
    const name = truncate(slice.label, listRight - listX - 70, TYPE.node);
    const row =
      `<rect x="${n(listX)}" y="${n(rowY - 5)}" width="10" height="10" rx="2.5" fill="${colour}"/>` +
      textAt(listX + 18, rowY, name, { size: TYPE.node, fill: theme.text }) +
      textAt(listRight, rowY, share, { size: TYPE.node, weight: 600, fill: theme.text, anchor: "end" });
    // A slice's row in the list arrives as the slice has swept in.
    parts.push(mark(`s${k}~t`, row, { parent: `s${k}`, when: "after" }));
    if (k > 0) parts.push(`<path d="M${n(listX)} ${n(rowY - rowHeight / 2 + 0.5)}H${n(listRight)}" stroke="${theme.grid}" stroke-width="1"/>`);
    rowY += rowHeight;
  }
  return closeShell(shell);
}

/**
 * The way a slice sweeps in when a step shows it: the arc through the middle of it, to be covered by a stroke as
 * wide as the slice is deep, so that what is uncovered along it is the slice from its first edge to its last.
 */
function sliceGuide(cx: number, cy: number, r: number, inner: number, from: number, sweep: number): LineMark {
  const middle = (r + inner) / 2;
  const at = (angle: number): string => `${n(cx + middle * Math.cos(angle))} ${n(cy + middle * Math.sin(angle))}`;
  const arc = (to: number, large: number): string => `A${n(middle)} ${n(middle)} 0 ${large} 1 ${at(to)}`;
  let d = `M${at(from)}`;
  // More than half a turn is two arcs: one arc cannot say which way round a half circle or more goes.
  if (sweep > Math.PI) d += arc(from + sweep / 2, 0) + arc(from + sweep, 0);
  else d += arc(from + sweep, 0);
  const box = { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r };
  return { d, length: middle * sweep, cover: r - inner + 6, box };
}

function slicePath(cx: number, cy: number, r: number, inner: number, from: number, to: number, fill: string, surface: string, gap: boolean): string {
  const sweep = to - from;
  const stroke = gap ? ` stroke="${surface}" stroke-width="2" stroke-linejoin="round"` : "";
  if (sweep >= Math.PI * 2 - 1e-6) {
    // A whole circle cannot be one arc: two halves, with the hole cut the other way round.
    let path = `M${n(cx)} ${n(cy - r)}A${n(r)} ${n(r)} 0 1 1 ${n(cx)} ${n(cy + r)}A${n(r)} ${n(r)} 0 1 1 ${n(cx)} ${n(cy - r)}z`;
    if (inner > 0) path += `M${n(cx)} ${n(cy - inner)}A${n(inner)} ${n(inner)} 0 1 0 ${n(cx)} ${n(cy + inner)}A${n(inner)} ${n(inner)} 0 1 0 ${n(cx)} ${n(cy - inner)}z`;
    return `<path d="${path}" fill="${fill}" fill-rule="evenodd"/>`;
  }
  const large = sweep > Math.PI ? 1 : 0;
  const x0 = cx + r * Math.cos(from);
  const y0 = cy + r * Math.sin(from);
  const x1 = cx + r * Math.cos(to);
  const y1 = cy + r * Math.sin(to);
  if (inner <= 0) {
    return `<path d="M${n(cx)} ${n(cy)}L${n(x0)} ${n(y0)}A${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)}z" fill="${fill}"${stroke}/>`;
  }
  const x2 = cx + inner * Math.cos(to);
  const y2 = cy + inner * Math.sin(to);
  const x3 = cx + inner * Math.cos(from);
  const y3 = cy + inner * Math.sin(from);
  return (
    `<path d="M${n(x0)} ${n(y0)}A${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}` +
    `A${n(inner)} ${n(inner)} 0 ${large} 0 ${n(x3)} ${n(y3)}z" fill="${fill}"${stroke}/>`
  );
}

function renderHistogram(spec: ChartSpec, theme: Theme, id: string, width: number): Rendered {
  const [low, high] = extentOf(spec.values);
  // Bins sit on round edges; about the square root of the count of values unless the spec says how many.
  const wanted = spec.bins ?? Math.max(5, Math.min(24, Math.ceil(Math.sqrt(spec.values.length))));
  const edges = niceTicks(low, high, wanted);
  const binCount = Math.max(1, edges.values.length - 1);
  const counts: number[] = [];
  for (let k = 0; k < binCount; k++) counts.push(0);
  for (const value of spec.values) {
    const at = Math.min(binCount - 1, Math.max(0, Math.floor((value - edges.low) / edges.step)));
    counts[at] = (counts[at] ?? 0) + 1;
  }
  const yTicks = niceTicks(0, Math.max(1, ...counts), 5);
  const labels = yTickLabels(yTicks, "");
  const shell = openShell(spec, theme, id, { legend: [], leftRoom: leftRoomFor(labels), rightRoom: 12, xTicks: true, plotHeight: PLOT_HEIGHT, width });
  const { plot, parts } = shell;
  const yScale = yScaleOf(yTicks, plot);
  const xScale = xScaleOf(edges, plot);
  paintYAxis(theme, shell, yScale, labels);
  const colour = colourOf(theme, 0);
  const zero = yScale.at(0);
  for (let k = 0; k < binCount; k++) {
    if ((counts[k] ?? 0) === 0) continue;
    const x0 = xScale.at(edges.low + k * edges.step) + 1;
    const x1 = xScale.at(edges.low + (k + 1) * edges.step) - 1;
    const bin = `<path d="${barPath(x0, zero, yScale.at(counts[k] ?? 0), Math.max(1, x1 - x0), true)}" fill="${colour}"/>`;
    markKey("s0");
    parts.push(mark(`s0~${k}`, bin, { parent: "s0", when: "with", reveal: "grow", origin: { x: x0, y: zero } }));
  }
  // Too many edges to label each: every other one, or fewer.
  const every = Math.max(1, Math.ceil(edges.values.length / 10));
  const shown = edges.values.filter((_, k) => k % every === 0);
  paintXAxis(theme, shell, { ticks: { ...edges, values: shown }, at: xScale.at }, false);
  return closeShell(shell);
}

const SAMPLES = 320;

interface Sampled {
  name: string;
  values: number[];
}

/** The range of y a plot shows when the spec gives none: the middle of what the functions take, so one pole does not flatten the rest. */
function autoRange(sampled: Sampled[]): [number, number] {
  const all: number[] = [];
  for (const entry of sampled) {
    for (const value of entry.values) {
      if (Number.isFinite(value)) all.push(value);
    }
  }
  if (all.length === 0) return [-1, 1];
  all.sort((p, q) => p - q);
  const low = all[Math.floor(all.length * 0.02)] ?? 0;
  const high = all[Math.ceil(all.length * 0.98) - 1] ?? 1;
  const full: [number, number] = [all[0] ?? 0, all[all.length - 1] ?? 1];
  // If the far ends are not far out, show everything.
  const span = high - low || 1;
  if (full[1] - full[0] <= span * 3) return full;
  return [low - span * 0.1, high + span * 0.1];
}

function renderPlot(spec: ChartSpec, theme: Theme, id: string, width: number, report: Report): Rendered {
  const [xLow, xHigh] = spec.domain;
  const sampled: Sampled[] = [];
  for (const entry of spec.functions) {
    const compiled = compile(entry.expr);
    if (compiled.fn === undefined) {
      report.leftOut(`function "${quoted(entry.expr)}"`, `left out: ${compiled.error}`);
      continue;
    }
    const fn: Fn = compiled.fn;
    const values: number[] = [];
    for (let k = 0; k <= SAMPLES; k++) values.push(fn(xLow + ((xHigh - xLow) * k) / SAMPLES));
    sampled.push({ name: entry.label, values });
  }
  const [yLow, yHigh] = spec.range ?? autoRange(sampled);
  const xTicks = niceTicks(xLow, xHigh, 8);
  const yTicks = niceTicks(yLow, yHigh, 6);
  // The plot shows exactly the domain asked for; ticks outside it are dropped.
  const xInside = { ...xTicks, values: xTicks.values.filter((v) => v >= xLow && v <= xHigh), low: xLow, high: xHigh };
  const labels = yTickLabels(yTicks, spec.unit);
  const legend: LegendItem[] = sampled.map((entry, k) => ({ name: entry.name, colour: colourOf(theme, k), mark: "line" as const }));
  const shell = openShell(spec, theme, id, { legend, leftRoom: leftRoomFor(labels), rightRoom: 12, xTicks: true, plotHeight: PLOT_HEIGHT + 20, width });
  const { plot, parts } = shell;
  const xScale = xScaleOf(xInside, plot);
  const yScale = yScaleOf(yTicks, plot);
  paintXAxis(theme, shell, xScale, true);
  paintYAxis(theme, shell, yScale, labels);
  if (xLow < 0 && xHigh > 0) {
    const x = Math.round(xScale.at(0)) + 0.5;
    parts.push(`<path d="M${n(x)} ${n(plot.y)}v${n(plot.h)}" stroke="${theme.axis}" stroke-width="1"/>`);
  }
  // The clip is a little taller than the plot, so a curve that touches its top or foot keeps its full stroke.
  parts.push(`<clipPath id="${id}-plot"><rect x="${n(plot.x)}" y="${n(plot.y - 2)}" width="${n(plot.w)}" height="${n(plot.h + 4)}"/></clipPath>`);
  parts.push(`<g clip-path="url(#${id}-plot)">`);
  const span = yTicks.high - yTicks.low;
  for (let s = 0; s < sampled.length; s++) {
    let path = "";
    let drawing = false;
    let before = Number.NaN;
    let length = 0;
    let lastAt: { x: number; y: number } | undefined;
    for (let k = 0; k <= SAMPLES; k++) {
      const value = sampled[s]!.values[k] ?? Number.NaN;
      // A value that is not finite, or a leap across most of the plot between two samples, is a pole: the line breaks.
      const leap = drawing && Math.abs(value - before) > span * 2;
      if (!Number.isFinite(value) || leap) {
        drawing = false;
        before = value;
        continue;
      }
      const clamped = Math.max(yTicks.low - span, Math.min(yTicks.high + span, value));
      const at = { x: xScale.at(xLow + ((xHigh - xLow) * k) / SAMPLES), y: yScale.at(clamped) };
      path += `${drawing ? "L" : "M"}${n(at.x)} ${n(at.y)}`;
      if (drawing && lastAt !== undefined) length += Math.hypot(at.x - lastAt.x, at.y - lastAt.y);
      lastAt = at;
      drawing = true;
      before = value;
    }
    const curve = `<path d="${path}" fill="none" stroke="${colourOf(theme, s)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    parts.push(markLine(`s${s}`, curve, { d: path, length, cover: LINE_COVER, box: plot }));
  }
  parts.push("</g>");
  return closeShell(shell);
}

export function renderChart(spec: ChartSpec, theme: Theme, id: string, maxWidth: number, report: Report): Rendered {
  const width = Math.max(320, Math.min(WIDTH, maxWidth));
  if (spec.series.length > theme.series.length) {
    report.warn("series", `only the first ${theme.series.length} have colours of their own`);
  }
  if (spec.type === "bar") return renderBar(spec, theme, id, width, report);
  if (spec.type === "line" || spec.type === "area") return renderLine(spec, theme, id, width, report);
  if (spec.type === "scatter") return renderScatter(spec, theme, id, width);
  if (spec.type === "pie" || spec.type === "donut") return renderPie(spec, theme, id, width, report);
  if (spec.type === "histogram") return renderHistogram(spec, theme, id, width);
  return renderPlot(spec, theme, id, width, report);
}
