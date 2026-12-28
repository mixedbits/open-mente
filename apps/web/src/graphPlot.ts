import { range3, sampleCurve, sampleGrid, sampleVolume } from "./graph.ts";
import type { GraphBlock } from "./graphBlock.ts";
import { implicitPieces } from "./graphImplicit.ts";
import type { Graph } from "./graphTypes.ts";
import type { Range } from "./graphSample.ts";

/** A color for each function on a graph: told apart in light and in dark, and by someone who can't tell red from green. */
export const COLOURS = ["#f5a524", "#3b82f6", "#10b981", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#a16207", "#6366f1", "#64748b"];

/** What a function is worked out through (the tutor's graphs put a stop-watch on it). */
type Timed = <A extends number[]>(f: (...a: A) => number) => (...a: A) => number;

/** How many squares the curves where an equation holds may read finely on one graph of several (GC3). */
const FINE_SHARED = 600;

/** How many values of t a curve traced by t is read at. */
const PARAMETRIC_SAMPLES = 1000;

/** The curve where an equation in x and y holds (GC3: traced finely, `implicitPieces`), as a line in its color. */
export function implicitTrace(g: Extract<Graph, { kind: "implicit2" }>, range: Range, colour: string, timed: Timed, fineMax?: number): unknown {
  const s = implicitPieces(timed(g.f), range, range, fineMax);
  return { type: "scatter", mode: "lines", x: s.x, y: s.y, line: { color: colour, width: 2.5 }, connectgaps: false, hoverinfo: "x+y" };
}

/** A curve traced by t (GC3): its points over its range of t, with a gap where it has no value. */
export function parametricTrace(g: Extract<Graph, { kind: "parametric" }>, colour: string, timed: Timed): unknown {
  const fx = timed(g.fx);
  const fy = timed(g.fy);
  const x: (number | null)[] = [];
  const y: (number | null)[] = [];
  for (let i = 0; i <= PARAMETRIC_SAMPLES; i++) {
    const t = g.t.min + ((g.t.max - g.t.min) * i) / PARAMETRIC_SAMPLES;
    const a = fx(t);
    const b = fy(t);
    const both = Number.isFinite(a) && Number.isFinite(b);
    x.push(both ? a : null);
    y.push(both ? b : null);
  }
  return { type: "scatter", mode: "lines", x, y, line: { color: colour, width: 2.5 }, connectgaps: false, hoverinfo: "x+y" };
}

/** How many values the shaded area under a curve is drawn at. */
const AREA_SAMPLES = 300;

/** The area under a curve between its ends (GC5), filled down to the x-axis in its color, lightly. */
export function areaTrace(g: Extract<Graph, { kind: "curve" }>, colour: string, timed: Timed): unknown | null {
  if (!g.area) return null;
  const f = timed(g.f);
  const { from, to } = g.area;
  const x: number[] = [];
  const y: (number | null)[] = [];
  for (let i = 0; i <= AREA_SAMPLES; i++) {
    const v = from + ((to - from) * i) / AREA_SAMPLES;
    const value = f(v);
    x.push(v);
    y.push(Number.isFinite(value) ? value : null);
  }
  return { type: "scatter", mode: "lines", x, y, fill: "tozeroy", fillcolor: colour, opacity: 0.3, line: { width: 0, color: colour }, hoverinfo: "skip" };
}

/** A histogram or a box plot of a list (GC5), in its color. The box's quartiles are the ones said under it (as a spreadsheet's QUARTILE.INC). */
export function statsTrace(g: Extract<Graph, { kind: "stats" }>, colour: string): unknown {
  if (g.plot === "histogram") return { type: "histogram", x: g.values, marker: { color: colour, line: { color: colour, width: 1 } }, opacity: 0.75, hoverinfo: "x+y" };
  return { type: "box", x: g.values, name: "", marker: { color: colour }, line: { color: colour }, boxpoints: "all", jitter: 0.3, pointpos: 0, hoverinfo: "x", quartilemethod: "inclusive" };
}

/** A point or a list of points (GC3), as dots in its color. */
export function pointsTrace(g: Extract<Graph, { kind: "points" }>, colour: string): unknown {
  return { type: "scatter", mode: "markers", x: g.xs, y: g.ys, marker: { color: colour, size: 9 }, hoverinfo: "x+y" };
}

/** How fine the grid of a shaded region is. */
const REGION_MESH = 160;

/**
 * Where an inequality holds (GC3): the region shaded in its color, then its edge, dashed when the edge isn't part of
 * it (y < x^2), solid when it is (y <= x^2).
 */
export function regionTraces(g: Extract<Graph, { kind: "region" }>, range: Range, colour: string, timed: Timed): unknown[] {
  const s = sampleGrid(timed(g.f), range, range, REGION_MESH);
  const inside = s.z.map((row) =>
    row.map((v) => {
      if (v === null) return null;
      const holds = g.below ? v < 0 || (!g.strict && v === 0) : v > 0 || (!g.strict && v === 0);
      return holds ? 1 : null;
    }),
  );
  const shade = { type: "heatmap", x: s.a, y: s.b, z: inside, colorscale: [[0, colour], [1, colour]], showscale: false, opacity: 0.25, hoverinfo: "skip", zsmooth: false };
  const edge = { type: "contour", x: s.a, y: s.b, z: s.z, contours: { start: 0, end: 0, size: 1, coloring: "lines" }, line: { width: 2, dash: g.strict ? "dash" : "solid" }, colorscale: [[0, colour], [1, colour]], showscale: false, hoverinfo: "skip" };
  return [shade, edge];
}

/**
 * Several functions on one set of axes, as Plotly draws them (the tutor's graphs, X3; the Graph tab, GR5): all
 * curves in the plane, all polar curves, or all surfaces in space, each in its own color.
 */
export function figure(
  spec: Pick<GraphBlock, "kind" | "range" | "ranged" | "items">,
  timed: Timed,
  { ink, grid }: { ink: string; grid: string },
  { margin }: { margin: Record<string, number> },
): { data: unknown[]; layout: Record<string, unknown>; owners: number[] } {
  const axis = (title: string, r?: [number, number]) => ({ title: { text: title }, gridcolor: grid, zerolinecolor: ink, color: ink, ...(r ? { range: r } : {}) });
  const base = { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: ink }, margin, showlegend: false };
  const data: unknown[] = [];
  /** Which function each trace draws (a region is two traces: its shading and its edge). */
  const owners: number[] = [];
  const push = (item: number, ...traces: unknown[]) => {
    for (const t of traces) {
      data.push(t);
      owners.push(item);
    }
  };
  let layout: Record<string, unknown>;
  // Curves where an equation holds are read finely only so far, shared among them; beyond two, at the coarse grid only.
  const implicit = spec.items.filter((i) => i.parsed.graph.kind === "implicit2").length;
  const fineShare = implicit > 2 ? 0 : Math.floor(FINE_SHARED / Math.max(1, implicit));
  // Where an equation holds is a whole grid worked out: coarser when there are several.
  if (spec.kind === "polar") {
    spec.items.forEach(({ parsed: { graph: g } }, i) => {
      if (g.kind !== "polar") return;
      // One turn, or the range the block gave ("from 0 to 4pi": two turns of a spiral).
      const s = sampleCurve(timed(g.f), spec.ranged ? spec.range : { min: 0, max: 2 * Math.PI }, 720);
      push(i, { type: "scatterpolar", mode: "lines", theta: s.t.map((t) => (t * 180) / Math.PI), r: s.v, line: { color: COLOURS[i], width: 2.5 } });
    });
    layout = { ...base, polar: { bgcolor: "rgba(0,0,0,0)", radialaxis: { color: ink, gridcolor: grid }, angularaxis: { color: ink, gridcolor: grid } } };
  } else if (spec.kind === "plane") {
    let low = Infinity;
    let high = -Infinity;
    let names: [string, string] = ["x", "y"];
    let square = false;
    spec.items.forEach(({ parsed: { graph: g } }, i) => {
      if (g.kind === "curve") {
        const s = sampleCurve(timed(g.f), spec.range);
        const area = areaTrace(g, COLOURS[i]!, timed);
        push(i, { type: "scatter", mode: "lines", x: g.swap ? s.v : s.t, y: g.swap ? s.t : s.v, line: { color: COLOURS[i], width: 2.5 }, connectgaps: false, hoverinfo: "x+y" });
        if (area) push(i, area);
        if (!g.swap) {
          low = Math.min(low, s.low);
          high = Math.max(high, s.high);
          if (g.area) {
            low = Math.min(low, 0);
            high = Math.max(high, 0);
          }
          names = [g.x, g.y];
        }
      } else if (g.kind === "implicit2") {
        push(i, implicitTrace(g, spec.range, COLOURS[i]!, timed, fineShare));
        square = true;
        low = Math.min(low, spec.range.min);
        high = Math.max(high, spec.range.max);
      } else if (g.kind === "stats") {
        push(i, statsTrace(g, COLOURS[i]!));
      } else if (g.kind === "parametric" || g.kind === "points") {
        const trace = g.kind === "points" ? pointsTrace(g, COLOURS[i]!) : parametricTrace(g, COLOURS[i]!, timed);
        push(i, trace);
        // The view takes in its points (as far as the range of x goes).
        const ys = ((trace as { y: (number | null)[] }).y).filter((v): v is number => v !== null);
        if (ys.length > 0) {
          low = Math.min(low, ...ys.map((v) => v - 1));
          high = Math.max(high, ...ys.map((v) => v + 1));
        }
      } else if (g.kind === "region") {
        push(i, ...regionTraces(g, spec.range, COLOURS[i]!, timed));
        square = true;
        low = Math.min(low, spec.range.min);
        high = Math.max(high, spec.range.max);
      }
    });
    let y = Number.isFinite(low) && Number.isFinite(high) ? ([low, high] as [number, number]) : undefined;
    // Where an equation holds, or a region, is worked out over the range both ways: the view is that square, at one
    // scale (a curve beside it that runs further, y = x^2, leaves it at the edge rather than squeezing it).
    if (square) y = [spec.range.min, spec.range.max];
    layout = { ...base, xaxis: axis(names[0], [spec.range.min, spec.range.max]), yaxis: { ...axis(names[1], y), ...(square ? { scaleanchor: "x" } : {}) } };
  } else {
    const r3 = range3(spec.range);
    // Many surfaces at once: each a little coarser, so the picture still turns smoothly.
    const fine = spec.items.length > 4 ? 36 : 54;
    let names: [string, string, string] = ["x", "y", "z"];
    spec.items.forEach(({ parsed: { graph: g } }, i) => {
      const colour = [[0, COLOURS[i]], [1, COLOURS[i]]];
      if (g.kind === "surface") {
        const s = sampleGrid(timed(g.f), r3, r3, fine);
        push(i, { type: "surface", x: s.a, y: s.b, z: s.z, colorscale: colour, showscale: false, opacity: spec.items.length > 1 ? 0.8 : 1, hoverinfo: "x+y+z" });
        names = [g.x, g.y, g.z];
      } else if (g.kind === "implicit3") {
        const s = sampleVolume(timed(g.f), r3);
        push(i, { type: "isosurface", x: s.x, y: s.y, z: s.z, value: s.v, isomin: 0, isomax: 0, surface: { count: 1 }, caps: { x: { show: false }, y: { show: false }, z: { show: false } }, colorscale: colour, showscale: false, opacity: 0.8, hoverinfo: "skip" });
      }
    });
    layout = { ...base, margin: { l: 0, r: 0, t: 0, b: 0 }, scene: { xaxis: axis(names[0]), yaxis: axis(names[1]), zaxis: axis(names[2]) } };
  }
  return { data, layout, owners };
}
