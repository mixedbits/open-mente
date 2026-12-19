/**
 * Looks at a 3D example as it is turned (`node scripts/turn3d.ts spec.json out.png`): a sheet of the same scene
 * from a dozen cameras, to judge the views a drag passes through; and how long the browser takes to show each
 * frame of a drag, which is the part of turning that Node cannot time. Not shipped.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { Report } from "../src/report.ts";
import { renderSolid } from "../src/solid/render.ts";
import { readSpec } from "../src/spec.ts";
import { LIGHT } from "../src/theme.ts";

const [specPath, out] = process.argv.slice(2);
if (specPath === undefined || out === undefined) throw new Error("usage: node scripts/turn3d.ts spec.json out.png");
const scene = readSpec(readFileSync(specPath, "utf8"), new Report());
if (scene === undefined || scene.type !== "solid") throw new Error("not a 3D spec");

const SHEET = [
  [28, 22], [88, 22], [148, 22], [208, 22], [268, 22], [328, 22],
  [28, 70], [28, -30], [120, 55], [200, -55], [300, 5], [0, 88],
] as const;
let sheet = "";
SHEET.forEach(([azimuth, elevation], i) => {
  const figure = renderSolid(scene, LIGHT, `t${i}`, 420, new Report(), { azimuth, elevation });
  sheet += `<div style="width:420px">${figure.svg}</div>`;
});
const frames: string[] = [];
for (let k = 0; k < 120; k++) {
  frames.push(renderSolid(scene, LIGHT, "drag", 680, new Report(), { azimuth: 28 + k * 3, elevation: 22 + 25 * Math.sin(k / 10) }).svg);
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.setViewportSize({ width: 1300, height: 800 });
await page.setContent(`<body style="margin:0;padding:10px;background:#F1F2F4"><div style="display:grid;grid-template-columns:repeat(3,420px);gap:8px">${sheet}</div></body>`);
writeFileSync(out, await page.screenshot({ fullPage: true }));

await page.setContent(`<body style="margin:0"><div id="host" style="width:680px"></div></body>`);
const timing = await page.evaluate(async (svgs: string[]) => {
  const host = document.getElementById("host")!;
  const sets: number[] = [];
  const gaps: number[] = [];
  let last = 0;
  // One frame of the drag each animation frame: setting the SVG, then the time until the next frame comes.
  for (const svg of svgs) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame((now) => {
        if (last > 0) gaps.push(now - last);
        last = now;
        const started = performance.now();
        host.innerHTML = svg;
        host.getBoundingClientRect();
        sets.push(performance.now() - started);
        resolve();
      });
    });
  }
  const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  const worst = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)] ?? 0;
  return { set: middle(sets), setWorst: worst(sets), frame: middle(gaps), frameWorst: worst(gaps) };
}, frames);
console.log(`in the browser: set SVG ${timing.set.toFixed(2)} ms (p95 ${timing.setWorst.toFixed(2)}), frame to frame ${timing.frame.toFixed(1)} ms (p95 ${timing.frameWorst.toFixed(1)})`);
await browser.close();
