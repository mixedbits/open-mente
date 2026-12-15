import { said } from "./graphMath.ts";
import { kindSaid, traced, zoomed, type KeyPoint } from "./graphPoints.ts";

/**
 * Reading a graph in the Graph tab (GC2): its key points marked, a point chosen on a curve (by clicking it, or one of
 * the key points, or by tracing with the keys), and zooming with the keys. What is drawn for them, and what each key
 * does, worked out here; the panel only keeps the state and draws.
 */

/** A curve y = f(x) on the graph that can be traced: its function, its colour, its trace in the plot, and how it reads. */
export interface Traceable {
  f: (x: number) => number;
  colour: string;
  /** Its place among the plot's traces. */
  trace: number;
  /** As it reads, for the line saying where the point is (a formula between "$"). */
  label: string;
}

/** The point chosen: on which curve, at what x; and the key point it is, when it is one. */
export interface Cursor {
  curve: number;
  x: number;
  point?: KeyPoint;
}

/** A view of the plane: its x and y ranges. */
export interface View {
  x: [number, number];
  y: [number, number];
}

/** Where the chosen point is: a key point where it was found, otherwise on its curve at x. Null where the curve has no value. */
export function cursorAt(curves: Traceable[], cursor: Cursor | null): { x: number; y: number } | null {
  if (!cursor) return null;
  if (cursor.point) return { x: cursor.point.x, y: cursor.point.y };
  const curve = curves[cursor.curve];
  if (!curve) return null;
  const y = curve.f(cursor.x);
  if (!Number.isFinite(y)) return null;
  return { x: cursor.x, y };
}

/** A point's coordinates, as written: (1.4142, 0). */
export function coordinates(x: number, y: number): string {
  return `(${said(x)}, ${said(y)})`;
}

/** A key point in words: "A zero (1.4142, 0)". */
export function pointSaid(p: KeyPoint): string {
  const words = kindSaid(p.kind);
  return `${words[0]!.toUpperCase()}${words.slice(1)} ${coordinates(p.x, p.y)}`;
}

/**
 * What is drawn over the graph to read it: the key points as open circles (their trace comes first, so a click on
 * one can be told by its place), the chosen point filled in its curve's colour, and its coordinates beside it.
 */
export function marks(curves: Traceable[], points: KeyPoint[], cursor: Cursor | null, ink: string): { data: unknown[]; annotations: unknown[] } {
  const data: unknown[] = [];
  const annotations: unknown[] = [];
  data.push({
    type: "scatter",
    mode: "markers",
    x: points.map((p) => p.x),
    y: points.map((p) => p.y),
    text: points.map(pointSaid),
    hoverinfo: "text",
    marker: { symbol: "circle-open", size: 10, color: ink, line: { width: 1.5 } },
    showlegend: false,
  });
  const at = cursorAt(curves, cursor);
  if (at && cursor) {
    const colour = curves[cursor.curve]?.colour ?? ink;
    data.push({ type: "scatter", mode: "markers", x: [at.x], y: [at.y], marker: { size: 12, color: colour, line: { color: ink, width: 1.5 } }, hoverinfo: "skip", showlegend: false });
    annotations.push({ x: at.x, y: at.y, text: coordinates(at.x, at.y), showarrow: true, arrowhead: 0, ax: 0, ay: -28, font: { color: ink }, bgcolor: "rgba(0,0,0,0)" });
  }
  return { data, annotations };
}

/** The line saying where the chosen point is: on which curve, its coordinates, and what kind of point it is. */
export function cursorSaid(curves: Traceable[], cursor: Cursor | null): string | null {
  const at = cursorAt(curves, cursor);
  if (!cursor) return null;
  const curve = curves[cursor.curve];
  if (!curve) return null;
  if (!at) return `On ${curve.label}: no value at x = ${said(cursor.x)}.`;
  const kind = cursor.point ? `, ${kindSaid(cursor.point.kind)}` : "";
  return `On ${curve.label}: x = ${said(at.x)}, y = ${said(at.y)}${kind}.`;
}

/** What a key does to the graph: a new chosen point, a new view, the view as it was drawn, or nothing. */
export type KeyResult = { cursor: Cursor | null } | { view: View } | { reset: true } | null;

/** The key points of one curve in order along x, for stepping through them with the keys (GC8). */
function pointsAlong(points: KeyPoint[], curve: number): KeyPoint[] {
  return points.filter((p) => p.curves.includes(curve)).sort((a, b) => a.x - b.x);
}

/** The next key point along the curve past x (or the one before it), if there is one. */
function nextPoint(points: KeyPoint[], curve: number, x: number, forward: boolean): KeyPoint | null {
  const along = pointsAlong(points, curve);
  // (A key point at the chosen point itself isn't the next one.)
  const near = Number.isFinite(x) ? 1e-9 * (1 + Math.abs(x)) : 0;
  if (forward) return along.find((p) => p.x > x + near) ?? null;
  return along.filter((p) => p.x < x - near).at(-1) ?? null;
}

/**
 * A key pressed on the graph: ← and → trace along the curve (Shift: further), Page Down and Page Up go to the next or
 * the previous key point on it (GC8), Home and End to the ends of the view, ↑ and ↓ to the next or the previous curve,
 * + and − zoom in and out (about the chosen point, if there is one), 0 puts the view back, and Esc lets the point go.
 */
export function keyOnGraph(key: string, shift: boolean, curves: Traceable[], cursor: Cursor | null, view: View, points: KeyPoint[] = []): KeyResult {
  const middle = (view.x[0] + view.x[1]) / 2;
  if (key === "PageDown" || key === "PageUp") {
    if (curves.length === 0) return null;
    const curve = cursor?.curve ?? 0;
    const forward = key === "PageDown";
    let from = forward ? -Infinity : Infinity;
    if (cursor) from = cursor.point ? cursor.point.x : cursor.x;
    const point = nextPoint(points, curve, from, forward);
    if (!point) return null;
    return { cursor: { curve, x: point.x, point } };
  }
  if (key === "Home" || key === "End") {
    if (curves.length === 0) return null;
    const x = key === "Home" ? view.x[0] : view.x[1];
    return { cursor: { curve: cursor?.curve ?? 0, x } };
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (curves.length === 0) return null;
    const direction = key === "ArrowRight" ? 1 : -1;
    if (!cursor) return { cursor: { curve: 0, x: middle } };
    const from = cursor.point ? cursor.point.x : cursor.x;
    return { cursor: { curve: cursor.curve, x: traced(from, view.x, direction, shift) } };
  }
  if (key === "ArrowUp" || key === "ArrowDown") {
    if (curves.length === 0) return null;
    const step = key === "ArrowUp" ? 1 : -1;
    if (!cursor) return { cursor: { curve: 0, x: middle } };
    const curve = (cursor.curve + step + curves.length) % curves.length;
    const x = cursor.point ? cursor.point.x : cursor.x;
    return { cursor: { curve, x } };
  }
  if (key === "+" || key === "=" || key === "-" || key === "_") {
    const factor = key === "+" || key === "=" ? 0.5 : 2;
    const at = cursorAt(curves, cursor);
    return { view: { x: zoomed(view.x, factor, at?.x), y: zoomed(view.y, factor, at?.y) } };
  }
  if (key === "0") return { reset: true };
  if (key === "Escape" && cursor) return { cursor: null };
  return null;
}
