import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Assessments } from "../assessment/assessments.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { CancelledError, type Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { SessionPreparer } from "./prepare.ts";
import { LessonQueue, type CheckpointBuilder } from "./queue.ts";
import { whyNotStudyable } from "../api/session.ts";
import { planBuilder } from "../planner/run-build.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// A milestone's checkpoint made through the queue (CQ1), and the starting-point check (PQ2). The questions themselves are written by
// `Assessments.create` (assessments.test.ts); here the queue is given a builder that stands in for it.

const streamer: Streamer = { streamSimple: () => (async function* () {})() };

let home: string;
let store: Store;
let queue: LessonQueue;
let assessments: Assessments;
let server: Server;
let base: string;
let goal: ReturnType<Store["createGoal"]>;
let m1: string;
/** "hang": the questions aren't finished until the build is stopped. "fail": the model gives up. */
let mode: "done" | "hang" | "fail" = "done";
let built: (string | null)[] = [];

/** What `Assessments.create` leaves: a checkpoint that is open, with a record of how far the writing got. */
const buildCheckpoint: CheckpointBuilder = async (goalId, milestoneId, signal, onProgress) => {
  built.push(milestoneId);
  onProgress({ stage: "writing", concept: "Old Regime", done: 0, total: 2 });
  if (mode === "hang") {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    throw new CancelledError();
  }
  if (mode === "fail") throw new Error("Couldn't write enough questions for this assessment. Try again in a moment.");
  const id = randomUUID();
  store.db.run(
    "INSERT INTO assessments (id, goal_id, kind, milestone_id, status, concept_ids, created_at) VALUES (?, ?, ?, ?, 'open', '[]', ?)",
    id,
    goalId,
    milestoneId ? "checkpoint" : "diagnostic",
    milestoneId,
    new Date().toISOString(),
  );
  return assessments.get(id);
};

async function start(mode_: "relaxed" | "strict" = "relaxed") {
  goal = store.createGoal({ kind: "competence", statement: `French Revolution ${randomUUID().slice(0, 4)}`, weeklyHours: 3, targetLevel: "working", mode: mode_, language: "en" });
  const [a, b] = ["Old Regime", "1789"].map((t) => store.addConcept(goal.id, { title: t, pack: "history", masteryCriteria: `Explain ${t}` }));
  m1 = `m1-${goal.id}`;
  store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES (?, ?, 'Causes', 'Explain the causes', 0)", m1, goal.id);
  store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES (?, ?), (?, ?)", m1, a!, m1, b!);
}

beforeEach(async () => {
  mode = "done";
  built = [];
  home = await mkdtemp(join(tmpdir(), "om-queue-checkpoint-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  assessments = new Assessments({ store, streamer });
  const preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, { studyable: (g, c) => whyNotStudyable(store, g, c), buildPlan: planBuilder({ store, streamer, home }), buildCheckpoint, gapMs: 0 });
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, lessonQueue: queue, assessments });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
  await start();
});
afterEach(async () => {
  queue.stop();
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as { items: ReturnType<Store["lessonQueue"]>; held: boolean; message?: string } };
};
const ask = (extra: Record<string, unknown> = {}) => call("POST", "/api/lesson-queue/checkpoint", { goal: goal.slug, milestoneId: m1, ...extra });
/** The starting-point check: a check with no milestone. */
const askStart = (extra: Record<string, unknown> = {}) => call("POST", "/api/lesson-queue/checkpoint", { goal: goal.slug, ...extra });
const list = async () => (await call("GET", "/api/lesson-queue")).body.items;
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("a checkpoint in the queue (CQ1)", () => {
  it("is made through the queue, and waits there, ready, until it is taken", async () => {
    queue.hold(true);
    expect((await ask()).status).toBe(200);
    // Asked for twice, it is one item.
    await ask();
    expect((await list()).map((i) => [i.kind, i.state, i.milestoneTitle, i.conceptId])).toEqual([["checkpoint", "waiting", "Causes", null]]);
    queue.hold(false);
    await queue.settled();
    const [item] = await list();
    expect(item).toMatchObject({ kind: "checkpoint", state: "ready", stage: null, goalSlug: goal.slug, milestoneTitle: "Causes" });
    expect(built).toEqual([m1]);
    // It points at the checkpoint it made, which is open.
    expect(assessments.get(item!.assessmentId!)).toMatchObject({ kind: "checkpoint", milestoneId: m1, status: "open" });
    // Asked for once it is ready: that one is the answer.
    expect((await ask()).body.items).toHaveLength(1);
    expect(built).toHaveLength(1);
    // Once the checkpoint is finished or left, the item leaves the queue.
    assessments.abandon(item!.assessmentId!);
    expect(await list()).toEqual([]);
  });

  it("goes ahead of the lessons that are waiting, and isn't counted among the five", async () => {
    queue.hold(true);
    const concept = store.concepts(goal.id)[0]!.id;
    for (let i = 0; i < 5; i++) store.enqueueLesson(goal.id, concept, `focus ${i}`, false, false);
    expect((await ask()).status).toBe(200);
    expect((await list())[0]).toMatchObject({ kind: "checkpoint", state: "waiting" });
    expect(await list()).toHaveLength(6);
  });

  it("shows how far the writing is, and stops it when it is taken out of the queue; nothing is left open", async () => {
    mode = "hang";
    await ask();
    await until(async () => (await list())[0]?.state === "building" && (await list())[0]?.stage !== null);
    const [item] = await list();
    expect(JSON.parse(item!.stage!)).toEqual({ stage: "writing", concept: "Old Regime", done: 0, total: 2 });
    const inProgress = (await (await fetch(`${base}/api/in-progress`)).json()) as { items: unknown[] };
    expect(inProgress.items).toEqual([{ kind: "checkpoint", what: "Causes" }]);
    expect((await call("DELETE", `/api/lesson-queue/${item!.id}`)).body.items).toEqual([]);
    await queue.settled();
    expect(await list()).toEqual([]);
    expect(assessments.list(goal.id).filter((a) => a.status === "open")).toEqual([]);
  });

  it("says why it failed, and is made again on retry", async () => {
    mode = "fail";
    await ask();
    await queue.settled();
    const [failed] = await list();
    expect(failed).toMatchObject({ state: "failed", stage: null, message: "Couldn't write enough questions for this assessment. Try again in a moment." });
    mode = "done";
    await call("POST", `/api/lesson-queue/${failed!.id}/retry`, {});
    await queue.settled();
    expect((await list()).map((i) => i.state)).toEqual(["ready"]);
    expect(built).toHaveLength(2);
  });

  it("asked for again after it failed, is the same item, made again", async () => {
    mode = "fail";
    await ask();
    await queue.settled();
    mode = "done";
    await ask();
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
    expect((await list()).map((i) => [i.state, i.startedAt])).toEqual([["waiting", null]]);
    mode = "done";
    queue.hold(false);
    await queue.settled();
    expect((await list()).map((i) => i.state)).toEqual(["ready"]);
    expect(built).toHaveLength(2);
  });

  it("keeps when its build started and ended (QD1)", async () => {
    await ask();
    await queue.settled();
    const [item] = await list();
    expect(item!.startedAt).not.toBeNull();
    expect(item!.endedAt).not.toBeNull();
  });

  it("is made again when the app starts, if it was being made when the app stopped", async () => {
    queue.hold(true);
    await ask();
    store.db.run("UPDATE lesson_queue SET state = 'building', stage = '{}', started_at = ? WHERE kind = 'checkpoint'", new Date().toISOString());
    queue.hold(false);
    store.tidyLessonQueue(true);
    expect((await list()).map((i) => [i.state, i.stage, i.startedAt])).toEqual([["waiting", null, null]]);
  });

  it("is refused where a checkpoint can't be made: no pledge in strict mode, a milestone that isn't there, no model", async () => {
    // Strict: a pledge first, and the milestone's concepts proficient.
    await start("strict");
    const refused = await ask();
    expect(refused.status).toBe(409);
    expect(await list()).toEqual([]);
    const notYet = await ask({ pledge: true });
    expect(notYet.status).toBe(409);
    expect(notYet.body.message).toMatch(/proficient/);
    expect((await ask({ milestoneId: "nope" })).status).toBe(409);
    // Relaxed: asked at once.
    await start("relaxed");
    expect((await ask()).status).toBe(200);
    // No model connected.
    await saveConfig(ConfigSchema.parse({ models: {} }), home);
    await start("relaxed");
    const none = await ask();
    expect(none.status).toBe(409);
  });
});

