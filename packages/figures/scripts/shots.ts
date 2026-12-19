/**
 * Draws every example in `examples/` in both themes and saves each as a PNG at twice the size
 * (`node scripts/shots.ts [outDir] [name…]`), so the look can be judged by eye. Not shipped.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { DARK, LIGHT, renderFigure } from "../src/index.ts";

const examples = new URL("../examples/", import.meta.url).pathname;
const outDir = process.argv[2] ?? "/tmp/engine-shots/a";
const only = process.argv.slice(3);
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
for (const file of readdirSync(examples).sort()) {
  if (!file.endsWith(".json")) continue;
  const name = file.replace(/\.json$/, "");
  if (only.length > 0 && !only.includes(name)) continue;
  const text = readFileSync(join(examples, file), "utf8");
  for (const theme of [LIGHT, DARK]) {
    const result = renderFigure(text, { theme: theme.name });
    if (!result.ok) {
      console.log(`${name}: ${result.errors.join(" ")}`);
      continue;
    }
    for (const warning of result.warnings) console.log(`${name}: ${warning}`);
    writeFileSync(join(outDir, `${name}-${theme.name}.svg`), result.svg);
    const pad = 20;
    const backdrop = theme.name === "dark" ? "#050608" : "#F1F2F4";
    await page.setViewportSize({ width: Math.ceil(result.width) + 2 * pad, height: Math.ceil(result.height) + 2 * pad });
    await page.setContent(`<body style="margin:0;padding:${pad}px;background:${backdrop}">${result.svg}</body>`);
    await page.screenshot({ path: join(outDir, `${name}-${theme.name}.png`) });
  }
}
await browser.close();
