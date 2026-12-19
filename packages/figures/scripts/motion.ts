/**
 * The stepped examples (`examples/motion`) played in a real browser, to look at and to measure. Not part of the
 * package: it needs the Chromium that Playwright installed and, for the films, ffmpeg.
 *
 *   node scripts/motion.ts gallery [dir]   one page that mounts every example
 *   node scripts/motion.ts frames [dir] [name]   for each example (or those named so): frames across its timeline, its steps as panels, a film
 *   node scripts/motion.ts fps             plays each example in real time and counts the frames the browser made
 *   node scripts/motion.ts bench           drawing time and size, with steps and without
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { renderFigure } from "../src/index.ts";
import { runtimeScript } from "./motion-runtime.ts";

const EXAMPLES = new URL("../examples/motion/", import.meta.url).pathname;
const WIDTH = 760;
const PAD = 20;
const FILM_FPS = 20;
/** How long a film rests on a step once it has played, in seconds. */
const FILM_HOLD = 1.2;

interface Example {
  name: string;
  text: string;
}

/** Only the examples whose name has this in it, when the command line gives a third word. */
const ONLY = process.argv[4] ?? "";

function examples(): Example[] {
  return readdirSync(EXAMPLES)
    .filter((name) => name.endsWith(".json") && name.includes(ONLY))
    .sort()
    .map((name) => ({ name: name.replace(/\.json$/, ""), text: readFileSync(EXAMPLES + name, "utf8") }));
}

function drawn(text: string, options: Parameters<typeof renderFigure>[1] = {}) {
  const result = renderFigure(text, { maxWidth: WIDTH, ...options });
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

/** A page that mounts each of `shown`; `autoplay` is off for a page that is driven from outside. */
function pageOf(shown: Example[], runtime: string, autoplay: boolean): string {
  const figures = shown.map((example) => {
    const result = drawn(example.text);
    return { name: example.name, svg: result.svg, timeline: result.timeline };
  });
  // The figures travel as JSON in a script of a type the browser does not run; "<" is written so no tag can end it.
  const data = JSON.stringify(figures).replace(/</g, "\\u003c");
  return [
    "<!doctype html><meta charset=utf-8><title>Figures in motion</title>",
    `<body style="margin:0;padding:${PAD}px;background:#F1F2F4;font-family:system-ui">`,
    `<main id="gallery" style="display:grid;gap:36px;width:${WIDTH}px"></main>`,
    `<script type="application/json" id="figures">${data}</script>`,
    `<script>${runtime}</script>`,
    "<script>",
    "  window.players = {};",
    "  for (const figure of JSON.parse(document.getElementById('figures').textContent)) {",
    "    const section = document.createElement('section');",
    "    section.id = figure.name;",
    "    document.getElementById('gallery').append(section);",
    `    window.players[figure.name] = FiguresMount.mount(section, figure, { autoplay: ${autoplay} });`,
    "  }",
    "</script>",
  ].join("\n");
}

declare global {
  interface Window {
    players: Record<string, { step: number; steps: number; next(): void; go(step: number): void; replay(): void }>;
  }
}

/** Holds every animation of the page at `ms` into the step that is playing. */
async function holdAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((at) => {
    for (const animation of document.getAnimations()) {
      // One that is over is ended, not held past its end: held there, the browser shows it as before it began.
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      if (at >= end) {
        animation.finish();
        continue;
      }
      animation.pause();
      animation.currentTime = at;
    }
  }, ms);
}

async function shoot(page: Page, name: string, path: string): Promise<void> {
  await page.locator(`#${CSS_ID(name)}`).screenshot({ path });
}

/** A section's id as a selector: example names start with a digit. */
function CSS_ID(name: string): string {
  return `\\3${name[0]} ${name.slice(1)}`;
}

function frameName(dir: string, index: number): string {
  return `${dir}/frame-${String(index).padStart(2, "0")}.png`;
}

/** The moments worth a look: partway through each step and once it has settled, thinned to ten at most. */
function moments(durations: number[]): { step: number; at: number }[] {
  const all: { step: number; at: number }[] = [];
  durations.forEach((duration, step) => {
    if (duration > 400) all.push({ step, at: duration * 0.45 });
    all.push({ step, at: duration + 50 });
  });
  const most = 10;
  if (all.length <= most) return all;
  const kept: { step: number; at: number }[] = [];
  for (let k = 0; k < most; k++) kept.push(all[Math.round((k * (all.length - 1)) / (most - 1))]!);
  return kept;
}

