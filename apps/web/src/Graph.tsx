import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FormulaEditor } from "./FormulaEditor.tsx";
import { range3, readGraphs, sampleCurve, sampleGrid, sampleVolume, withEquation, type Parsed, type Range } from "./graph.ts";
import { areaTrace, COLOURS, figure, implicitTrace, parametricTrace, pointsTrace, regionTraces, statsTrace } from "./graphPlot.ts";
import { GraphSliders } from "./GraphSliders.tsx";
import { GraphTable } from "./GraphTable.tsx";
import { GraphKeep } from "./GraphKeep.tsx";
import { graphBlockOf } from "./graphSaved.ts";
import type { SavedGraph } from "./api/graphs.ts";
import { fitTable, readTable, type Fit, type FitKind } from "./graphFit.ts";
import { SLIDER, sliderLetters, withSliders, type Slider } from "./graphSliders.ts";
import { keyPoints, type KeyPoint } from "./graphPoints.ts";
import { budget } from "./graphSafe.ts";
import { cursorSaid, keyOnGraph, marks, pointSaid, type Cursor, type Traceable, type View } from "./graphReadOff.ts";
import { describeCurves } from "./graphDescribe.ts";
import { InlineText, MathText } from "./MathText.tsx";
import { graphModebarConfig } from "./graphPicture.ts";

/** A few to start from. */
const EXAMPLES = ["y = x^2 - 3x + 1", "y = x^2\ny = 2x - 1", "y = sin(x) / x", "area under sin(x) from 0 to pi", "lim x->2 (x^2 - 4)/(x - 2)", "x^2 + y^2 = 9", "r = 1 + cos(theta)", "z = sin(x) * cos(y)", "x^2 + y^2 + z^2 = 4", "a = 2\ny = a * exp(-x^2)", "y = a*sin(b*x)"];

type PlotlyLib = {
  react: (el: HTMLElement, data: unknown[], layout: Record<string, unknown>, config: Record<string, unknown>) => Promise<unknown>;
  purge: (el: HTMLElement) => void;
};
/** A click on the plot: which trace, which of its points, and at what x. */
type PlotClick = { points?: { curveNumber: number; pointNumber: number; x: number }[] };
/** The plot's element as Plotly leaves it: its events, and the layout as drawn (the ranges shown, after zooming). */
type PlotElement = HTMLDivElement & {
  on?: (event: string, handler: (e: PlotClick & Record<string, unknown>) => void) => void;
  removeAllListeners?: (event: string) => void;
  layout?: { xaxis?: { range?: [number, number] }; yaxis?: { range?: [number, number] } };
};
/** What the plot is given besides its data and layout. Scrolling (or a trackpad's pinch) zooms (GC2). */
const CONFIG = { ...graphModebarConfig(), modeBarButtonsToRemove: ["sendDataToCloud", "editInChartStudio", "lasso2d", "select2d"] };
/** How long working out one drawing may take, and reading its key points (GC7): past it, it stops with a message. */
const DRAW_MS = 3000;
const POINTS_MS = 1000;
const TOO_LONG = "This takes too long to work out, so it was stopped. Try a smaller range, fewer functions, or a simpler formula.";

/** The most key points listed under the graph (all are marked on it). */
const LISTED_MAX = 12;
let plotly: Promise<PlotlyLib> | null = null;
/** The plotting library is large: loaded the first time a graph is drawn. */
const loadPlotly = () =>
  (plotly ??= import("plotly.js-dist-min").then(
    (m) => (m as unknown as { default: PlotlyLib }).default,
    (err: unknown) => {
      // Not kept when it fails to load: the next draw tries again.
      plotly = null;
      throw err;
    },
  ));

/**
 * The view across a curve x = f(y): the range set, when the curve lies within it (so x = 3 is a vertical line in
 * the usual view, not alone in a narrow one, GC3); otherwise the curve's own values.
 */
function swappedView(s: { low: number; high: number; v: (number | null)[] }, range: Range): [number, number] {
  const values = s.v.filter((v): v is number => v !== null);
  const inside = values.length > 0 && values.every((v) => v >= range.min && v <= range.max);
  return inside ? [range.min, range.max] : [s.low, s.high];
}

/** The view around an area's ends: half as wide again on each side. */
function aroundArea(area: { from: number; to: number }): Range {
  const margin = (area.to - area.from) / 2;
  return { min: area.from - margin, max: area.to + margin };
}

