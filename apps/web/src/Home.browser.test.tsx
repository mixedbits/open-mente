import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, todayInTimezone } from "./calendarPage.ts";

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("Today on Home in a real browser (CAL5)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";
  const today = todayInTimezone("UTC");
  const tomorrow = addDays(today, 1);
  const goalSummary = (slug: string, statement: string, id: string, title: string) => ({
    goal: { id: `g-${slug}`, slug, statement, status: "active", kind: "course", mode: "relaxed", language: "en", weeklyHours: 3, targetLevel: "working" },
    chosenToday: null,
    concepts: [{ id, title, masteryCriteria: `Master ${title}`, status: "ready", prereqs: [], mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0, optional: false, big: false }],
    dueCards: 0,
    totalCards: 0,
    workspace: "",
    workspaceDisplay: "",
    milestones: [],
    plan: { status: "approved" },
    canRebuild: false,
    sources: [],
  });
  const calendar = {
    generatedAt: new Date().toISOString(),
    timezone: "UTC",
    issues: [],
    classes: [
      { kind: "class", id: "class:a", conceptId: "ca", title: "Eigenvalues", masteryCriteria: "Find eigenpairs", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", status: "planned", minutes: 60, days: [{ date: today, start: "17:00", minutes: 60 }], late: [] },
      { kind: "class", id: "class:b", conceptId: "cb", title: "Cell division", masteryCriteria: "Explain mitosis", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", status: "planned", minutes: 45, days: [{ date: today, start: "19:00", minutes: 45 }], late: [] },
      { kind: "class", id: "class:c", conceptId: "cc", title: "Limits", masteryCriteria: "Find limits", goalId: "gc", goalSlug: "calc", goalStatement: "Calculus", status: "planned", minutes: 60, days: [{ date: tomorrow, start: "10:00", minutes: 60 }], late: [] },
    ],
    events: [{ kind: "homework", id: "homework:1", date: today, title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology" }],
  };

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.route((requestUrl) => requestUrl.pathname.startsWith("/api/"), async (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname === "/api/advisor") return json({ messages: [], archived: [], last: null, ask: null });
      if (url.pathname === "/api/calendar") return json({ from: today, to: tomorrow, calendar });
      if (url.pathname === "/api/goals") return json({ goals: [] });
      if (url.pathname === "/api/goals/algebra") return json(goalSummary("algebra", "Algebra", "ca", "Eigenvalues"));
      if (url.pathname === "/api/goals/biology") return json(goalSummary("biology", "Biology", "cb", "Cell division"));
      if (url.pathname === "/api/goals/calc") return json(goalSummary("calc", "Calculus", "cc", "Limits"));
      if (/^\/api\/goals\/[^/]+\/session$/.test(url.pathname)) return json({ session: null, preparing: false, parked: [], dueCards: [], hasRoadmap: true });
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "not found" }) });
    });
    url = `http://127.0.0.1:${address.port}/src/testing/home-harness.html`;
    await page.goto(url);
    await page.getByText("Today: 2 classes").waitFor({ timeout: 30_000 });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("lists today's classes, due work, puts today's courses first and starts a class", async () => {
    const banner = page.locator(".home-today");
    expect(await banner.innerText()).toContain("Eigenvalues");
    expect(await banner.innerText()).toContain("Cell division");
    expect(await banner.innerText()).toContain("Problem set 1");
    const cards = await page.locator(".home-goal").allInnerTexts();
    expect(cards).toEqual(["Algebra", "Biology", "Calculus"]);

    await banner.locator(".today-class", { hasText: "Eigenvalues" }).getByRole("button", { name: "Start" }).click();
    expect(await page.evaluate(() => (window as unknown as { __home: { started: unknown[] } }).__home.started)).toEqual([{ slug: "algebra", concept: { id: "ca", title: "Eigenvalues" } }]);
  }, 20_000);
});
