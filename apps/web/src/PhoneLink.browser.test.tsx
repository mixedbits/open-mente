import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A phone link warns before it is made (T47, D210): the warning says to use a trusted network and why, Cancel makes no
// link, and no link request is sent until Make the link.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("a phone link warns before it is made", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let posts: unknown[] = [];
  let open = false;
  let failNextPost = false;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      if (!pathname.startsWith("/api/")) return route.continue();
      const json = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      if (req.method() === "POST" && pathname === "/api/sessions/s1/phone") {
        if (failNextPost) {
          failNextPost = false;
          return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "No model." }) });
        }
        posts.push(req.postDataJSON());
        open = true;
        return json({ url: "http://phone.test/p/1#key", qr: [[true, false], [false, true]], expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
      }
      if (req.method() === "DELETE" && pathname === "/api/sessions/s1/phone") {
        open = false;
        return json({ open: false });
      }
      if (req.method() === "GET" && pathname === "/api/sessions/s1/phone") {
        return json(open ? { open: true, connected: false, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), drafts: [], photos: [] } : { open: false });
      }
      return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
    });
    await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/src/testing/phone-harness.html`);
    await page.getByRole("button", { name: "Answer on my phone" }).waitFor({ timeout: 30_000 });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("shows the warning, makes none on Cancel, and makes one only on Make the link, including On my phone", async () => {
    const panel = page.locator(".phone-link");
    // Cancel: the warning shows, says why, and sends nothing.
    await page.getByRole("button", { name: "Answer on my phone" }).click();
    await panel.getByText("Only make a phone link on a network you trust.").waitFor();
    expect(await panel.getAttribute("role")).toBe("alertdialog");
    expect(await panel.getAttribute("aria-labelledby")).toBeTruthy();
    expect(await panel.getAttribute("aria-describedby")).toBeTruthy();
    const why = await panel.innerText();
    expect(why).toContain("plain HTTP");
    expect(why).toContain("change the script and read the link's key");
    expect(why).toContain("home Wi-Fi");
    expect(posts).toEqual([]);
    await panel.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => panel.count()).toBe(0);
    expect(posts).toEqual([]);

    // Make the link: the request starts on the confirmation, and the QR shows.
    await page.getByRole("button", { name: "Answer on my phone" }).click();
    await panel.getByText("Only make a phone link on a network you trust.").waitFor();
    const [opened] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sessions/s1/phone"),
      panel.getByRole("button", { name: "Make the link" }).click(),
    ]);
    expect(opened.ok()).toBe(true);
    expect(posts).toEqual([{}]);
    await panel.locator(".phone-qr").waitFor();
    await panel.getByRole("button", { name: "Stop the link" }).click();
    await expect.poll(() => panel.count()).toBe(0);
    open = false;
    posts = [];

    // On my phone: the same warning before the link, made for that question.
    await page.getByRole("button", { name: "On my phone", exact: true }).click();
    await panel.getByText("Only make a phone link on a network you trust.").waitFor();
    expect(posts).toEqual([]);
    const [asked] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sessions/s1/phone"),
      panel.getByRole("button", { name: "Make the link" }).click(),
    ]);
    expect(asked.ok()).toBe(true);
    expect(posts).toEqual([{ ask: "q1" }]);
    await panel.locator(".phone-qr").waitFor();
    await panel.getByRole("button", { name: "Stop the link" }).click();
    await expect.poll(() => panel.count()).toBe(0);
    open = false;
    posts = [];

    // A failed attempt returns to the warning on Try again: no link is requested without Make the link.
    failNextPost = true;
    await page.getByRole("button", { name: "Answer on my phone" }).click();
    await panel.getByText("Only make a phone link on a network you trust.").waitFor();
    await panel.getByRole("button", { name: "Make the link" }).click();
    await panel.getByText("No model.").waitFor();
    expect(posts).toEqual([]);
    await panel.getByRole("button", { name: "Try again" }).click();
    await panel.getByText("Only make a phone link on a network you trust.").waitFor();
    expect(posts).toEqual([]);
    const [retried] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sessions/s1/phone"),
      panel.getByRole("button", { name: "Make the link" }).click(),
    ]);
    expect(retried.ok()).toBe(true);
    expect(posts).toEqual([{}]);
  }, 30_000);
});
