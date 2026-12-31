import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, webkit, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CourseLoad, StudyPlanChange } from "./api.ts";

// CAL14: study times take any length, every course's hours follow them, and what it does is shown before it is kept.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WEBKIT = process.env.E2E_WEBKIT === "1";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(WEBKIT || existsSync(CHROME))("study time and courses in a real browser (CAL14)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  const saves: StudyPlanChange[] = [];
  const slots = [{ weekday: 1, start: "19:00", minutes: 180 }, { weekday: 3, start: "19:00", minutes: 180 }];
  const course = (goalId: string, slug: string, statement: string, weeklyHours: number, finish: string): CourseLoad => ({ goalId, slug, statement, weeklyHours, paused: false, finish, more: false, late: 0 });
  const courses = [course("ga", "algebra", "Algebra", 4, "2027-03-20"), course("gb", "biology", "Biology", 2, "2027-05-01")];
  const hours = (name: string) => page.getByRole("spinbutton", { name: `Hours a week for ${name}` });

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    browser = await (WEBKIT ? webkit.launch() : chromium.launch({ executablePath: CHROME }));
    page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    await page.route("**/api/calendar?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ calendar: { generatedAt: "", timezone: "UTC", issues: [], classes: [], events: [] } }) }));
    await page.route("**/api/study-plan", (route) => {
      if (route.request().method() !== "PUT") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ slots, courses }) });
      const body = route.request().postDataJSON() as StudyPlanChange;
      saves.push(body);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ slots: body.slots }) });
    });
    await page.route("**/api/study-plan/preview", (route) => {
      const body = route.request().postDataJSON() as StudyPlanChange;
      const next = courses.map((c) => {
        const h = body.courses.find((x) => x.goalId === c.goalId)!.hours;
        return { ...c, weeklyHours: h || c.weeklyHours, paused: h === 0, finish: h > c.weeklyHours ? "2027-03-06" : h === 0 ? null : c.finish };
      });
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ courses: next }) });
    });
  }, 60_000);

  beforeEach(async () => {
    saves.length = 0;
    const { port } = server.httpServer!.address() as { port: number };
    await page.goto(`http://127.0.0.1:${port}/src/testing/calendar-harness.html?plan`);
    await page.getByRole("dialog", { name: "Study time and courses" }).getByText("Algebra").waitFor({ timeout: 30_000 });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("gives every course its share of added study time, shows when they are done, and saves both together", { timeout: 30_000 }, async () => {
    const dialog = page.getByRole("dialog", { name: "Study time and courses" });
    expect(await dialog.getByRole("button", { name: "Save" }).isDisabled()).toBe(true);
    await dialog.getByLabel("Length in minutes").first().fill("270");
    expect(await dialog.innerText()).toContain("4 h 30 min");
    expect(await hours("Algebra").inputValue()).toBe("5");
    expect(await hours("Biology").inputValue()).toBe("2.5");
    await dialog.getByText("2 weeks sooner").waitFor();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => saves.length).toBe(1);
    expect(saves[0]).toEqual({ slots: [{ ...slots[0], minutes: 270 }, slots[1]], courses: [{ goalId: "ga", hours: 5 }, { goalId: "gb", hours: 2.5 }] });
    await expect.poll(() => dialog.count()).toBe(0);
  });

  it("changes one course and the other takes the rest; pausing gives all of it away, and back", { timeout: 30_000 }, async () => {
    const dialog = page.getByRole("dialog", { name: "Study time and courses" });
    await hours("Biology").fill("");
    expect(await dialog.getByRole("button", { name: "Save" }).isDisabled()).toBe(true);
    await hours("Biology").pressSequentially("0.5");
    expect(await hours("Biology").inputValue()).toBe("0.5");
    expect(await hours("Algebra").inputValue()).toBe("5.5");
    await dialog.getByRole("button", { name: "Pause Algebra" }).click();
    expect(await hours("Algebra").count()).toBe(0);
    await dialog.getByRole("button", { name: "Pause Biology" }).click();
    await dialog.getByRole("button", { name: "Resume Algebra" }).click();
    expect(await hours("Algebra").inputValue()).toBe("6");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => saves.length).toBe(1);
    expect(saves[0]!.courses).toEqual([{ goalId: "ga", hours: 6 }, { goalId: "gb", hours: 0 }]);
  });

  it("shows no old dates when the new ones can't be worked out", { timeout: 30_000 }, async () => {
    const dialog = page.getByRole("dialog", { name: "Study time and courses" });
    expect(await dialog.innerText()).toContain("Done Mar 20, 2027");
    await page.route("**/api/study-plan/preview", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }), { times: 1 });
    await hours("Biology").fill("1");
    await dialog.getByText("Couldn’t work out when each course would be done").waitFor();
    expect(await dialog.innerText()).not.toContain("Done Mar 20, 2027");
  });

  it("doesn't save a length that isn't one, or no study times at all", { timeout: 30_000 }, async () => {
    const dialog = page.getByRole("dialog", { name: "Study time and courses" });
    await dialog.getByLabel("Length in minutes").first().fill("2");
    expect(await dialog.getByRole("button", { name: "Save" }).isDisabled()).toBe(true);
    await dialog.getByRole("button", { name: "Remove this study time" }).first().click();
    expect(await dialog.getByRole("button", { name: "Save" }).isEnabled()).toBe(true);
    await dialog.getByRole("button", { name: "Remove this study time" }).click();
    expect(await dialog.getByRole("button", { name: "Save" }).isDisabled()).toBe(true);
  });
});
