import { useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { readGraph } from "./graph.ts";
import { angleBetween, frame2d, planeAxes, plainFormula, project3d, reach3d, show, tip, type Vector, type VectorSpec } from "./vectors.ts";

/**
 * The arrows take the colours `v0` … `v5` in turn (blue, orange, green, purple, red, teal: set in the styles,
 * a shade for light and one for dark, so the picture follows the app's theme). Lines, planes and what a
 * matrix does are in the `accent` colour (angles too). A field is blue when it is drawn alone, and in the text's
 * quieter colour (`muted`) beside arrows or points, so it is never taken for one of them.
 */
const HUES = 6;
/** A field's colour: blue alone, the quieter text colour beside arrows or points. */
const fieldHue = (spec: VectorSpec) => (spec.vectors.length ? "muted" : "v0");
/** A field's formulas as written, kept on one line when the key wraps (a break could otherwise follow a minus). */
const formula = (parts: readonly string[]) => <span className="key-formula">({parts.join(", ")})</span>;
const hue = (i: number) => `v${i % HUES}`;
const SIZE = 340;
const PAD = 34;
/** How long an arrowhead is: a vector's, an axis's and a field's. */
const HEAD = 14;
/** A dashed arrow's head: it is a thinner line. */
const DASHED_HEAD = 12;
const AXIS_HEAD = 8;
const FIELD_HEAD = 6;

/** A tuple as it is written, kept on one line when the key wraps (its commas are followed by no-break spaces). */
const tuple = (v: readonly number[]) => `(${v.map(show).join(",\u00a0")})`;
const components = (v: Vector) => tuple(v.by);
/** A coordinate on the page, to a tenth of a pixel: shorter pictures, no difference to see. */
const r1 = (n: number) => Math.round(n * 10) / 10;
/** A number beside an axis, with a real minus sign. */
const tickText = (n: number) => show(n).replace("-", "−");

/** Fields already read, by their formulas: a picture is drawn again on every turn of a 3D one. */
const fields = new Map<string, ((p: number[]) => number[]) | null>();

/**
 * A field's formulas as functions of position, worked out by the Graph tool's reader. Only plain arithmetic in
 * x, y, z is given to it (`plainFormula`): the formulas are a model's. Null when one can't be read: the field
 * is then left out, and the key says so.
 */
export function fieldAt(exprs: readonly string[], dim: 2 | 3): ((p: number[]) => number[]) | null {
  const key = `${dim}|${exprs.join("|")}`;
  if (!fields.has(key)) {
    if (fields.size > 50) fields.clear();
    fields.set(key, readField(exprs, dim));
  }
  return fields.get(key)!;
}

function readField(exprs: readonly string[], dim: 2 | 3): ((p: number[]) => number[]) | null {
  if (!exprs.every(plainFormula)) return null;
  try {
    const fs = exprs.map((e) => {
      // Every variable named, so the formula is read as one of x, y (and z) even when it uses fewer.
      const g = readGraph(dim === 2 ? `z = (${e}) + 0*x + 0*y` : `(${e}) + 0*x + 0*y + 0*z = 0`).graph;
      if (dim === 2 && g.kind === "surface") return (p: number[]) => g.f(p[0]!, p[1]!);
      if (dim === 3 && g.kind === "implicit3") return (p: number[]) => g.f(p[0]!, p[1]!, p[2]!);
      throw new Error("not a formula in x, y, z");
    });
    return (p) => fs.map((f) => f(p));
  } catch {
    return null;
  }
}

/** A field's arrows at these places, the longest of them `longest` long: where each starts and ends. */
function fieldArrows(at: (p: number[]) => number[], places: number[][], longest: number): { from: number[]; to: number[] }[] {
  const values = places.map((p) => ({ p, v: at(p) })).filter((x) => x.v.every(Number.isFinite));
  const most = Math.max(0, ...values.map((x) => Math.hypot(...x.v)));
  if (!most) return [];
  return values.filter((x) => Math.hypot(...x.v) > most * 0.02).map((x) => ({ from: x.p, to: x.p.map((c, i) => c + (x.v[i]! / most) * longest) }));
}

/**
 * Vectors drawn from what a tutor wrote (X2): in the plane on a grid with both axes to one scale,
 * or in space, where dragging turns the picture so depth can be seen. Each arrow has its colour,
 * its name beside it, and a line in the key with its components.
 */
export function VectorDiagram({ spec }: { spec: VectorSpec }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <figure className="vector-diagram">
      {spec.dim === 2 ? <Plane spec={spec} id={id} /> : <Space spec={spec} />}
      <figcaption>
        {spec.title && <strong>{spec.title}</strong>}
        <ul className="vector-key">
          {spec.vectors.map((v, i) => (
            <li key={i}>
              {keyMark({ kind: keyKind(v), hue: hue(i) })}
              <span>
                {keyName({ label: v.label, or: v.point ? "point" : "vector" })} {v.point ? "at" : "="} {components(v)}
                {!v.point && v.from.some((x) => x !== 0) ? `, from ${tuple(v.from)}` : ""}
              </span>
            </li>
          ))}
          {spec.lines.map((l, i) => <li key={`l${i}`}>{keyMark({ kind: "line", hue: "accent" })}<span>{keyName({ label: l.label, or: "line" })}: through {tuple(l.through)} along {tuple(l.dir)}</span></li>)}
          {spec.planes.map((p, i) => <li key={`p${i}`}>{keyMark({ kind: "plane", hue: "accent" })}<span>{keyName({ label: p.label, or: "plane" })}: normal {tuple(p.normal)} through {tuple(p.through)}</span></li>)}
          {spec.angles.map((a, i) => <li key={`a${i}`}>{keyMark({ kind: "angle", hue: "accent" })}<span>{keyName({ label: a.label, or: "angle" })} = {show(angleBetween(spec.vectors[a.a]!.by, spec.vectors[a.b]!.by))}° between {keyName({ label: spec.vectors[a.a]!.label, or: "" })} and {keyName({ label: spec.vectors[a.b]!.label, or: "" })}</span></li>)}
          {spec.matrix && <li>{keyMark({ kind: "plane", hue: "accent" })}<span>The grid under the matrix with rows {tuple(spec.matrix[0])} and {tuple(spec.matrix[1])}: (1, 0) goes to {tuple([spec.matrix[0][0], spec.matrix[1][0]])}, (0, 1) to {tuple([spec.matrix[0][1], spec.matrix[1][1]])}</span></li>}
          {spec.field && <li>{keyMark({ kind: "arrow", hue: fieldHue(spec) })}<span>The field {formula(spec.field)}{fieldAt(spec.field, spec.dim) ? ", its arrows scaled to fit, darker where it is stronger" : ": its formulas couldn't be read, so it isn't drawn"}</span></li>}
        </ul>
        {spec.dim === 3 && <span className="hint">Drag the picture to turn it.</span>}
      </figcaption>
    </figure>
  );
}

