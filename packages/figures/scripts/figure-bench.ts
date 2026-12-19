/**
 * Times every example figure (`node scripts/figure-bench.ts [rounds]`): the median time to turn its spec into an
 * SVG string, the SVG's size and its element count. Not shipped; for checking a change to the look costs no more.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderFigure } from "../src/figure/index.ts";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const examplesDir = join(import.meta.dirname, "../src/figure/examples");
const rounds = Number(process.argv[2] ?? 300);
console.log("figure".padEnd(18), "spec".padStart(6), "parts".padStart(6), "ms".padStart(7), "bytes".padStart(7), "nodes".padStart(6));
for (const file of readdirSync(examplesDir).sort()) {
  if (!file.endsWith(".json")) continue;
  const spec = readFileSync(join(examplesDir, file), "utf8");
  const parsed = JSON.parse(spec) as { parts?: unknown[]; panels?: { parts?: unknown[] }[] };
  let parts = parsed.parts?.length ?? 0;
  for (const panel of parsed.panels ?? []) parts += panel.parts?.length ?? 0;
  const times: number[] = [];
  let svg = "";
  for (let k = 0; k < rounds; k++) {
    const start = performance.now();
    const result = renderFigure(spec);
    times.push(performance.now() - start);
    if (result.ok) svg = result.svg;
  }
  const nodes = (svg.match(/<[a-zA-Z]/g) ?? []).length;
  console.log(
    file.replace(".json", "").padEnd(18),
    String(spec.length).padStart(6),
    String(parts).padStart(6),
    median(times).toFixed(2).padStart(7),
    String(svg.length).padStart(7),
    String(nodes).padStart(6),
  );
}
