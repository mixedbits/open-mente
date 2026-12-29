import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const item = (state: string, more: object = {}) => ({ id: "q1", kind: "lesson", sessionId: null, goalSlug: "agents", goalStatement: "Build AI agents", learnerId: "l", learnerName: null, conceptId: "loops", conceptTitle: "How agents work", context: "Tool calls", state, stage: null, message: null, rebuild: true, ...more });
const lesson = (status: "active" | "ready", id = "s1") => ({
  id, status, fresh: true, error: null, items: [], messages: [], summary: null, preparedAt: null, startedAt: null,
  blueprint: { focus: { conceptId: "loops", title: "How agents work", pack: "general", masteryCriteria: "Explain the loop an agent runs." }, remediation: [], minutes: 30, plan: { reviewsMin: 0, learnMin: 10, checkMin: 10, practiceMin: 10 }, practiceCount: 0, nextSlot: null },
  lesson: { title: "The agent loop", intro: "What makes a program an agent.", sections: Array.from({ length: 8 }, (_, i) => ({ heading: `Part ${i + 1}`, body: "An agent reads, decides and acts, then looks at what happened. ".repeat(12) })), workedExamples: [], checkQuestions: [{ kind: "explain", question: "What is the loop?" }], keyIdeas: [], commonMistakes: [], cards: [] },
  progress: { step: status === "active" ? "learn" : null, checks: [], reviews: 0 },
});