type KeyKind = "arrow" | "dashed" | "dot" | "line" | "plane" | "angle";
const keyKind = (v: Vector): KeyKind => {
  if (v.point) return "dot";
  return v.dashed ? "dashed" : "arrow";
};

/**
 * What a line of the key stands for, drawn small as it looks in the picture (an arrow, a dashed arrow, a dot, a
 * line, a patch, a wedge): one element, its shape a mask in the styles, in the colour of what it stands for.
 */
function keyMark({ kind, hue }: { kind: KeyKind; hue: string }) {
  return <span className={`key-mark ${kind} ${hue}`} aria-hidden="true" />;
}

/** A name in the key as it is in the picture (math italic), or plain words when there is none. */
function keyName({ label, or }: { label: string; or: string }) {
  return label ? <span className="key-name">{label}</span> : or;
}

/**
 * An arrow from (x1, y1) to (x2, y2) on the page: a filled, slightly concave head `size` long with its tip
 * exactly at the end, and the shaft stopped inside the head, so neither its end nor its cap shows past the tip.
 * A short arrow gets a smaller head. Null when the arrow has no length on the page.
 */
export function arrow(x1: number, y1: number, x2: number, y2: number, size: number): { shaft: [number, number, number, number]; head: string } | null {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.5) return null;
  const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
  const length = Math.min(size, len * 0.6);
  const half = length * 0.4;
  const back = (d: number) => [x2 - ux * d, y2 - uy * d] as const;
  const [bx, by] = back(length);
  const [nx, ny] = back(length * 0.8);
  const [sx, sy] = back(length * 0.7);
  return {
    shaft: [x1, y1, sx, sy],
    head: `M${r1(x2)} ${r1(y2)}L${r1(bx - uy * half)} ${r1(by + ux * half)}L${r1(nx)} ${r1(ny)}L${r1(bx + uy * half)} ${r1(by - ux * half)}Z`,
  };
}

/**
 * An arrow drawn: its shaft (dashed when asked) and its head, in the colour of what holds it. An arrow `ringed`
 * ends where another's head already is: it stops 3 px short and its head has an edge in the page's colour, so
 * both heads read.
 */
function arrowShape({ x1, y1, x2, y2, size = HEAD, dashed = false, ringed = false }: { x1: number; y1: number; x2: number; y2: number; size?: number; dashed?: boolean; ringed?: boolean }) {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const short = ringed ? 3 / len : 0;
  const [ex, ey] = [x2 - (x2 - x1) * short, y2 - (y2 - y1) * short];
  const a = arrow(x1, y1, ex, ey, dashed ? Math.min(size, DASHED_HEAD) : size);
  if (!a) return null;
  const [sx1, sy1, sx2, sy2] = a.shaft;
  return (
    <>
      <line className={dashed ? "shaft dashed" : "shaft"} x1={r1(sx1)} y1={r1(sy1)} x2={r1(sx2)} y2={r1(sy2)} />
      <path className={ringed ? "head ringed" : "head"} d={a.head} />
    </>
  );
}

type PageArrow = { x1: number; y1: number; x2: number; y2: number };

/**
 * A field's arrows, in four shades of one colour by their length (how strong the field is there), each shade
 * one path: the faintest for the weakest quarter, full colour for the strongest.
 */
