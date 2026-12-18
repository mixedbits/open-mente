import { type Box, boxOf, sampleSteps, stepsOf, union } from "./geometry.ts";
import { plan, type State, svgTransform } from "./timeline.ts";
import type { Colour, Item, PathStep, Pt, Scene } from "./types.ts";
import { drawThree } from "./views.ts";

/**
 * A scene as an SVG string, built here from numbers and escaped labels only: nothing a writer typed becomes markup.
 * The same string is the still picture (the gateway's, for the phone, paper and saved replies) and the first frame
 * `mount.ts` animates.
 */

export type Palette = Record<Colour, string> & { paper: string };

export const LIGHT: Palette = {
  ink: "#1f2937",
  blue: "#2563eb",
  red: "#dc2626",
  green: "#16a34a",
  orange: "#ea580c",
  purple: "#7c3aed",
  teal: "#0d9488",
  gray: "#6b7280",
  yellow: "#ca8a04",
  paper: "#ffffff",
};

export interface RenderOptions {
  palette?: Partial<Palette>;
  font?: string;
  /**
   * How a line's label stands out from the line under it: a stroke of paper colour behind the letters (the default),
   * or a paper-coloured box behind it, for a reader that ignores `paint-order` (a PDF's).
   */
  halo?: "stroke" | "rect";
}

const PAD = 8;
export const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function n(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "0";
}

function pathData(steps: PathStep[]): string {
  return steps
    .map((s) => {
      if (s.op === "Z") return "Z";
      if (s.op === "Q") return `Q${n(s.c[0])} ${n(s.c[1])} ${n(s.to[0])} ${n(s.to[1])}`;
      if (s.op === "C") return `C${n(s.c1[0])} ${n(s.c1[1])} ${n(s.c2[0])} ${n(s.c2[1])} ${n(s.to[0])} ${n(s.to[1])}`;
      return `${s.op}${n(s.to[0])} ${n(s.to[1])}`;
    })
    .join("");
}

/** A small, seeded random wobble, so a sketchy picture looks the same every time it is drawn. */
function wobble(seedText: string): () => number {
  let seed = 2166136261;
  for (const ch of seedText) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0;
    return (seed % 1000) / 1000 - 0.5;
  };
}

/** Straight segments drawn by hand: each corner a little off, each side a little bowed. */
function sketchyPolyline(pts: Pt[], closed: boolean, rand: () => number): PathStep[] {
  const jit = (p: Pt): Pt => [p[0] + rand() * 1.6, p[1] + rand() * 1.6];
  const all = closed ? [...pts, pts[0]!] : pts;
  const steps: PathStep[] = [{ op: "M", to: jit(all[0]!) }];
  for (let k = 1; k < all.length; k++) {
    const a = all[k - 1]!;
    const b = all[k]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const bow = rand() * Math.min(3, len * 0.04);
    const c: Pt = [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / len) * bow, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / len) * bow];
    steps.push({ op: "Q", c, to: jit(b) });
  }
  return steps;
}

function sketchyOval(rx: number, ry: number, rand: () => number): PathStep[] {
  const count = 14;
  const pts: Pt[] = Array.from({ length: count + 1 }, (_, k) => {
    const a = (2 * Math.PI * k) / count + 0.3;
    const wob = 1 + rand() * 0.05;
    return [rx * wob * Math.cos(a), ry * wob * Math.sin(a)];
  });
  pts[count] = pts[0]!;
  return catmull(pts);
}

