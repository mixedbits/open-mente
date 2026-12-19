/**
 * A spec as a PNG, for tests and experiments that need to look at a figure (a look-and-revise loop, a visual check).
 * Not part of the package: it needs the Chromium that Playwright installed.
 *
 *   node scripts/png.ts spec.json out.png [width] [light|dark] [scale]
 *
 * or, from another script, `openShooter()` once and `shooter.shoot(spec, options)` for each picture.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { type Browser, chromium, type Page } from "playwright-core";
import { renderFigure, type RenderResult } from "../src/index.ts";

export interface ShotOptions {
  /** The width the figure is laid out for and shown at, in CSS pixels. */
  width?: number;
  theme?: "light" | "dark";
  /** Device pixels per CSS pixel: 2 for a picture sharp enough to judge. */
  scale?: number;
  /** Where to write the PNG; without it only the bytes are returned. */
  out?: string;
}

export interface Shot {
  result: RenderResult;
  /** The picture, or nothing when the spec was refused. */
  png: Buffer | undefined;
}

const PAD = 20;
const BACKDROP = { light: "#F1F2F4", dark: "#050608" } as const;

export class Shooter {
  private readonly browser: Browser;
  private readonly pages = new Map<number, Page>();

  constructor(browser: Browser) {
    this.browser = browser;
  }

  private async pageAt(scale: number): Promise<Page> {
    const known = this.pages.get(scale);
    if (known) return known;
    const page = await this.browser.newPage({ deviceScaleFactor: scale });
    this.pages.set(scale, page);
    return page;
  }

  /** Draws `spec` and takes its picture as it would be shown `width` px wide: a wider figure is scaled down to fit. */
  async shoot(spec: unknown, options: ShotOptions = {}): Promise<Shot> {
    const width = options.width ?? 860;
    const theme = options.theme ?? "light";
    const result = renderFigure(spec, { maxWidth: width, theme });
    if (!result.ok) return { result, png: undefined };
    const page = await this.pageAt(options.scale ?? 2);
    await page.setViewportSize({ width: width + 2 * PAD, height: 100 });
    await page.setContent(`<body style="margin:0;padding:${PAD}px;background:${BACKDROP[theme]}">${result.svg}</body>`);
    const png = await page.screenshot({ fullPage: true });
    if (options.out !== undefined) writeFileSync(options.out, png);
    return { result, png };
  }

  async close(): Promise<void> {
    await this.browser.close();
  }
}

export async function openShooter(): Promise<Shooter> {
  return new Shooter(await chromium.launch());
}

async function main(args: string[]): Promise<void> {
  const [specPath, out, width, theme, scale] = args;
  if (specPath === undefined || out === undefined) {
    console.log("usage: node scripts/png.ts spec.json out.png [width] [light|dark] [scale]");
    return;
  }
  const shooter = await openShooter();
  const shot = await shooter.shoot(readFileSync(specPath, "utf8"), {
    out,
    width: width === undefined ? undefined : Number(width),
    theme: theme === "dark" ? "dark" : "light",
    scale: scale === undefined ? undefined : Number(scale),
  });
  await shooter.close();
  if (!shot.result.ok) console.log(shot.result.errors.join("\n"));
  else console.log(shot.result.notes.join("\n"));
}

if (import.meta.main) await main(process.argv.slice(2));
