export interface Range {
  min: number;
  max: number;
}

/** Points of a curve, with a break where it jumps (an asymptote) or isn't defined. */
export function sampleCurve(f: (v: number) => number, range: Range, n = 800): { t: number[]; v: (number | null)[]; low: number; high: number } {
  const t: number[] = [];
  const v: (number | null)[] = [];
  const finite: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = range.min + ((range.max - range.min) * i) / n;
    const y = f(x);
    t.push(x);
    v.push(Number.isFinite(y) ? y : null);
    if (Number.isFinite(y)) finite.push(y);
  }
  // The view: most of the values, not the far ends an asymptote reaches.
  finite.sort((a, b) => a - b);
  let low = finite[Math.floor(finite.length * 0.03)] ?? -1;
  let high = finite[Math.ceil(finite.length * 0.97) - 1] ?? 1;
  if (high - low < 1e-9) {
    low -= 1;
    high += 1;
  }
  const pad = (high - low) * 0.15;
  low -= pad;
  high += pad;
  // A step across the whole view between two neighbours is a jump: not drawn as a line.
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1];
    const b = v[i];
    if (a != null && b != null && Math.abs(b - a) > (high - low) * 0.9 && Math.sign(a) !== Math.sign(b)) v[i] = null;
  }
  return { t, v, low, high };
}

/** Values of f over a grid: for a surface, or the curve where an equation in two variables holds. */
export function sampleGrid(f: (a: number, b: number) => number, ra: Range, rb: Range, n: number): { a: number[]; b: number[]; z: (number | null)[][] } {
  const a = Array.from({ length: n + 1 }, (_, i) => ra.min + ((ra.max - ra.min) * i) / n);
  const b = Array.from({ length: n + 1 }, (_, i) => rb.min + ((rb.max - rb.min) * i) / n);
  const z = b.map((y) =>
    a.map((x) => {
      const v = f(x, y);
      return Number.isFinite(v) ? v : null;
    }),
  );
  return { a, b, z };
}

/** The range for a 3D view: the one chosen, kept within ±6 so it stays quick to draw (or the one chosen if it lies outside that). */
export function range3(range: Range): Range {
  const r = { min: Math.max(range.min, -6), max: Math.min(range.max, 6) };
  return r.max - r.min > 1e-9 ? r : range;
}

/**
 * Values of F(x, y, z) over a box, for the surface where F = 0: sampled coarsely over the range first,
 * then again, finer, over the box where F changes sign (with a margin), so a small surface fills the view.
 */
export function sampleVolume(f: (x: number, y: number, z: number) => number, range: Range): { x: number[]; y: number[]; z: number[]; v: number[]; box: [Range, Range, Range] } {
  const at = (box: [Range, Range, Range], n: number) => {
    const axis = (r: Range) => Array.from({ length: n + 1 }, (_, i) => r.min + ((r.max - r.min) * i) / n);
    const [ax, ay, az] = box.map(axis) as [number[], number[], number[]];
    const out = { x: [] as number[], y: [] as number[], z: [] as number[], v: [] as number[] };
    for (const x of ax)
      for (const y of ay)
        for (const z of az) {
          const v = f(x, y, z);
          out.x.push(x);
          out.y.push(y);
          out.z.push(z);
          // Where F isn't defined it is treated as far from zero: no surface is drawn there.
          out.v.push(Number.isFinite(v) ? v : 1e6);
        }
    return { ...out, axes: [ax, ay, az] as const };
  };
  const whole: [Range, Range, Range] = [range, range, range];
  const n = 24;
  const coarse = at(whole, n);
  const idx = (i: number, j: number, k: number) => (i * (n + 1) + j) * (n + 1) + k;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++)
      for (let k = 0; k <= n; k++) {
        const v = coarse.v[idx(i, j, k)]!;
        const crosses = [[i + 1, j, k], [i, j + 1, k], [i, j, k + 1]].some(([a, b, c]) => a! <= n && b! <= n && c! <= n && Math.sign(coarse.v[idx(a!, b!, c!)]!) !== Math.sign(v));
        if (!crosses) continue;
        [i, j, k].forEach((p, d) => {
          lo[d] = Math.min(lo[d]!, coarse.axes[d]![p]!);
          hi[d] = Math.max(hi[d]!, coarse.axes[d]![Math.min(p + 1, n)]!);
        });
      }
  // No crossing found: what was sampled is shown as it is.
  if (!Number.isFinite(lo[0])) return { x: coarse.x, y: coarse.y, z: coarse.z, v: coarse.v, box: whole };
  const box = [0, 1, 2].map((d) => {
    const pad = Math.max((hi[d]! - lo[d]!) * 0.15, (range.max - range.min) / n);
    return { min: Math.max(range.min, lo[d]! - pad), max: Math.min(range.max, hi[d]! + pad) };
  }) as [Range, Range, Range];
  const fine = at(box, 40);
  return { x: fine.x, y: fine.y, z: fine.z, v: fine.v, box };
}
