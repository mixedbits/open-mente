import { escapeXml, LIGHT, type Palette } from "./render.ts";
import { type Camera, ISO_PITCH, type Solid, type Three, type Vec3, type ViewName } from "./three.ts";

/**
 * Draws a sketch's solids as SVG: one view the learner turns (flat-shaded faces, back to front), or orthographic
 * views laid out like a technical drawing (edges only, hidden ones dashed). Built from numbers and escaped labels
 * only, like the rest of the picture.
 */

const DEG = Math.PI / 180;
/** Turned more than this, two faces meet at an edge worth drawing in a view. */
const CREASE = Math.cos(30 * DEG);
const LABEL_SPACE = 14;
/**
 * Face corners one view may test edges against; past it, the rest of the edges are drawn whole, as seen. The same
 * bound holds for leaving out hidden edges under seen ones.
 */
const VIEW_WORK = 200_000;
/** Pieces of edges one view draws at most. */
const VIEW_SEGMENTS = 1_500;

/** Where the camera looks from: screen right, screen up, and toward the viewer. */
interface Basis {
  r: Vec3;
  u: Vec3;
  d: Vec3;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function n(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "0";
}

function basisOf(camera: Camera): Basis {
  const a = camera.yaw * DEG;
  const p = camera.pitch * DEG;
  return {
    r: [Math.cos(a), Math.sin(a), 0],
    u: [-Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)],
    d: [Math.sin(a) * Math.cos(p), -Math.cos(a) * Math.cos(p), Math.sin(p)],
  };
}

/** A face's unit normal (Newell's method), pointing the way its corners turn counterclockwise. */
function normalOf(pts: Vec3[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function average(pts: Vec3[]): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const p of pts) {
    sum[0] += p[0];
    sum[1] += p[1];
    sum[2] += p[2];
  }
  return [sum[0] / pts.length, sum[1] / pts.length, sum[2] / pts.length];
}

/** The middle of everything drawn and how far it reaches from there: the same however the camera turns. */
function extent(three: Three): { centre: Vec3; radius: number } {
  const pts = [...three.solids.flatMap((s) => s.verts), ...three.labels.map((l) => l.at)];
  if (!pts.length) return { centre: [0, 0, 0], radius: 1 };
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, p[k]!);
      hi[k] = Math.max(hi[k]!, p[k]!);
    }
  }
  const centre: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const radius = Math.max(...pts.map((p) => Math.hypot(...sub(p, centre))));
  return { centre, radius: radius || 1 };
}

// Colours ---------------------------------------------------------------------------------------------------------