describe.runIf(existsSync(CHROME))("Another lesson asked for in the lesson, in a real browser (RM1)", { timeout: 30_000 }, () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";
  let sent: { path: string; body: unknown }[] = [];
  let session: ReturnType<typeof lesson>;
  let refuse = false;

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/src/testing/lesson-harness.html`;
    browser = await chromium.launch({ executablePath: CHROME });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });
  beforeEach(async () => {
    sent = [];
    refuse = false;
    session = lesson("active");
    await page?.close();
    page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: "dark" });
    await page.route((u) => u.pathname.startsWith("/api/"), async (route) => {
      const { pathname } = new URL(route.request().url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (route.request().method() !== "GET") {
        sent.push({ path: pathname, body: route.request().postDataJSON() });
        if (pathname === "/api/lesson-queue") return refuse ? json({ error: "conflict", message: "The queue is busy." }, 409) : json({ item: item("building"), items: [item("building")], held: false });
        return json({ items: [item("waiting")], held: false });
      }
      if (pathname.endsWith("/session")) return json({ session, preparing: false, parked: [], dueCards: [], next: null });
      if (pathname === "/api/lesson-queue") return json({ items: [], held: false });
      if (pathname.endsWith("/lesson-mode")) return json({ mode: "written", guidable: false, canSwitch: false, other: { mode: "guided", kept: false, estimate: null }, length: { conceptId: "loops", lessonLength: null, autoLength: "standard" } });
      if (pathname.endsWith("/notebooks")) return json({ notebooks: [] });
      return json({});
    });
  });

  const open = async () => {
    await page.goto(url);
    await page.getByRole("heading", { name: "How agents work" }).waitFor({ timeout: 20_000 });
  };
  const setQueue = (...items: object[]) => page.evaluate((view) => (window as unknown as { __setQueue: (v: unknown) => void }).__setQueue(view), { items, held: false });
  const asked = () => sent.filter((s) => s.path === "/api/lesson-queue").map((s) => s.body);
  const tool = () => page.locator(".lesson-rail").getByRole("button", { name: "New lesson…" });

  it("is asked for from the lesson's tools, and the lesson stays where it was", async () => {
    await open();
    await page.evaluate(() => window.scrollTo(0, 900));
    await tool().click();
    const dialog = page.getByRole("dialog", { name: "New lesson" });
    await dialog.getByRole("radio", { name: "Short" }).waitFor();
    await dialog.getByLabel(/What should it focus on/).fill("Tool calls");
    await dialog.getByRole("button", { name: "Build it again" }).click();
    await dialog.waitFor({ state: "detached" });
    expect(asked()).toEqual([{ goal: "agents", conceptId: "loops", context: "Tool calls", front: true, rebuild: true }]);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(800);
    expect(await page.getByRole("heading", { name: "Part 8" }).count()).toBe(1);
    // One at a time.
    expect(await tool().count()).toBe(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByText(/^New lesson:/).waitFor();
    await setQueue(item("ready", { sessionId: "s2" }));
    await page.getByRole("button", { name: "Open the new lesson" }).waitFor();
    await page.getByRole("button", { name: "Open the new lesson" }).click();
    expect(await page.evaluate(() => (window as unknown as { __started: { id: string }[] }).__started.map((i) => i.id))).toEqual(["q1"]);
  });

  it("changes nothing when the lesson is kept, and says why when it is refused", async () => {
    await open();
    await tool().click();
    await page.getByRole("button", { name: "Keep this lesson" }).click();
    expect(asked()).toEqual([]);
    refuse = true;
    await tool().click();
    await page.getByLabel(/What should it focus on/).fill("Tool calls");
    await page.getByRole("button", { name: "Build it again" }).click();
    await page.getByRole("dialog").getByText("The queue is busy.").waitFor();
    expect(await page.getByLabel(/What should it focus on/).inputValue()).toBe("Tool calls");
  });

  it("offers to try again when it couldn't be built", async () => {
    await open();
    await setQueue(item("failed", { message: "The model stopped." }));
    await page.getByText(/couldn't be built: The model stopped/).waitFor();
    // It can be asked for another way too.
    expect(await tool().count()).toBe(1);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText(/^New lesson:/).waitFor();
    expect(sent.map((s) => s.path)).toContain("/api/lesson-queue/q1/retry");
  });

  it("is offered before the lesson is started, which can still be started meanwhile", async () => {
    session = lesson("ready");
    await open();
    await page.getByRole("button", { name: "Make a different lesson…" }).click();
    await page.getByRole("dialog", { name: "Make a different lesson" }).getByRole("button", { name: "Build it again" }).click();
    await page.getByText(/^New lesson:/).waitFor();
    expect(await page.getByRole("button", { name: "Start", exact: true }).isEnabled()).toBe(true);
  });

  it("waits for the next one when the lesson is itself a new one, not started: the queue replaced it at once", async () => {
    session = lesson("ready", "s2");
    await open();
    await setQueue(item("ready", { sessionId: "s2" }));
    // It is the one on the page: not announced as another.
    expect(await page.getByText("Your new lesson is ready").count()).toBe(0);
    await page.getByRole("button", { name: "Make a different lesson…" }).click();
    await page.getByText("This one is thrown away as soon as you ask for it.").waitFor();
    await page.getByLabel(/What should it focus on/).fill("Tool calls");
    await page.getByRole("button", { name: "Build it again" }).click();
    await page.getByRole("button", { name: "Start", exact: true }).waitFor({ state: "detached" });
    await page.getByText("Building your lesson").first().waitFor();
    // It failed: tried again, it is the lesson asked for here, not the one the page was opened for.
    await setQueue(item("failed"));
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("Building your lesson").first().waitFor();
    const ask = { goal: "agents", conceptId: "loops", context: "Tool calls", front: true, rebuild: true };
    expect(asked()).toEqual([ask, ask]);
  });

  it("isn't closed by Escape while it is being asked for", async () => {
    await open();
    let answer = () => {};
    const waits = new Promise<void>((resolve) => (answer = resolve));
    await page.route((u) => u.pathname === "/api/lesson-queue", async (route) => {
      if (route.request().method() === "POST") await waits;
      await route.fallback();
    });
    refuse = true;
    await tool().click();
    await page.getByRole("button", { name: "Build it again" }).click();
    await page.keyboard.press("Escape");
    answer();
    await page.getByRole("dialog").getByText("The queue is busy.").waitFor();
  });

  it("fits a phone's width", async () => {
    await page.setViewportSize({ width: 390, height: 780 });
    await open();
    await tool().click();
    await page.getByRole("dialog").getByRole("radio", { name: "Short" }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.locator("dialog").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  });
});