describe("the starting-point check in the queue (PQ2)", () => {
  it("is made through the queue as a check with no milestone, and waits there, ready, until it is taken", async () => {
    queue.hold(true);
    expect((await askStart()).status).toBe(200);
    // Asked for twice, it is one item; a milestone's checkpoint is another.
    await askStart();
    await ask();
    // (Each goes ahead of what waits: the later one first.)
    expect((await list()).map((i) => [i.kind, i.context, i.milestoneTitle])).toEqual([
      ["checkpoint", m1, "Causes"],
      ["checkpoint", null, null],
    ]);
    queue.hold(false);
    await queue.settled();
    expect(built).toEqual([m1, null]);
    const start = (await list()).find((i) => i.context === null);
    expect(assessments.get(start!.assessmentId!)).toMatchObject({ kind: "diagnostic", milestoneId: null, status: "open" });
    // Once it is finished or left, its item leaves the queue.
    assessments.abandon(start!.assessmentId!);
    expect((await list()).map((i) => i.context)).toEqual([m1]);
  });

  it("is named by no milestone while it is made: the page says it is the starting-point check", async () => {
    mode = "hang";
    await askStart();
    await until(async () => (await list())[0]?.state === "building");
    const inProgress = (await (await fetch(`${base}/api/in-progress`)).json()) as { items: unknown[] };
    expect(inProgress.items).toEqual([{ kind: "checkpoint", what: "" }]);
    const [item] = await list();
    await call("DELETE", `/api/lesson-queue/${item!.id}`);
    await queue.settled();
    expect(assessments.list(goal.id).filter((a) => a.status === "open")).toEqual([]);
  });

  it("is refused when it is asked for, not after the wait: no pledge in strict mode, nothing left to place out of", async () => {
    await start("strict");
    expect((await askStart()).status).toBe(409);
    expect(await list()).toEqual([]);
    expect((await askStart({ pledge: true })).status).toBe(200);
    // Every concept already proficient: nothing to ask.
    await start("relaxed");
    for (const c of store.concepts(goal.id)) for (let i = 0; i < 6; i++) store.recordEvidence(c.id, { kind: "problem", score: 1, grader: "deterministic" });
    const nothing = await askStart();
    expect(nothing.status).toBe(409);
    expect(nothing.body.message).toMatch(/nothing left to place out of/);
  });

  it("leaves the queue when the roadmap it was for is gone, or its milestone is (review of PQ2)", async () => {
    queue.hold(true);
    await askStart();
    await ask();
    // The roadmap reopened: concepts and milestones go.
    store.db.run("DELETE FROM milestones WHERE goal_id = ?", goal.id);
    store.db.run("DELETE FROM concepts WHERE goal_id = ?", goal.id);
    expect(await list()).toEqual([]);
  });
});
