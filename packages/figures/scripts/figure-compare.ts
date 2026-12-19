/**
 * Puts each final figure beside the baseline picture of the same subject (`node scripts/figure-compare.ts`), as
 * `compare-*.png` in the shots folder. Not shipped.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const shots = process.argv[2] ?? "/tmp/engine-shots/b";
const baseline = process.argv[3] ?? "/tmp/draw-sample";
const PAIRS: [string, string][] = [
  ["1-neuron", "01-neuron"],
  ["3-heart", "02-heart"],
  ["2-volcano", "03-volcano"],
  ["7-earth-layers", "04-earth"],
  ["4-plant-cell", "05-plant-cell"],
  ["5-water-cycle", "06-water-cycle"],
  ["6-four-stroke", "09-four-stroke"],
];

function dataUrl(path: string): string {
  return `data:image/png;base64,${readFileSync(path).toString("base64")}`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.setViewportSize({ width: 1500, height: 100 });
for (const [before, after] of PAIRS) {
  const beforePath = join(baseline, `${before}.png`);
  const afterPath = join(shots, `${after}.png`);
  if (!existsSync(beforePath) || !existsSync(afterPath)) continue;
  const cell = "flex:1;min-width:0";
  const heading = "font:600 15px Helvetica,Arial,sans-serif;color:#444;margin:0 0 8px";
  await page.setContent(
    `<body style="margin:0;padding:16px;background:#e9e6df"><div style="display:flex;gap:16px;align-items:flex-start">` +
      `<div style="${cell}"><p style="${heading}">Before: the sketch language</p><img style="width:100%" src="${dataUrl(beforePath)}"></div>` +
      `<div style="${cell}"><p style="${heading}">After: the figure engine</p><img style="width:100%" src="${dataUrl(afterPath)}"></div></div></body>`,
  );
  await page.screenshot({ path: join(shots, `compare-${after}.png`), fullPage: true });
}
await browser.close();
