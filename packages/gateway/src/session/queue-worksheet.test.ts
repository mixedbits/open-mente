import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import { CancelledError, type Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { SessionPreparer } from "./prepare.ts";
import { LessonQueue, type WorksheetBuilder } from "./queue.ts";
import { whyNotStudyable } from "../api/session.ts";
import { planBuilder } from "../planner/run-build.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// A worksheet made through the queue (WQ1). Its problems are written by `writeWorksheet` (worksheets.test.ts covers the
// writing); here the queue is given a builder that stands in for it.

const streamer: Streamer = { streamSimple: () => (async function* () {})() };

let home: string;
let store: Store;
let queue: LessonQueue;
let server: Server;
let base: string;
let goal: ReturnType<Store["createGoal"]>;
let concepts: string[];
/** "hang": the problems aren't finished until the build is stopped. "fail": nothing could be made. */
let mode: "done" | "hang" | "fail" = "done";
let asked: { conceptIds: string[]; count: number; title: string | null }[] = [];

/** What `writeWorksheet` leaves: a worksheet kept with one problem a concept. */
const buildWorksheet: WorksheetBuilder = async (goalId, request, signal, onProgress) => {
  const body = JSON.parse(request) as { conceptIds: string[]; count: number; title: string | null };
  asked.push(body);
  onProgress({ stage: "concept", concept: "Old Regime", done: 0, total: body.conceptIds.length });
  if (mode === "hang") {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    throw new CancelledError();
  }
  if (mode === "fail") throw new Error("No problems could be made for this worksheet just now. Try again.");
  const items = body.conceptIds.map((c) => store.addItem(c, "history", "short", { type: "short", prompt: "Why?", solution: "Because.", rubric: ["a", "b"], hints: [], difficulty: 2 }, 2, null));
  return store.createWorksheet(goalId, body.title ?? "Worksheet", items, body.count);
};

beforeEach(async () => {
  mode = "done";
  asked = [];
  home = await mkdtemp(join(tmpdir(), "om-queue-worksheet-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  goal = store.createGoal({ kind: "competence", statement: "The French Revolution", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  concepts = ["Old Regime", "1789"].map((t) => store.addConcept(goal.id, { title: t, pack: "history", masteryCriteria: `Explain ${t}` }));
  const preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, { studyable: (g, c) => whyNotStudyable(store, g, c), buildPlan: planBuilder({ store, streamer, home }), buildWorksheet, gapMs: 0 });
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, lessonQueue: queue });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  queue.stop();
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as { items: ReturnType<Store["lessonQueue"]>; message?: string } };
};
const ask = (extra: Record<string, unknown> = {}) => call("POST", "/api/lesson-queue/worksheet", { goal: goal.slug, conceptIds: concepts, count: 5, title: "Friday review", ...extra });
const list = async () => (await call("GET", "/api/lesson-queue")).body.items;
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("a worksheet in the queue (WQ1)", () => {
  it("is made through the queue, with what was asked for, and waits there, ready, until the worksheet is gone", async () => {
    queue.hold(true);
    expect((await ask()).status).toBe(200);
    expect((await list()).map((i) => [i.kind, i.state, i.conceptId])).toEqual([["worksheet", "waiting", null]]);
    queue.hold(false);
    await queue.settled();
    const [item] = await list();
    expect(item).toMatchObject({ kind: "worksheet", state: "ready", stage: null });
    expect(asked).toEqual([{ conceptIds: concepts, count: 5, title: "Friday review" }]);
    // It points at the worksheet it made, kept on the goal.
    expect(store.worksheet(item!.worksheetId!).title).toBe("Friday review");
    // Deleted, the item leaves the queue.
    store.deleteWorksheet(item!.worksheetId!);
    expect(await list()).toEqual([]);
  });

  it("each request is a worksheet of its own; they go ahead of the lessons waiting and aren't counted among the five", async () => {
    queue.hold(true);
    for (let i = 0; i < 5; i++) store.enqueueLesson(goal.id, concepts[0]!, `focus ${i}`, false, false);
    await ask();
    await ask({ title: "Monday review" });
    const items = await list();
    expect(items.slice(0, 2).map((i) => i.kind)).toEqual(["worksheet", "worksheet"]);
    expect(items).toHaveLength(7);
  });

  it("shows how far the writing is, and stops it when it is taken out of the queue; nothing is kept", async () => {
    mode = "hang";
    await ask();
    await until(async () => (await list())[0]?.stage !== null && (await list())[0]?.state === "building");
    const [item] = await list();
    expect(JSON.parse(item!.stage!)).toEqual({ stage: "concept", concept: "Old Regime", done: 0, total: 2 });
    const inProgress = (await (await fetch(`${base}/api/in-progress`)).json()) as { items: unknown[] };
    expect(inProgress.items).toEqual([{ kind: "worksheet", what: "The French Revolution" }]);
    await call("DELETE", `/api/lesson-queue/${item!.id}`);
    await queue.settled();
    expect(await list()).toEqual([]);
    expect(store.worksheets(goal.id)).toEqual([]);
  });

  it("says why it failed, and is made again on retry", async () => {
    mode = "fail";
    await ask();
    await queue.settled();
    const [failed] = await list();
    expect(failed).toMatchObject({ state: "failed", message: "No problems could be made for this worksheet just now. Try again." });
    mode = "done";
    await call("POST", `/api/lesson-queue/${failed!.id}/retry`, {});
    await queue.settled();
    expect((await list()).map((i) => i.state)).toEqual(["ready"]);
  });

  it("goes back to waiting when the models are changed, and is made with the new ones", async () => {
    mode = "hang";
    await ask();
    await until(async () => (await list())[0]?.state === "building");
    queue.hold(true);
    queue.modelsChanged();
    await queue.settled();
    expect((await list()).map((i) => i.state)).toEqual(["waiting"]);
    mode = "done";
    queue.hold(false);
    await queue.settled();
    expect((await list()).map((i) => i.state)).toEqual(["ready"]);
  });

  it("is refused when it is asked for, not after the wait: a concept not in the goal, too few problems, no model", async () => {
    expect((await ask({ conceptIds: ["nope"] })).status).toBe(404);
    expect((await ask({ count: 1 })).status).toBe(400);
    await saveConfig(ConfigSchema.parse({ models: {} }), home);
    expect((await ask()).status).toBe(409);
    expect(await list()).toEqual([]);
  });

  it("leaves the queue when the roadmap it was for is gone", async () => {
    queue.hold(true);
    await ask();
    store.db.run("DELETE FROM concepts WHERE goal_id = ?", goal.id);
    expect(await list()).toEqual([]);
  });

  it("leaves the queue when one of its concepts is gone (review of WQ1)", async () => {
    queue.hold(true);
    await ask();
    store.db.run("DELETE FROM concepts WHERE id = ?", concepts[1]!);
    expect(await list()).toEqual([]);
  });
});
