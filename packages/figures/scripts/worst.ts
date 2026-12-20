/**
 * Times the costliest specs the limits allow (`node scripts/worst.ts`): what one render may cost at most, in time
 * and in SVG, and what a frame costs while a 3D figure is dragged. The bar: every one under 500 ms and under 3 MB,
 * a 3D figure under 250 ms, a dragged frame near 16 ms. Not shipped.
 */
import { renderFigure, type RenderOptions } from "../src/index.ts";

type Bag = Record<string, unknown>;
const R = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));
const words = (k: number): string => `lorem ipsum dolor ${k} `.repeat(8).slice(0, 80);
const revolved = (extra: Bag = {}): Bag => ({ type: "solid", hidden: true, solids: R(40, (i) => ({ id: `s${i}`, revolve: R(32, (k) => [1 + Math.sin(k + i), k / 8]), at: [i * 0.1, 0, 0], label: `L${i}` })), ...extra });
const turning = R(20, (s) => ({ caption: "c", view: ["top", "front", "side", "above", "low"][s % 5], move: { [`s${s % 5}`]: [1, 1, 1] } }));
const shapes = (i: number): Bag => [{ box: [1, 1, 1] }, { sphere: 0.6 }, { cylinder: [0.5, 1] }, { cone: [0.5, 1] }, { prism: [12, 0.4, 1] }, { frustum: [0.5, 0.2, 1] }, { pyramid: [12, 0.4, 1] }][i % 7]!;
const mixed = { type: "solid", hidden: true, solids: R(40, (i) => ({ id: `s${i}`, ...shapes(i), at: [(i % 8) * 1.5, Math.floor(i / 8) * 1.5, 0], label: `Solid ${i}` })), vectors: R(24, (i) => ({ from: `s${i}`, dir: "up", label: `v${i}` })), dims: R(24, (i) => ({ of: `s${i}`, measure: "h", label: "h" })), lines: R(24, (i) => ({ from: `s${i}`, to: `s${i + 8}` })) };
const cutSpheres = { type: "solid", hidden: true, solids: R(40, (i) => ({ id: `s${i}`, sphere: 1, cut: "octant", layers: R(7, (k) => ({ r: (k + 1) / 9, material: "rock", label: `l${k}` })), at: [(i % 7) * 0.9, Math.floor(i / 7) * 0.9, 0] })) };
const dense = { type: "flow", nodes: R(60, (i) => ({ id: `n${i}`, label: words(i), note: words(i), group: `g${i % 16}` })), groups: R(16, (i) => ({ id: `g${i}`, label: words(i) })), edges: R(120, (i) => ({ from: `n${(i * 7) % 60}`, to: `n${(i * 13 + 5) % 60}`, label: words(i) })), steps: R(20, (s) => ({ caption: words(s), show: R(40, (i) => `n${i}`), focus: R(40, (i) => `n${59 - i}`) })) };
const trees = { type: "illustration", parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i, material: "wood", label: words(i) })) };
const tenth = (value: number): number => Math.round(value * 10) / 10;
const blob = (cx: number, cy: number): number[][] => R(64, (i) => [tenth(cx + 6 * Math.cos((i / 64) * 6.283) * (i % 2 === 0 ? 0.3 : 1)), tenth(cy + 6 * Math.sin((i / 64) * 6.283) * (i % 2 === 0 ? 0.3 : 1))]);
const blobs = { type: "illustration", parts: R(80, (i) => ({ id: `p${i}`, blob: blob(10 + (i % 10) * 9, 10 + Math.floor(i / 10) * 11), material: "rock", label: words(i), note: words(i) })), steps: R(20, (s) => ({ caption: words(s), show: R(40, (i) => `p${i}`), move: Object.fromEntries(R(40, (i) => [`p${i}`, [s, -s]])) })) };
const sequence = { type: "sequence", participants: R(12, (i) => ({ id: `p${i}`, label: words(i) })), messages: R(60, (i) => ({ from: `p${i % 12}`, to: `p${(i * 7 + 3) % 12}`, label: words(i), note: words(i) })), steps: R(20, (s) => ({ caption: words(s), show: R(40, (i) => i + 1) })) };
const PANELS: RenderOptions = { stepsAsPanels: true };

const cases: [string, unknown, RenderOptions][] = [
  ["40 turned profiles, hidden edges", revolved(), {}],
  ["  with three views", revolved({ views: "three" }), {}],
  ["  with three views, 20 steps as panels", revolved({ views: "three", steps: turning }), PANELS],
  ["  with 20 steps as panels", revolved({ steps: turning }), PANELS],
  ["40 mixed solids, 72 marks", mixed, {}],
  ["  with 20 steps as panels", { ...mixed, steps: turning }, PANELS],
  ["40 cut spheres of 8 shells", cutSpheres, {}],
  ["  with 20 steps as panels", { ...cutSpheres, steps: turning }, PANELS],
  ["dense diagram, 60 nodes, 120 edges", { ...dense, steps: undefined }, {}],
  ["  with 20 steps as panels", dense, PANELS],
  ["sequence, 12 by 60, 20 steps as panels", sequence, PANELS],
  ["80 trees of depth 5", trees, {}],
  ["80 blobs of 64 points, 20 steps as panels", blobs, PANELS],
];

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

console.log("case".padEnd(44), "spec KB".padStart(8), "ms".padStart(6), "SVG MB".padStart(7), "panels".padStart(7), "held ms".padStart(8));
for (const [name, spec, options] of cases) {
  const text = JSON.stringify(spec);
  renderFigure(text, options);
  const times: number[] = [];
  let result = renderFigure(text, options);
  for (let k = 0; k < 5; k++) {
    const started = performance.now();
    result = renderFigure(text, options);
    times.push(performance.now() - started);
  }
  if (!result.ok) {
    console.log(name.padEnd(44), "refused:", result.errors.join(" "));
    continue;
  }
  const panels = options.stepsAsPanels === true ? String((result.svg.match(/<svg /g)?.length ?? 1) - 1) : "";
  let held = "";
  const frame = result.frame;
  if (frame !== undefined && result.view !== undefined) {
    const frames: number[] = [];
    for (let k = 0; k < 15; k++) {
      const started = performance.now();
      frame(0, 30 + 3 * k, 20 + k, true);
      frames.push(performance.now() - started);
    }
    held = median(frames).toFixed(1);
  }
  console.log(name.padEnd(44), (text.length / 1000).toFixed(0).padStart(8), median(times).toFixed(0).padStart(6), (result.svg.length / 1_000_000).toFixed(2).padStart(7), panels.padStart(7), held.padStart(8));
}
