import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, todayInTimezone } from "./calendarPage.ts";
import type { CalendarClassDetails } from "./api.ts";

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
  const applied: unknown[] = [];
  let undos = 0;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const plan = planForToday();
    const today = todayInTimezone("UTC");
    let addedTitle: string | null = null;
    let classDetails: CalendarClassDetails = {
      class: {
        conceptId: "ca",
        title: "Eigenvalues",
        masteryCriteria: "Find eigenpairs",
        estHours: 3,
        lessonLength: null,
        autoLength: "standard",
        goalId: "ga",
        goalSlug: "algebra",
        goalStatement: "Algebra",
        goalKind: "competence",
        mode: "relaxed",
        language: "en",
        status: "ready",
        started: false,
        hasWork: false,
        given: "An exam covers this lesson (“Midterm”): it may still ask for what is left out.",
      },
      time: { minutes: 60, availableMinutes: 60, days: [{ date: today, start: "18:00", minutes: 60 }], neededFor: [], late: [] },
      prepared: { oldLessons: 1, remakeEstimate: null },
      fit: { estimate: null, model: "ollama/test" },
      undo: null,
    };
    await page.route("**/api/calendar/class/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const action = url.pathname.split("/").pop();
      if (action === "fit") {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            proposal: { masteryCriteria: "Find eigenvalues of 2×2 matrices", estHours: 1, leftOut: "3×3 matrices and applications", secondClass: { title: "Eigenvectors in depth", masteryCriteria: "Use eigenvectors", estHours: 2 } },
            model: "ollama/test",
            targetHours: 1,
          }),
        });
      }
      if (action === "apply") {
        const body = req.postDataJSON() as { masteryCriteria: string; estHours: number; lessonLength: "short" | "standard" | "long" | null; secondClass?: { title: string; masteryCriteria: string; estHours: number } | null };
        applied.push(body);
        if (body.secondClass) {
          addedTitle = body.secondClass.title;
          plan.classes.push({
            kind: "class",
            id: "class:new",
            conceptId: "cnew",
            title: body.secondClass.title,
            masteryCriteria: body.secondClass.masteryCriteria,
            goalId: "ga",
            goalSlug: "algebra",
            goalStatement: "Algebra",
            status: "planned",
            minutes: 120,
            days: [{ date: today, start: "19:00", minutes: 120 }],
            late: [],
          });
        }
        classDetails = { ...classDetails, class: { ...classDetails.class, masteryCriteria: body.masteryCriteria, estHours: body.estHours, lessonLength: body.lessonLength }, undo: { previousMasteryCriteria: "Find eigenpairs", previousEstHours: 3, previousLessonLength: null, addedConceptId: null } };
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, lines: ["Roadmap changed"], addedConceptId: null, discarded: 1, goalSlug: "algebra" }) });
      }
      if (action === "undo") {
        undos++;
        if (addedTitle) {
          const at = plan.classes.findIndex((c) => c.title === addedTitle);
          if (at >= 0) plan.classes.splice(at, 1);
          addedTitle = null;
        }
        classDetails = { ...classDetails, class: { ...classDetails.class, masteryCriteria: "Find eigenpairs", estHours: 3, lessonLength: null }, undo: null };
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, lines: ["Back"], removedAdded: false, keptAdded: false }) });
      }
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(classDetails) });
    });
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
    const dialog = page.getByRole("dialog", { name: /Class: Eigenvalues/ });
    await dialog.waitFor();
    expect(await dialog.innerText()).toContain("Find eigenpairs");
    expect(await dialog.innerText()).toContain("An exam covers this lesson");
    expect(await dialog.innerText()).toContain("will be made again");
    await dialog.getByRole("button", { name: "Open goal" }).click();
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toMatchObject({ slug: "algebra" });
    await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).click();
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toEqual({ slug: "biology", target: { assignmentId: 1, conceptId: "cb" } });
    // A studied class opens its goal at the concept (it has no planned time to fit).
    await page.getByRole("button", { name: /Studied.*Cells/ }).click();
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toEqual({ slug: "biology", target: { conceptId: "cb" } });
    await page.getByRole("button", { name: /Study time/ }).first().click();
    expect(await page.evaluate(() => (window as unknown as { __calendarStudy?: boolean }).__calendarStudy)).toBe(true);
  });

  it("shows a class's goals and forms, applies a fit or a manual change, and undoes it", async () => {
    await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).click();
    const dialog = page.getByRole("dialog", { name: /Class: Eigenvalues/ });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Fit to this time" }).click();
    await dialog.getByText("Before").waitFor();
    expect(await dialog.innerText()).toContain("Find eigenvalues of 2×2 matrices");
    expect(await dialog.innerText()).toContain("3×3 matrices and applications");
    expect(await dialog.innerText()).toContain("Eigenvectors in depth");
    // Cancel leaves everything as it was.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(applied).toHaveLength(0);
    await dialog.getByRole("button", { name: "Fit to this time" }).click();
    await dialog.getByText("Before").waitFor();
    await dialog.getByRole("button", { name: "Keep these goals" }).click();
    await expect.poll(() => applied.length).toBe(1);
    expect(applied[0]).toMatchObject({ masteryCriteria: "Find eigenvalues of 2×2 matrices", estHours: 1, secondClass: { title: "Eigenvectors in depth", estHours: 2 } });
    // The calendar reads again and shows the added second class.
    await expect.poll(() => page.getByRole("button", { name: /Planned class.*Eigenvectors in depth/ }).count()).toBeGreaterThan(0);
    await dialog.getByRole("button", { name: "Undo last change" }).waitFor();
    await dialog.getByRole("button", { name: "Undo last change" }).click();
    await expect.poll(() => undos).toBe(1);
    await expect.poll(() => page.getByRole("button", { name: /Planned class.*Eigenvectors in depth/ }).count()).toBe(0);

    // Fit again, dropping what is left out instead of making a second class.
    await dialog.getByRole("button", { name: "Fit to this time" }).click();
    await dialog.getByText("Before").waitFor();
    await dialog.getByRole("checkbox").uncheck();
    await dialog.getByRole("button", { name: "Keep these goals" }).click();
    await expect.poll(() => applied.length).toBe(2);
    expect((applied[1] as { secondClass?: unknown }).secondClass).toBeNull();
    await dialog.getByRole("button", { name: "Undo last change" }).click();
    await expect.poll(() => undos).toBe(2);
    await dialog.getByRole("button", { name: "Close" }).click();

    // By hand: change the goals, hours and length; no model is called.
    await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).click();
    const dialog2 = page.getByRole("dialog", { name: /Class: Eigenvalues/ });
    await dialog2.waitFor();
    await dialog2.getByLabel("What mastering it means").fill("Find eigenvalues of small matrices");
    await dialog2.getByLabel("Hours it needs").fill("2");
    await dialog2.getByLabel("Lesson length").selectOption("short");
    await dialog2.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(() => applied.length).toBe(3);
    expect(applied[2]).toEqual({ masteryCriteria: "Find eigenvalues of small matrices", estHours: 2, lessonLength: "short" });
    await dialog2.getByRole("button", { name: "Close" }).click();
  });

  it("filters goals and switches between month, week and list", async () => {
    await page.getByRole("checkbox", { name: "Biology" }).uncheck();
    expect(await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /Studied.*Cells/ }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Show all" }).click();
    expect(await page.getByRole("button", { name: /Homework due.*Problem set 1/ }).count()).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Week", exact: true }).click();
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
  }, 20_000);
});
