/**
 * Draws every example figure to a PNG, for looking at (`node scripts/figure-shots.ts [outDir] [filter]`): each in
 * light, a few in dark and at phone width. Not shipped; it needs the Chromium that Playwright installed.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { renderFigure } from "../src/figure/index.ts";

const examplesDir = join(import.meta.dirname, "../src/figure/examples");
const outDir = process.argv[2] ?? "/tmp/engine-shots/b";
const filter = process.argv[3] ?? "";
const DARK = ["02-heart", "04-earth", "05-plant-cell"];
const PHONE = ["01-neuron", "06-water-cycle"];

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });

async function shoot(name: string, svg: string, width: number, backdrop: string): Promise<void> {
  writeFileSync(join(outDir, `${name}.svg`), svg);
  await page.setViewportSize({ width: width + 32, height: 100 });
  await page.setContent(`<body style="margin:0;padding:16px;background:${backdrop}">${svg}</body>`);
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: true });
}

for (const file of readdirSync(examplesDir).sort()) {
  if (!file.endsWith(".json") || !file.includes(filter)) continue;
  const name = file.replace(".json", "");
  const spec = readFileSync(join(examplesDir, file), "utf8");
  const light = renderFigure(spec);
  if (!light.ok) {
    console.log(`${name}: ${light.errors.join("; ")}`);
    continue;
  }
  await shoot(name, light.svg, light.width, "#f3f1ec");
  console.log(`${name}: ${spec.length} chars -> ${light.svg.length} bytes`);
  if (DARK.includes(name)) {
    const dark = renderFigure(spec, { theme: "dark" });
    if (dark.ok) await shoot(`${name}-dark`, dark.svg, dark.width, "#0b0d10");
  }
  if (PHONE.includes(name)) {
    const phone = renderFigure(spec, { width: 390 });
    if (phone.ok) await shoot(`${name}-phone`, phone.svg, phone.width, "#f3f1ec");
  }
}
await browser.close();