function catmull(pts: Pt[]): PathStep[] {
  const steps: PathStep[] = [{ op: "M", to: pts[0]! }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[pts.length - 2]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? pts[1]!;
    steps.push({
      op: "C",
      c1: [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      c2: [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
      to: p2,
    });
  }
  return steps;
}

/** A filled arrowhead at `tip`, pointing away from `from`. */
function head(tip: Pt, from: Pt, width: number): string {
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const ux = (tip[0] - from[0]) / len;
  const uy = (tip[1] - from[1]) / len;
  const size = 4 + width * 2;
  const back: Pt = [tip[0] - ux * size, tip[1] - uy * size];
  const left: Pt = [back[0] - uy * size * 0.5, back[1] + ux * size * 0.5];
  const right: Pt = [back[0] + uy * size * 0.5, back[1] - ux * size * 0.5];
  return `M${n(tip[0])} ${n(tip[1])}L${n(left[0])} ${n(left[1])}L${n(right[0])} ${n(right[1])}Z`;
}

function fillOpacity(fill: Item["style"]["fill"]): number {
  if (fill === "solid") return 1;
  if (fill === "tint") return 0.15;
  return 0.3;
}

/** The signed turn an arc's path covers: what is past a whole turn isn't drawn. */
function drawnSpan(from: number, to: number): number {
  const turn = Math.abs(to - from) % 360;
  if (to >= from) return turn;
  return -turn;
}

/** An arc's label: outside the middle of what is drawn. */
function arcLabelAt(item: Item, r: number, from: number, to: number): Pt {
  const span = drawnSpan(from, to);
  const mid = ((from + span / 2) * Math.PI) / 180;
  const out = r + item.style.textSize * 0.8;
  return [out * Math.cos(mid), -out * Math.sin(mid)];
}

class Painter {
  palette: Palette;
  font: string;
  halo: "stroke" | "rect";
  scene: Scene;

  constructor(scene: Scene, options: RenderOptions) {
    this.scene = scene;
    this.palette = { ...LIGHT, ...options.palette };
    this.font = options.font ?? FONT;
    this.halo = options.halo ?? "stroke";
  }

  /** A paper-coloured box behind a label centred at `at`. */
  backing(at: Pt, label: string, size: number): string {
    const width = label.length * size * 0.58 + 4;
    const height = size * 1.2;
    return `<rect x="${n(at[0] - width / 2)}" y="${n(at[1] - height / 2)}" width="${n(width)}" height="${n(height)}" rx="2" fill="${this.palette.paper}" fill-opacity="0.85"/>`;
  }

  strokeAttrs(item: Item, drawable: boolean): string {
    const st = item.style;
    const colour = this.palette[st.stroke];
    let fillColour: string | undefined;
    if (st.fill === "tint" || st.fill === "solid") fillColour = colour;
    else if (st.fill) fillColour = this.palette[st.fill];
    const fill = fillColour ? `fill="${fillColour}" fill-opacity="${fillOpacity(st.fill)}"` : `fill="none"`;
    const dash = st.dash === "dashed" ? ` stroke-dasharray="6 4"` : st.dash === "dotted" ? ` stroke-dasharray="1.5 3"` : "";
    const length = drawable && !st.dash ? ` pathLength="1"` : "";
    return `class="sk-d" stroke="${colour}" stroke-width="${n(st.width)}" stroke-linecap="round" stroke-linejoin="round" ${fill}${dash}${length}`;
  }

  text(item: Item, at: Pt, label: string, halo: boolean): string {
    const st = item.style;
    const colour = item.shape.kind === "text" ? this.palette[st.stroke] : this.palette.ink;
    const weight = st.bold ? ` font-weight="600"` : "";
    const boxed = halo && this.halo === "rect";
    const stroked = halo && this.halo === "stroke";
    const haloAttrs = stroked ? ` stroke="${this.palette.paper}" stroke-width="3" paint-order="stroke"` : "";
    const backing = boxed ? this.backing(at, label, st.textSize) : "";
    return `${backing}<text x="${n(at[0])}" y="${n(at[1])}" font-size="${n(st.textSize)}" font-family="${escapeXml(this.font)}" text-anchor="middle" dominant-baseline="central" fill="${colour}"${weight}${haloAttrs}>${escapeXml(label)}</text>`;
  }

  /** The shape's own elements, around its origin. */
  shape(item: Item): string {
    const s = item.shape;
    const rand = wobble(item.name);
    const sketchy = this.scene.sketchy;
    const attrs = this.strokeAttrs(item, true);
    switch (s.kind) {
      case "rect": {
        const [w, h] = [s.w / 2, s.h / 2];
        if (sketchy) return `<path d="${pathData(sketchyPolyline([[-w, -h], [w, -h], [w, h], [-w, h]], true, rand))}" ${attrs}/>`;
        const rx = item.style.round ? Math.min(6, h) : 1.5;
        return `<rect x="${n(-w)}" y="${n(-h)}" width="${n(s.w)}" height="${n(s.h)}" rx="${n(rx)}" ${attrs}/>`;
      }
      case "circle":
        if (sketchy) return `<path d="${pathData(sketchyOval(s.r, s.r, rand))}" ${attrs}/>`;
        return `<circle r="${n(s.r)}" ${attrs}/>`;
      case "ellipse":
        if (sketchy) return `<path d="${pathData(sketchyOval(s.rx, s.ry, rand))}" ${attrs}/>`;
        return `<ellipse rx="${n(s.rx)}" ry="${n(s.ry)}" ${attrs}/>`;
      case "dot":
        return `<circle class="sk-d" r="${n(s.r)}" fill="${this.palette[item.style.stroke]}"/>`;
      case "text":
        return "";
      case "arc": {
        const a0 = (s.from * Math.PI) / 180;
        const a1 = (s.to * Math.PI) / 180;
        const large = Math.abs(s.to - s.from) % 360 > 180 ? 1 : 0;
        const sweep = s.to > s.from ? 0 : 1;
        const p0: Pt = [s.r * Math.cos(a0), -s.r * Math.sin(a0)];
        const p1: Pt = [s.r * Math.cos(a1), -s.r * Math.sin(a1)];
        return `<path d="M${n(p0[0])} ${n(p0[1])}A${n(s.r)} ${n(s.r)} 0 ${large} ${sweep} ${n(p1[0])} ${n(p1[1])}" ${attrs}/>`;
      }
      case "group":
        return "";
      default:
        return this.stroked(item, attrs, rand);
    }
  }

  /** Lines, curves, polygons, paths and links, with their arrowheads. */
  stroked(item: Item, attrs: string, rand: () => number): string {
    const s = item.shape;
    let steps = stepsOf(s);
    if (!steps || steps.length < 2) return "";
    const straight = s.kind === "line" || s.kind === "poly" || (s.kind === "link" && s.route !== "curved");
    if (this.scene.sketchy && straight && "pts" in s) steps = sketchyPolyline(s.pts, s.kind === "poly", rand);
    let out = `<path d="${pathData(steps)}" ${attrs}/>`;
    const heads = "heads" in s ? s.heads : "none";
    const pts = sampleSteps(steps, 4);
    const colour = this.palette[item.style.stroke];
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (!first || !last || pts.length < 2) return out;
    if (heads === "end" || heads === "both") out += `<path class="sk-h" d="${head(last, pts[pts.length - 2]!, item.style.width)}" fill="${colour}"/>`;
    if (heads === "start" || heads === "both") out += `<path class="sk-h" d="${head(first, pts[1]!, item.style.width)}" fill="${colour}"/>`;
    return out;
  }

  /** Where a line's label goes: above the middle of the line. */
  lineLabelAt(item: Item): Pt | undefined {
    if (item.shape.kind === "link" && item.shape.labelAt) return item.shape.labelAt;
    if (item.shape.kind === "arc") return arcLabelAt(item, item.shape.r, item.shape.from, item.shape.to);
    const steps = stepsOf(item.shape);
    if (!steps) return undefined;
    const pts = sampleSteps(steps, 6);
    const mid = pts[Math.floor(pts.length / 2)];
    return mid && [mid[0], mid[1] - item.style.textSize * 0.7];
  }

  item(item: Item, state: State | undefined): string {
    if (item.shape.kind === "group") return "";
    const outer: string[] = [`data-k="${escapeXml(item.name)}"`];
    const transform = state ? svgTransform(state) : "";
    if (transform) outer.push(`transform="${transform}"`);
    const opacity = state?.opacity ?? 1;
    if (opacity !== 1) outer.push(`opacity="${n(opacity)}"`);
    const inner: string[] = [this.shape(item)];
    if (item.label) {
      const lineLike = "pts" in item.shape || item.shape.kind === "path" || item.shape.kind === "arc";
      const at = lineLike ? this.lineLabelAt(item) : [0, 0];
      if (at) inner.push(this.text(item, at as Pt, item.label, lineLike));
    }
    const own = item.style.opacity !== 1 ? ` opacity="${n(item.style.opacity)}"` : "";
    const place = item.x || item.y ? ` transform="translate(${n(item.x)} ${n(item.y)})"` : "";
    return `<g ${outer.join(" ")}><g${place}${own}>${inner.join("")}</g></g>`;
  }

  bounds(): Box {
    const byName = new Map(this.scene.items.map((it) => [it.name, it]));
    const boxes: Box[] = [{ x0: 0, y0: 0, x1: this.scene.width, y1: this.scene.height }];
    for (const it of this.scene.items) {
      if (it.hidden || it.shape.kind === "group") continue;
      const b = boxOf(it, byName);
      if (b) boxes.push(b);
      if (it.label && ("pts" in it.shape || it.shape.kind === "path" || it.shape.kind === "arc")) {
        const at = this.lineLabelAt(it);
        const half = (it.label.length * it.style.textSize * 0.56) / 2;
        if (at) {
          const x = it.x + at[0];
          const y = it.y + at[1];
          boxes.push({ x0: x - half, y0: y - it.style.textSize, x1: x + half, y1: y + it.style.textSize });
        }
      }
    }
    return union(boxes)!;
  }

  svg(states: ReadonlyMap<string, State>): string {
    const b = this.bounds();
    const w = b.x1 - b.x0 + PAD * 2;
    const h = b.y1 - b.y0 + PAD * 2;
    const title = this.scene.title ? `<title>${escapeXml(this.scene.title)}</title>` : "";
    const three = this.scene.three ? `<g class="sk-3d">${drawThree(this.scene.three, this.scene.width, this.scene.height, this.palette, this.font)}</g>` : "";
    const body = three + this.scene.items.map((it) => this.item(it, states.get(it.name))).join("");
    // The picture starts at 0 0, so a CSS transform's origin and the SVG's agree.
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}" role="img" class="sk">` +
      `${title}<g transform="translate(${n(PAD - b.x0)} ${n(PAD - b.y0)})">${body}</g></svg>`
    );
  }
}