async function framesOf(page: Page, example: Example, out: string, film: boolean): Promise<void> {
  const dir = `${out}/${example.name}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const timeline = drawn(example.text).timeline!;
  const durations = timeline.steps.map((step) => step.d);
  const wanted = moments(durations);

  await page.setContent(pageOf([example], await runtimeScript(), false));
  // The first step plays as soon as the figure is seen; it is taken back before anything is recorded.
  await page.waitForTimeout(150);
  let frame = 0;
  for (let step = 0; step < durations.length; step++) {
    await page.evaluate(([name, at]) => {
      window.players[name as string]!.go(at as number);
      window.players[name as string]!.next();
    }, [example.name, step]);
    for (const moment of wanted.filter((entry) => entry.step === step)) {
      await holdAt(page, moment.at);
      frame += 1;
      await shoot(page, example.name, frameName(dir, frame));
    }
  }

  const panels = drawn(example.text, { stepsAsPanels: true });
  await page.setContent(`<body style="margin:0;padding:${PAD}px;background:#F1F2F4">${panels.svg}</body>`);
  await page.locator("svg").first().screenshot({ path: `${out}/${example.name}-panels.png` });
  if (!film) return;

  const filmDir = `${dir}/film`;
  mkdirSync(filmDir, { recursive: true });
  await page.setContent(pageOf([example], await runtimeScript(), false));
  await page.waitForTimeout(150);
  let shot = 0;
  for (let step = 0; step < durations.length; step++) {
    await page.evaluate(([name, at]) => {
      window.players[name as string]!.go(at as number);
      window.players[name as string]!.next();
    }, [example.name, step]);
    const last = durations[step]! + FILM_HOLD * 1000;
    for (let at = 0; at <= last; at += 1000 / FILM_FPS) {
      // Once the step has played, nothing moves: the same picture is written again without being taken again.
      if (at <= durations[step]! + 1000 / FILM_FPS) {
        await holdAt(page, at);
        await shoot(page, example.name, `${filmDir}/${String(shot).padStart(4, "0")}.png`);
      } else {
        writeFileSync(`${filmDir}/${String(shot).padStart(4, "0")}.png`, readFileSync(`${filmDir}/${String(shot - 1).padStart(4, "0")}.png`));
      }
      shot += 1;
    }
  }
  const even = "pad=ceil(iw/2)*2:ceil(ih/2)*2:color=0xF1F2F4";
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FILM_FPS), "-i", `${filmDir}/%04d.png`, "-vf", even, "-pix_fmt", "yuv420p", `${out}/${example.name}.mp4`]);
  rmSync(filmDir, { recursive: true, force: true });
}

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function frames(out: string): Promise<void> {
  mkdirSync(out, { recursive: true });
  const film = hasFfmpeg();
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1.5, viewport: { width: WIDTH + 2 * PAD, height: 900 } });
  for (const example of examples()) {
    await framesOf(page, example, out, film);
    console.log(`${example.name}: frames${film ? ", film" : ""} and panels in ${out}`);
  }
  await browser.close();
}

/** Plays one example in real time and reports, for each step, the frames the browser made while it moved. */
async function fps(): Promise<void> {
  const runtime = await runtimeScript();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH + 2 * PAD, height: 900 } });
  for (const example of examples()) {
    await page.setContent(pageOf([example], runtime, false));
    await page.waitForTimeout(150);
    const durations = drawn(example.text).timeline!.steps.map((step) => step.d);
    const result = await page.evaluate(
      async ([name, lengths]) => {
        const player = window.players[name as string]!;
        player.go(0);
        const gaps: number[] = [];
        for (const length of lengths as number[]) {
          if (length < 100) {
            player.next();
            continue;
          }
          await new Promise<void>((done) => {
            let before = 0;
            let start = 0;
            const tick = (now: number): void => {
              if (start === 0) {
                start = now;
                player.next();
              } else gaps.push(now - before);
              before = now;
              if (now - start < length) requestAnimationFrame(tick);
              else done();
            };
            requestAnimationFrame(tick);
          });
        }
        return gaps;
      },
      [example.name, durations] as const,
    );
    const total = result.reduce((sum, gap) => sum + gap, 0);
    const sorted = [...result].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    // A frame that took more than one and a half refreshes means at least one was missed.
    const dropped = result.filter((gap) => gap > median * 1.5).length;
    const worst = sorted[sorted.length - 1] ?? 0;
    console.log(`${example.name}: ${result.length} frames in ${Math.round(total)} ms = ${((result.length * 1000) / total).toFixed(1)} fps, ${dropped} late, longest ${worst.toFixed(1)} ms`);
  }
  await browser.close();
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function timed(run: () => void): number {
  for (let k = 0; k < 20; k++) run();
  const times: number[] = [];
  for (let k = 0; k < 60; k++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  return median(times);
}

/** The same spec with nothing to play: what the figure costs as a plain still. */
function withoutSteps(text: string): string {
  const spec = JSON.parse(text) as Record<string, unknown>;
  delete spec["steps"];
  delete spec["animate"];
  return JSON.stringify(spec);
}

function bench(): void {
  console.log("example            still ms  steps ms  ratio   still B  steps B  timeline B  panels B");
  for (const example of examples()) {
    const plain = withoutSteps(example.text);
    const still = timed(() => renderFigure(plain, { maxWidth: WIDTH }));
    const moving = timed(() => renderFigure(example.text, { maxWidth: WIDTH }));
    const stillSvg = drawn(plain).svg.length;
    const result = drawn(example.text);
    const timeline = JSON.stringify(result.timeline).length;
    const panels = drawn(example.text, { stepsAsPanels: true }).svg.length;
    const cells = [still.toFixed(2).padStart(8), moving.toFixed(2).padStart(8), (moving / still).toFixed(2).padStart(6), String(stillSvg).padStart(8), String(result.svg.length).padStart(8), String(timeline).padStart(10), String(panels).padStart(9)];
    console.log(`${example.name.padEnd(18)} ${cells.join("  ")}`);
  }
}

async function main(args: string[]): Promise<void> {
  const [mode, dir] = args;
  const out = dir ?? "/tmp/engine-motion";
  if (mode === "gallery") {
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/gallery.html`, pageOf(examples(), await runtimeScript(), true));
    console.log(`${out}/gallery.html`);
  } else if (mode === "frames") await frames(out);
  else if (mode === "fps") await fps();
  else if (mode === "bench") bench();
  else console.log("usage: node scripts/motion.ts gallery|frames|fps|bench [dir]");
}

await main(process.argv.slice(2));