/** A y range that, for an area, takes in the x-axis it is shaded down to. */
function withZero(low: number, high: number, area: boolean): [number, number] {
  if (!area) return [low, high];
  return [Math.min(low, 0), Math.max(high, 0)];
}

const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/**
 * Graphs of equations of one to three variables (GR1, D86): a curve, a polar curve, the curve where an
 * equation in x and y holds, a surface z = f(x, y), or the surface where an equation in x, y and z
 * holds. Drawn on this computer from what is typed; no model is called and nothing is sent. Up to ten functions,
 * one a line, share one graph, each in its own color (GR5).
 */
export function GraphPanel({ start = "", startSeq = 0, startView, keep, onAsk }: {
  /** A formula to start from (one selected in the lesson). */
  start?: string;
  /** Changes each time one is chosen, even the same one again. */
  startSeq?: number;
  /** Where graphs are saved and listed (GC6): the goal, and the lesson the panel is beside. */
  keep?: { slug: string; sessionId: string | null };
  /** The range and sliders to start from (a graph asked about, come back to, GC6). */
  startView?: { range: Range; sliders: Record<string, Slider> };
  /** Ask the tutor about this graph (GC6): the graph as a graph block, and what is graphed. */
  onAsk?: (block: string, now: { text: string; range: Range; sliders: Record<string, Slider> }) => void;
}) {
  const [text, setText] = useState(start || EXAMPLES[0]!);
  const [range, setRange] = useState<Range>(startView?.range ?? { min: -10, max: 10 });
  /** A slider for each letter with no value (GC1), kept while the letter is there to come back to. */
  const [sliders, setSliders] = useState<Record<string, Slider>>(startView?.sliders ?? {});
  const letters = useMemo(() => sliderLetters(text), [text]);
  const changeSlider = useCallback((letter: string, update: (s: Slider) => Slider) => {
    setSliders((all) => ({ ...all, [letter]: update(all[letter] ?? SLIDER) }));
  }, []);
  /** What is read: the sliders' values, then what was typed. */
  const read = withSliders(text, letters, sliders);
  /** A table of x and y values, its points drawn and a curve fitted to them (GC4). */
  const [tableOpen, setTableOpen] = useState(false);
  const [tableText, setTableText] = useState("");
  const [fitKind, setFitKind] = useState<FitKind | "">("");
  const table = useMemo(() => readTable(tableText), [tableText]);
  const fit = useMemo(() => fittedTo(fitKind, table), [fitKind, table]);
  const hasTable = tableOpen && table.xs.length > 0;
  /** What was typed when it was last read: a slider moved is drawn at once, what is being typed after a pause. */
  const lastText = useRef(text);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  /** Several functions on one graph (GR5): each with the line it was read from. Null for one. */
  const [several, setSeveral] = useState<{ text: string; parsed: Parsed }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  /** The formula editor is open (and whether it could be loaded at all). */
  const [writing, setWriting] = useState(false);
  const [noEditor, setNoEditor] = useState(false);
  const plot = useRef<HTMLDivElement | null>(null);
  // Light or dark: when the computer changes over, the graph is drawn again in the new colors.
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const changed = () => setDark(scheme.matches);
    scheme.addEventListener("change", changed);
    return () => scheme.removeEventListener("change", changed);
  }, []);
  /** The kind last drawn: a different kind starts from a clean plot, not the last one's camera and axis ranges. */
  const drawn = useRef<string | null>(null);
  /** What was last drawn, before the marks for reading it: kept to draw again when only the marks change (GC2). */
  const shown = useRef<{ data: unknown[]; layout: Record<string, unknown>; plane: boolean } | null>(null);
  /** The curves that can be traced and their key points (GC2). */
  const [reading, setReading] = useState<{ curves: Traceable[]; points: KeyPoint[]; pointsRead: boolean }>({ curves: [], points: [], pointsRead: true });
  const [cursor, setCursor] = useState<Cursor | null>(null);
  /** A view set with the keys, until what is drawn changes. */
  const [zoom, setZoom] = useState<View | null>(null);
  /** Times the view was put back with 0: the plot then forgets a zoom made with the mouse too. */
  const [resets, setResets] = useState(0);
  // Read by the drawing, which runs after a pause: the latest of each, not the ones when it was started.
  const latest = useRef({ reading, cursor, zoom, view: "", table: hasTable ? table : null, fit });
  latest.current = { reading, cursor, zoom, view: `${text}|${range.min}|${range.max}|${resets}`, table: hasTable ? table : null, fit };

  // Something else typed, or another range: no point chosen, and the view as drawn.
  useEffect(() => {
    setCursor(null);
    setZoom(null);
  }, [text, range.min, range.max]);

  /** The graph in words (GC8): worked out when what is drawn changes, not at every key pressed. */
  const description = useMemo(() => describeGraph(parsed, several, reading, range), [parsed, several, reading, range]);

  /** The sliders of the letters there now, to keep or to quote (GC6): not those of letters typed and gone since. */
  const slidersNow = Object.fromEntries(letters.map((l) => [l, sliders[l] ?? SLIDER]));
  const valuesNow = Object.fromEntries(letters.map((l) => [l, (sliders[l] ?? SLIDER).value]));

  /** A saved graph opened again (GC6): what was typed, its range and its sliders, as they were. */
  function openSaved(g: SavedGraph) {
    setText(g.text);
    setRange(g.range);
    setSliders((all) => ({ ...all, ...g.sliders }));
  }

  // A formula chosen in the lesson replaces what is here.
  useEffect(() => {
    if (start) setText(start);
  }, [start, startSeq]);

  useEffect(() => {
    let live = true;
    const wait = lastText.current === text ? 0 : 300;
    lastText.current = text;
    const t = setTimeout(() => {
      // Only a table (GC4): its points on axes of their own.
      if (text.trim() === "" && hasTable) {
        setParsed(null);
        setSeveral(null);
        setError(null);
        void drawTable()
          .catch((e: Error) => live && setError(e.message))
          .finally(() => setDrawing(false));
        return;
      }
      try {
        const all = readGraphs(read);
        const p = all[0]!.parsed;
        const many = all.length > 1 ? all : null;
        setParsed(p);
        setSeveral(many);
        setError(null);
        void (many ? drawMany(many) : draw(p))
          .catch((e: Error) => live && setError(e.message))
          .finally(() => setDrawing(false));
      } catch (e) {
        setParsed(null);
        setSeveral(null);
        setError((e as Error).message);
      }
    }, wait);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [read, range.min, range.max, dark, hasTable]);

  // The plot's WebGL context and listeners are let go when the panel closes (the element, read now: React clears the ref first).
  useEffect(() => {
    const el = plot.current;
    return () => {
      if (el && plotly) void plotly.then((P) => P.purge(el)).catch(() => {});
    };
  }, []);

  /** Several functions on one graph (GR5), drawn as the tutor's graphs are, over the range set here. */
  async function drawMany(items: { text: string; parsed: Parsed }[]) {
    const el = plot.current;
    if (!el) return;
    setDrawing(true);
    const P = await loadPlotly();
    const g = items[0]!.parsed.graph;
    const kind = g.kind === "polar" ? "polar" : g.kind === "surface" || g.kind === "implicit3" ? "space" : "plane";
    const { state, timed } = budget(DRAW_MS);
    const { data, layout, owners } = figure({ kind, range, ranged: false, items }, timed, { ink: css("--fg", "#1f1a12"), grid: css("--line-strong", "#d6cdbf") }, { margin: { l: 48, r: 16, t: 16, b: 44 } });
    if (state.over) throw new Error(TOO_LONG);
    const curves: Traceable[] = [];
    items.forEach(({ text: line, parsed: { graph, tex } }, i) => {
      if (graph.kind === "curve" && !graph.swap) curves.push({ f: graph.f, colour: COLOURS[i]!, trace: owners.indexOf(i), label: tex ? `$${tex}$` : line });
    });
    await show(P, el, `several:${kind}`, data, layout, curves);
  }

  /** A table with nothing typed (GC4): plain axes, its points and its curve drawn on them as marks. */
  async function drawTable() {
    const el = plot.current;
    if (!el) return;
    setDrawing(true);
    const P = await loadPlotly();
    const ink = css("--fg", "#1f1a12");
    const grid = css("--line-strong", "#d6cdbf");
    const axis = (title: string) => ({ title: { text: title }, gridcolor: grid, zerolinecolor: ink, color: ink });
    const layout = { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: ink }, margin: { l: 48, r: 16, t: 16, b: 44 }, showlegend: false, xaxis: axis("x"), yaxis: axis("y") };
    await show(P, el, "table", [], layout, []);
  }

  /**
   * Draw what was read, and read it (GC2): the key points of its curves y = f(x) over the range, marked. A different
   * kind starts from a clean plot. A key point chosen on the last drawing stays chosen as a point at its x.
   */
  async function show(P: PlotlyLib, el: HTMLElement, kind: string, data: unknown[], layout: Record<string, unknown>, curves: Traceable[]) {
    if (drawn.current !== kind) P.purge(el);
    drawn.current = kind;
    shown.current = { data, layout, plane: "xaxis" in layout };
    // The key points under a stop-watch of their own: past it, none (the drawing still stands).
    const clock = budget(POINTS_MS);
    let points = curves.length > 0 ? keyPoints(curves.map((c) => clock.timed(c.f)), range) : [];
    const pointsRead = !clock.state.over;
    if (!pointsRead) points = [];
    latest.current.reading = { curves, points, pointsRead };
    setReading({ curves, points, pointsRead });
    const chosen = latest.current.cursor;
    if (chosen && chosen.curve >= curves.length) setCursor(null);
    else if (chosen?.point) setCursor({ curve: chosen.curve, x: chosen.point.x });
    await paint(P, el);
  }

  /** Draw the last drawing again with the marks for reading it: the key points, the point chosen, the view set with the keys. */
  async function paint(P: PlotlyLib, el: HTMLElement) {
    const last = shown.current;
    if (!last) return;
    const { reading: now, cursor: chosen, zoom: view, view: revision } = latest.current;
    let data = last.data;
    let layout: Record<string, unknown> = { ...last.layout, uirevision: revision };
    if (now.curves.length > 0) {
      const m = marks(now.curves, now.points, chosen, css("--fg", "#1f1a12"));
      data = [...data, ...m.data];
      layout.annotations = m.annotations;
    }
    // The table's points and the curve fitted to them, last (GC4).
    // (Not on a histogram or a box plot, whose axes are values and counts.)
    const table = latest.current.table;
    if (last.plane && table && drawn.current !== "stats") {
      const onlyTable = drawn.current === "table";
      data = [...data, ...tableTraces(table, latest.current.fit, onlyTable ? spanOf(table.xs) : widest(range, table.xs), css("--fg", "#1f1a12"))];
      layout = withTableInView(layout, table.ys);
    }
    if (view && last.plane) {
      layout = { ...layout, xaxis: { ...(layout.xaxis as object), range: view.x, autorange: false }, yaxis: { ...(layout.yaxis as object), range: view.y, autorange: false } };
    }
    await P.react(el, data, layout, CONFIG);
    listen(el as PlotElement, last.data.length);
  }

  /**
   * A click on a key point chooses it; a click on a curve chooses the point of it there. A zoom made with the mouse or
   * the trackpad is kept as the view, so a slider moved after it doesn't put back half of it (the y range drawn).
   */
  function listen(el: PlotElement, marksAt: number) {
    el.removeAllListeners?.("plotly_relayout");
    el.on?.("plotly_relayout", (e) => {
      if (!shown.current?.plane) return;
      if (e["xaxis.autorange"] || e["yaxis.autorange"]) return setZoom(null);
      const zoomedByHand = Object.keys(e).some((k) => k.startsWith("xaxis.range") || k.startsWith("yaxis.range"));
      const x = el.layout?.xaxis?.range;
      const y = el.layout?.yaxis?.range;
      if (!zoomedByHand || !x || !y) return;
      const view: View = { x: [Number(x[0]), Number(x[1])], y: [Number(y[0]), Number(y[1])] };
      // (The view already kept isn't set again: that would draw again, for nothing.)
      const kept = latest.current.zoom;
      const same = kept !== null && [...kept.x, ...kept.y].every((v, i) => v === [...view.x, ...view.y][i]);
      if (!same) setZoom(view);
    });
    el.removeAllListeners?.("plotly_click");
    el.on?.("plotly_click", (e) => {
      const hit = e.points?.[0];
      if (!hit) return;
      const { curves, points } = latest.current.reading;
      if (hit.curveNumber === marksAt) {
        const point = points[hit.pointNumber];
        if (point) setCursor({ curve: point.curves[0]!, x: point.x, point });
        return;
      }
      const curve = curves.findIndex((c) => c.trace === hit.curveNumber);
      if (curve >= 0) setCursor({ curve, x: hit.x });
    });
  }

  // The point chosen or the view changed: the marks drawn again (what is drawn isn't worked out again).
  useEffect(() => {
    const el = plot.current;
    if (!el || !shown.current || !plotly) return;
    void plotly.then((P) => paint(P, el)).catch(() => {});
  }, [cursor, zoom, resets, hasTable, table, fit]);

  /** Keys on the graph: trace along a curve, change curve, zoom, put the view back (`keyOnGraph`). */
  function onGraphKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const el = plot.current as PlotElement | null;
    if (!el || !shown.current?.plane) return;
    const x = el.layout?.xaxis?.range;
    const y = el.layout?.yaxis?.range;
    if (!x || !y) return;
    const result = keyOnGraph(e.key, e.shiftKey, reading.curves, cursor, { x: [Number(x[0]), Number(x[1])], y: [Number(y[0]), Number(y[1])] }, reading.points);
    if (!result) return;
    e.preventDefault();
    if ("cursor" in result) setCursor(result.cursor);
    else if ("view" in result) setZoom(result.view);
    else {
      setZoom(null);
      setResets((n) => n + 1);
    }
  }

  async function draw(p: Parsed) {
    const el = plot.current;
    if (!el) return;
    setDrawing(true);
    const P = await loadPlotly();
    // The theme's own colors, light or dark: the text color for numbers, names and axes, the stronger line for the grid.
    const ink = css("--fg", "#1f1a12");
    const line = css("--accent", "#f5a524");
    const grid = css("--line-strong", "#d6cdbf");
    const axis = (title: string, r?: [number, number]) => ({ title: { text: title }, gridcolor: grid, zerolinecolor: ink, color: ink, ...(r ? { range: r } : {}) });
    const base = { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: ink }, margin: { l: 48, r: 16, t: 16, b: 44 }, showlegend: false };
    const g = p.graph;
    const r3 = range3(range);
    const { state, timed } = budget(DRAW_MS);
    let data: unknown[];
    let layout: Record<string, unknown>;
    if (g.kind === "curve" && g.limit) {
      // A limit: the curve around the point approached (or far out, for an infinity), a dashed line at the point,
      // and an open circle at each value the curve approaches there.
      const lim = g.limit;
      const width = range.max - range.min;
      const window = !Number.isFinite(lim.at)
        ? lim.at > 0
          ? { min: 0, max: Math.max(50, width * 5) }
          : { min: -Math.max(50, width * 5), max: 0 }
        : lim.at > range.min && lim.at < range.max
          ? range
          : { min: lim.at - width / 2, max: lim.at + width / 2 };
      const s = sampleCurve(timed(g.f), window);
      const ends = [...new Set([lim.side === "+" ? null : lim.left, lim.side === "-" ? null : lim.right])].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      // Open where the function has no such value at the point (a hole, a jump); filled where it does.
      const here = Number.isFinite(lim.at) ? g.f(lim.at) : NaN;
      const reached = (y: number) => Number.isFinite(here) && Math.abs(here - y) <= 1e-6 * (1 + Math.abs(y));
      const dashed = { color: ink, width: 1.2, dash: "dash" };
      data = [{ type: "scatter", mode: "lines", x: s.t, y: s.v, line: { color: line, width: 2.5 }, connectgaps: false }];
      if (Number.isFinite(lim.at)) data.push({ type: "scatter", mode: "markers", x: ends.map(() => lim.at), y: ends, marker: { symbol: ends.map((y) => (reached(y) ? "circle" : "circle-open")), size: 11, color: ink, line: { width: 2 } }, hoverinfo: "x+y" });
      const shapes = Number.isFinite(lim.at)
        ? [{ type: "line", xref: "x", yref: "paper", x0: lim.at, x1: lim.at, y0: 0, y1: 1, line: dashed }]
        : ends.map((y) => ({ type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: y, y1: y, line: dashed }));
      const low = Math.min(s.low, ...ends.map((y) => y - 1));
      const high = Math.max(s.high, ...ends.map((y) => y + 1));
      layout = { ...base, xaxis: axis(g.x, [window.min, window.max]), yaxis: axis(g.y, [low, high]), shapes };
    } else if (g.kind === "curve") {
      // An area (GC5) is drawn around its ends, so it fills the view; any other curve over the range set.
      const view = g.area ? aroundArea(g.area) : range;
      const s = sampleCurve(timed(g.f), view);
      data = [{ type: "scatter", mode: "lines", x: g.swap ? s.v : s.t, y: g.swap ? s.t : s.v, line: { color: line, width: 2.5 }, connectgaps: false }];
      // The area under it, shaded (GC5): after the curve, which stays the first trace (the one traced).
      const area = areaTrace(g, line, timed);
      if (area) data.push(area);
      layout = { ...base, xaxis: axis(g.swap ? g.y : g.x, g.swap ? swappedView(s, range) : undefined), yaxis: axis(g.swap ? g.x : g.y, g.swap ? undefined : withZero(s.low, s.high, !!g.area)) };
    } else if (g.kind === "polar") {
      const s = sampleCurve(timed(g.f), { min: 0, max: 2 * Math.PI }, 720);
      data = [{ type: "scatterpolar", mode: "lines", theta: s.t.map((t) => (t * 180) / Math.PI), r: s.v, line: { color: line, width: 2.5 } }];
      layout = { ...base, polar: { bgcolor: "rgba(0,0,0,0)", radialaxis: { color: ink, gridcolor: grid }, angularaxis: { color: ink, gridcolor: grid } } };
    } else if (g.kind === "implicit2") {
      data = [implicitTrace(g, range, line, timed)];
      layout = { ...base, xaxis: axis(g.x, [range.min, range.max]), yaxis: { ...axis(g.y, [range.min, range.max]), scaleanchor: "x" } };
    } else if (g.kind === "parametric") {
      // Same scale on both axes, so a circle is round.
      data = [parametricTrace(g, line, timed)];
      layout = { ...base, xaxis: axis("x"), yaxis: { ...axis("y"), scaleanchor: "x" } };
    } else if (g.kind === "stats") {
      data = [statsTrace(g, line)];
      const counts = g.plot === "histogram" ? "how many" : "";
      layout = { ...base, xaxis: axis("value"), yaxis: { ...axis(counts), ...(g.plot === "box" ? { showticklabels: false } : {}) } };
    } else if (g.kind === "points") {
      data = [pointsTrace(g, line)];
      layout = { ...base, xaxis: axis("x"), yaxis: axis("y") };
    } else if (g.kind === "region") {
      data = regionTraces(g, range, line, timed);
      layout = { ...base, xaxis: axis(g.x), yaxis: { ...axis(g.y), scaleanchor: "x" } };
    } else if (g.kind === "surface") {
      const s = sampleGrid(timed(g.f), r3, r3, 60);
      data = [{ type: "surface", x: s.a, y: s.b, z: s.z, colorscale: "Viridis", showscale: false }];
      layout = { ...base, margin: { l: 0, r: 0, t: 0, b: 0 }, scene: { xaxis: axis(g.x), yaxis: axis(g.y), zaxis: axis(g.z) } };
    } else {
      // Where F(x, y, z) = 0: F's values over a box around where it crosses zero, and the surface there.
      const s = sampleVolume(timed(g.f), r3);
      data = [{ type: "isosurface", x: s.x, y: s.y, z: s.z, value: s.v, isomin: 0, isomax: 0, surface: { count: 1 }, caps: { x: { show: false }, y: { show: false }, z: { show: false } }, colorscale: [[0, line], [1, line]], showscale: false }];
      layout = { ...base, margin: { l: 0, r: 0, t: 0, b: 0 }, scene: { xaxis: axis(g.x, [s.box[0].min, s.box[0].max]), yaxis: axis(g.y, [s.box[1].min, s.box[1].max]), zaxis: axis(g.z, [s.box[2].min, s.box[2].max]), aspectmode: "cube" } };
    }
    if (state.over) throw new Error(TOO_LONG);
    const curves: Traceable[] = [];
    if (g.kind === "curve" && !g.swap && !g.limit) curves.push({ f: g.f, colour: line, trace: 0, label: p.tex ? `$${p.tex}$` : p.says });
    await show(P, el, g.kind, data, layout, curves);
  }

  return (
    <div className="graph-panel">
      <label className="field">
        <span>An equation or expression in up to three variables (several, one a line, share one graph)</span>
        <textarea rows={3} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} aria-label="What to graph" />
      </label>
      {/* The same formula editor as an answer box has: what is written there becomes the equation (the last line; values given before it stay). */}
      {!noEditor && (
        <div className="worked-tools">
          <button type="button" className="btn secondary small" aria-expanded={writing} onClick={() => setWriting(!writing)}>∑ Formula</button>
          <span className="hint">Write the equation as you would on paper.</span>
        </div>
      )}
      {writing && !noEditor && (
        <FormulaEditor
          onInsert={(tex) => {
            setWriting(false);
            if (tex) setText((t) => withEquation(t, `$${tex}$`));
          }}
          onCancel={() => setWriting(false)}
          onFailed={() => setNoEditor(true)}
        />
      )}
      <div className="graph-examples">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" className="link" onClick={() => setText(ex)}>{ex.replace("\n", "; ")}</button>
        ))}
      </div>
      <GraphSliders letters={letters} sliders={sliders} onChange={changeSlider} />
      <div className="worked-tools">
        <button type="button" className="btn secondary small" aria-expanded={tableOpen} onClick={() => setTableOpen(!tableOpen)}>▦ Table</button>
        <span className="hint">x and y values, drawn as points, with a curve fitted to them.</span>
      </div>
      {tableOpen && (
        <GraphTable text={tableText} onText={setTableText} points={table.xs.length} unread={table.unread} kind={fitKind} onKind={setFitKind} fit={fit} />
      )}
      <div className="graph-range">
        <span className="hint">From</span>
        <input type="number" value={range.min} step={1} aria-label="From" onChange={(e) => Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber < range.max && setRange((r) => ({ ...r, min: e.target.valueAsNumber }))} />
        <span className="hint">to</span>
        <input type="number" value={range.max} step={1} aria-label="To" onChange={(e) => Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber > range.min && setRange((r) => ({ ...r, max: e.target.valueAsNumber }))} />
      </div>
      {/* The equation as it reads, typeset, then what is drawn of it in words. */}
      {!error && !several && parsed?.tex && <div className="graph-equation" aria-label="The equation, as it reads"><MathText text={`$$${parsed.tex}$$`} /></div>}
      {/* Several: each in its color, as it reads. */}
      {!error && several && (
        <ul className="graph-key" role="list" aria-label="The functions, as they read">
          {several.map((s, k) => (
            <li key={k}>
              <span className="swatch" style={{ background: COLOURS[k] }} aria-hidden="true" />
              <InlineText text={s.parsed.tex ? `$${s.parsed.tex}$` : s.text} />
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="error-text" role="alert">{error}</p>
      ) : several ? (
        <p className="hint" role="status">{several.length} functions on one graph.{drawing ? " Drawing…" : ""}</p>
      ) : (
        parsed && <p className="hint" role="status"><InlineText text={parsed.says} />{drawing ? " Drawing…" : ""}</p>
      )}
      {!error && !several && parsed?.basis && <p className="hint graph-basis">{parsed.basis}</p>}
      {/* Kept (not removed) while there's an error, so it can be drawn again; hidden, so an old graph isn't shown beside it. */}
      <div
        ref={plot}
        className="graph-plot"
        hidden={!!error}
        tabIndex={0}
        role="group"
        aria-roledescription="graph"
        aria-label="The graph. Left and right arrows trace along a curve, Page Down and Page Up go from one key point to the next, up and down arrows change curve; plus and minus zoom, and 0 puts the view back."
        aria-describedby={!error && description.length > 0 ? "graph-description" : undefined}
        onKeyDown={onGraphKey}
      />
      {!error && <GraphDescription paragraphs={description} />}
      {!error && <GraphReading curves={reading.curves} points={reading.points} cursor={cursor} onChoose={setCursor} />}
      {onAsk && (
        <div className="worked-tools">
          <button type="button" className="btn secondary small" disabled={!text.trim()} onClick={() => onAsk(graphBlockOf(text, range, valuesNow), { text, range, sliders: slidersNow })}>Ask the tutor about this graph</button>
          <span className="hint">Opens the tutor with the graph quoted; you write the question.</span>
        </div>
      )}
      {keep && <GraphKeep slug={keep.slug} sessionId={keep.sessionId} now={{ text, range, sliders: slidersNow }} onOpen={openSaved} />}
      <p className="hint">Drawn on this computer: write powers with ^ (x^2), give other letters a value on a line of their own (a = 2) or drag their sliders, and put several functions on one graph one a line (up to 10). A limit is written lim x-&gt;2, then the expression. Drag a 3D graph to turn it. Scroll or pinch over a graph to zoom; click a marked point or a curve to read it off, or click the graph and trace with ← →, change curve with ↑ ↓, zoom with + and −, and put the view back with 0.</p>
    </div>
  );
}

/** The curve of a kind fitted to a table, its reason when it can't be, or null when none is asked for (GC4). */
function fittedTo(kind: FitKind | "", table: { xs: number[]; ys: number[] }): Fit | string | null {
  if (!kind || table.xs.length === 0) return null;
  return fitTable(kind, table.xs, table.ys);
}

/** The x values a table spans, with a margin: the fitted curve is drawn across them when nothing else is drawn. */
function spanOf(xs: number[]): Range {
  const low = Math.min(...xs);
  const high = Math.max(...xs);
  const margin = Math.max((high - low) * 0.1, 0.5);
  return { min: low - margin, max: high + margin };
}

/** The range set, widened to take in a table's x values. */
function widest(range: Range, xs: number[]): Range {
  return { min: Math.min(range.min, ...xs), max: Math.max(range.max, ...xs) };
}

/** A layout whose y range, where one is set, is widened to show a table's points. */
function withTableInView(layout: Record<string, unknown>, ys: number[]): Record<string, unknown> {
  const yaxis = layout.yaxis as { range?: [number, number] } | undefined;
  if (!yaxis?.range) return layout;
  const low = Math.min(yaxis.range[0], ...ys.map((y) => y - 1));
  const high = Math.max(yaxis.range[1], ...ys.map((y) => y + 1));
  return { ...layout, yaxis: { ...yaxis, range: [low, high] } };
}

/** How many values of x the fitted curve is drawn at. */
const FIT_SAMPLES = 400;

/** A table's points as diamonds, and the curve fitted to them across the points and the range (GC4). */
function tableTraces(table: { xs: number[]; ys: number[] }, fit: Fit | string | null, across: Range, ink: string): unknown[] {
  const traces: unknown[] = [{ type: "scatter", mode: "markers", x: table.xs, y: table.ys, marker: { symbol: "diamond", size: 9, color: ink }, hoverinfo: "x+y", showlegend: false }];
  if (!fit || typeof fit === "string") return traces;
  const low = across.min;
  const high = across.max;
  const xs = Array.from({ length: FIT_SAMPLES + 1 }, (_, i) => low + ((high - low) * i) / FIT_SAMPLES);
  const ys = xs.map((x) => {
    const y = fit.f(x);
    return Number.isFinite(y) ? y : null;
  });
  traces.push({ type: "scatter", mode: "lines", x: xs, y: ys, line: { color: ink, width: 1.5, dash: "dot" }, hoverinfo: "x+y", showlegend: false });
  return traces;
}

/**
 * What the graph's description says (GC8): each curve y = f(x) in words, then, for the others, what is drawn, as said
 * above the graph.
 */
function describeGraph(parsed: Parsed | null, several: { text: string; parsed: Parsed }[] | null, reading: { curves: Traceable[]; points: KeyPoint[]; pointsRead: boolean }, range: Range): string[] {
  const curves = describeCurves(reading.curves, reading.points, range, reading.pointsRead);
  const items = several ?? (parsed ? [{ text: "", parsed }] : []);
  const others = items.filter(({ parsed: p }) => p.graph.kind !== "curve" || p.graph.swap || p.graph.limit).map(({ parsed: p }) => p.says);
  return [...curves, ...others];
}

/**
 * The graph in words (GC8), for a screen reader (the graph points to it) and for anyone who opens it: each curve y = f(x)
 * as it runs, with its key points and values; for other graphs, what is drawn.
 */
function GraphDescription({ paragraphs }: { paragraphs: string[] }) {
  if (paragraphs.length === 0) return null;
  return (
    <details className="graph-description">
      <summary>Describe the graph</summary>
      <div id="graph-description">
        {paragraphs.map((p, k) => (
          <p key={k}>
            <InlineText text={p} />
          </p>
        ))}
      </div>
    </details>
  );
}

/** Under the graph (GC2): where the chosen point is, then the key points, each to click and choose. */
function GraphReading({ curves, points, cursor, onChoose }: { curves: Traceable[]; points: KeyPoint[]; cursor: Cursor | null; onChoose: (c: Cursor) => void }) {
  const said = cursorSaid(curves, cursor);
  if (curves.length === 0) return null;
  return (
    <div className="graph-reading">
      <p className="hint" aria-live="polite">{said ? <InlineText text={said} /> : "Click a marked point or a curve to read it off."}</p>
      {points.length > 0 && (
        <ul className="graph-points" role="list" aria-label="Key points">
          {points.slice(0, LISTED_MAX).map((p, k) => (
            <li key={k}>
              <button type="button" className="link" onClick={() => onChoose({ curve: p.curves[0]!, x: p.x, point: p })}>
                {p.curves.map((c) => (
                  <span key={c} className="swatch" style={{ background: curves[c]?.colour }} aria-hidden="true" />
                ))}
                {pointSaid(p)}
              </button>
            </li>
          ))}
          {points.length > LISTED_MAX && <li className="hint">and {points.length - LISTED_MAX} more on the graph</li>}
        </ul>
      )}
    </div>
  );
}
