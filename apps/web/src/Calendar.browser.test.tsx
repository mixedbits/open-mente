import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, todayInTimezone } from "./calendarPage.ts";

// CAL2: clicking a class, homework or study time opens it; filters and modes work; a narrow window uses the list; the range is asked for.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function planForToday() {
  const today = todayInTimezone("UTC");
  return {
    generatedAt: "2026-01-05T12:00:00.000Z",
    timezone: "UTC",
    issues: [],
    classes: [
      { kind: "class", id: "class:a", conceptId: "ca", title: "Eigenvalues", masteryCriteria: "Find eigenpairs", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", status: "planned", minutes: 60, days: [{ date: today, start: "18:00", minutes: 60 }], late: [] },
      { kind: "class", id: "class:b", conceptId: "cb", title: "Cells", masteryCriteria: "Explain cells", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", status: "studied", minutes: 45, days: [{ date: today, start: "10:00", minutes: 45 }], late: [] },
    ],
    events: [
      { kind: "homework", id: "homework:1", date: addDays(today, 1), title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", assignmentId: 1, conceptId: "cb" },
    ],
  };
}

describe.runIf(existsSync(CHROME))("the Calendar page in a real browser (CAL2)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";
  const requested: string[] = [];
  const moves: unknown[] = [];
  const previews: unknown[] = [];

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const plan = planForToday();
    await page.route("**/api/calendar/preview", async (route) => {
      const body = route.request().postDataJSON() as { from: string; to: string };
      previews.push(body as unknown);
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          from: body.from,
          to: body.to,
          preview: {
            plan,
            moved: [{ conceptId: "cb", title: "Cells", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", from: [], to: [], fromMinutes: 45, toMinutes: 60 }],
            breaks: [{ kind: "late", conceptId: "ca", title: "Eigenvalues", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", date: "2026-01-06", daysLate: 2, message: "After Midterm (2026-01-06) by 2 days." }],
          },
        }),
      });
    });
    await page.route("**/api/calendar/chosen", async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        moves.push(body);
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, chosen: { conceptId: body.conceptId, ...body } }) });
      }
      return route.continue();
    });
    await page.route("**/api/calendar/chosen/*", async (route) => {
      if (route.request().method() === "DELETE") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return route.continue();
    });
    await page.route("**/api/calendar?**", async (route) => {
      requested.push(new URL(route.request().url()).search);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar: plan }) });
    });
    url = `http://127.0.0.1:${address.port}/src/testing/calendar-harness.html`;
    await page.goto(url);
    await page.locator(".calendar-entry").first().waitFor({ timeout: 30_000 });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("asks for the month's range and marks today in the learner's zone", async () => {
    await expect.poll(() => requested.length).toBeGreaterThan(0);
    expect(requested[0]).toMatch(/^\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
    expect(await page.locator(".calendar-today-label").first().isVisible()).toBe(true);
  });

  it("opens a class at its concept, homework at its assignment and a study time at settings", async () => {
    await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).click();
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toEqual({ slug: "algebra", target: { conceptId: "ca" } });
    await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).click();
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toEqual({ slug: "biology", target: { assignmentId: 1, conceptId: "cb" } });
    await page.getByRole("button", { name: /Study time/ }).first().click();
    expect(await page.evaluate(() => (window as unknown as { __calendarStudy?: boolean }).__calendarStudy)).toBe(true);
  });

  it("filters goals and switches between month, week and list", async () => {
    await page.getByRole("checkbox", { name: "Biology" }).uncheck();
    expect(await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /Studied.*Cells/ }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Show all" }).click();
    expect(await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).count()).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Week" }).click();
    await page.locator(".calendar-week").waitFor();
    await page.getByRole("button", { name: "List" }).click();
    await page.locator(".calendar-list").waitFor();
    await page.getByRole("button", { name: "Month" }).click();
    await page.locator(".calendar-month").waitFor();
  });

  it("moves a class from its menu after showing what moves and breaks, and keeps it", async () => {
    const tomorrow = addDays(todayInTimezone("UTC"), 1);
    await page.getByRole("button", { name: "More for Eigenvalues" }).click();
    await page.getByRole("menuitem", { name: /Move to…/ }).click();
    const dialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await dialog.waitFor();
    await dialog.getByLabel("Day").fill(tomorrow);
    await dialog.getByLabel("Start time").fill("10:00");
    await dialog.getByLabel("Length (minutes)").fill("90");
    await dialog.getByRole("button", { name: "See what changes" }).click();
    await dialog.getByText("What this breaks").waitFor();
    expect(await dialog.innerText()).toContain("Cells");
    expect(await dialog.innerText()).toContain("After Midterm (2026-01-06) by 2 days.");
    await dialog.getByRole("button", { name: "Move it here" }).click();
    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]).toEqual({ conceptId: "ca", date: tomorrow, start: "10:00", minutes: 90 });
  });

  it("starts a move by dragging a class onto another day, previews it, and keeps it with the drop's date", async () => {
    const nextWeek = addDays(todayInTimezone("UTC"), 7); // same weekday as today, so it has a study time
    const before = previews.length;
    await page.locator(".calendar-entry.kind-planned").first().dragTo(page.locator(`.calendar-day[data-date="${nextWeek}"]`));
    const dialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await dialog.waitFor();
    await dialog.getByText("What this breaks").waitFor(); // a day with a study time previews at once
    expect(await dialog.locator('input[type="date"]').inputValue()).toBe(nextWeek);
    await expect.poll(() => previews.length).toBeGreaterThan(before);
    expect((previews[previews.length - 1] as { changes: { chosen: Record<string, { date: string }> } }).changes.chosen.ca).toEqual({ date: nextWeek });
    await dialog.getByRole("button", { name: "Move it here" }).click();
    await expect.poll(() => moves.length).toBeGreaterThan(0);
    expect(moves[moves.length - 1]).toEqual({ conceptId: "ca", date: nextWeek });
  });

  it("uses the list on a narrow window", async () => {
    const narrow = await browser.newPage({ viewport: { width: 700, height: 800 } });
    await narrow.goto(url);
    await narrow.locator(".calendar-list").waitFor({ timeout: 15_000 });
    expect(await narrow.locator(".calendar-modes").isVisible()).toBe(false);
    expect(await narrow.locator(".calendar-month").count()).toBe(0);
    await narrow.close();
  });
});
