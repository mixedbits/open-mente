/**
 * Times every example (`node scripts/bench.ts [rounds]`): reading the spec, laying it out and writing its SVG, all
 * in one call, as the app would make it. Prints each example's median time, the size of its SVG, and how many notes
 * it comes back with. Not shipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { renderFigure } from "../src/index.ts";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const examples = new URL("../examples/", import.meta.url).pathname;
const rounds = Number(process.argv[2] ?? 300);
console.log("example".padEnd(24), "median ms".padStart(10), "bytes".padStart(8), "elements".padStart(9), "notes".padStart(6));
for (const file of readdirSync(examples).sort()) {
  if (!file.endsWith(".json")) continue;
  const text = readFileSync(examples + file, "utf8");
  // Warm up first, so the numbers are the steady state and not the first compile.
  for (let k = 0; k < 60; k++) renderFigure(text);
  const times: number[] = [];
  let svg = "";
  let notes = 0;
  for (let k = 0; k < rounds; k++) {
    const started = performance.now();
    const result = renderFigure(text);
    times.push(performance.now() - started);
    if (result.ok) {
      svg = result.svg;
      notes = result.notes.length;
    }
  }
  const elements = (svg.match(/<[a-zA-Z]/g) ?? []).length;
  console.log(
    file.replace(".json", "").padEnd(24),
    median(times).toFixed(3).padStart(10),
    String(svg.length).padStart(8),
    String(elements).padStart(9),
    String(notes).padStart(6),
  );
}
