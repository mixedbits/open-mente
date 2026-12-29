import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("Asking for a lesson from its row, in a real browser (RM1)", { timeout: 30_000 }, () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";
  /** What the page sent, in order. */
  let sent: { path: string; body: unknown }[] = [];
  let refuse = false;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/src/testing/row-harness.html`;
    browser = await chromium.launch({ executablePath: CHROME });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });
  beforeEach(async () => {
    sent = [];
    refuse = false;
    await page?.close();
    page = await browser.newPage({ viewport: { width: 1000, height: 800 }, colorScheme: "dark" });
    await page.route((u) => u.pathname.startsWith("/api/"), async (route) => {
      const { pathname } = new URL(route.request().url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (route.request().method() !== "GET") {
        sent.push({ path: pathname, body: route.request().postDataJSON() });
        if (refuse && pathname === "/api/lesson-queue") return json({ error: "conflict", message: "The queue is busy." }, 409);
        return json({ items: [], held: false });
      }
      if (pathname.endsWith("/session")) return json({ session: { status: "active", fresh: true, blueprint: { focus: { conceptId: "open" } } }, preparing: false, parked: [], dueCards: [] });
      if (pathname === "/api/lesson-queue") return json({ items: [], held: false });
      if (pathname.endsWith("/same-as")) return json({ goals: [] });
      return json({});
    });
    await page.goto(url);
    await page.getByRole("button", { name: "Continue lesson" }).waitFor({ timeout: 20_000 });
  }, 60_000);

  const row = (title: string) => page.locator("ol.concepts > li", { hasText: title });
  const choose = async (title: string, item: string) => {
    await row(title).getByRole("button", { name: /^More for / }).click();
    await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
  };
  const queued = () => sent.filter((s) => s.path === "/api/lesson-queue").map((s) => s.body);

  it("keeps the menu of a concept with no lesson to three choices", async () => {
    await row("TypeScript essentials").getByRole("button", { name: /^More for / }).click();
    expect(await page.getByRole("menuitem").locator("span:first-child").allInnerTexts()).toEqual(["Build with options…", "Practice", "Break down or link…"]);
  });

  it("builds a first lesson with its focus and length, ahead of the queue", async () => {
    await choose("TypeScript essentials", "Build with options");
    const panel = row("TypeScript essentials").locator(".break-down");
    const focus = panel.getByLabel(/What should it focus on/);
    expect(await focus.evaluate((el) => el === document.activeElement)).toBe(true);
    // A first lesson has no prompt from last time.
    expect(await panel.getByText("Prompt:").count()).toBe(0);
    await focus.fill("Types for tool calls");
    await panel.getByRole("radio", { name: "Short" }).click();
    expect(await panel.getByRole("radio", { name: "Short" }).getAttribute("aria-checked")).toBe("true");
    expect(sent).toEqual([]);
    await panel.getByRole("button", { name: "Build this lesson" }).click();
    await panel.waitFor({ state: "detached" });
    expect(sent.some((s) => JSON.stringify(s.body).includes("short"))).toBe(true);
    expect(queued()).toEqual([{ goal: "agents", conceptId: "new", context: "Types for tool calls", front: true }]);
  });

  it("asks for nothing when it is canceled, and stays open with what was typed when it is refused", async () => {
    await choose("TypeScript essentials", "Build with options");
    const panel = row("TypeScript essentials").locator(".break-down");
    await panel.getByLabel(/What should it focus on/).fill("Generics");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    expect(sent).toEqual([]);
    refuse = true;
    await choose("TypeScript essentials", "Build with options");
    await panel.getByLabel(/What should it focus on/).fill("Generics");
    await panel.getByRole("button", { name: "Build this lesson" }).click();
    await panel.getByText("The queue is busy.").waitFor();
    expect(await panel.getByLabel(/What should it focus on/).inputValue()).toBe("Generics");
  });

  it("builds a lesson again from the same panel, with the prompt to choose", async () => {
    await choose("How agents work", "Build it again");
    const panel = row("How agents work").locator(".break-down");
    await panel.getByText("Prompt:").waitFor();
    await panel.getByRole("radio", { name: "Long" }).waitFor();
    await panel.getByRole("button", { name: "Build it again" }).click();
    await panel.waitFor({ state: "detached" });
    expect(queued()).toEqual([{ goal: "agents", conceptId: "open", context: null, front: true, rebuild: true }]);
  });

  it("builds a refresher from the same panel, as a lesson of its own", async () => {
    await choose("Reading JSON", "Build a refresher lesson");
    const panel = row("Reading JSON").locator(".break-down");
    await panel.getByRole("button", { name: "Build this lesson" }).click();
    await panel.waitFor({ state: "detached" });
    expect(queued()).toEqual([{ goal: "agents", conceptId: "done", context: null, front: true }]);
  });

  it("links a concept to another goal's from the panel that breaks it down", async () => {
    await choose("TypeScript essentials", "Break down or link");
    const panel = row("TypeScript essentials").locator(".break-down");
    await panel.getByRole("button", { name: /^Same as a concept in another goal/ }).click();
    await panel.getByText(/study it once/).waitFor();
    expect(await panel.count()).toBe(1);
  });
});