function rgbOf(colour: string): Vec3 | undefined {
  const m = /^#([0-9a-f]{6})$/i.exec(colour);
  if (!m) return undefined;
  const v = parseInt(m[1]!, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function hex(rgb: Vec3): string {
  return (
    "#" +
    rgb
      .map((c) =>
        Math.round(Math.min(255, Math.max(0, c)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/**
 * A face's colour: the solid's colour lightened toward the paper, darker the more it is turned from the light. Worked
 * out from the light palette in both themes: the app's dark mode swaps only the palette's own colours (styles.css), so a solid
 * keeps its light shades on the dark surface, while its labels and a technical drawing's lines are swapped.
 */
function shade(base: string, paper: string, light: number): string {
  const b = rgbOf(base);
  const p = rgbOf(paper);
  if (!b || !p) return base;
  const factor = 0.55 + 0.45 * light;
  return hex([0, 1, 2].map((k) => (b[k]! * 0.7 + p[k]! * 0.3) * factor) as Vec3);
}

function darker(colour: string): string {
  const rgb = rgbOf(colour);
  return rgb ? hex(rgb.map((c) => c * 0.7) as Vec3) : colour;
}

// One view the learner turns ----------------------------------------------------------------------------------------

interface Drawn {
  depth: number;
  svg: string;
}

/** How a turnable view puts a 3D point on the canvas: [x, y, depth toward the viewer]. */
function projector(three: Three, camera: Camera, width: number, height: number): (p: Vec3) => Vec3 {
  const { centre, radius } = extent(three);
  const basis = basisOf(camera);
  const distance = three.iso ? 0 : radius * 3.5;
  const nearest = three.iso ? 1 : distance / (distance - radius);
  const scale = (0.45 * Math.min(width, height)) / (radius * nearest);
  return (p) => {
    const q = sub(p, centre);
    const depth = dot(q, basis.d);
    const perspective = distance ? distance / (distance - depth) : 1;
    return [width / 2 + dot(q, basis.r) * scale * perspective, height / 2 - dot(q, basis.u) * scale * perspective, depth];
  };
}

function polygon(pts: Vec3[], fill: string, stroke: string, opacity: number, ink: number): string {
  const points = pts.map((p) => `${n(p[0])},${n(p[1])}`).join(" ");
  const see = opacity < 1 ? ` fill-opacity="${n(opacity)}"` : "";
  return `<polygon points="${points}" fill="${fill}" stroke="${stroke}" stroke-width="${n(0.6 * ink)}" stroke-linejoin="round"${see}/>`;
}

function labelText(at: Vec3, text: string, palette: Palette, font: string, ink: number): string {
  const halo = `stroke="${palette.paper}" stroke-width="${n(3 * ink)}" paint-order="stroke"`;
  return `<text x="${n(at[0])}" y="${n(at[1])}" font-size="${n(11 * ink)}" font-family="${escapeXml(font)}" text-anchor="middle" dominant-baseline="central" fill="${palette.ink}" ${halo}>${escapeXml(text)}</text>`;
}

/** A solid's faces the camera can see, each shaded and with its depth for sorting. */
function solidFaces(solid: Solid, basis: Basis, eye: Vec3 | undefined, project: (p: Vec3) => Vec3, palette: Palette, ink: number): Drawn[] {
  const light = lightOf(basis);
  const out: Drawn[] = [];
  for (const face of solid.faces) {
    const pts = face.map((k) => solid.verts[k]!);
    const normal = normalOf(pts);
    const middle = average(pts);
    const toViewer = eye ? sub(eye, middle) : basis.d;
    const facing = dot(normal, toViewer);
    if (solid.closed && facing <= 0) continue;
    // A plane or mesh is lit on the side the camera sees.
    const side = facing < 0 ? -1 : 1;
    const fill = shade(palette[solid.colour], palette.paper, Math.max(0, side * dot(normal, light)));
    const stroke = solid.smooth ? fill : darker(fill);
    out.push({
      depth: dot(middle, basis.d),
      svg: polygon(pts.map(project), fill, stroke, solid.opacity, ink),
    });
  }
  return out;
}

/** The light comes from over the viewer's left shoulder, wherever the camera turns. */
function lightOf(basis: Basis): Vec3 {
  const v: Vec3 = [0, 1, 2].map((k) => basis.d[k]! * 0.8 + basis.u[k]! * 0.5 - basis.r[k]! * 0.3) as Vec3;
  const len = Math.hypot(...v);
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Faces from farthest to nearest (the painter's order), then labels on top. */
function drawTurnable(three: Three, camera: Camera, width: number, height: number, palette: Palette, font: string, ink: number): string {
  const basis = basisOf(camera);
  const project = projector(three, camera, width, height);
  const { centre, radius } = extent(three);
  // A perspective camera sees from a point; an isometric one from far away, along d.
  let eye: Vec3 | undefined;
  if (!three.iso) eye = [centre[0] + basis.d[0] * radius * 3.5, centre[1] + basis.d[1] * radius * 3.5, centre[2] + basis.d[2] * radius * 3.5];
  const faces = three.solids.flatMap((s) => solidFaces(s, basis, eye, project, palette, ink));
  faces.sort((a, b) => a.depth - b.depth);
  const labels: string[] = [];
  for (const s of three.solids) if (s.label) labels.push(labelText(project(s.centre), s.label, palette, font, ink));
  for (const l of three.labels) {
    const at = project(l.at);
    labels.push(`<circle cx="${n(at[0])}" cy="${n(at[1])}" r="1.8" fill="${palette.ink}"/>`);
    labels.push(labelText([at[0], at[1] - 9, 0], l.text, palette, font, ink));
  }
  return faces.map((f) => f.svg).join("") + labels.join("");
}

// Views like a technical drawing -------------------------------------------------------------------------------------

/** Each view's camera, and its place in the drawing (column, row): top above front, right beside it. */
const VIEWS: Record<ViewName, { camera: Camera; at: [number, number]; title: string }> = {
  top: { camera: { yaw: 0, pitch: 90 }, at: [1, 0], title: "Top" },
  iso: { camera: { yaw: 45, pitch: ISO_PITCH }, at: [2, 0], title: "Iso" },
  left: { camera: { yaw: -90, pitch: 0 }, at: [0, 1], title: "Left" },
  front: { camera: { yaw: 0, pitch: 0 }, at: [1, 1], title: "Front" },
  right: { camera: { yaw: 90, pitch: 0 }, at: [2, 1], title: "Right" },
  back: { camera: { yaw: 180, pitch: 0 }, at: [3, 1], title: "Back" },
  bottom: { camera: { yaw: 0, pitch: -90 }, at: [1, 2], title: "Bottom" },
};

/** A face as seen in one view: its outline on the drawing and how deep it is at any point inside. */
interface Flat {
  pts: [number, number][];
  /** The plane: depth = a·x + b·y + c. */
  a: number;
  b: number;
  c: number;
  box: [number, number, number, number];
}

export interface Segment {
  from: [number, number];
  to: [number, number];
  hidden: boolean;
}

/**
 * A face that hides what is behind it, or undefined when it is seen edge-on (or, closed, from behind). Its corners are
 * on the drawing (y down) with depth measured away from the viewer, so a face toward the viewer points to negative z.
 */
function flatOf(pts: Vec3[], closed: boolean): Flat | undefined {
  const normal = normalOf(pts);
  if (Math.abs(normal[2]) < 1e-9 || (closed && normal[2] > 0)) return undefined;
  const p0 = pts[0]!;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    pts: pts.map((p) => [p[0], p[1]]),
    a: -normal[0] / normal[2],
    b: -normal[1] / normal[2],
    c: dot(normal, p0) / normal[2],
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
}

function inside(pt: [number, number], poly: [number, number][]): boolean {
  let within = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** Where along a→b (0 to 1) it crosses c→d, if it does. */
function crossing(a: Vec3, b: Vec3, c: [number, number], d: [number, number]): number | undefined {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return undefined;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / denom;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / denom;
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : undefined;
}

/** The edges worth drawing in a view: outlines, creases, and where a curved side turns away. */
function edgesOf(solid: Solid, facing: boolean[], normals: Vec3[]): { i: number; j: number; faces: number[] }[] {
  const sides = new Map<string, number[]>();
  solid.faces.forEach((face, f) => {
    face.forEach((k, i) => {
      const j = face[(i + 1) % face.length]!;
      const key = k < j ? `${k},${j}` : `${j},${k}`;
      const list = sides.get(key) ?? [];
      list.push(f);
      sides.set(key, list);
    });
  });
  const out: { i: number; j: number; faces: number[] }[] = [];
  for (const [key, faces] of sides) {
    const [f1, f2] = faces;
    let drawn = f2 === undefined;
    if (f1 !== undefined && f2 !== undefined) {
      const turn = dot(normals[f1]!, normals[f2]!);
      const crease = solid.closed ? turn < CREASE : Math.abs(turn) < CREASE;
      const outline = solid.closed && facing[f1] !== facing[f2];
      drawn = crease || outline;
    }
    const [i, j] = key.split(",").map(Number) as [number, number];
    if (drawn) out.push({ i, j, faces });
  }
  return out;
}

/** One view's edges, each cut where it passes behind a face, with each piece marked seen or hidden. */
export function viewSegments(three: Three, camera: Camera): Segment[] {
  const basis = basisOf(camera);
  const { radius } = extent(three);
  const tolerance = radius * 1e-6;
  let work = 0;
  const projected = three.solids.map((s) => s.verts.map((v): Vec3 => [dot(v, basis.r), -dot(v, basis.u), dot(v, basis.d)]));
  const flats: { flat: Flat; solid: number; face: number }[] = [];
  const out: Segment[] = [];
  const edges: { a: Vec3; b: Vec3; solid: number; faces: number[] }[] = [];
  three.solids.forEach((solid, s) => {
    const pts = projected[s]!;
    const normals = solid.faces.map((f) => normalOf(f.map((k) => solid.verts[k]!)));
    const facing = normals.map((nm) => dot(nm, basis.d) > 1e-9);
    solid.faces.forEach((f, k) => {
      const flat = flatOf(
        f.map((i) => flipDepth(pts[i]!)),
        solid.closed,
      );
      if (flat) flats.push({ flat, solid: s, face: k });
    });
    for (const { i, j, faces } of edgesOf(solid, facing, normals)) edges.push({ a: pts[i]!, b: pts[j]!, solid: s, faces });
  });
  for (const e of edges) {
    if (out.length >= VIEW_SEGMENTS) break;
    // An edge seen end-on is a point: nothing to draw.
    if (Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) < radius * 1e-6) continue;
    const lo: [number, number] = [Math.min(e.a[0], e.b[0]), Math.min(e.a[1], e.b[1])];
    const hi: [number, number] = [Math.max(e.a[0], e.b[0]), Math.max(e.a[1], e.b[1])];
    const near: Flat[] = [];
    let corners = 0;
    for (const { flat, solid, face } of flats) {
      if (++work > VIEW_WORK) break;
      if (solid === e.solid && e.faces.includes(face)) continue;
      const overlaps = flat.box[0] <= hi[0] && flat.box[2] >= lo[0] && flat.box[1] <= hi[1] && flat.box[3] >= lo[1];
      if (!overlaps) continue;
      near.push(flat);
      corners += flat.pts.length;
    }
    const cuts = [0, 1];
    work += corners;
    if (work <= VIEW_WORK) cuts.push(...crossings(e.a, e.b, near));
    cuts.sort((x, y) => x - y);
    const edgeStart = out.length;
    for (let k = 1; k < cuts.length; k++) {
      const t0 = cuts[k - 1]!;
      const t1 = cuts[k]!;
      if (t1 - t0 < 1e-9) continue;
      const mid = along(e.a, e.b, (t0 + t1) / 2);
      work += corners;
      const hidden = work <= VIEW_WORK && near.some((flat) => hides(flat, mid, tolerance));
      appendPiece(out, along(e.a, e.b, t0), along(e.a, e.b, t1), hidden, out.length === edgeStart);
    }
  }
  return tidy(out.slice(0, VIEW_SEGMENTS), radius * 1e-3);
}

/** Where along a→b (0 to 1) it crosses the outlines of the given faces. */
function crossings(a: Vec3, b: Vec3, flats: Flat[]): number[] {
  const out: number[] = [];
  for (const flat of flats) {
    flat.pts.forEach((c, i) => {
      const t = crossing(a, b, c, flat.pts[(i + 1) % flat.pts.length]!);
      if (t !== undefined) out.push(t);
    });
  }
  return out;
}

/** Whether a face is in front of a point on the drawing (depth toward the viewer). */
function hides(flat: Flat, p: Vec3, tolerance: number): boolean {
  const depth = -(flat.a * p[0] + flat.b * p[1] + flat.c);
  return depth > p[2] + tolerance && inside([p[0], p[1]], flat.pts);
}

function flipDepth(p: Vec3): Vec3 {
  return [p[0], p[1], -p[2]];
}

function along(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Adds a piece of an edge, joined to the piece of the same edge before it when both are seen or both hidden. */
function appendPiece(out: Segment[], from: Vec3, to: Vec3, hidden: boolean, first: boolean): void {
  const last = out[out.length - 1];
  if (!first && last && last.hidden === hidden) {
    last.to = [to[0], to[1]];
    return;
  }
  out.push({ from: [from[0], from[1]], to: [to[0], to[1]], hidden });
}

function distanceToSegment(p: [number, number], s: Segment): number {
  const dx = s.to[0] - s.from[0];
  const dy = s.to[1] - s.from[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - s.from[0]) * dx + (p[1] - s.from[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - s.from[0] - t * dx, p[1] - s.from[1] - t * dy);
}

function placeKey(p: [number, number], tolerance: number): string {
  return `${Math.round(p[0] / tolerance)},${Math.round(p[1] / tolerance)}`;
}

/** Whether a point is on any of the seen edges that come near it. */
function onSeen(p: [number, number], seen: Segment[], tolerance: number): boolean {
  return seen.some((v) => {
    const outside =
      Math.min(v.from[0], v.to[0]) - tolerance > p[0] ||
      Math.max(v.from[0], v.to[0]) + tolerance < p[0] ||
      Math.min(v.from[1], v.to[1]) - tolerance > p[1] ||
      Math.max(v.from[1], v.to[1]) + tolerance < p[1];
    return !outside && distanceToSegment(p, v) < tolerance;
  });
}

/** Segments with the same ends, near enough and either way round, once each. */
function once(segments: Segment[], tolerance: number): Segment[] {
  const keys = new Set<string>();
  return segments.filter((s) => {
    const key = [placeKey(s.from, tolerance), placeKey(s.to, tolerance)].sort().join(" ");
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

/**
 * Edges that fall on each other (the back of a box behind its front) drawn once: a seen or hidden edge already drawn
 * is left out, and so is a hidden edge under a seen one, as in a drawing by hand (while the view's work allows).
 */
function tidy(segments: Segment[], tolerance: number): Segment[] {
  const seen = once(
    segments.filter((s) => !s.hidden),
    tolerance,
  );
  const hiddenOnce = once(
    segments.filter((s) => s.hidden),
    tolerance,
  );
  let work = 0;
  const hidden = hiddenOnce.filter((s) => {
    work += seen.length * 3;
    if (work > VIEW_WORK) return true;
    const middle: [number, number] = [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
    return !(onSeen(s.from, seen, tolerance) && onSeen(s.to, seen, tolerance) && onSeen(middle, seen, tolerance));
  });
  return [...seen, ...hidden];
}

function pathOf(segments: Segment[], scale: number, origin: [number, number]): string {
  const at = (p: [number, number]) => `${n(origin[0] + p[0] * scale)} ${n(origin[1] + p[1] * scale)}`;
  return segments.map((s) => `M${at(s.from)}L${at(s.to)}`).join("");
}

/** The views in their places, all at one scale so they line up, each named underneath. */
function drawViews(three: Three, width: number, height: number, palette: Palette, font: string, ink: number): string {
  const columns = [...new Set(three.views.map((v) => VIEWS[v].at[0]))].sort((a, b) => a - b);
  const rows = [...new Set(three.views.map((v) => VIEWS[v].at[1]))].sort((a, b) => a - b);
  const cellW = width / columns.length;
  const cellH = height / rows.length;
  const drawn = three.views.map((name) => {
    const segments = viewSegments(three, VIEWS[name].camera);
    // An isometric view is drawn as it is seen, without hidden edges.
    return {
      name,
      segments: name === "iso" ? segments.filter((s) => !s.hidden) : segments,
    };
  });
  let scale = Infinity;
  const middles = drawn.map(({ segments }): [number, number] => {
    if (!segments.length) return [0, 0];
    const xs = segments.flatMap((s) => [s.from[0], s.to[0]]);
    const ys = segments.flatMap((s) => [s.from[1], s.to[1]]);
    const w = Math.max(...xs) - Math.min(...xs) || 1;
    const h = Math.max(...ys) - Math.min(...ys) || 1;
    scale = Math.min(scale, (0.85 * cellW) / w, (0.85 * (cellH - LABEL_SPACE)) / h);
    return [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
  });
  if (!(scale > 0 && Number.isFinite(scale))) scale = 1;
  const out: string[] = [];
  drawn.forEach(({ name, segments }, k) => {
    const [col, row] = VIEWS[name].at;
    const cx = (columns.indexOf(col) + 0.5) * cellW;
    const cy = rows.indexOf(row) * cellH + (cellH - LABEL_SPACE) / 2;
    const origin: [number, number] = [cx - middles[k]![0] * scale, cy - middles[k]![1] * scale];
    const hidden = segments.filter((s) => s.hidden);
    const seen = segments.filter((s) => !s.hidden);
    out.push(`<g data-view="${name}">`);
    if (hidden.length)
      out.push(`<path d="${pathOf(hidden, scale, origin)}" fill="none" stroke="${palette.gray}" stroke-width="${n(ink)}" stroke-dasharray="${n(4 * ink)} ${n(3 * ink)}"/>`);
    if (seen.length)
      out.push(`<path d="${pathOf(seen, scale, origin)}" fill="none" stroke="${palette.ink}" stroke-width="${n(1.5 * ink)}" stroke-linecap="round"/>`);
    out.push(labelText([cx, (rows.indexOf(row) + 1) * cellH - LABEL_SPACE / 2, 0], VIEWS[name].title, palette, font, ink), "</g>");
  });
  return out.join("");
}

/**
 * The solids' markup for a canvas `width` by `height`, seen from `camera` (the sketch's own when not given). `ink`: how
 * large its lines and labels are drawn beside their usual size (the renderer's `ink`).
 */
export function drawThree(three: Three, width: number, height: number, palette: Palette = LIGHT, font = "sans-serif", camera = three.camera, ink = 1): string {
  if (three.views.length) return drawViews(three, width, height, palette, font, ink);
  return drawTurnable(three, camera, width, height, palette, font, ink);
}

// Turning it --------------------------------------------------------------------------------------------------------

const KEY_STEP = 15;

function clampPitch(pitch: number): number {
  return Math.max(-89, Math.min(89, pitch));
}

/** The camera after a drag of dx, dy pixels: across turns it, up and down tilts it. */
export function dragCamera(camera: Camera, dx: number, dy: number): Camera {
  return {
    yaw: (camera.yaw - dx * 0.5) % 360,
    pitch: clampPitch(camera.pitch + dy * 0.5),
  };
}

/** The camera after an arrow key, or undefined for any other key. */
export function keyCamera(camera: Camera, key: string): Camera | undefined {
  if (key === "ArrowLeft") return { ...camera, yaw: (camera.yaw + KEY_STEP) % 360 };
  if (key === "ArrowRight") return { ...camera, yaw: (camera.yaw - KEY_STEP) % 360 };
  if (key === "ArrowUp") return { ...camera, pitch: clampPitch(camera.pitch - KEY_STEP) };
  if (key === "ArrowDown") return { ...camera, pitch: clampPitch(camera.pitch + KEY_STEP) };
  return undefined;
}

/** Where an orbit's camera is `elapsed` seconds in: once round in `seconds`. */
export function orbitCamera(from: Camera, elapsed: number, seconds: number): Camera {
  return {
    yaw: from.yaw + (360 * Math.min(elapsed, seconds)) / seconds,
    pitch: from.pitch,
  };
}

/**
 * Turns the camera once round, a frame at a time. Polygons can't be moved by Web Animations (only transform, opacity
 * and dash offset are), so each frame is projected again: a few hundred faces take well under a millisecond, where
 * frames worked out ahead would put every frame's faces in the page at once. Nothing runs under reduced motion; it
 * pauses while the picture is off screen, and returns how to stop it.
 */
export function runOrbit(from: Camera, seconds: number, reduced: boolean, visible: () => boolean, draw: (camera: Camera) => void): () => void {
  if (reduced || seconds <= 0 || typeof requestAnimationFrame !== "function") return () => {};
  let last: number | undefined;
  let elapsed = 0;
  let id = 0;
  // Only time on screen counts: off screen the loop waits, drawing nothing, and goes on from where it was.
  const tick = (now: number) => {
    const shown = visible();
    if (shown && last !== undefined) elapsed += (now - last) / 1000;
    last = now;
    if (shown) draw(orbitCamera(from, elapsed, seconds));
    if (elapsed < seconds) id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(id);
}

export interface Turning {
  /** Starts the orbit again, if the sketch has one. */
  orbit(): void;
  stop(): void;
}

export const TURN_HINT = "Drag the picture, or use the arrow keys, to turn it.";
let hints = 0;

/** Lets the learner turn a 3D view by dragging or with the arrow keys; drawn again at most once a frame. */
export function turnThree(
  host: Element,
  three: Three,
  width: number,
  height: number,
  palette: Palette,
  font: string,
  reduced: boolean,
  visible: () => boolean,
  ink = 1,
): Turning | undefined {
  const group = host.querySelector("g.sk-3d");
  const svg = host.querySelector("svg");
  if (!group || !svg || three.views.length) return undefined;
  let camera = three.camera;
  let frame = 0;
  let stopOrbit = () => {};
  let last: [number, number] | undefined;

  const draw = () => {
    frame = 0;
    // The markup is built by drawThree from numbers and escaped labels only.
    group.innerHTML = drawThree(three, width, height, palette, font, camera, ink);
  };
  const turnTo = (next: Camera) => {
    camera = next;
    if (!frame) frame = requestAnimationFrame(draw);
  };
  const onDown = (e: PointerEvent) => {
    stopOrbit();
    last = [e.clientX, e.clientY];
    svg.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!last) return;
    turnTo(dragCamera(camera, e.clientX - last[0], e.clientY - last[1]));
    last = [e.clientX, e.clientY];
  };
  const onUp = () => {
    last = undefined;
  };
  const onKey = (e: KeyboardEvent) => {
    const next = keyCamera(camera, e.key);
    if (!next) return;
    e.preventDefault();
    stopOrbit();
    turnTo(next);
  };
  // The sketch's title stays its name; how to turn it is its description.
  const hint = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "desc");
  hint.id = `sk-turn-${++hints}`;
  hint.textContent = TURN_HINT;
  svg.prepend(hint);
  svg.setAttribute("aria-describedby", hint.id);
  svg.setAttribute("tabindex", "0");
  svg.style.touchAction = "none";
  svg.style.cursor = "grab";
  svg.addEventListener("pointerdown", onDown);
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
  svg.addEventListener("keydown", onKey);

  return {
    orbit() {
      stopOrbit();
      const from = camera;
      stopOrbit = runOrbit(from, three.orbit, reduced, visible, (c) => {
        camera = c;
        draw();
      });
    },
    stop() {
      stopOrbit();
      if (frame) cancelAnimationFrame(frame);
      svg.removeEventListener("pointerdown", onDown);
      svg.removeEventListener("pointermove", onMove);
      svg.removeEventListener("pointerup", onUp);
      svg.removeEventListener("pointercancel", onUp);
      svg.removeEventListener("keydown", onKey);
    },
  };
}
