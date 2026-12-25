import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A plugin's figure that asks for room, in a real browser. Run where Chrome is installed (as the e2e run is).

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIGURE = `<!doctype html><button id="large">Large</button><button id="small">Small</button><script>
const say = (type, more) => parent.postMessage({ om: "widget", type, ...more }, "*");
let ended = 0;
onresize = () => say("size", { height: innerWidth > 900 ? 320 : 200 });
addEventListener("message", ({ data }) => { if (data.type === "show") say("size", { height: 200 }); if (data.type === "small") document.title = "ended " + ++ended; });
document.getElementById("large").onclick = () => say("large", { on: true });
document.getElementById("small").onclick = () => say("large", { on: false });
</script>`;

describe.runIf(existsSync(CHROME))("a plugin's figure shown large", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let loads = 0;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.route("**/interactive/plugin/**", (route) => {
      loads++;
      return route.fulfill({ contentType: "text/html", body: FIGURE });
    });
    await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/src/testing/widget-harness.html`);
    await page.frameLocator("iframe").getByRole("button", { name: "Large" }).waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector("iframe")!.getBoundingClientRect().height === 200);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("stands over the page while it asks for room, and goes back to its place without starting anew", async () => {
    const box = async (what: string) => (await page.locator(what).boundingBox())!;
    const press = (name: string) => page.frameLocator("iframe").getByRole("button", { name }).click();
    const before = [await box("iframe"), await box("#after")];
    await press("Large");
    await expect.poll(async () => (await box("iframe")).width).toBeGreaterThan(900);
    expect((await box("iframe")).height).toBeGreaterThan(700);
    // What is round it on the page doesn't move.
    expect(await box("#after")).toEqual(before[1]);
    await press("Small");
    await expect.poll(() => box("iframe")).toEqual(before[0]);
    // The learner closes it from outside, and the figure hears of it.
    await press("Large");
    await expect.poll(async () => (await box("iframe")).width).toBeGreaterThan(900);
    await page.mouse.click(5, 5);
    await expect.poll(() => box("iframe")).toEqual(before[0]);
    await expect.poll(() => page.frames()[1]!.title()).toBe("ended 2");
    expect(loads).toBe(1);
  }, 20_000);
});
