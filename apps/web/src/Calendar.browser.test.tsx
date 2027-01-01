import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, webkit, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, todayInTimezone, weekdayOf } from "./calendarPage.ts";
import type { CalendarClassDetails, CalendarPlan } from "./api.ts";

// CAL2: clicking a class, homework or study time opens it; filters and modes work; a narrow window uses the list; the range is asked for.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// E2E_WEBKIT=1 runs the same browser tests in WebKit (Safari's engine, as in the Mac app's WKWebView).
const WEBKIT = process.env.E2E_WEBKIT === "1";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function planForToday(): CalendarPlan {
  const today = todayInTimezone("UTC");
  return {
    generatedAt: "2026-01-05T12:00:00.000Z",
    timezone: "UTC",
    issues: [],
    classes: [
      { kind: "class", id: "class:a", conceptId: "ca", title: "Eigenvalues", masteryCriteria: "Find eigenpairs", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", status: "planned", minutes: 60, days: [{ date: today, start: "18:00", minutes: 60 }], late: [] },
      { kind: "class", id: "class:f", conceptId: "cf", title: "Fourier series", masteryCriteria: "Expand periodic functions", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", status: "planned", minutes: 60, days: [{ date: today, start: "18:30", minutes: 60 }], late: [] },
      { kind: "class", id: "class:b", conceptId: "cb", title: "Cells", masteryCriteria: "Explain cells", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", status: "studied", minutes: 45, days: [{ date: today, start: "10:00", minutes: 45 }], late: [] },
    ],
    events: [
      { kind: "homework", id: "homework:1", date: addDays(today, 1), title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", assignmentId: 1, conceptId: "cb" },
    ],
  };
}

describe.runIf(WEBKIT || existsSync(CHROME))("the Calendar page in a real browser (CAL2)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";
  const today = todayInTimezone("UTC");
  let plan: CalendarPlan = planForToday();
  let addedTitle: string | null = null;
  let classDetails: CalendarClassDetails;
  const requested: string[] = [];
  const moves: unknown[] = [];
  const previews: unknown[] = [];
  const applied: unknown[] = [];
  let undos = 0;

  function freshClassDetails(): CalendarClassDetails {
    return {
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
  }

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await (WEBKIT ? webkit.launch() : chromium.launch({ executablePath: CHROME }));
    page = await browser.newPage({ viewport: { width: 1200, height: 1300 } });
    // These tests start in the month; the page itself starts in the week (CAL15).
    await page.addInitScript(() => localStorage.setItem("openmente.calendar.view", "month"));
    await page.route("**/api/calendar/class/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const action = url.pathname.split("/").pop();
      if (action === "fit") {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            proposal: { masteryCriteria: "Find eigenvalues of 2×2 matrices from $\\det(A - \\lambda I)$", estHours: 1, leftOut: "3×3 matrices and applications of $\\lambda$", secondClass: { title: "Eigenvectors in depth", masteryCriteria: "Use $A v = \\lambda v$", estHours: 2 } },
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
    await page.route("**/api/study-plan", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ slots: [{ weekday: 1, start: "17:00", minutes: 30 }], courses: [] }) }));
    await page.route("**/api/calendar?**", async (route) => {
      requested.push(new URL(route.request().url()).search);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar: plan }) });
    });
    url = `http://127.0.0.1:${address.port}/src/testing/calendar-harness.html`;
  }, 60_000);

  // Each test starts from the same plan and a freshly loaded page, so the order they run in does not matter.
  beforeEach(async () => {
    plan = planForToday();
    addedTitle = null;
    classDetails = freshClassDetails();
    requested.length = 0;
    moves.length = 0;
    previews.length = 0;
    applied.length = 0;
    undos = 0;
    await page.goto(url);
    await page.locator(".calendar-entry").first().waitFor({ timeout: 30_000 });
  });

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  async function dragWeekBlock(conceptId: string, sourceStartMin: number, targetDate: string, targetStartMin: number) {
    const block = page.locator(`.calendar-week-block[data-concept-id="${conceptId}"]`).first();
    const blockBox = await block.boundingBox();
    if (!blockBox) throw new Error("week block is not visible");
    const grid = page.locator(".calendar-week");
    const startHour = Number(await grid.getAttribute("data-start-hour"));
    const endHour = Number(await grid.getAttribute("data-end-hour"));
    const bodyBox = await page.locator(".calendar-week-body").boundingBox();
    const colBox = await page.locator(`.calendar-week-col[data-date="${targetDate}"]`).boundingBox();
    if (!bodyBox || !colBox) throw new Error("week grid is not visible");
    const pxPerMin = bodyBox.height / ((endHour - startHour) * 60);
    const startX = blockBox.x + blockBox.width / 2;
    const startY = blockBox.y + Math.min(12, blockBox.height / 2);
    const targetX = colBox.x + colBox.width / 2;
    const targetY = startY + (targetStartMin - sourceStartMin) * pxPerMin;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 4, startY + 6, { steps: 2 });
    await page.mouse.move(targetX, targetY, { steps: 12 });
    await page.mouse.up();
  }

  /** Pointer-drag an entry button onto a day cell (month, list, or the week's all-day row / a timed column). */
  async function dragEntryTo(source: ReturnType<Page["locator"]>, target: ReturnType<Page["locator"]>) {
    await source.scrollIntoViewIfNeeded();
    const a = await source.boundingBox();
    const b = await target.boundingBox();
    if (!a || !b) throw new Error("drag source or target is not visible");
    const startX = a.x + a.width / 2;
    const startY = a.y + Math.min(14, a.height / 2);
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 4, startY + 6, { steps: 2 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
  }

  it("asks for the month's range and marks today in the learner's zone", async () => {
    await expect.poll(() => requested.length).toBeGreaterThan(0);
    expect(requested[0]).toMatch(/^\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
    expect(await page.locator(".calendar-today-label").first().isVisible()).toBe(true);
  });

  it("opens a class at its concept, and homework at its assignment", async () => {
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
    // Formulas are drawn, not shown as their source.
    expect(await dialog.locator(".calendar-class-proposal .katex").count()).toBe(3);
    expect(await dialog.locator(".calendar-class-proposal").innerText()).not.toContain("$");
    // Cancel leaves everything as it was.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(applied).toHaveLength(0);
    await dialog.getByRole("button", { name: "Fit to this time" }).click();
    await dialog.getByText("Before").waitFor();
    await dialog.getByRole("button", { name: "Keep these goals" }).click();
    await expect.poll(() => applied.length).toBe(1);
    expect(applied[0]).toMatchObject({ masteryCriteria: "Find eigenvalues of 2×2 matrices from $\\det(A - \\lambda I)$", estHours: 1, secondClass: { title: "Eigenvectors in depth", estHours: 2 } });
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

    // A formula in the class's own goals is drawn; the field to change them keeps its source.
    const plain = classDetails;
    const formula = "Find $\\sum_j a_{ij} x_j$";
    classDetails = { ...plain, class: { ...plain.class, masteryCriteria: formula }, undo: { previousMasteryCriteria: formula, previousEstHours: 3, previousLessonLength: null, addedConceptId: null } };
    await page.getByRole("button", { name: /Planned class.*Eigenvalues/ }).click();
    const drawn = page.getByRole("dialog", { name: /Class: Eigenvalues/ });
    await drawn.locator(".calendar-class-facts .katex").waitFor();
    expect(await drawn.locator(".calendar-class-undo .katex").count()).toBe(1);
    expect(await drawn.innerText()).not.toContain("$\\sum");
    expect(await drawn.getByLabel("What mastering it means").inputValue()).toBe(formula);
    await drawn.screenshot({ path: process.env.SHOT ?? "/dev/null", type: "png" });
    await drawn.getByRole("button", { name: "Close" }).click();
    classDetails = plain;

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

  it("switches between month, the week time grid and list", async () => {
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    expect(await page.locator(".calendar-week-col").count()).toBe(7);
    expect(await page.locator(".calendar-week-allday").isVisible()).toBe(true);
    expect(await page.locator(".calendar-week-hour-label").count()).toBeGreaterThan(0);
    expect(await page.locator(".calendar-week-study").count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.locator(".calendar-list").waitFor();
    await page.getByRole("button", { name: "Month", exact: true }).click();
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

  it("starts a move by dragging a class onto another day, previews it with a start and length, and keeps it", async () => {
    const nextWeek = addDays(todayInTimezone("UTC"), 7); // same weekday as today, so it has a study time
    const before = previews.length;
    await dragEntryTo(page.locator(".calendar-entry.kind-planned").first(), page.locator(`.calendar-day[data-date="${nextWeek}"]`));
    const dialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await dialog.waitFor();
    await dialog.getByText("What this breaks").waitFor(); // a dropped class previews at once
    // The move dialog is wide enough for its three fields and the preview list, unlike the old 560px modal.
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox!.width).toBeGreaterThan(700);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await dialog.locator('input[type="date"]').inputValue()).toBe(nextWeek);
    expect(await dialog.getByLabel("Start time").inputValue()).toBe("17:00");
    expect(await dialog.getByLabel("Length (minutes)").inputValue()).toBe("60");
    await expect.poll(() => previews.length).toBeGreaterThan(before);
    expect((previews[previews.length - 1] as { changes: { chosen: Record<string, { date: string; start: string; minutes: number }> } }).changes.chosen.ca).toEqual({
      date: nextWeek,
      start: "17:00",
      minutes: 60,
    });
    await dialog.getByRole("button", { name: "Move it here" }).click();
    await expect.poll(() => moves.length).toBeGreaterThan(0);
    expect(moves[moves.length - 1]).toEqual({ conceptId: "ca", date: nextWeek, start: "17:00", minutes: 60 });
  });

  it("does not open a move dialog when a dragged entry is released outside a day", async () => {
    const entry = page.locator(".calendar-entry.kind-planned").first();
    const box = await entry.boundingBox();
    if (!box) throw new Error("entry is not visible");
    const startX = box.x + box.width / 2;
    const startY = box.y + Math.min(14, box.height / 2);
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 8, startY + 8, { steps: 3 });
    await page.mouse.move(4, 4, { steps: 6 });
    await page.mouse.up();
    expect(await page.getByRole("dialog", { name: /Move “Eigenvalues”/ }).count()).toBe(0);
    expect(moves).toHaveLength(0);
  });

  it("uses the full width of the window in month, week and list (CAL7)", async () => {
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const wrap = await page.locator(".main > .page").boundingBox();
    expect(wrap!.width).toBeGreaterThan(760);
    const month = await page.locator(".calendar-month").boundingBox();
    expect(month!.width).toBeGreaterThan(760);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.getByRole("button", { name: "Week", exact: true }).click();
    const week = await page.locator(".calendar-week").boundingBox();
    expect(week!.width).toBeGreaterThan(760);
    await page.getByRole("button", { name: "List", exact: true }).click();
    const list = await page.locator(".calendar-list").boundingBox();
    expect(list!.width).toBeGreaterThan(760);
    await page.getByRole("button", { name: "Month", exact: true }).click();
  });

  it("drags a planned class in the week grid to another day and time, previews it and keeps it (CAL11)", async () => {
    const today = todayInTimezone("UTC");
    const targetDate = weekdayOf(today) < 6 ? addDays(today, 1) : today;
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    const before = previews.length;
    await dragWeekBlock("ca", 18 * 60, targetDate, 19 * 60);
    const dialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await dialog.waitFor();
    expect(await dialog.getByLabel("Day").inputValue()).toBe(targetDate);
    expect(await dialog.getByLabel("Start time").inputValue()).toBe("19:00");
    expect(await dialog.getByLabel("Length (minutes)").inputValue()).toBe("60");
    await expect.poll(() => previews.length).toBeGreaterThan(before);
    await dialog.getByText("What this breaks").waitFor();
    const sent = previews[previews.length - 1] as { changes: { chosen: Record<string, { date: string; start: string; minutes: number }> } };
    expect(sent.changes.chosen.ca).toEqual({ date: targetDate, start: "19:00", minutes: 60 });
    const beforeMoves = moves.length;
    await dialog.getByRole("button", { name: "Move it here" }).click();
    await expect.poll(() => moves.length).toBe(beforeMoves + 1);
    expect(moves[moves.length - 1]).toEqual({ conceptId: "ca", date: targetDate, start: "19:00", minutes: 60 });
  });

  it("shows overlapping week classes side by side and lets either move away (CAL11)", async () => {
    const today = todayInTimezone("UTC");
    const targetDate = weekdayOf(today) < 6 ? addDays(today, 1) : today;
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    const eigen = page.locator('.calendar-week-block-wrap:has(.calendar-week-block[data-concept-id="ca"])');
    const fourier = page.locator('.calendar-week-block-wrap:has(.calendar-week-block[data-concept-id="cf"])');
    await eigen.waitFor();
    await fourier.waitFor();
    expect(await eigen.getAttribute("data-columns")).toBe("2");
    expect(await fourier.getAttribute("data-columns")).toBe("2");
    expect(await eigen.getAttribute("data-column")).not.toBe(await fourier.getAttribute("data-column"));
    const eb = await eigen.boundingBox();
    const fb = await fourier.boundingBox();
    expect(eb!.width).toBeGreaterThan(60);
    expect(fb!.width).toBeGreaterThan(60);
    expect(eb!.x + eb!.width).toBeLessThanOrEqual(fb!.x + 1);
    const before = previews.length;
    await dragWeekBlock("cf", 18 * 60 + 30, targetDate, 19 * 60);
    const dialog = page.getByRole("dialog", { name: /Move “Fourier series”/ });
    await dialog.waitFor();
    expect(await dialog.getByLabel("Day").inputValue()).toBe(targetDate);
    expect(await dialog.getByLabel("Start time").inputValue()).toBe("19:00");
    await expect.poll(() => previews.length).toBeGreaterThan(before);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  it("clicks a week study block to open study times, and activates a week class from the keyboard", async () => {
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    await page.evaluate(() => {
      delete (window as unknown as { __calendarStudy?: boolean }).__calendarStudy;
      delete (window as unknown as { __calendarOpen?: unknown }).__calendarOpen;
    });
    const study = page.locator(".calendar-week-study").first();
    expect(await study.evaluate((el) => getComputedStyle(el).pointerEvents)).not.toBe("none");
    await study.click();
    expect(await page.evaluate(() => (window as unknown as { __calendarStudy?: boolean }).__calendarStudy)).toBe(true);

    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Study time and courses" }).waitFor({ state: "detached" });

    // The week's day headers are headings, and columns are labelled by them.
    expect(await page.locator(".calendar-week-head-day h3").count()).toBe(7);
    const col = page.locator(".calendar-week-col").first();
    const labelledBy = await col.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(await page.locator(`#${labelledBy}`).count()).toBe(1);

    const block = page.locator('.calendar-week-block[data-concept-id="ca"]').first();
    await block.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: /Class: Eigenvalues/ });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  it("opens a week block's menu above the rest of the grid and moves from it", async () => {
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    const wrap = page.locator('.calendar-week-block-wrap:has(.calendar-week-block[data-concept-id="ca"])');
    await wrap.getByRole("button", { name: "More for Eigenvalues" }).click();
    const menu = page.getByRole("menu", { name: "More for Eigenvalues" });
    await menu.waitFor();
    // The menu and its backdrop are fixed above later blocks (the wrapper does not trap their stacking).
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    await page.getByRole("menuitem", { name: /Move to…/ }).click();
    const dialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await dialog.waitFor();
    expect(await dialog.getByLabel("Day").inputValue()).toBe(today);
    expect(await dialog.getByLabel("Start time").inputValue()).toBe("18:00");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  it("does not open the class after dragging a week block, and its menu button does not start a drag", async () => {
    const targetDate = weekdayOf(today) < 6 ? addDays(today, 1) : today;
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();

    // Pressing and moving on the ⋯ button must not move the block.
    const wrap = page.locator('.calendar-week-block-wrap:has(.calendar-week-block[data-concept-id="ca"])');
    const more = wrap.getByRole("button", { name: "More for Eigenvalues" });
    const moreBox = await more.boundingBox();
    if (!moreBox) throw new Error("week menu button is not visible");
    expect(moreBox.width).toBeGreaterThanOrEqual(24);
    expect(moreBox.height).toBeGreaterThanOrEqual(24);
    await page.mouse.move(moreBox.x + moreBox.width / 2, moreBox.y + moreBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(moreBox.x + moreBox.width / 2 + 20, moreBox.y + moreBox.height / 2 + 20, { steps: 3 });
    expect(await page.locator(".calendar-week-ghost").count()).toBe(0);
    expect(await page.locator(".calendar-week.is-dragging").count()).toBe(0);
    await page.mouse.up();
    if (await page.getByRole("menu").count()) await page.keyboard.press("Escape");

    await dragWeekBlock("ca", 18 * 60, targetDate, 19 * 60);
    const moveDialog = page.getByRole("dialog", { name: /Move “Eigenvalues”/ });
    await moveDialog.waitFor();
    // The drag suppresses the click that would otherwise open the class.
    expect(await page.getByRole("dialog", { name: /Class: Eigenvalues/ }).count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __calendarOpen?: unknown }).__calendarOpen)).toBeUndefined();
    await moveDialog.getByRole("button", { name: "Cancel" }).click();
    await moveDialog.waitFor({ state: "detached" });
  });

  it("drops an untimed class from the week all-day row onto another day", async () => {
    plan.classes.push({
      ...plan.classes[0]!,
      id: "class:u",
      conceptId: "cu",
      title: "Untimed",
      status: "planned",
      minutes: 60,
      days: [{ date: today, start: null, minutes: 60 }],
    });
    await page.reload();
    await page.getByRole("button", { name: /Planned class.*Untimed/ }).waitFor();
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.locator(".calendar-week").waitFor();
    const tomorrow = weekdayOf(today) < 6 ? addDays(today, 1) : today;
    const source = page.locator('.calendar-week-allday-day .calendar-entry:has-text("Untimed")');
    await dragEntryTo(source, page.locator(`.calendar-week-allday-day[data-date="${tomorrow}"]`));
    const dialog = page.getByRole("dialog", { name: /Move “Untimed”/ });
    await dialog.waitFor();
    expect(await dialog.getByLabel("Day").inputValue()).toBe(tomorrow);
    expect(await dialog.getByLabel("Length (minutes)").inputValue()).toBe("60");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  it("starts in the week, and remembers the view chosen last (CAL15)", { timeout: 30_000 }, async () => {
    const fresh = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await fresh.route("**/api/calendar?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar: planForToday() }) }));
    await fresh.goto(url, { timeout: 30_000 });
    await fresh.locator(".calendar-week").waitFor();
    await fresh.getByRole("button", { name: "List", exact: true }).click();
    await fresh.reload();
    await fresh.locator(".calendar-list").waitFor();
    await fresh.close();
  });

  it("shows a busy day of the month in a few lines, with the rest a click away in its week (CAL15)", async () => {
    for (let i = 0; i < 6; i++) plan.classes.push({ ...plan.classes[0]!, id: `class:x${i}`, conceptId: `x${i}`, title: `Extra ${i}`, days: [{ date: today, start: `${10 + i}:30`, minutes: 30 }] });
    await page.reload();
    const day = page.locator(`.calendar-day[data-date="${today}"]`);
    await day.getByText("+5 more").waitFor();
    expect(await day.locator(".calendar-more svg").count()).toBe(0);
    expect(await day.locator(".calendar-entry").count()).toBe(4);
    await day.getByText("+5 more").click();
    await page.locator(`.calendar-week-col[data-date="${today}"] .calendar-week-block`).nth(7).waitFor();
  });

  it("opens the week at the class still ahead, with what was studied at midnight on top (CAL15)", { timeout: 45_000 }, async () => {
    const calendar = planForToday();
    calendar.classes = [
      ...Array.from({ length: 7 }, (_, i) => ({ ...calendar.classes[2]!, id: `class:s${i}`, conceptId: `s${i}`, title: `Studied ${i}`, days: [{ date: today, start: `00:1${i}`, minutes: 180 }] })),
      { ...calendar.classes[0]!, days: [{ date: today, start: "21:00", minutes: 60 }] },
      { ...calendar.classes[1]!, days: [{ date: addDays(today, weekdayOf(today) < 6 ? 1 : -1), start: "06:00", minutes: 60 }], status: "planned" },
      { ...calendar.classes[1]!, id: "class:early", conceptId: "early", title: "Early", status: "planned", days: [{ date: addDays(today, -weekdayOf(today)), start: weekdayOf(today) ? "06:00" : "21:00", minutes: 60 }] },
    ];
    const small = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    await small.route("**/api/calendar?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar }) }));
    await small.addInitScript(() => localStorage.setItem("openmente.calendar.view", "week"));
    await small.goto(url, { timeout: 30_000 });
    const block = small.locator('.calendar-week-block[data-concept-id="ca"]');
    await block.waitFor({ timeout: 30_000 });
    // (This page starts with a plan of its own; the week opens anew when it is come back to.)
    await small.getByRole("button", { name: /next/i }).click();
    await small.getByRole("button", { name: /previous/i }).click();
    const inView = async () => {
      const [box, week, top] = [(await block.boundingBox())!, (await small.locator(".calendar-week").boundingBox())!, (await small.locator(".calendar-week-top").boundingBox())!];
      return box.y >= top.y + top.height && box.y + 20 <= Math.min(week.y + week.height, 700);
    };
    await expect.poll(inView).toBe(true);
    expect(await small.locator(".calendar-week-body .kind-studied").count()).toBe(0);
    expect(await small.locator(`.calendar-week-allday-day[data-date="${today}"] .kind-studied`).count()).toBe(7);
    await small.close();
  });

  it("puts right a failed lesson from its class's menu (CAL15)", async () => {
    plan.classes[0]!.lesson = { state: "failed", message: "No model", itemId: "q1" };
    let retried = "";
    await page.route("**/api/lesson-queue/**", (route) => {
      retried = new URL(route.request().url()).pathname;
      return route.fulfill({ contentType: "application/json", body: "{}" });
    });
    await page.reload();
    await page.getByRole("button", { name: /Eigenvalues.*Lesson failed: No model/ }).hover();
    await page.getByRole("button", { name: "More for Eigenvalues" }).click();
    await page.getByRole("menuitem", { name: "Try the lesson again" }).click();
    await expect.poll(() => retried).toContain("q1");
  });

  it("says when what a busy day hides needs the learner (CAL15)", async () => {
    for (let i = 0; i < 6; i++) plan.classes.push({ ...plan.classes[0]!, id: `class:x${i}`, conceptId: `x${i}`, title: `Extra ${i}`, days: [{ date: today, start: `${10 + i}:30`, minutes: 30 }] });
    plan.classes[0]!.lesson = { state: "failed", message: "No model", itemId: "q1" }; // at 18:00, after the four shown
    await page.reload();
    await page.getByRole("button", { name: /^5 more on .*needs you$/ }).waitFor();
  });

  it("keeps an untimed class's course and warning in view in a narrow window (CAL15)", { timeout: 45_000 }, async () => {
    const calendar = planForToday();
    calendar.classes[0] = { ...calendar.classes[0]!, title: "A long title that needs all of the width there is in a narrow window", days: [{ date: today, start: null, minutes: 60 }], late: [{ title: "Midterm", date: today, days: 2 }] as never };
    const narrow = await browser.newPage({ viewport: { width: 400, height: 800 } });
    await narrow.route("**/api/calendar?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar }) }));
    await narrow.goto(url, { timeout: 30_000 });
    const entry = narrow.locator(".calendar-entry", { hasText: "A long title" });
    await entry.waitFor({ timeout: 30_000 });
    for (const part of [".calendar-entry-goal", ".calendar-attention"]) expect((await entry.locator(part).boundingBox())!.width).toBeGreaterThan(40);
    await narrow.close();
  });

  it("uses the list on a narrow window", async () => {
    const narrow = await browser.newPage({ viewport: { width: 700, height: 800 } });
    await narrow.route("**/api/calendar?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ from: "x", to: "y", calendar: planForToday() }) }));
    await narrow.goto(url, { timeout: 30_000 });
    await narrow.locator(".calendar-page").waitFor({ timeout: 30_000 });
    await narrow.locator(".calendar-list").waitFor({ timeout: 30_000 });
    expect(await narrow.locator(".calendar-modes").isVisible()).toBe(false);
    expect(await narrow.locator(".calendar-month").count()).toBe(0);
    await narrow.close();
  }, 45_000);
});