function fieldShape({ arrows, hue }: { arrows: PageArrow[]; hue: string }) {
  const length = (a: PageArrow) => Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  const longest = Math.max(1e-9, ...arrows.map(length));
  const shades: PageArrow[][] = [[], [], [], []];
  for (const a of arrows) {
    // (One a few pixels long would be only a head: a dot, not an arrow.)
    if (length(a) >= 4) shades[Math.min(3, Math.floor((length(a) / longest) * 4))]!.push(a);
  }
  return (
    <g className={hue}>
      {shades.map((group, k) => group.length > 0 && <path key={k} className={`field f${k}`} d={arrowsPath(group, FIELD_HEAD)} />)}
    </g>
  );
}

/** Many small arrows as one path (a field's): each a shaft and a head; the path is stroked and filled in one colour. */
function arrowsPath(arrows: { x1: number; y1: number; x2: number; y2: number }[], size: number): string {
  let d = "";
  for (const { x1, y1, x2, y2 } of arrows) {
    const a = arrow(x1, y1, x2, y2, size);
    if (a) d += `M${r1(a.shaft[0])} ${r1(a.shaft[1])}L${r1(a.shaft[2])} ${r1(a.shaft[3])}${a.head}`;
  }
  return d;
}

/** A field's arrow moved back by half its length, so it is centred on the place it is for. */
function centred(f: { from: number[]; to: number[] }): { from: number[]; to: number[] } {
  const half = f.to.map((c, i) => (c - f.from[i]!) / 2);
  return { from: f.from.map((c, i) => c - half[i]!), to: f.to.map((c, i) => c - half[i]!) };
}

type Segment = [number, number, number, number];
type Spot = { x: number; y: number };

