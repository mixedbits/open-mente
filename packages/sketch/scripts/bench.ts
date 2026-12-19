/**
 * Times every gallery sketch (`node packages/sketch/scripts/bench.ts [rounds]`), `rounds` times each: reading and
 * laying it out (`read`), and drawing its still (`still`). Prints each sketch's median read and draw times, its SVG's
 * size and element count, and the totals; then the whole gallery fitted to a card and drawn with less ink (DW2), as the
 * app draws a sketch it shows larger than its own size. Not shipped; for checking a change to the look costs no more
 * than before.
 */
import { GALLERY } from "../src/gallery.ts";
import { fitScale, inkFor, read, sizeOfStill, still } from "../src/index.ts";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function elementCount(svg: string): number {
  return (svg.match(/<[a-zA-Z]/g) ?? []).length;
}

/** A lesson's card, in px: 680 less its padding. */
const CARD = 646;

const rounds = Number(process.argv[2] ?? 400);
let totalFit = 0;
let totalInked = 0;
let inkedBytes = 0;
let totalRead = 0;
let totalMs = 0;
let totalBytes = 0;
let totalNodes = 0;
for (const sketch of GALLERY) {
  const reads: number[] = [];
  for (let k = 0; k < rounds; k++) {
    const t0 = performance.now();
    read(sketch.text);
    reads.push(performance.now() - t0);
  }
  const readMs = median(reads);
  const scene = read(sketch.text);
  for (let k = 0; k < 50; k++) still(scene);
  const times: number[] = [];
  let svg = "";
  for (let k = 0; k < rounds; k++) {
    const t0 = performance.now();
    svg = still(scene).svg;
    times.push(performance.now() - t0);
  }
  const ms = median(times);
  const fits: number[] = [];
  const inked: number[] = [];
  let ink = 1;
  let fitted = "";
  for (let k = 0; k < rounds; k++) {
    const t0 = performance.now();
    ink = inkFor(fitScale(sizeOfStill(svg), CARD));
    const t1 = performance.now();
    fitted = still(scene, { ink }).svg;
    fits.push(t1 - t0);
    inked.push(performance.now() - t1);
  }
  totalFit += median(fits);
  totalInked += median(inked);
  inkedBytes += fitted.length;
  const nodes = elementCount(svg);
  totalRead += readMs;
  totalMs += ms;
  totalBytes += svg.length;
  totalNodes += nodes;
  console.log(`${sketch.name.padEnd(18)} read ${readMs.toFixed(4).padStart(7)} ms  draw ${ms.toFixed(4).padStart(7)} ms ${String(svg.length).padStart(7)} B ${String(nodes).padStart(5)} elements`);
}
console.log(`${"total".padEnd(18)} read ${totalRead.toFixed(4).padStart(7)} ms  draw ${totalMs.toFixed(4).padStart(7)} ms ${String(totalBytes).padStart(7)} B ${String(totalNodes).padStart(5)} elements`);
console.log(`${"fitted to a card".padEnd(18)} fit  ${totalFit.toFixed(4).padStart(7)} ms  draw ${totalInked.toFixed(4).padStart(7)} ms ${String(inkedBytes).padStart(7)} B`);
