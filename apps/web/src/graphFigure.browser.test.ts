import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// An embedded lesson graph: an integral shades and says its value, the corner tools are shown, and Save PNG downloads a named file.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("an embedded lesson graph", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 900, height: 800 }, acceptDownloads: true });
    await page.goto(`http://127.0.0.1:${address.port}/src/testing/graph-harness.html`);
    await page.locator(".graph-figure svg.main-svg").first().waitFor({ timeout: 30_000 });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("shows integral area, corner mode bar tools, and downloads a named PNG to the download folder", async () => {
    await page.locator(".graph-area-said").waitFor();
    expect(await page.locator(".graph-area-said").textContent()).toContain("The area under");
    const plotBox = await page.locator(".graph-figure-plot").boundingBox();
    const bar = page.locator(".graph-figure .modebar");
    await bar.waitFor();
    const barBox = await bar.boundingBox();
    expect(barBox).toBeTruthy();
    expect(barBox!.x + barBox!.width).toBeGreaterThan(plotBox!.x + plotBox!.width - 60);
    expect(barBox!.y - plotBox!.y).toBeLessThan(50);
    const downloadDir = join(process.env.E2E_TMP || "/tmp", `om-dl-${Date.now()}`);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      page.getByRole("button", { name: "Save PNG" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("openmente-graph-area-under-x-2.png");
    await download.saveAs(join(downloadDir, download.suggestedFilename()));
    await page.getByRole("status").filter({ hasText: /Downloads folder/ }).waitFor();
  }, 45_000);
});