/** How far a point is from a segment, on the page. */
function distance(px: number, py: number, [x1, y1, x2, y2]: Segment): number {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** How far apart two segments are on the page: 0 when they cross. */
function apart(a: Segment, b: Segment): number {
  const side = (s: Segment, x: number, y: number) => Math.sign((s[2] - s[0]) * (y - s[1]) - (s[3] - s[1]) * (x - s[0]));
  const crosses = side(a, b[0], b[1]) * side(a, b[2], b[3]) < 0 && side(b, a[0], a[1]) * side(b, a[2], a[3]) < 0;
  if (crosses) return 0;
  return Math.min(distance(a[0], a[1], b), distance(a[2], a[3], b), distance(b[0], b[1], a), distance(b[2], b[3], a));
}

/**
 * Where an arrow's name goes: beside it, part way along, on whichever side is clear. The first of a few spots
 * (past half way on its left, then its right, then nearer the tail or the tip) that keeps off the lines drawn
 * and the names already placed, so arrows that end at one point (a, then b from its tip, and a + b) keep
 * their names apart. The spot found is added to `taken`.
 */
function nameAt(x1: number, y1: number, x2: number, y2: number, label: string, lines: Segment[], taken: Spot[]): Spot {
  // (A name's middle is about 5 px above where its line of text sits; its ends are about 4.5 px a letter from it.)
  const half = Math.max(0, label.length * 4.5 - 5);
  const spots = spotsBeside(x1, y1, x2, y2, half).map((s) => onCanvas(s, half));
  // (The name taken as the line through its middle, from end to end.)
  const clearOfLines = (s: Spot) => lines.every((l) => apart([s.x - half, s.y - 5, s.x + half, s.y - 5], l) > 10);
  const clear = (s: Spot) => taken.every((q) => Math.hypot(s.x - q.x, s.y - q.y) > 22 + half) && clearOfLines(s);
  const spot = spots.find(clear) ?? spots[0]!;
  taken.push(spot);
  return spot;
}

/**
 * The spots a name of this half-width may take beside an arrow, best first: past half way along on its left,
 * then its right, then nearer the tail, then nearer the tip. Beside an upright arrow a long name sits further
 * off, so its end doesn't reach the arrow.
 */
function spotsBeside(x1: number, y1: number, x2: number, y2: number, half: number): Spot[] {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
  const off = 16 + half * Math.abs(uy);
  const spots: Spot[] = [];
  for (const t of [0.58, 0.4, 0.75]) {
    const [ax, ay] = [x1 + ux * len * t, y1 + uy * len * t];
    for (const side of [1, -1]) spots.push({ x: ax + uy * off * side, y: ay - ux * off * side + 5 });
  }
  return spots;
}

/** A name's spot moved, if it must be, so the whole name is on the picture, 4 px in from its edges. */
function onCanvas(s: Spot, half: number): Spot {
  const reach = half + 5;
  return { x: Math.max(4 + reach, Math.min(SIZE - 4 - reach, s.x)), y: Math.max(18, Math.min(SIZE - 6, s.y)) };
}

/**
 * How much a shape about `centre` can be kept of its size and stay on the picture, 6 px in from its edges:
 * 1 when it fits, less when a corner would go past an edge (the centre is on the picture).
 */
function fits(centre: Spot, corners: Spot[]): number {
  const [lo, hi] = [6, SIZE - 6];
  // What part of the way from the centre to a corner, along one axis, stays inside.
  const inside = (c: number, p: number) => {
    if (p < lo) return (c - lo) / (c - p);
    if (p > hi) return (hi - c) / (p - c);
    return 1;
  };
  const parts = corners.flatMap((p) => [inside(centre.x, p.x), inside(centre.y, p.y)]);
  return Math.max(0, Math.min(1, ...parts));
}

/** Which arrowheads end where an earlier one does (within 3 px): those are drawn ringed, so both heads read. */
function sharedTips(tips: Spot[]): boolean[] {
  return tips.map((t, i) => tips.slice(0, i).some((u) => Math.hypot(t.x - u.x, t.y - u.y) < 3));
}

/** The box a number beside an axis takes (11 px figures, about 6 px each), its line of text at (x, y). */
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
function numberBox(x: number, y: number, text: string, anchor: "middle" | "end"): Box {
  const width = text.length * 6;
  const left = anchor === "end" ? x - width : x - width / 2;
  return { left, right: left + width, top: y - 9, bottom: y + 1 };
}

/** Whether a point on the page is in a box, or within `margin` of it. */
const near = (p: Spot, b: Box, margin: number) => p.x > b.left - margin && p.x < b.right + margin && p.y > b.top - margin && p.y < b.bottom + margin;

/**
 * Whether a number's box would touch the head, `size` long, of an arrow from `from` to `end` (the head itself,
 * with 2 px to spare). A point is an arrow with no length: its dot.
 */
function onHead(box: Box, from: Spot, end: Spot, size: number): boolean {
  const len = Math.hypot(end.x - from.x, end.y - from.y) || 1;
  const [ux, uy] = [(end.x - from.x) / len, (end.y - from.y) / len];
  // Points along the head's middle, from its tip back to its base, each with the head's half-width there (0.4 of
  // its length at the base, nothing at the tip) and 2 px to spare.
  return [0, 0.25, 0.5, 0.75, 1].some((t) => near({ x: end.x - ux * size * t, y: end.y - uy * size * t }, box, size * 0.4 * t + 2));
}

/** Whether a number's box would touch the head of any of these arrows. */
const onAnArrow = (box: Box, arrows: { from: Spot; to: Spot }[]) => arrows.some((a) => onHead(box, a.from, a.to, HEAD));

/**
 * Where an angle's label goes: on the line halfway between its arms (`along`, a unit vector on the page), outside
 * its arc, at the first of a few distances that keeps it off the arrows.
 */
function angleLabelAt(centre: Spot, along: Spot, radius: number, lines: Segment[]): Spot {
  const spots = [1.6, 2.1, 2.7].map((k) => ({ x: centre.x + along.x * radius * k, y: centre.y + along.y * radius * k + 4 }));
  return spots.find((s) => lines.every((l) => distance(s.x, s.y - 4, l) > 9)) ?? spots[0]!;
}

/** A name as a textbook sets it: in the math font, a number at its end as a subscript (v1 is v₁). */
function nameText({ x, y, label, hue, start = false }: { x: number; y: number; label: string; hue: string; start?: boolean }, key?: string) {
  const sub = /^(.*[^\d\s])(\d+)$/.exec(label);
  return (
    <text key={key} className={start ? `name start ${hue}` : `name ${hue}`} x={r1(x)} y={r1(y)}>
      {sub ? (
        <>
          {sub[1]}
          <tspan className="sub" dy={4}>{sub[2]}</tspan>
        </>
      ) : (
        label
      )}
    </text>
  );
}

/**
 * An angle in the plane at `centre`, from direction `a` round to direction `b` (unit vectors on the page, y down;
 * `sweep` the turn in radians, positive the usual way), `radius` from it: a soft wedge and its arc, or for a
 * right angle the square corner a textbook draws.
 */
function angleMark(centre: Spot, a: Spot, b: Spot, sweep: number, radius: number, right: boolean): { wedge: string; edge: string } {
  const at = (s: Spot, r: number) => `${r1(centre.x + s.x * r)} ${r1(centre.y + s.y * r)}`;
  let edge: string;
  if (right) {
    const side = radius * 0.6;
    const corner = { x: a.x + b.x, y: a.y + b.y };
    edge = `M${at(a, side)}L${at(corner, side)}L${at(b, side)}`;
  } else {
    // On the page y runs down, so a turn the positive way is drawn with the sweep flag off.
    edge = `M${at(a, radius)}A${radius} ${radius} 0 0 ${sweep > 0 ? 0 : 1} ${at(b, radius)}`;
  }
  return { wedge: `M${r1(centre.x)} ${r1(centre.y)}L${edge.slice(1)}Z`, edge };
}

interface PlacedName {
  x: number;
  y: number;
  label: string;
  /** Its colour: the arrow's or point's, or the accent for a line or plane. */
  hue: string;
  /** Set from its start (beside a point or a line), not centred on its spot. */
  start: boolean;
}

/**
 * Where every name goes, given where a point is on the page and the lines the names keep clear of: a plane's
 * beside the point it goes through, a line's `along` units from its point along it, a point's beside it, an
 * arrow's beside the arrow (`nameAt`).
 */
function placeNames(spec: VectorSpec, page: (p: readonly number[]) => Spot, lines: Segment[], along = 0): PlacedName[] {
  const names: PlacedName[] = [];
  const taken: Spot[] = [];
  const beside = (p: readonly number[], label: string, hue: string) => {
    const at = page(p);
    // (Moved left or down if it must be, so the whole name is on the picture: about 9 px a letter.)
    const x = Math.min(at.x + 8, SIZE - 4 - label.length * 9);
    const y = Math.max(18, at.y - 8);
    names.push({ x, y, label, hue, start: true });
    taken.push({ x: x + 6, y: y - 5 });
  };
  for (const l of spec.lines) {
    const len = Math.hypot(...l.dir);
    if (l.label) beside(l.through.map((c, k) => c + (along * l.dir[k]!) / len), l.label, "accent");
  }
  for (const p of spec.planes) if (p.label) beside(p.through, p.label, "accent");
  spec.vectors.forEach((v, i) => {
    if (!v.label) return;
    if (v.point) return beside(tip(v), v.label, hue(i));
    const [a, b] = [page(v.from), page(tip(v))];
    names.push({ ...nameAt(a.x, a.y, b.x, b.y, v.label, lines, taken), label: v.label, hue: hue(i), start: false });
  });
  return names;
}

/** The names, drawn last so each is over every line, with a halo in the page's colour. */
function namesText({ names }: { names: PlacedName[] }) {
  return names.map((n, i) => nameText(n, `n${i}`));
}

/** Whether an angle in degrees is a right angle: it is marked with a square corner, which says 90° without a number. */
const isRight = (degrees: number) => Math.abs(degrees - 90) < 0.01;

function Plane({ spec, id }: { spec: VectorSpec; id: string }) {
  const { min, max, step } = frame2d(spec);
  const scale = (SIZE - 2 * PAD) / (max[0] - min[0]);
  const X = (x: number) => PAD + (x - min[0]) * scale;
  const Y = (y: number) => SIZE - PAD - (y - min[1]) * scale;
  const ticks = (lo: number, hi: number) => Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => Math.round((lo + i * step) * 1e6) / 1e6);
  const [xs, ys] = [ticks(min[0], max[0]), ticks(min[1], max[1])];
  const [left, right, top, bottom] = [X(min[0]), X(max[0]), Y(max[1]), Y(min[1])];
  const [ox, oy] = [X(0), Y(0)];
  const field = spec.field ? fieldAt(spec.field, 2) : null;
  const alt = `A diagram in the plane${spec.title ? `, ${spec.title}` : ""}: ${[...spec.vectors.map((v) => `${v.label || "a vector"} ${components(v)}`), ...spec.lines.map((l) => `a line through ${tuple(l.through)}`), ...(spec.matrix ? ["the grid moved by a matrix"] : []), ...(spec.field ? ["a vector field"] : [])].join("; ")}.`;
  const grid = xs.map((x) => `M${r1(X(x))} ${r1(top)}V${r1(bottom)}`).join("") + ys.map((y) => `M${r1(left)} ${r1(Y(y))}H${r1(right)}`).join("");
  // Short marks across the axes at each step.
  const marks = xs.filter((x) => x !== 0).map((x) => `M${r1(X(x))} ${r1(oy - 3)}v6`).join("") + ys.filter((y) => y !== 0).map((y) => `M${r1(ox - 3)} ${r1(Y(y))}h6`).join("");
  // What the names keep clear of: the axes, the arrows and the lines.
  const segments: Segment[] = [
    [left, oy, right, oy],
    [ox, top, ox, bottom],
    ...spec.vectors.filter((v) => !v.point).map((v): Segment => [X(v.from[0]!), Y(v.from[1]!), X(tip(v)[0]!), Y(tip(v)[1]!)]),
  ];
  const names = placeNames(spec, (p) => ({ x: X(p[0]!), y: Y(p[1]!) }), segments);
  const arrowTips = spec.vectors.map((v) => ({ x: X(tip(v)[0]!), y: Y(tip(v)[1]!) }));
  const ringed = sharedTips(arrowTips);
  // The arrows (and points), whose heads the numbers on the axes keep off.
  const m = spec.matrix;
  // When the grid is dense, every other line is numbered.
  const numbered = (v: number) => step * scale >= 30 || Math.round(v / step) % 2 === 0;
  const page = (p: readonly number[]) => ({ x: X(p[0]!), y: Y(p[1]!) });
  const origin = page([0, 0]);
  const arrows = [
    ...spec.vectors.map((v) => ({ from: page(v.from), to: page(tip(v)) })),
    ...(m ? [{ from: origin, to: page([m[0][0], m[1][0]]) }, { from: origin, to: page([m[0][1], m[1][1]]) }] : []),
  ];
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={alt}>
      <path className="grid" d={grid} />
      <clipPath id={`${id}-clip`}>
        <rect x={r1(left)} y={r1(top)} width={r1(right - left)} height={r1(bottom - top)} />
      </clipPath>
      <g clipPath={`url(#${id}-clip)`}>
        {/* Where a matrix sends the grid: each grid line becomes a line along one of its columns; the unit square becomes a parallelogram. */}
        {spec.matrix &&
          (() => {
            const [[a, b], [c, d]] = spec.matrix;
            const far = (max[0] - min[0]) * 4;
            const n = Math.ceil(far / step);
            const moved = Array.from({ length: 2 * n + 1 }, (_, k) => (k - n) * step)
              .map((k) => `M${r1(X(k * a - far * b))} ${r1(Y(k * c - far * d))}L${r1(X(k * a + far * b))} ${r1(Y(k * c + far * d))}M${r1(X(k * b - far * a))} ${r1(Y(k * d - far * c))}L${r1(X(k * b + far * a))} ${r1(Y(k * d + far * c))}`)
              .join("");
            const square = [[0, 0], [a, c], [a + b, c + d], [b, d]].map(([x, y]) => `${r1(X(x!))},${r1(Y(y!))}`).join(" ");
            return (
              <g className="accent">
                <polygon className="patch" points={square} />
                <path className="grid-moved" d={moved} />
              </g>
            );
          })()}
        {spec.lines.map((l, i) => {
          const far = ((max[0] - min[0]) * 4) / Math.hypot(l.dir[0]!, l.dir[1]!);
          return <line key={`l${i}`} className="line accent" x1={r1(X(l.through[0]! - far * l.dir[0]!))} y1={r1(Y(l.through[1]! - far * l.dir[1]!))} x2={r1(X(l.through[0]! + far * l.dir[0]!))} y2={r1(Y(l.through[1]! + far * l.dir[1]!))} />;
        })}
        {field &&
          fieldShape({
            hue: fieldHue(spec),
            arrows:
              // In the middle of each square of the grid, each arrow centred on its place and at most 0.6 of a square
              // long: none reaches an axis or its numbers.
              fieldArrows(field, xs.slice(1).flatMap((x) => ys.slice(1).map((y) => [x - step / 2, y - step / 2])), step * 0.6)
                .map(centred)
                .map((f) => ({ x1: X(f.from[0]!), y1: Y(f.from[1]!), x2: X(f.to[0]!), y2: Y(f.to[1]!) })),
          })}
      </g>
      <g className="axes">
        {arrowShape({ x1: left, y1: oy, x2: right + 16, y2: oy, size: AXIS_HEAD })}
        {arrowShape({ x1: ox, y1: bottom, x2: ox, y2: top - 16, size: AXIS_HEAD })}
        <path className="marks" d={marks} />
      </g>
      {/* The axes' letters beside their arrowheads: x above its end, y to the right of its end. */}
      <text className="axis-name" x={r1(right + 12)} y={r1(oy - 8)}>x</text>
      <text className="axis-name start" x={r1(ox + 9)} y={r1(top - 9)}>y</text>
      {xs.filter((x) => x !== 0 && numbered(x) && !onAnArrow(numberBox(X(x), oy + 16, tickText(x), "middle"), arrows)).map((x) => <text key={`tx${x}`} className="tick" x={r1(X(x))} y={r1(oy + 16)}>{tickText(x)}</text>)}
      {ys.filter((y) => y !== 0 && numbered(y) && !onAnArrow(numberBox(ox - 7, Y(y) + 4, tickText(y), "end"), arrows)).map((y) => <text key={`ty${y}`} className="tick y-tick" x={r1(ox - 7)} y={r1(Y(y) + 4)}>{tickText(y)}</text>)}
      {spec.matrix && (
        <g className="accent">
          {arrowShape({ x1: ox, y1: oy, x2: X(spec.matrix[0][0]), y2: Y(spec.matrix[1][0]) })}
          {arrowShape({ x1: ox, y1: oy, x2: X(spec.matrix[0][1]), y2: Y(spec.matrix[1][1]) })}
        </g>
      )}
      {/* An angle: a wedge from one vector round to the other, the short way, about their tail. */}
      {spec.angles.map((g, i) => {
        const [va, vb] = [spec.vectors[g.a]!, spec.vectors[g.b]!];
        const ta = Math.atan2(va.by[1]!, va.by[0]!);
        let sweep = Math.atan2(vb.by[1]!, vb.by[0]!) - ta;
        if (sweep > Math.PI) sweep -= 2 * Math.PI;
        if (sweep < -Math.PI) sweep += 2 * Math.PI;
        const centre = { x: X(va.from[0]!), y: Y(va.from[1]!) };
        const towards = (t: number) => ({ x: Math.cos(t), y: -Math.sin(t) });
        const degrees = angleBetween(va.by, vb.by);
        const mark = angleMark(centre, towards(ta), towards(ta + sweep), sweep, 30, isRight(degrees));
        const label = angleLabelAt(centre, towards(ta + sweep / 2), 30, segments);
        return (
          <g key={`g${i}`} className="accent">
            <path className="wedge" d={mark.wedge} />
            <path className="arc" d={mark.edge} />
            {(g.label || !isRight(degrees)) && (
              <text className={g.label ? "angle named" : "angle"} x={r1(label.x)} y={r1(label.y)}>{g.label || `${show(degrees)}°`}</text>
            )}
          </g>
        );
      })}
      {spec.vectors.map((v, i) => {
        const [tx, ty] = tip(v) as [number, number];
        if (v.point) return <circle key={i} className={`dot ${hue(i)}`} cx={r1(X(tx))} cy={r1(Y(ty))} r={4.5} />;
        return (
          <g key={i} className={hue(i)}>
            {arrowShape({ x1: X(v.from[0]!), y1: Y(v.from[1]!), x2: X(tx), y2: Y(ty), dashed: v.dashed, ringed: ringed[i] })}
          </g>
        );
      })}
      {/* Names last, over every line, each with a halo in the page's colour. */}
      {namesText({ names: names })}
    </svg>
  );
}

