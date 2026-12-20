import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// FE4: a figure played in a real browser: its steps with the app's Back and Next, a 3D one turned by dragging, and a
// block that is SVG text refused. Run where Chrome is installed (as the e2e run is).

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("a figure in a real browser (FE4)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 1000, height: 900 }, reducedMotion: "reduce" });
    url = `http://127.0.0.1:${address.port}/src/testing/figure-harness.html`;
    await page.goto(url);
    await page.waitForFunction(() => document.querySelectorAll(".figure-picture svg").length >= 2 && document.querySelector(".figure-failed"), null, { timeout: 30_000 });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  const stepped = () => page.locator(".figure-block").nth(0);

  it("steps with the app's Back and Next, saying the step and its caption (the database is the third node, n2)", async () => {
    const figure = stepped();
    const label = () => figure.locator(".sketch-controls .muted").innerText();
    const opacity = () => figure.locator('.figure-picture [data-k="n2"]').first().evaluate((e) => getComputedStyle(e).opacity);
    // Under reduced motion nothing plays by itself: it stands at its first step, the database not yet shown.
    expect(await label()).toBe("Step 1 of 3");
    expect(await figure.locator("figcaption").innerText()).toBe("The page asks");
    expect(Number(await opacity())).toBeLessThan(1);
    await figure.getByRole("button", { name: "Next" }).click();
    expect(await label()).toBe("Step 2 of 3");
    expect(await figure.locator("figcaption").innerText()).toBe("The API answers");
    await figure.getByRole("button", { name: "Back" }).click();
    expect(await label()).toBe("Step 1 of 3");
    await figure.getByRole("button", { name: "Next" }).click();
    await figure.getByRole("button", { name: "Next" }).click();
    expect(await label()).toBe("Step 3 of 3");
    expect(await figure.locator("figcaption").innerText()).toBe("It is stored");
    expect(await opacity()).toBe("1");
    expect(await figure.getByRole("button", { name: "Next" }).isDisabled()).toBe(true);
  }, 20_000);

  it("turns a 3D figure when it is dragged", async () => {
    const svg = page.locator(".figure-block").nth(1).locator(".figure-picture svg");
    const before = await svg.evaluate((e) => e.innerHTML);
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await svg.evaluate((e) => e.innerHTML)).not.toBe(before);
  });

  it("doesn't mount a block that is SVG text: it says it couldn't be drawn, and nothing of it runs", async () => {
    expect(await page.locator(".figure-failed").innerText()).toContain("This figure couldn't be drawn.");
    expect(await page.locator("[onload], script:not([type])").count()).toBe(0);
    expect(await page.evaluate(() => (window as { __figureScript?: number }).__figureScript)).toBeUndefined();
  });

  const moving = (on: Page) => on.locator(".figure-block").last();

  it("walks a figure that moves over time by its phases with Back and Next; no Play under reduced motion", async () => {
    const figure = moving(page);
    const label = () => figure.locator(".sketch-controls .muted").innerText();
    await figure.locator(".figure-picture svg").waitFor({ timeout: 10_000 });
    expect(await figure.getByRole("button", { name: /^(Play|Pause)$/ }).count()).toBe(0);
    await figure.getByRole("button", { name: "Next" }).click();
    expect(await label()).toMatch(/of 2$/);
    const first = await label();
    if (first !== "Step 2 of 2") await figure.getByRole("button", { name: "Next" }).click();
    expect(await label()).toBe("Step 2 of 2");
    expect(await figure.locator("figcaption").innerText()).toBe("It swings back");
    await figure.getByRole("button", { name: "Back" }).click();
    expect(await label()).toBe("Step 1 of 2");
    expect(await figure.locator("figcaption").innerText()).toBe("It swings right");
    expect(await figure.getByRole("button", { name: "Back" }).isDisabled()).toBe(true);
  }, 20_000);

  it("plays and pauses a figure that moves over time", async () => {
    const other = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await other.goto(url);
    const figure = moving(other);
    await figure.scrollIntoViewIfNeeded({ timeout: 10_000 });
    await figure.locator(".figure-picture svg").waitFor({ timeout: 10_000 });
    const toggle = figure.getByRole("button", { name: /^(Play|Pause)$/ });
    await toggle.waitFor({ timeout: 10_000 });
    // On screen it plays by itself, and the button says so; a click pauses it, another plays it on.
    await expect.poll(() => toggle.innerText(), { timeout: 5_000 }).toBe("Pause");
    const pose = () => figure.locator(".figure-picture svg").evaluate((e) => e.innerHTML);
    await toggle.click();
    expect(await toggle.innerText()).toBe("Play");
    const paused = await pose();
    await other.waitForTimeout(400);
    expect(await pose()).toBe(paused);
    await toggle.click();
    expect(await toggle.innerText()).toBe("Pause");
    // Next plays one phase and stops: the button comes back to Play once it has.
    await figure.getByRole("button", { name: "Next" }).click();
    await expect.poll(() => toggle.innerText(), { timeout: 5_000 }).toBe("Play");
    await other.close();
  }, 20_000);

  it("plays a figure moved by physics once: the ball falls, and Play comes back when it has landed", async () => {
    const other = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await other.goto(url);
    const figure = other.locator(".figure-block", { has: other.locator('svg[aria-label="A ball dropped"]') });
    await figure.scrollIntoViewIfNeeded({ timeout: 10_000 });
    await figure.locator(".figure-picture svg").waitFor({ timeout: 10_000 });
    const toggle = figure.getByRole("button", { name: /^(Play|Pause)$/ });
    await expect.poll(() => toggle.innerText(), { timeout: 5_000 }).toBe("Pause");
    const ball = () => figure.locator('.figure-picture [data-k="p1"]').evaluate((e) => e.getBoundingClientRect().top);
    const start = await ball();
    // It plays for its 1.5 s period, once, and stops on the floor.
    await expect.poll(() => toggle.innerText(), { timeout: 6_000 }).toBe("Play");
    expect(await ball()).toBeGreaterThan(start + 100);
    await other.close();
  }, 20_000);
});
