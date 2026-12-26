/**
 * Takes the dead weight out of GTOpen's network, as GTOpen does itself each time it loads one (`Member::tidy` in
 * `preflop/leafnet.rs`), so that a tenth of the file does the same: node trim.mjs <GTOpen>/cache/leaf_net_v4.bin cache/leaf_net_v4.bin
 */
import { readFileSync, writeFileSync } from "node:fs";

const [from, to] = process.argv.slice(2);
const bytes = readFileSync(from);
const start = 12 + bytes.readUInt32LE(8);
const header = JSON.parse(bytes.subarray(12, start).toString());
let at = start;
const take = (count) => {
  const values = Float32Array.from({ length: count }, (_, i) => bytes.readFloatLE(at + 4 * i));
  at += 4 * count;
  return values;
};
// Below the smallest normal number a weight does nothing.
const tiny = (values) => values.map((value) => (Math.abs(value) < 2 ** -126 ? 0 : value));

const parts = [];
header.ensemble = header.ensemble.map((sizes) => {
  parts.push(take(sizes[0]), take(sizes[0]));
  const layers = sizes.slice(1).map((cols, i) => ({ rows: sizes[i], cols, w: tiny(take(sizes[i] * cols)), b: tiny(take(cols)) }));
  for (let removed = true; removed; ) {
    removed = false;
    for (let k = layers.length - 2; k >= 0; k--) {
      const [into, out] = [layers[k], layers[k + 1]];
      // A unit stays if something reads it and it isn't always 0.
      const kept = [...Array(into.cols).keys()].filter((j) =>
        out.w.subarray(j * out.cols, (j + 1) * out.cols).some((w) => w !== 0) &&
        (into.b[j] > 0 || Array.from({ length: into.rows }, (_, i) => into.w[i * into.cols + j]).some((w) => w !== 0)));
      if (kept.length === into.cols) continue;
      removed = true;
      into.w = Float32Array.from({ length: into.rows * kept.length }, (_, i) => into.w[Math.floor(i / kept.length) * into.cols + kept[i % kept.length]]);
      into.b = Float32Array.from(kept, (j) => into.b[j]);
      out.w = Float32Array.from({ length: kept.length * out.cols }, (_, i) => out.w[kept[Math.floor(i / out.cols)] * out.cols + (i % out.cols)]);
      into.cols = out.rows = kept.length;
    }
  }
  for (const { w, b } of layers) parts.push(w, b);
  return [sizes[0], ...layers.map((layer) => layer.cols)];
});
if (at !== bytes.length) throw new Error("that isn't a network this knows");

const words = Buffer.from(JSON.stringify(header));
const length = Buffer.alloc(4);
length.writeUInt32LE(words.length);
writeFileSync(to, Buffer.concat([bytes.subarray(0, 8), length, words, ...parts.map((part) => Buffer.from(part.buffer))]));
console.log(`${header.ensemble.map((sizes) => sizes.join("-")).join(", ")}: ${bytes.length} bytes to ${words.length + parts.reduce((sum, part) => sum + part.byteLength, 12)}`);