function Space({ spec }: { spec: VectorSpec }) {
  // Turned a little to the left and tipped toward the viewer: all three axes show.
  const [view, setView] = useState({ yaw: -0.55, pitch: 0.42 });
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const { reach, step } = reach3d(spec);
  const scale = (SIZE / 2 - PAD) / (reach * 1.05);
  // (The origin a little below the middle: what is drawn is mostly above the floor.)
  const at = (p: readonly number[]) => {
    const q = project3d(p, view.yaw, view.pitch);
    return { x: SIZE / 2 + q.x * scale, y: SIZE * 0.6 - q.y * scale, depth: q.depth };
  };
  /** How far forward a place is, from -1 (at the back of what is drawn) to 1 (at the front). */
  const nearness = (depth: number) => Math.max(-1, Math.min(1, depth / reach));
  const o = at([0, 0, 0]);
  const axes = [
    { name: "x", end: [reach, 0, 0] },
    { name: "y", end: [0, reach, 0] },
    { name: "z", end: [0, 0, reach] },
  ];
  const marks = Array.from({ length: Math.floor(reach / step + 1e-9) }, (_, i) => (i + 1) * step);
  const field = spec.field ? fieldAt(spec.field, 3) : null;
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, y: e.clientY, ...view };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    // Never over the top or under the floor: z stays up.
    setView({ yaw: d.yaw + (e.clientX - d.x) * 0.01, pitch: Math.max(-0.2, Math.min(1.45, d.pitch + (e.clientY - d.y) * 0.01)) });
  };
  const alt = `A diagram in space${spec.title ? `, ${spec.title}` : ""}: ${spec.vectors.map((v) => `${v.label || "a vector"} ${components(v)}`).join("; ")}. It can be turned by dragging.`;
  // The floor (z = 0), as a grid: where an arrow's shadow falls says how far along x and y it goes.
  const floor = [-1, 1]
    .flatMap((s) => marks.map((m) => s * m))
    .concat(0)
    .map((m) => {
      const [a, b, c, d] = [at([m, -reach, 0]), at([m, reach, 0]), at([-reach, m, 0]), at([reach, m, 0])];
      return `M${r1(a.x)} ${r1(a.y)}L${r1(b.x)} ${r1(b.y)}M${r1(c.x)} ${r1(c.y)}L${r1(d.x)} ${r1(d.y)}`;
    })
    .join("");
  const axisEnds = axes.map((a) => at(a.end.map((v) => v * 1.06)));
  const segments: Segment[] = [
    ...axisEnds.map((e): Segment => [o.x, o.y, e.x, e.y]),
    ...spec.vectors.filter((v) => !v.point).map((v): Segment => {
      const [a, b] = [at(v.from), at(tip(v))];
      return [a.x, a.y, b.x, b.y];
    }),
  ];
  const names = placeNames(spec, at, segments, reach * 0.9);
  const places = [-1, -0.33, 0.33, 1].flatMap((i) => [-1, -0.33, 0.33, 1].flatMap((j) => [0, 0.5, 1].map((k) => [i * reach * 0.8, j * reach * 0.8, k * reach * 0.8])));
  const fieldOnPage = field
    ? fieldArrows(field, places, reach * 0.28).map((f) => {
        const [a, b] = [at(f.from), at(f.to)];
        return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      })
    : [];
  // Furthest first, so a nearer arrow is drawn over a farther one.
  const order = spec.vectors.map((v, i) => ({ v, i, depth: at(tip(v)).depth + at(v.from).depth })).sort((a, b) => a.depth - b.depth);
  const ringed = sharedTips(order.map(({ v }) => at(tip(v))));
  // The arrows (and points), whose heads the numbers on the axes keep off.
  const arrows = spec.vectors.map((v) => ({ from: at(v.from), to: at(tip(v)) }));
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      role="img"
      aria-label={alt}
      className="turnable"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => setView({ yaw: -0.55, pitch: 0.42 })}
    >
      <path className="grid" d={floor} />
      {axes.map((a, k) => {
        const n = at(a.end.map((v) => v * 1.17));
        return (
          <g key={a.name}>
            <g className="axes">
              {arrowShape({ x1: o.x, y1: o.y, x2: axisEnds[k]!.x, y2: axisEnds[k]!.y, size: AXIS_HEAD })}
            </g>
            <text className="axis-name" x={r1(n.x)} y={r1(n.y + 5)}>{a.name}</text>
            {marks.map((m) => {
              const t = at(a.end.map((v) => (v ? m : 0)));
              // (Not one that would sit on the axis's arrowhead or on an arrow's tip.)
              const box = numberBox(t.x + 7, t.y + 12, tickText(m), "middle");
              if (onHead(box, o, axisEnds[k]!, AXIS_HEAD) || onAnArrow(box, arrows)) return null;
              return <text key={m} className="tick" x={r1(t.x + 7)} y={r1(t.y + 12)}>{tickText(m)}</text>;
            })}
          </g>
        );
      })}
      {/* A plane: a square patch of it, about the point it goes through, seen through. */}
      {spec.planes.map((pl, i) => {
        const [u, v] = planeAxes(pl.normal);
        const patch = (s: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => at(pl.through.map((c, k) => c + s * (a! * u[k]! + b! * v[k]!))));
        // As large as fits on the picture, up to 0.7 of the axes' reach each way.
        const quad = patch(reach * 0.7 * fits(at(pl.through), patch(reach * 0.7)));
        return <polygon key={`pl${i}`} className="patch plane accent" points={quad.map((q) => `${r1(q.x)},${r1(q.y)}`).join(" ")} />;
      })}
      {spec.lines.map((l, i) => {
        const len = Math.hypot(...l.dir);
        const end = (sign: number) => at(l.through.map((c, k) => c + (sign * reach * 1.3 * l.dir[k]!) / len));
        const [a, b] = [end(-1), end(1)];
        return <line key={`l${i}`} className="line accent" x1={r1(a.x)} y1={r1(a.y)} x2={r1(b.x)} y2={r1(b.y)} />;
      })}
      {field && fieldShape({ arrows: fieldOnPage, hue: fieldHue(spec) })}
      {/* An angle in space: the wedge from one vector round to the other, in the plane they span. */}
      {spec.angles.map((g, i) => {
        const [va, vb] = [spec.vectors[g.a]!, spec.vectors[g.b]!];
        const unit = (w: number[]) => w.map((c) => c / (Math.hypot(...w) || 1));
        const [ua, ub] = [unit(va.by), unit(vb.by)];
        const degrees = angleBetween(va.by, vb.by);
        const omega = (degrees * Math.PI) / 180;
        if (omega < 1e-6 || Math.PI - omega < 1e-6) return null;
        const r = reach * 0.3;
        const on = (t: number) => at(va.from.map((c, k) => c + (r * (Math.sin((1 - t) * omega) * ua[k]! + Math.sin(t * omega) * ub[k]!)) / Math.sin(omega)));
        // A right angle is a square corner; another an arc.
        const corner = (a: number, b: number) => at(va.from.map((c, k) => c + r * 0.6 * (a * ua[k]! + b * ub[k]!)));
        const edge = isRight(degrees) ? [corner(1, 0), corner(1, 1), corner(0, 1)] : Array.from({ length: 25 }, (_, k) => on(k / 24));
        const centre = at(va.from);
        const d = edge.map((q) => `${r1(q.x)} ${r1(q.y)}`).join("L");
        const mid = on(0.5);
        const radius = Math.hypot(mid.x - centre.x, mid.y - centre.y) || 1;
        const label = angleLabelAt(centre, { x: (mid.x - centre.x) / radius, y: (mid.y - centre.y) / radius }, radius, segments);
        return (
          <g key={`g${i}`} className="accent">
            <path className="wedge" d={`M${r1(centre.x)} ${r1(centre.y)}L${d}Z`} />
            <path className="arc" d={`M${d}`} />
            {(g.label || !isRight(degrees)) && (
              <text className={g.label ? "angle named" : "angle"} x={r1(label.x)} y={r1(label.y)}>{g.label || `${show(degrees)}°`}</text>
            )}
          </g>
        );
      })}
      {/* Furthest first, so a nearer arrow is drawn over a farther one; a farther one is a little fainter. */}
      {order.map(({ v, i, depth }, k) => {
          const end = tip(v);
          const [a, b] = [at(v.from), at(end)];
          // The arrow's shadow on the floor and the drop from its tip to it: its place in depth.
          const [sa, sb] = [at([v.from[0]!, v.from[1]!, 0]), at([end[0]!, end[1]!, 0])];
          const offFloor = end[2] !== 0 || v.from[2] !== 0;
          // (From 0.88 at the back to 1 at the front: faint enough to tell, never below 3:1 on the page.)
          const opacity = Math.round((0.94 + 0.06 * nearness(depth / 2)) * 100) / 100;
          return (
            <g key={i} className={hue(i)} opacity={opacity < 1 ? opacity : undefined}>
              {offFloor && !v.point && <line className="shadow" x1={r1(sa.x)} y1={r1(sa.y)} x2={r1(sb.x)} y2={r1(sb.y)} />}
              {offFloor && <line className="drop" x1={r1(b.x)} y1={r1(b.y)} x2={r1(sb.x)} y2={r1(sb.y)} />}
              {v.point ? <circle className="dot" cx={r1(b.x)} cy={r1(b.y)} r={4.5} /> : arrowShape({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, dashed: v.dashed, ringed: ringed[k] })}
            </g>
          );
        })}
      {namesText({ names: names })}
    </svg>
  );
}