/** The SVG of a scene with each item in the given state. */
export function renderSvg(scene: Scene, states: ReadonlyMap<string, State>, options: RenderOptions = {}): string {
  return new Painter(scene, options).svg(states);
}

function nameOf(item: Item | undefined, byName: ReadonlyMap<string, Item>): string | undefined {
  if (!item) return undefined;
  if (item.label) return item.label;
  if (item.shape.kind === "group") {
    for (const m of item.shape.members) {
      const label = nameOf(byName.get(m), byName);
      if (label) return label;
    }
  }
  return item.name.startsWith("_") ? undefined : item.name.split(".").pop();
}

/** The picture in words, for a screen reader and wherever the picture can't be shown. */
export function describe(scene: Scene): string {
  const byName = new Map(scene.items.map((it) => [it.name, it]));
  const parts: string[] = [];
  if (scene.title) parts.push(scene.title + ".");
  if (scene.alt) parts.push(scene.alt + (/[.!?]$/.test(scene.alt) ? "" : "."));
  const links: string[] = [];
  const labels: string[] = [];
  for (const s of scene.three?.solids ?? []) if (s.label && !labels.includes(s.label)) labels.push(s.label);
  for (const l of scene.three?.labels ?? []) if (!labels.includes(l.text)) labels.push(l.text);
  for (const it of scene.items) {
    if (it.shape.kind === "link") {
      const a = nameOf(byName.get(it.shape.from), byName);
      const b = nameOf(byName.get(it.shape.to), byName);
      if (a && b) links.push(`${a} to ${b}${it.label ? ` (${it.label})` : ""}`);
    } else if (it.label && !labels.includes(it.label)) labels.push(it.label);
  }
  if (labels.length) parts.push(`Labelled: ${labels.join(", ")}.`);
  if (links.length) parts.push(`Connections: ${links.join("; ")}.`);
  const captions = scene.steps.filter(Boolean);
  if (scene.steps.length > 1) parts.push(`In ${scene.steps.length} steps${captions.length ? `: ${captions.join("; ")}` : ""}.`);
  return parts.join(" ");
}

/** The picture as it ends, and its words: what the gateway keeps and what paper shows. */
export function still(scene: Scene, options: RenderOptions = {}): { svg: string; words: string } {
  const steps = plan(scene);
  const end = steps[steps.length - 1]?.end ?? new Map<string, State>();
  return { svg: renderSvg(scene, end, options), words: describe(scene) };
}
