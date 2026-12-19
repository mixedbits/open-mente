/**
 * Times the 3D examples (`node scripts/bench3d.ts [rounds]`): drawing each from its spec as the app would, and
 * redrawing each from a new camera as a drag does (the spec read once, then one SVG per frame). Not shipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { renderFigure } from "../src/index.ts";
import { Report } from "../src/report.ts";
import { renderSolid } from "../src/solid/render.ts";
import { readSpec } from "../src/spec.ts";
import { LIGHT } from "../src/theme.ts";

function sorted(values: number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

function at(values: number[], part: number): number {
  const ordered = sorted(values);
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * part))] ?? 0;
}

const examples = new URL("../examples/", import.meta.url).pathname;
const rounds = Number(process.argv[2] ?? 200);
console.log("example".padEnd(28), "solids".padStart(6), "draw ms".padStart(9), "bytes".padStart(8), "turn ms".padStart(9), "turn p95".padStart(9), "turn bytes".padStart(11));
for (const file of readdirSync(examples).sort()) {
  if (!file.startsWith("solid-") || !file.endsWith(".json")) continue;
  const text = readFileSync(examples + file, "utf8");
  for (let k = 0; k < 40; k++) renderFigure(text, { maxWidth: 680 });
  const draws: number[] = [];
  let bytes = 0;
  for (let k = 0; k < rounds; k++) {
    const started = performance.now();
    const result = renderFigure(text, { maxWidth: 680 });
    draws.push(performance.now() - started);
    if (result.ok) bytes = result.svg.length;
  }
  const scene = readSpec(text, new Report());
  if (scene === undefined || scene.type !== "solid") continue;
  const turns: number[] = [];
  let turnBytes = 0;
  for (let k = 0; k < rounds; k++) {
    // A drag sweeps the camera round and up and down: every frame is a different view.
    const turn = { azimuth: 28 + k * 3.7, elevation: 22 + 30 * Math.sin(k / 9) };
    const started = performance.now();
    const figure = renderSolid(scene, LIGHT, "bench", 680, new Report(), turn);
    turns.push(performance.now() - started);
    turnBytes = Math.max(turnBytes, figure.svg.length);
  }
  console.log(
    file.replace(".json", "").padEnd(28),
    String(scene.solids.length).padStart(6),
    at(draws, 0.5).toFixed(2).padStart(9),
    String(bytes).padStart(8),
    at(turns, 0.5).toFixed(2).padStart(9),
    at(turns, 0.95).toFixed(2).padStart(9),
    String(turnBytes).padStart(11),
  );
}
