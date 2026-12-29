import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context, Model, SimpleStreamOptions } from "@openclaw/ai";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import { CancelledError, type StreamEvent, type Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { SessionPreparer } from "./prepare.ts";
import { whyNotStudyable } from "../api/session.ts";
import { LessonQueue } from "./queue.ts";
import { SessionScheduler } from "./scheduler.ts";
import { planBuildsFor } from "../planner/builds.ts";
import { DraftSchema } from "../planner/draft.ts";
import type { PlanBuilder } from "../planner/run-build.ts";
import { timeFit } from "../planner/timefit.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

const LESSON = {
  title: "Lesson",
  intro: "An introduction.",
  sections: [{ heading: "Idea", body: "The idea, explained." }],
  keyIdeas: ["The key idea"],
  cards: [{ front: "What is the key idea?", back: "The key idea" }],
  checkQuestions: [{ question: "Why does it work this way?", rubric: ["Because of the idea"] }],
};

let written: string[] = [];
/** "hang": the model doesn't answer until the request is aborted. "fail": it answers with nothing usable. */
let mode: "answer" | "hang" | "fail" | "held" = "answer";
/** With "held": the model answers once this is called. `holding`: a call is waiting for it. */
let release: () => void = () => {};
let holding = false;
const streamer: Streamer = {
  streamSimple: (_m: Model, ctx: Context, opts?: SimpleStreamOptions) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      if (mode === "hang") {
        await new Promise<void>((resolve) => {
          if (opts?.signal?.aborted) resolve();
          opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new Error("aborted");
      }
      if (mode === "fail") throw new Error("The model is out of service.");
      if (mode === "held") {
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
        holding = false;
      }
      const asked = JSON.stringify(ctx.messages);
      const title = ["Photosynthesis", "Respiration", "Osmosis"].find((t) => asked.includes(t)) ?? "?";
      written.push(title);
      yield { type: "text_delta", delta: JSON.stringify({ ...LESSON, title }) };
      yield { type: "done", reason: "stop" };
    })(),
};

let home: string;
let store: Store;
let preparer: SessionPreparer;
let queue: LessonQueue;
let server: Server;
let base: string;
let slug: string;
let goalId: string;
const concept: Record<string, string> = {};

const DRAFT = DraftSchema.parse({
  summary: "Atoms first, then bonds, then reactions.",
  capstone: { description: "Explain why salt dissolves.", rubric: ["Names the bonds", "Explains the energy"] },
  concepts: [
    { key: "atoms", title: "Atoms", masteryCriteria: "Describe an atom", estHours: 2, pack: "general" },
    { key: "bonds", title: "Bonds", masteryCriteria: "Tell ionic from covalent", estHours: 2, pack: "general", prereqs: ["atoms"] },
    { key: "reactions", title: "Reactions", masteryCriteria: "Balance an equation", estHours: 2, pack: "general", prereqs: ["bonds"] },
  ],
  milestones: [{ title: "Foundations", conceptKeys: ["atoms", "bonds", "reactions"], checkpoint: "Explain a simple reaction" }],
});
/** "hang": the roadmap isn't finished until the build is stopped. "fail": the planner gives up. */
let planMode: "done" | "hang" | "fail" = "done";
/** Each roadmap the queue's build was asked for: the goal, and what was asked to change. */
let planned: [string, string | null][] = [];
/** The roadmap build the queue is given, in place of the planner. */
const buildPlan: PlanBuilder = async (goal, feedback, signal, onProgress) => {
  planned.push([goal.slug, feedback]);
  onProgress({ stage: "thinking" });
  if (planMode === "hang") {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    return { type: "cancelled" };
  }
  if (planMode === "fail") return { type: "error", message: "The draft didn't hold together.", problems: ["No milestones", "No capstone", "No summary"] };
  const fit = timeFit({ studyHours: 2, weeklyHours: 1, deadline: null, profileWeeklyHours: 1 });
  const plan = store.saveDraftPlan(goal.id, { draft: DRAFT, timeFit: fit, model: "ollama/a", attempts: 1, feedback });
  return { type: "done", plan };
};
// No rest between lessons here; one test sets it.
const queueOpts = () => ({ studyable: (g: string, c: string) => whyNotStudyable(store, g, c), buildPlan, gapMs: 0 });

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-queue-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 30 }] });
  const goal = store.createGoal({ kind: "competence", statement: "Biology basics", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
  goalId = goal.id;
  slug = goal.slug;
  // A non-practice pack keeps these tests to the lesson (no SymPy needed).
  for (const title of ["Photosynthesis", "Respiration", "Osmosis", "Diffusion", "Mitosis", "Meiosis"]) concept[title] = store.addConcept(goal.id, { title, pack: "general", masteryCriteria: `Explain ${title}` });
  preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, queueOpts());
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, lessonQueue: queue });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
/** The queues a test made besides the one above. They share its store, so each is stopped when its test ends. */
let others: LessonQueue[] = [];
const anotherQueue = (opts: { now?: () => number; gapMs?: number } = {}) => {
  const other = new LessonQueue(store, preparer, { ...queueOpts(), ...opts });
  others.push(other);
  return other;
};
afterEach(() => {
  // Left running, one would build what a later test queues (after its rest, say).
  for (const other of others) other.stop();
  others = [];
});
afterAll(async () => {
  queue.stop();
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});
beforeEach(async () => {
  mode = "answer";
  planMode = "done";
  planned = [];
  queue.hold(false);
  await queue.settled();
  for (const q of store.lessonQueue()) store.dequeueLesson(q.id);
  // Each test starts with no lesson under way or ready for the goal.
  store.db.run("UPDATE sessions SET status = 'discarded' WHERE goal_id = ? AND status IN ('ready','active','preparing','failed')", goalId);
  written = [];
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as { items: { id: string; conceptTitle: string; state: string; stage: string | null; message: string | null; sessionId: string | null }[]; held: boolean } };
};
const add = (title: string) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title] });
const list = async () => (await call("GET", "/api/lesson-queue")).body;
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10));
};

/** A second queue on a clock the test sets (QD1): `at(seconds)` sets the time, `iso(seconds)` is that time as kept. */
const timedQueue = () => {
  const START = Date.UTC(2026, 11, 13, 9, 0, 0);
  let clock = START;
  const timed = anotherQueue({ now: () => clock });
  const at = (seconds: number) => void (clock = START + seconds * 1000);
  const iso = (seconds: number) => new Date(START + seconds * 1000).toISOString();
  return { timed, at, iso };
};
/** When the item's build started and ended, as the store has them. */
const times = (id: string) => {
  const row = store.queueItem(id);
  return [row.state, row.startedAt, row.endedAt];
};

describe("the lesson queue", () => {
  it("builds the lessons asked for one after another, each kept apart until it is started", async () => {
    await add("Photosynthesis");
    await add("Respiration");
    // The same lesson asked for twice is one lesson.
    await add("Photosynthesis");
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => [i.conceptTitle, i.state, i.message])).toEqual([
      ["Photosynthesis", "ready", null],
      ["Respiration", "ready", null],
    ]);
    expect(written).toEqual(["Photosynthesis", "Respiration"]);
    // Neither is the goal's current lesson, and neither was thrown away by the other.
    const shown = (await (await fetch(`${base}/api/goals/${slug}/session`)).json()) as { session: unknown };
    expect(shown.session).toBeNull();
    for (const i of items) expect(store.session(i.sessionId!).status).toBe("ready");
  });

  it("hands a queued lesson over when it is studied, without writing it again; the others stay", async () => {
    await add("Photosynthesis");
    await add("Respiration");
    await queue.settled();
    const before = written.length;
    const sse = await (await fetch(`${base}/api/goals/${slug}/session/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conceptId: concept.Respiration }) })).text();
    const done = JSON.parse(/event: done\ndata: (.*)\n/.exec(sse)![1]!) as { session: { id: string; lesson: { title: string } } };
    expect(done.session.lesson.title).toBe("Respiration");
    expect(written.length).toBe(before);
    expect((await list()).items.map((i) => i.conceptTitle)).toEqual(["Photosynthesis"]);
    expect(store.currentSession(goalId)?.id).toBe(done.session.id);
  });

  it("is held while models are changed: nothing new starts; changing them cancels the lesson being built, which is built again afterwards", async () => {
    mode = "hang";
    await add("Osmosis");
    await until(async () => (await list()).items[0]?.state === "building");
    const held = (await call("POST", "/api/lesson-queue/hold", { held: true })).body;
    expect(held.held).toBe(true);
    // Just opening the model settings throws nothing away.
    await new Promise((r) => setTimeout(r, 50));
    expect((await list()).items.map((i) => i.state)).toEqual(["building"]);
    await add("Photosynthesis");
    // The models change: the lesson being built is canceled, and waits; when the change is done, it is built with them.
    // (The model answers from now on: only the lesson stopped and built again can finish.)
    mode = "answer";
    queue.modelsChanged();
    await until(async () => (await list()).items[0]?.state === "waiting");
    expect((await list()).items.map((i) => i.state)).toEqual(["waiting", "waiting"]);
    await call("POST", "/api/lesson-queue/hold", { held: false });
    await until(async () => (await list()).items.every((i) => i.state === "ready"));
    expect(written).toEqual(["Osmosis", "Photosynthesis"]);
    // Nothing starts while it is held.
    await call("POST", "/api/lesson-queue/hold", { held: true });
    await add("Respiration");
    await new Promise((r) => setTimeout(r, 50));
    expect((await list()).items.find((i) => i.conceptTitle === "Respiration")!.state).toBe("waiting");
    // Let go without changing them: it goes on.
    await call("POST", "/api/lesson-queue/hold", { held: false });
    await queue.settled();
    expect((await list()).items.map((i) => i.state)).toEqual(["ready", "ready", "ready"]);
  });

  it("fails a lesson whose concept can't be studied any more; throws away one whose concept is gone; hands the next one to Start", async () => {
    await call("POST", "/api/lesson-queue/hold", { held: true });
    await add("Osmosis");
    store.db.run("UPDATE concepts SET big = 1 WHERE id = ?", concept.Osmosis!);
    await call("POST", "/api/lesson-queue/hold", { held: false });
    await queue.settled();
    const [failed] = (await list()).items;
    expect(failed).toMatchObject({ state: "failed" });
    expect(failed!.message).toMatch(/big topic/);
    store.db.run("UPDATE concepts SET big = 0 WHERE id = ?", concept.Osmosis!);
    await call("DELETE", `/api/lesson-queue/${failed!.id}`);
    // The roadmap's next concept, queued and built: "Start session" (no concept chosen) opens it as built.
    const next = store.concepts(goalId).find((c) => c.status !== "mastered")!.title;
    await add(next);
    await queue.settled();
    const built = (await list()).items[0]!.sessionId!;
    const before = written.length;
    const started = await preparer.ensure(goalId);
    expect(started.id).toBe(built);
    expect(written.length).toBe(before);
    // A queued lesson whose place in the queue went with its concept is thrown away.
    await add("Osmosis");
    await queue.settled();
    const orphan = (await list()).items.find((i) => i.conceptTitle === "Osmosis")!.sessionId!;
    store.db.run("DELETE FROM lesson_queue WHERE session_id = ?", orphan);
    await list();
    expect(store.session(orphan).status).toBe("discarded");
  });

  it("takes a lesson out, stopping it if it is being built; says why one failed, and builds it again on retry", async () => {
    mode = "hang";
    await add("Osmosis");
    await until(async () => (await list()).items[0]?.state === "building");
    const id = (await list()).items[0]!.id;
    expect((await call("DELETE", `/api/lesson-queue/${id}`)).body.items).toEqual([]);
    await queue.settled();
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE shelved = 1 AND status = 'ready'")!.n).toBe(store.lessonQueue().length);

    mode = "fail";
    await add("Respiration");
    await queue.settled();
    const failed = (await list()).items[0]!;
    expect(failed.state).toBe("failed");
    expect(failed.message).toBeTruthy();
    mode = "answer";
    await call("POST", `/api/lesson-queue/${failed.id}/retry`, {});
    await queue.settled();
    expect((await list()).items.map((i) => i.state)).toEqual(["ready"]);
  });

  it("goes on for a learner who isn't the one shown, and picks up after the app is closed", async () => {
    await add("Osmosis");
    await queue.settled();
    // Another learner is shown: the first learner's lesson is still built.
    store.addLearner({ name: "Ben", language: "en", timezone: "UTC", slots: [] });
    expect(store.currentLearner()?.name).toBe("Ben");
    await add("Respiration");
    await queue.settled();
    expect((await list()).items.map((i) => i.state)).toEqual(["ready", "ready"]);
    // A lesson left "building" when the app stopped is built again when it starts.
    await add("Photosynthesis");
    await queue.settled();
    const last = store.lessonQueue().find((q) => q.conceptTitle === "Photosynthesis")!;
    store.updateQueueItem(last.id, { state: "building", sessionId: null });
    const again = anotherQueue();
    again.start();
    await again.settled();
    expect(store.queueItem(last.id).state).toBe("ready");
  });

  it("keeps a queued lesson as built until it is started; refuses one already ready; lets go of one studied another way", async () => {
    await add("Osmosis");
    await queue.settled();
    const built = (await list()).items[0]!.sessionId!;
    // What the learner did meanwhile (a flashcard, an answer) doesn't make it out of date.
    store.db.run("UPDATE sessions SET inputs_hash = 'changed since' WHERE id = ?", built);
    expect(preparer.isFresh(store.session(built))).toBe(true);
    // A lesson on a concept that is ready already isn't queued again.
    await fetch(`${base}/api/goals/${slug}/session/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conceptId: concept.Osmosis }) });
    const again = await add("Osmosis");
    expect(again.status).toBe(409);
    // Queued, then studied another way before it was started: the queued one is let go.
    await add("Respiration");
    await queue.settled();
    const queued = (await list()).items.find((i) => i.conceptTitle === "Respiration")!;
    store.db.run("UPDATE sessions SET prepared_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", queued.sessionId);
    const other = store.createSession(goalId, "h", { focus: { conceptId: concept.Respiration } });
    store.updateSession(other, { status: "active", startedAt: true });
    expect((await list()).items.map((i) => i.conceptTitle)).not.toContain("Respiration");
    expect(store.session(queued.sessionId!).status).toBe("discarded");
    store.updateSession(other, { status: "done" });
  });

  it("starts the lesson asked for, focus and all; a handed-over lesson is judged like any other from then on", async () => {
    await call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept.Osmosis, context: "only water potential" });
    await add("Osmosis");
    await queue.settled();
    const rows = (await list()).items;
    expect(rows).toHaveLength(2);
    const plain = rows.find((r) => !("context" in r) || !(r as { context?: string | null }).context)!;
    const started = await preparer.ensure(goalId, undefined, false, concept.Osmosis!, null);
    expect(started.id).toBe(plain.sessionId);
    // The lesson with the focus is still in the queue.
    expect((await list()).items).toHaveLength(1);
    // Off the shelf, it is the current lesson as of now; later changes can make it out of date like any other.
    expect((started.blueprint as { queued?: boolean }).queued).toBeUndefined();
    expect(preparer.isFresh(store.session(started.id))).toBe(true);
    store.db.run("UPDATE sessions SET inputs_hash = 'changed since' WHERE id = ?", started.id);
    expect(preparer.isFresh(store.session(started.id))).toBe(false);
  });

  it("sets a lesson aside when another is opened, and goes back to it as it was (PK1)", async () => {
    // A lesson under way on one concept; two more built by the queue.
    const first = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(first.id, { status: "active", startedAt: true, progress: { step: "check" } });
    await add("Respiration");
    await add("Osmosis");
    await queue.settled();
    // Opening one sets the lesson under way aside; opening the other sets that one aside, ready as it was built.
    const second = await preparer.ensure(goalId, undefined, false, concept.Respiration!, null);
    const third = await preparer.ensure(goalId, undefined, false, concept.Osmosis!, null);
    expect(store.currentSession(goalId)?.id).toBe(third.id);
    await list(); // tidies the queue: what was set aside stays
    const shelf = (id: string) => store.db.get<{ status: string; shelved: number }>("SELECT status, shelved FROM sessions WHERE id = ?", id);
    expect(shelf(first.id)).toEqual({ status: "active", shelved: 1 });
    expect(shelf(second.id)).toEqual({ status: "ready", shelved: 1 });
    const state = (await (await fetch(`${base}/api/goals/${slug}/session`)).json()) as { parked: { conceptId: string; status: string }[] };
    expect(state.parked).toEqual([
      { conceptId: concept.Photosynthesis, status: "active" },
      { conceptId: concept.Respiration, status: "ready" },
    ]);
    // Going back to each is that lesson, where the learner left it: nothing is written again.
    const back = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    expect(back.id).toBe(first.id);
    expect(back.progress).toEqual({ step: "check" });
    expect((await preparer.ensure(goalId, undefined, false, concept.Respiration!, null)).id).toBe(second.id);
    expect(written).toEqual(["Photosynthesis", "Respiration", "Osmosis"]);
  });

  it("takes a lesson set aside as the next lesson when it is next; finds one with a focus; isn't queued again (PK1)", async () => {
    // Under way on the roadmap's next concept, then set aside for another, which is then finished.
    const first = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(first.id, { status: "active", startedAt: true });
    const other = await preparer.ensure(goalId, undefined, false, concept.Respiration!, null);
    store.updateSession(other.id, { status: "done", endedAt: true });
    expect(preparer.shelvedNext(goalId)?.id).toBe(first.id); // the scheduler prepares nothing
    expect((await preparer.ensure(goalId)).id).toBe(first.id);
    // A lesson with a focus, set aside before it was started: its row (no focus asked) opens it.
    const focused = await preparer.ensure(goalId, undefined, false, concept.Osmosis!, "only water potential");
    await preparer.ensure(goalId, undefined, false, concept.Respiration!, null);
    // The queue doesn't build it again.
    const queued = await add("Osmosis");
    expect(queued.status).toBe(409);
    expect(JSON.stringify(queued.body)).toContain("is ready already: Start it.");
    expect((await preparer.ensure(goalId, undefined, false, concept.Osmosis!, null)).id).toBe(focused.id);
    expect(written).toEqual(["Photosynthesis", "Respiration", "Osmosis", "Respiration"]);
  });

  it("removes a lesson set aside, and only that one (PK1)", async () => {
    const first = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(first.id, { status: "active", startedAt: true });
    const current = await preparer.ensure(goalId, undefined, false, concept.Respiration!, null);
    const removed = await call("POST", `/api/goals/${slug}/session/parked/remove`, { conceptId: concept.Photosynthesis });
    expect((removed.body as unknown as { removed: number }).removed).toBe(1);
    expect(store.session(first.id).status).toBe("discarded");
    expect(store.currentSession(goalId)?.id).toBe(current.id); // the lesson shown is left alone
    expect(preparer.parked(goalId)).toEqual([]);
    // Two set aside on one concept (one under way, one with a focus, not started): the one under way goes, alone.
    const underWay = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(underWay.id, { status: "active", startedAt: true });
    const focused = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, "only the light reactions");
    await preparer.ensure(goalId, undefined, false, concept.Osmosis!, null);
    await call("POST", `/api/goals/${slug}/session/parked/remove`, { conceptId: concept.Photosynthesis });
    expect(store.session(underWay.id).status).toBe("discarded");
    expect(preparer.parked(goalId).map((p) => p.id)).toEqual([current.id, focused.id]); // Respiration, set aside on the way
  });

  it("moves a lesson, and refuses one that can't be studied", async () => {
    mode = "hang";
    queue.hold(true);
    await add("Photosynthesis");
    await add("Respiration");
    const second = (await list()).items[1]!.id;
    expect((await call("POST", `/api/lesson-queue/${second}/move`, { by: -1 })).body.items.map((i) => i.conceptTitle)).toEqual(["Respiration", "Photosynthesis"]);
    expect((await call("POST", "/api/lesson-queue", { goal: slug, conceptId: "nope" })).status).toBe(404);
    expect((await call("POST", "/api/lesson-queue/nope/retry", {})).status).toBe(404);
  });

  it("holds five lessons at most", async () => {
    queue.hold(true);
    for (const title of ["Photosynthesis", "Respiration", "Osmosis", "Diffusion", "Mitosis"]) expect((await add(title)).status).toBe(200);
    const sixth = await add("Meiosis");
    expect(sixth.status).toBe(409);
    expect(JSON.stringify(sixth.body)).toContain("The queue holds 5 lessons at most");
    // The same lesson asked for again is still the one in the queue, not a sixth.
    expect((await add("Osmosis")).status).toBe(200);
    expect((await list()).items).toHaveLength(5);
  });

  it("stopped, starts nothing more: not after its rest, nor when asked; what it was building is canceled and left to the next start", async () => {
    queue.hold(true);
    mode = "hang";
    const first = store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    const second = store.enqueueLesson(goalId, concept["Respiration"]!, null);
    const stopping = anotherQueue({ gapMs: 20 });
    stopping.start();
    await until(() => store.queueItem(first.id).state === "building");
    stopping.stop();
    await stopping.settled();
    mode = "answer";
    stopping.retry(second.id);
    await new Promise((r) => setTimeout(r, 60));
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["building", "waiting"]);
    expect(written).toEqual([]);
    // The next start picks both up.
    const next = anotherQueue();
    next.start();
    await next.settled();
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["ready", "ready"]);
  });

  it("rests between one lesson and the next", async () => {
    queue.hold(true);
    store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    store.enqueueLesson(goalId, concept["Respiration"]!, null);
    const resting = anotherQueue({ gapMs: 300 });
    resting.start();
    await resting.settled();
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["ready", "waiting"]);
    await until(() => store.lessonQueue()[1]!.state !== "waiting");
    await resting.settled();
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["ready", "ready"]);
  });

  it("keeps when a lesson's build started and ended: the wait for its turn isn't counted (QD1)", async () => {
    queue.hold(true);
    const { timed, at, iso } = timedQueue();
    mode = "held";
    const item = store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    expect(times(item.id)).toEqual(["waiting", null, null]);
    at(30);
    timed.start();
    await until(() => store.queueItem(item.id).state === "building");
    expect(times(item.id)).toEqual(["building", iso(30), null]);
    await until(() => holding);
    at(72);
    release();
    await timed.settled();
    expect(times(item.id)).toEqual(["ready", iso(30), iso(72)]);
  });

  it("times each attempt from its own start: a failure is timed; tried again, or canceled by a change of models, it starts anew (QD1)", async () => {
    queue.hold(true);
    const { timed, at, iso } = timedQueue();
    mode = "fail";
    const item = store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    at(10);
    timed.start();
    await timed.settled();
    const [state, startedAt, endedAt] = times(item.id);
    expect([state, startedAt]).toEqual(["failed", iso(10)]);
    expect(endedAt).toBe(iso(10));
    // Tried again: it waits with no times, and is timed from when it is built again.
    mode = "hang";
    at(100);
    expect(timed.retry(item.id)).toMatchObject({ state: "waiting", startedAt: null, endedAt: null });
    await until(() => store.queueItem(item.id).state === "building");
    expect(times(item.id)).toEqual(["building", iso(100), null]);
    // The models change: back to waiting, with no times.
    timed.hold(true);
    timed.modelsChanged();
    await until(() => store.queueItem(item.id).state === "waiting");
    expect(times(item.id)).toEqual(["waiting", null, null]);
    mode = "answer";
    at(200);
    timed.hold(false);
    await timed.settled();
    expect(times(item.id)).toEqual(["ready", iso(200), iso(200)]);
  });

  it("forgets the start of a build the app stopped in the middle of (QD1)", async () => {
    queue.hold(true);
    const item = store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    store.updateQueueItem(item.id, { state: "building", startedAt: "2026-12-13T09:00:00.000Z" });
    store.tidyLessonQueue(true);
    expect(times(item.id)).toEqual(["waiting", null, null]);
  });

  it("doesn't count the wait for a lesson being prepared outside the queue as build time (QD1)", async () => {
    queue.hold(true);
    const { timed, at, iso } = timedQueue();
    mode = "held";
    const outside = preparer.ensure(goalId, undefined, false, concept["Respiration"]!);
    await until(() => holding);
    const item = store.enqueueLesson(goalId, concept["Photosynthesis"]!, null);
    at(5);
    timed.start();
    await new Promise((r) => setTimeout(r, 30));
    expect(times(item.id)).toEqual(["waiting", null, null]);
    at(60);
    mode = "answer";
    release();
    await outside;
    await timed.settled();
    expect(times(item.id)).toEqual(["ready", iso(60), iso(60)]);
  });
});

describe("a lesson asked for to study now (QS1)", () => {
  const study = (title: string, context?: string) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title], front: true, ...(context ? { context } : {}) });
  const titles = async () => (await list()).items.map((i) => i.conceptTitle);
  const session = async () => (await (await fetch(`${base}/api/goals/${slug}/session`)).json()) as { next: { id: string; title: string } | null };

  it("goes ahead of the lessons that are waiting; what is being built finishes first", async () => {
    mode = "hang";
    await add("Photosynthesis");
    await until(async () => (await list()).items[0]?.state === "building");
    await add("Respiration");
    await add("Osmosis");
    expect((await study("Diffusion")).status).toBe(200);
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([
      ["Photosynthesis", "building"],
      ["Diffusion", "waiting"],
      ["Respiration", "waiting"],
      ["Osmosis", "waiting"],
    ]);
    queue.hold(true);
    for (const item of (await list()).items) await call("DELETE", `/api/lesson-queue/${item.id}`);
  });

  it("goes ahead of practice and a roadmap that are waiting too, and is built first", async () => {
    queue.hold(true);
    const lesson = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!);
    store.updateSession(lesson.id, { status: "active", startedAt: true, assets: { ...(lesson.assets as object), practicePending: true } as never });
    const other = store.createGoal({ kind: "competence", statement: "Chemistry by study", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
    await add("Respiration");
    await call("POST", "/api/lesson-queue/practice", { sessionId: lesson.id });
    await call("POST", "/api/lesson-queue/plan", { goal: other.slug });
    await study("Osmosis");
    expect((await list()).items.map((i) => [(i as unknown as { kind: string }).kind, i.state])).toEqual([
      ["lesson", "waiting"],
      ["plan", "waiting"],
      ["practice", "waiting"],
      ["lesson", "waiting"],
    ]);
    expect((await titles())[0]).toBe("Osmosis");
    written = [];
    queue.hold(false);
    await queue.settled();
    expect(written[0]).toBe("Osmosis");
    store.deleteGoal(other.id);
  });

  it("asked for again, is the same item, moved to the front if it was waiting; one that failed is tried again, first", async () => {
    queue.hold(true);
    await add("Photosynthesis");
    await add("Respiration");
    // Already in the queue, behind another: it is one item, and it goes ahead of what is waiting.
    expect((await study("Respiration")).status).toBe(200);
    expect(await titles()).toEqual(["Respiration", "Photosynthesis"]);
    // Asked for with Build lesson, it stays where it is.
    await add("Photosynthesis");
    expect(await titles()).toEqual(["Respiration", "Photosynthesis"]);
    await study("Osmosis");
    await study("Osmosis");
    expect(await titles()).toEqual(["Osmosis", "Respiration", "Photosynthesis"]);

    mode = "fail";
    queue.hold(false);
    await queue.settled();
    expect((await list()).items.map((i) => i.state)).toEqual(["failed", "failed", "failed"]);
    mode = "answer";
    // A failed one asked for again goes ahead of what waits: here, a lesson tried again before it.
    queue.hold(true);
    await call("POST", `/api/lesson-queue/${(await list()).items[0]!.id}/retry`, {});
    const again = await study("Photosynthesis");
    expect(again.status).toBe(200);
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([
      ["Photosynthesis", "waiting"],
      ["Osmosis", "waiting"],
      ["Respiration", "failed"],
    ]);
    written = [];
    queue.hold(false);
    await queue.settled();
    expect(written).toEqual(["Photosynthesis", "Osmosis"]);
  });

  it("is built or ready already: asked for again, it stays as it is", async () => {
    mode = "hang";
    await add("Photosynthesis");
    await until(async () => (await list()).items[0]?.state === "building");
    await add("Respiration");
    await study("Photosynthesis");
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([
      ["Photosynthesis", "building"],
      ["Respiration", "waiting"],
    ]);
    queue.hold(true);
    for (const item of (await list()).items) await call("DELETE", `/api/lesson-queue/${item.id}`);
  });

  it("moves across items that share a place", async () => {
    queue.hold(true);
    await add("Photosynthesis");
    await add("Respiration");
    store.db.run("UPDATE lesson_queue SET position = 7");
    const second = (await list()).items[1]!.id;
    expect((await call("POST", `/api/lesson-queue/${second}/move`, { by: -1 })).body.items.map((i) => i.conceptTitle)).toEqual(["Respiration", "Photosynthesis"]);
    expect((await call("POST", `/api/lesson-queue/${second}/move`, { by: 1 })).body.items.map((i) => i.conceptTitle)).toEqual(["Photosynthesis", "Respiration"]);
  });

  it("moves a waiting lesson past what isn't waiting, to change places with the nearest one that is; nothing else moves", async () => {
    queue.hold(true);
    await add("Photosynthesis");
    await add("Respiration");
    await add("Osmosis");
    const [, middle, last] = (await list()).items;
    store.db.run("UPDATE lesson_queue SET state = 'failed' WHERE id = ?", middle!.id);
    const titles = async (id: string, by: -1 | 1) => (await call("POST", `/api/lesson-queue/${id}/move`, { by })).body.items.map((i) => i.conceptTitle);
    expect(await titles(last!.id, -1)).toEqual(["Osmosis", "Respiration", "Photosynthesis"]);
    // Nothing waits before it now, and one that failed has no turn to change.
    expect(await titles(last!.id, -1)).toEqual(["Osmosis", "Respiration", "Photosynthesis"]);
    expect(await titles(middle!.id, 1)).toEqual(["Osmosis", "Respiration", "Photosynthesis"]);
    expect(await titles(last!.id, 1)).toEqual(["Photosynthesis", "Respiration", "Osmosis"]);
  });

  it("waits for a lesson being prepared for the goal outside the queue, instead of building beside it", async () => {
    mode = "held";
    const prepared = preparer.ensure(goalId, undefined, false, concept.Photosynthesis!);
    await until(() => holding);
    mode = "answer";
    expect((await study("Photosynthesis")).status).toBe(200);
    expect((await study("Respiration")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    // Nothing is written by the queue while the other preparation runs.
    expect((await list()).items.map((i) => i.state)).toEqual(["waiting", "waiting"]);
    expect(written).toEqual([]);
    release();
    await prepared;
    await queue.settled();
    // The lesson prepared meanwhile is the one to start: it wasn't written twice. The other is built after it.
    const items = (await list()).items;
    expect(items.map((i) => [i.conceptTitle, i.state])).toEqual([
      ["Respiration", "ready"],
      ["Photosynthesis", "failed"],
    ]);
    expect(items[1]!.message).toContain("ready already");
    expect(written).toEqual(["Photosynthesis", "Respiration"]);
  });

  it("stops waiting for that preparation when it is taken out, or the models are changed", async () => {
    mode = "hang";
    const prepared = preparer.ensure(goalId, undefined, false, concept.Photosynthesis!).catch(() => {});
    await until(() => preparer.isPreparing(goalId));
    await study("Respiration");
    await new Promise((r) => setTimeout(r, 30));
    const [item] = (await list()).items;
    expect(item!.state).toBe("waiting");
    // Taken out: the queue is free at once, though the preparation still runs.
    await call("DELETE", `/api/lesson-queue/${item!.id}`);
    await queue.settled();
    expect(preparer.isPreparing(goalId)).toBe(true);

    await study("Osmosis");
    await new Promise((r) => setTimeout(r, 30));
    // The models are changed: it stops waiting, stays in the queue, and is built with the new ones.
    queue.hold(true);
    queue.modelsChanged();
    await queue.settled();
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([["Osmosis", "waiting"]]);
    preparer.cancel(goalId);
    await prepared;
    mode = "answer";
    queue.hold(false);
    await queue.settled();
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([["Osmosis", "ready"]]);
  });

  it("keeps the gateway from preparing the goal's next lesson ahead while a lesson of it waits or is built", async () => {
    // (The learner studies on Mondays at 18:00 UTC: this is that morning.)
    const scheduler = new SessionScheduler(store, preparer, () => new Date("2026-12-14T12:00:00Z"));
    expect(scheduler.due()).toContain(goalId);
    queue.hold(true);
    await study("Respiration");
    expect(scheduler.due()).not.toContain(goalId);
    // Nor while it is built, nor right after a lesson is finished.
    const [item] = store.lessonQueue();
    store.updateQueueItem(item!.id, { state: "building" });
    expect(scheduler.due()).not.toContain(goalId);
    scheduler.kick(goalId);
    await new Promise((r) => setTimeout(r, 1200));
    expect(preparer.isPreparing(goalId)).toBe(false);
    expect(written).toEqual([]);
    // Out of the queue, the goal is the scheduler's again.
    store.dequeueLesson(item!.id);
    expect(scheduler.due()).toContain(goalId);
  });

  it("is refused like any queued lesson when it can't be studied or one is ready already; it isn't held to the five", async () => {
    expect((await call("POST", "/api/lesson-queue", { goal: slug, conceptId: "nope", front: true })).status).toBe(404);
    store.db.run("UPDATE concepts SET big = 1 WHERE id = ?", concept.Meiosis!);
    const big = await study("Meiosis");
    store.db.run("UPDATE concepts SET big = 0 WHERE id = ?", concept.Meiosis!);
    expect(big.status).toBe(409);
    expect(JSON.stringify(big.body)).toContain("big topic");

    await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!);
    const ready = await study("Photosynthesis");
    expect(ready.status).toBe(409);
    expect(JSON.stringify(ready.body)).toContain("ready already");

    queue.hold(true);
    for (const title of ["Respiration", "Osmosis", "Diffusion", "Mitosis"]) expect((await add(title)).status).toBe(200);
    expect((await call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept.Photosynthesis, context: "with a focus" })).status).toBe(200);
    // The queue is full for Build lesson; a lesson asked for to study now still goes in, at the front.
    expect((await add("Meiosis")).status).toBe(409);
    expect((await study("Meiosis")).status).toBe(200);
    expect(await titles()).toEqual(["Meiosis", "Respiration", "Osmosis", "Diffusion", "Mitosis", "Photosynthesis"]);
  });

  it("keeps the focus asked for", async () => {
    await study("Osmosis", "  in plant cells ");
    await queue.settled();
    const [item] = store.lessonQueue();
    expect([item!.context, item!.state]).toEqual(["in plant cells", "ready"]);
    expect((store.session(item!.sessionId!).blueprint as { context?: string }).context).toBe("in plant cells");
  });

  it("says which concept the next lesson is on: the one a lesson prepared with none chosen would teach", async () => {
    const next = (await session()).next;
    const prepared = await preparer.ensure(goalId);
    expect(next).toEqual({ id: (prepared.blueprint as { focus: { conceptId: string } }).focus.conceptId, title: (prepared.blueprint as { focus: { title: string } }).focus.title });
    expect(preparer.nextConcept(goalId)).toEqual(next);
    // A goal with no roadmap has no next lesson.
    const empty = store.createGoal({ kind: "competence", statement: "Nothing planned yet", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
    expect(preparer.nextConcept(empty.id)).toBeNull();
    store.deleteGoal(empty.id);
  });
});

describe("a lesson's practice in the queue (PQ1)", () => {
  /** A lesson under way on a concept, owing its practice problems. */
  const lessonOwingPractice = async (title: string): Promise<string> => {
    const lesson = await preparer.ensure(goalId, undefined, false, concept[title]!);
    const assets = { ...(lesson.assets as object), practicePending: true };
    store.updateSession(lesson.id, { status: "active", startedAt: true, assets: assets as never });
    return lesson.id;
  };
  const practice = (sessionId: string) => call("POST", "/api/lesson-queue/practice", { sessionId });
  const owes = (sessionId: string) => !!(store.session(sessionId).assets as { practicePending?: boolean }).practicePending;
  const kinds = async () => (await list()).items.map((i) => [(i as unknown as { kind: string }).kind, i.conceptTitle, i.state]);

  it("is made through the queue, and waits there, ready, until the lesson's page takes it", async () => {
    const sessionId = await lessonOwingPractice("Photosynthesis");
    expect((await practice(sessionId)).status).toBe(200);
    // Asked for twice, it is one item.
    await practice(sessionId);
    await queue.settled();
    expect(await kinds()).toEqual([["practice", "Photosynthesis", "ready"]]);
    expect(owes(sessionId)).toBe(false);
    // Asked for again while it waits to be taken: the same item, not a refusal.
    expect((await practice(sessionId)).status).toBe(200);
    const [item] = (await list()).items;
    await call("DELETE", `/api/lesson-queue/${item!.id}`);
    expect((await list()).items).toEqual([]);
    // Once it is taken there is nothing left to make: asking again is refused.
    expect((await practice(sessionId)).status).toBe(409);
  });

  it("goes ahead of the lessons that are waiting, and isn't counted among the five", async () => {
    queue.hold(true);
    for (const title of ["Respiration", "Osmosis", "Diffusion", "Mitosis", "Meiosis"]) expect((await add(title)).status).toBe(200);
    const sessionId = await lessonOwingPractice("Photosynthesis");
    expect((await practice(sessionId)).status).toBe(200);
    expect((await kinds())[0]).toEqual(["practice", "Photosynthesis", "waiting"]);
    expect((await list()).items).toHaveLength(6);
  });

  it("leaves the queue when its lesson is finished or thrown away before it is made", async () => {
    queue.hold(true);
    const sessionId = await lessonOwingPractice("Photosynthesis");
    await practice(sessionId);
    store.updateSession(sessionId, { status: "done" });
    expect((await list()).items).toEqual([]);
  });

  it("stops making them when it is taken out of the queue, and makes nothing more", async () => {
    const sessionId = await lessonOwingPractice("Respiration");
    // Being made: the run doesn't finish until it is stopped.
    let stop = () => {};
    const making = vi.spyOn(preparer, "practice").mockImplementation(() => new Promise((_resolve, reject) => (stop = () => reject(new CancelledError()))));
    const stopping = vi.spyOn(preparer, "stopPractice").mockImplementation(() => stop());
    await practice(sessionId);
    await until(async () => (await kinds())[0]?.[2] === "building");
    queue.dropPractice(sessionId);
    await queue.settled();
    expect(stopping).toHaveBeenCalledWith(sessionId);
    expect((await list()).items).toEqual([]);
    expect(owes(sessionId)).toBe(true);
    making.mockRestore();
    stopping.mockRestore();
  });

  it("keeps when making them started and ended (QD1)", async () => {
    const sessionId = await lessonOwingPractice("Photosynthesis");
    queue.hold(true);
    const { timed, at, iso } = timedQueue();
    const item = store.enqueuePractice(goalId, concept["Photosynthesis"]!, sessionId);
    at(15);
    timed.start();
    await timed.settled();
    expect(times(item.id)).toEqual(["ready", iso(15), iso(15)]);
  });

  it("is refused for a lesson that isn't under way", async () => {
    const lesson = await preparer.ensure(goalId, undefined, false, concept["Osmosis"]!);
    expect((await practice(lesson.id)).status).toBe(409);
    expect((await practice("no-such-lesson")).status).toBe(409);
  });
});

describe("a goal's roadmap in the queue (QP1)", () => {
  let n = 0;
  /** A goal with no roadmap yet. */
  const newGoal = () => store.createGoal({ kind: "competence", statement: `Chemistry basics ${++n}`, weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
  const plan = (goal: string, feedback?: string) => call("POST", "/api/lesson-queue/plan", { goal, ...(feedback ? { feedback } : {}) });
  const rows = async () => (await list()).items.map((i) => [(i as unknown as { kind: string }).kind, i.conceptTitle, i.state]);
  const draftOf = (goalId: string) => store.currentPlan(goalId);

  it("is built through the queue, and waits there, ready, until its page takes it", async () => {
    const goal = newGoal();
    queue.hold(true);
    expect((await plan(goal.slug, "Fewer concepts")).status).toBe(200);
    // Asked for twice, it is one item (what was asked first stands).
    await plan(goal.slug, "More concepts");
    expect(await rows()).toEqual([["plan", null, "waiting"]]);
    queue.hold(false);
    await queue.settled();
    expect(await rows()).toEqual([["plan", null, "ready"]]);
    expect(planned).toEqual([[goal.slug, "Fewer concepts"]]);
    expect(draftOf(goal.id)).toMatchObject({ status: "draft", plan: { feedback: "Fewer concepts" } });
    // The gateway's own account of the goal's build agrees.
    expect(planBuildsFor(store).status(goal.id).last).toEqual({ state: "done" });
    // Asked for again once the draft is ready (another draft, with changes): a new item takes its place.
    await plan(goal.slug, "Shorter");
    await queue.settled();
    expect(await rows()).toEqual([["plan", null, "ready"]]);
    expect(planned[1]).toEqual([goal.slug, "Shorter"]);
  });

  it("goes ahead of the lessons that are waiting, and isn't counted among the five", async () => {
    const goal = newGoal();
    queue.hold(true);
    for (const title of ["Respiration", "Osmosis", "Diffusion", "Mitosis", "Meiosis"]) expect((await add(title)).status).toBe(200);
    expect((await plan(goal.slug)).status).toBe(200);
    expect((await rows())[0]).toEqual(["plan", null, "waiting"]);
    expect((await list()).items).toHaveLength(6);
  });

  it("says why it failed, with the planner's first problems; asked for again, it is built with what is asked now", async () => {
    const goal = newGoal();
    planMode = "fail";
    await plan(goal.slug);
    await queue.settled();
    const [failed] = (await list()).items;
    expect(failed).toMatchObject({ state: "failed", stage: null, message: "The draft didn't hold together. (No milestones; No capstone)" });
    // Tried again as it was asked.
    planMode = "done";
    await call("POST", `/api/lesson-queue/${failed!.id}/retry`, {});
    await queue.settled();
    expect(await rows()).toEqual([["plan", null, "ready"]]);
    // A failed one asked for again with other changes: one item, built with those.
    const other = newGoal();
    planMode = "fail";
    await plan(other.slug);
    await queue.settled();
    planMode = "done";
    await plan(other.slug, "Skip the proofs");
    await queue.settled();
    expect((await list()).items.map((i) => i.state)).toEqual(["ready", "ready"]);
    expect(planned.at(-1)).toEqual([other.slug, "Skip the proofs"]);
  });

  it("shows how far the build is, and stops it when it is taken out of the queue", async () => {
    const goal = newGoal();
    planMode = "hang";
    await plan(goal.slug);
    await until(async () => (await list()).items[0]?.stage !== null && (await list()).items[0]?.state === "building");
    const [item] = (await list()).items;
    expect(JSON.parse(item!.stage!)).toEqual({ stage: "thinking" });
    // It is the goal's one build: the model settings list it once, as a roadmap.
    expect(planBuildsFor(store).isBuilding(goal.id)).toBe(true);
    const inProgress = (await (await fetch(`${base}/api/in-progress`)).json()) as { items: unknown[] };
    expect(inProgress.items).toEqual([{ kind: "roadmap", what: goal.statement }]);
    expect((await call("DELETE", `/api/lesson-queue/${item!.id}`)).body.items).toEqual([]);
    await queue.settled();
    expect(planBuildsFor(store).isBuilding(goal.id)).toBe(false);
    expect(draftOf(goal.id)).toBeUndefined();
    expect((await list()).items).toEqual([]);
  });

  it("leaves the queue when its build is canceled (POST /plan/cancel)", async () => {
    const goal = newGoal();
    planMode = "hang";
    await plan(goal.slug);
    await until(async () => (await list()).items[0]?.state === "building");
    const res = await fetch(`${base}/api/goals/${goal.slug}/plan/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(await res.json()).toEqual({ cancelled: true });
    await queue.settled();
    expect((await list()).items).toEqual([]);
    expect(draftOf(goal.id)).toBeUndefined();
  });

  it("goes back to waiting when the models are changed, and is built with the new ones", async () => {
    const goal = newGoal();
    planMode = "hang";
    await plan(goal.slug);
    await until(async () => (await list()).items[0]?.state === "building");
    queue.hold(true);
    planMode = "done";
    queue.modelsChanged();
    await until(async () => (await list()).items[0]?.state === "waiting");
    expect(await rows()).toEqual([["plan", null, "waiting"]]);
    queue.hold(false);
    await queue.settled();
    expect(await rows()).toEqual([["plan", null, "ready"]]);
    expect(planned).toHaveLength(2);
  });

  it("keeps when its build started and ended, ready or failed; back to waiting, it has no times (QD1)", async () => {
    queue.hold(true);
    const { timed, at, iso } = timedQueue();
    const built = store.enqueuePlan(newGoal().id, null);
    at(20);
    timed.start();
    await timed.settled();
    expect(times(built.id)).toEqual(["ready", iso(20), iso(20)]);

    planMode = "fail";
    const failed = store.enqueuePlan(newGoal().id, null);
    at(40);
    timed.retry(failed.id);
    await timed.settled();
    expect(times(failed.id)).toEqual(["failed", iso(40), iso(40)]);

    // Tried again: it is timed from this start, not the first.
    planMode = "hang";
    at(50);
    timed.retry(failed.id);
    await until(() => store.queueItem(failed.id).state === "building");
    expect(times(failed.id)).toEqual(["building", iso(50), null]);
    timed.hold(true);
    planMode = "done";
    timed.modelsChanged();
    await until(() => store.queueItem(failed.id).state === "waiting");
    expect(times(failed.id)).toEqual(["waiting", null, null]);
    at(90);
    timed.hold(false);
    await timed.settled();
    expect(times(failed.id)).toEqual(["ready", iso(90), iso(90)]);
  });

  it("is built again when the app starts, if it was being built when the app stopped", async () => {
    const goal = newGoal();
    queue.hold(true);
    const { body } = await plan(goal.slug);
    store.updateQueueItem(body.items[0]!.id, { state: "building", stage: JSON.stringify({ stage: "thinking" }) });
    const again = anotherQueue();
    again.start();
    await again.settled();
    expect(store.queueItem(body.items[0]!.id)).toMatchObject({ state: "ready", stage: null });
    expect(draftOf(goal.id)?.status).toBe("draft");
  });

  it("is refused for a goal that has a roadmap, and when no model is connected", async () => {
    const withRoadmap = await call("POST", "/api/lesson-queue/plan", { goal: slug });
    expect(withRoadmap.status).toBe(409);
    expect(withRoadmap.body).toMatchObject({ error: "has_plan", message: "This goal already has a roadmap." });
    const goal = newGoal();
    await saveConfig(ConfigSchema.parse({}), home);
    const noModel = await plan(goal.slug);
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
    expect(noModel.status).toBe(409);
    expect(noModel.body).toMatchObject({ error: "no_model" });
    expect((await list()).items).toEqual([]);
  });

  it("leaves the queue once it no longer makes sense: its draft was rejected, or the goal has a roadmap", async () => {
    const rejected = newGoal();
    await plan(rejected.slug);
    await queue.settled();
    await fetch(`${base}/api/goals/${rejected.slug}/plan/${draftOf(rejected.id)!.id}/reject`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await list()).items).toEqual([]);
    // Another draft asked for, waiting its turn, when the one there is approved: nothing is left to build.
    const approved = newGoal();
    await plan(approved.slug);
    await queue.settled();
    queue.hold(true);
    await plan(approved.slug, "Another one");
    expect(await rows()).toEqual([["plan", null, "waiting"]]);
    store.approvePlan(approved.id, draftOf(approved.id)!.id);
    expect((await list()).items).toEqual([]);
  });

  it("follows a build of the goal that is running already, instead of starting a second", async () => {
    const goal = newGoal();
    // Started the other way (POST /plan): the planner is called, and doesn't answer until it is stopped.
    mode = "hang";
    const listening = new AbortController();
    void fetch(`${base}/api/goals/${goal.slug}/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: listening.signal }).catch(() => {});
    await until(() => planBuildsFor(store).isBuilding(goal.id));
    expect((await plan(goal.slug)).status).toBe(200);
    await until(async () => (await list()).items[0]?.state === "building");
    expect(planned).toEqual([]);
    // Stopped: the item goes with it.
    planBuildsFor(store).cancel(goal.id);
    await queue.settled();
    expect((await list()).items).toEqual([]);
    listening.abort();
  });
});

describe("a lesson built again (QL1)", () => {
  const rebuild = (title: string) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title], front: true, rebuild: true });
  const study = (title: string) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title], front: true });
  const titles = async () => (await list()).items.map((i) => i.conceptTitle);
  const status = (id: string) => store.session(id).status;
  /** A lesson on the concept, ready as the goal's current one: or, when one is built for it, that one opened. */
  const lessonOn = (title: string) => preparer.ensure(goalId, undefined, false, concept[title]!, null);
  const underWay = (id: string) => store.updateSession(id, { status: "active", startedAt: true, progress: { step: "check" } });
  /** Press Start in a lesson that was opened. */
  const start = (id: string) => fetch(`${base}/api/sessions/${id}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const setAside = () => store.parkedLessons(goalId).map((p) => p.id);

  it("gets past 'ready already' only when asked to; it goes to the front; the lesson there is goes only when the new one is started", async () => {
    const old = await lessonOn("Photosynthesis");
    expect(JSON.stringify((await study("Photosynthesis")).body)).toContain("ready already");
    expect(JSON.stringify((await add("Photosynthesis")).body)).toContain("ready already");
    queue.hold(true);
    await add("Respiration");
    await add("Osmosis");
    expect((await rebuild("Photosynthesis")).status).toBe(200);
    expect(await titles()).toEqual(["Photosynthesis", "Respiration", "Osmosis"]);
    // Asked for twice, it is one lesson.
    await rebuild("Photosynthesis");
    expect(await titles()).toEqual(["Photosynthesis", "Respiration", "Osmosis"]);
    queue.hold(false);
    await queue.settled();
    const item = (await list()).items.find((i) => i.conceptTitle === "Photosynthesis")!;
    expect(item.state).toBe("ready");
    expect(item.sessionId).not.toBe(old.id);
    // The one there was is still the goal's lesson, as it was.
    expect(status(old.id)).toBe("ready");
    expect(store.currentSession(goalId)?.id).toBe(old.id);
    // Opened, the new one is the goal's lesson; the old one is set aside, and the new one's item stays in the queue.
    const opened = await lessonOn("Photosynthesis");
    expect(opened.id).toBe(item.sessionId);
    expect(store.currentSession(goalId)?.id).toBe(opened.id);
    expect(status(old.id)).toBe("ready");
    expect(setAside()).toEqual([old.id]);
    expect(await titles()).toEqual(["Photosynthesis", "Respiration", "Osmosis"]);
    // Opened again before it is started, it is the same lesson: asked for, it stays as built, like one still in the queue.
    store.db.run("UPDATE sessions SET inputs_hash = 'changed since' WHERE id = ?", opened.id);
    expect(preparer.isFresh(store.session(opened.id))).toBe(true);
    expect((await lessonOn("Photosynthesis")).id).toBe(opened.id);
    // Started, it takes the old one's place: that one is thrown away, and the queue lets the item go.
    expect((await start(opened.id)).status).toBe(200);
    expect(status(old.id)).toBe("discarded");
    expect(await titles()).toEqual(["Respiration", "Osmosis"]);
    expect(written.filter((t) => t === "Photosynthesis")).toHaveLength(2);
  });

  it("leaves a lesson under way to be gone on with, even started after it was asked for; opened and not started, the old one is back when the new one is removed", async () => {
    const old = await lessonOn("Photosynthesis");
    await rebuild("Photosynthesis");
    await queue.settled();
    // Started after the new one was asked for: the new one isn't taken for a lesson made unneeded (as one only queued is).
    underWay(old.id);
    store.db.run("UPDATE sessions SET started_at = '2999-01-01T00:00:00Z' WHERE id = ?", old.id);
    const [item] = (await list()).items;
    expect(item).toMatchObject({ conceptTitle: "Photosynthesis", state: "ready" });
    // "The next lesson", with no concept named, is still the one under way.
    expect((await preparer.ensure(goalId)).id).toBe(old.id);
    expect(status(old.id)).toBe("active");
    // The new one is opened, and not started: the one under way is set aside with where the learner was.
    const opened = await lessonOn("Photosynthesis");
    expect(opened.id).toBe(item!.sessionId);
    expect(opened.status).toBe("ready");
    expect(store.session(old.id)).toMatchObject({ status: "active", progress: { step: "check" } });
    expect(setAside()).toEqual([old.id]);
    // Taken out of the queue instead of started: the new one is thrown away, and the old one is the lesson on the concept again.
    expect((await call("DELETE", `/api/lesson-queue/${item!.id}`)).body.items).toEqual([]);
    expect(status(opened.id)).toBe("discarded");
    const back = await lessonOn("Photosynthesis");
    expect(back).toMatchObject({ id: old.id, status: "active", progress: { step: "check" } });
  });

  it("removed before it is opened, leaves the lesson there is as it is", async () => {
    const old = await lessonOn("Photosynthesis");
    underWay(old.id);
    await rebuild("Photosynthesis");
    await queue.settled();
    const [item] = (await list()).items;
    await call("DELETE", `/api/lesson-queue/${item!.id}`);
    expect(status(item!.sessionId!)).toBe("discarded");
    expect((await lessonOn("Photosynthesis")).id).toBe(old.id);
  });

  it("started, throws away the lesson set aside on its concept and nothing else: not another concept's, another goal's, nor a finished one", async () => {
    const finished = await lessonOn("Photosynthesis");
    store.updateSession(finished.id, { status: "done", endedAt: true });
    const old = await lessonOn("Photosynthesis");
    underWay(old.id);
    const other = await study("Respiration").then(() => queue.settled()).then(() => lessonOn("Respiration"));
    expect(setAside()).toEqual([old.id]);
    expect(JSON.stringify((await study("Photosynthesis")).body)).toContain("under way already");
    // Another goal, with a lesson set aside on a concept of the same name.
    const elsewhere = store.createGoal({ kind: "competence", statement: "Botany", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
    const twin = store.addConcept(elsewhere.id, { title: "Photosynthesis", pack: "general", masteryCriteria: "Explain Photosynthesis" });
    const theirs = await preparer.ensure(elsewhere.id, undefined, false, twin, null);
    underWay(theirs.id);
    store.parkSession(theirs.id);

    await rebuild("Photosynthesis");
    await queue.settled();
    const opened = await lessonOn("Photosynthesis");
    expect(opened.id).not.toBe(old.id);
    // Opened: the goal's lesson on another concept is set aside as usual, and the old one stays set aside.
    expect(setAside()).toEqual([old.id, other.id]);
    await start(opened.id);
    expect(status(old.id)).toBe("discarded");
    expect(setAside()).toEqual([other.id]);
    expect(status(other.id)).toBe("ready");
    expect(status(finished.id)).toBe("done");
    expect(status(theirs.id)).toBe("active");
    store.deleteGoal(elsewhere.id);
  });

  it("still arrives, as a new lesson on the concept, when the old one is finished while it waits", async () => {
    const old = await lessonOn("Photosynthesis");
    underWay(old.id);
    queue.hold(true);
    await rebuild("Photosynthesis");
    store.updateSession(old.id, { status: "done", endedAt: true });
    queue.hold(false);
    await queue.settled();
    const [item] = (await list()).items;
    expect(item).toMatchObject({ conceptTitle: "Photosynthesis", state: "ready" });
    const opened = await lessonOn("Photosynthesis");
    expect(opened.id).toBe(item!.sessionId);
    await start(opened.id);
    expect(status(old.id)).toBe("done");
    expect(status(opened.id)).toBe("active");
    expect((await list()).items).toEqual([]);
  });

  it("asked for again once it is ready, or opened and not started, is built once more; the lesson it replaces is still there", async () => {
    const old = await lessonOn("Photosynthesis");
    underWay(old.id);
    await rebuild("Photosynthesis");
    await queue.settled();
    const first = (await list()).items[0]!.sessionId!;
    await rebuild("Photosynthesis");
    await queue.settled();
    const second = (await list()).items;
    expect(second).toHaveLength(1);
    expect(second[0]!.sessionId).not.toBe(first);
    expect(status(first)).toBe("discarded");
    expect(status(old.id)).toBe("active");
    // Opened, then asked for once more instead of started.
    expect((await lessonOn("Photosynthesis")).id).toBe(second[0]!.sessionId);
    await rebuild("Photosynthesis");
    await queue.settled();
    const third = (await list()).items;
    expect(third).toHaveLength(1);
    expect(status(second[0]!.sessionId!)).toBe("discarded");
    expect(store.session(old.id)).toMatchObject({ status: "active", progress: { step: "check" } });
    expect((await lessonOn("Photosynthesis")).id).toBe(third[0]!.sessionId);
  });

  it("takes the place, at once, of a lesson the queue built that was never started, whatever focus it was built with", async () => {
    await add("Osmosis");
    await call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept.Osmosis, context: "only water potential" });
    await queue.settled();
    const built = (await list()).items.map((i) => i.sessionId!);
    expect(built).toHaveLength(2);
    queue.hold(true);
    await add("Respiration");
    await rebuild("Osmosis");
    expect(built.map(status)).toEqual(["discarded", "discarded"]);
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([
      ["Osmosis", "waiting"],
      ["Respiration", "waiting"],
    ]);
    queue.hold(false);
    await queue.settled();
    expect(built).not.toContain((await lessonOn("Osmosis")).id);
  });

  it("started, leaves no other lesson ready in the queue on its concept", async () => {
    const old = await lessonOn("Photosynthesis");
    queue.hold(true);
    await rebuild("Photosynthesis");
    // Asked for with a focus as well, after the rebuild: another lesson on the concept, built beside it.
    await call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept.Photosynthesis, context: "only the light reactions" });
    queue.hold(false);
    await queue.settled();
    const items = (await list()).items;
    expect(items.map((i) => i.state)).toEqual(["ready", "ready"]);
    const opened = await lessonOn("Photosynthesis");
    const focused = items.find((i) => i.sessionId !== opened.id)!;
    await start(opened.id);
    expect((await list()).items).toEqual([]);
    expect(status(focused.sessionId!)).toBe("discarded");
    expect(status(old.id)).toBe("discarded");
    expect(status(opened.id)).toBe("active");
  });

  it("makes a lesson that was already waiting the one built again, instead of failing it as ready already", async () => {
    queue.hold(true);
    await add("Photosynthesis");
    // A lesson on it came to be another way while it waited.
    const old = await lessonOn("Photosynthesis");
    await rebuild("Photosynthesis");
    queue.hold(false);
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => [i.conceptTitle, i.state])).toEqual([["Photosynthesis", "ready"]]);
    expect(items[0]!.sessionId).not.toBe(old.id);
    expect(status(old.id)).toBe("ready");
  });

  it("is still one built again after it failed and is tried again, after the models change, and after a restart", async () => {
    const old = await lessonOn("Photosynthesis");
    const state = () => store.lessonQueue().map((q) => [q.state, q.rebuild]);
    mode = "fail";
    await rebuild("Photosynthesis");
    await queue.settled();
    expect(state()).toEqual([["failed", true]]);
    // Tried again (from the toast or the Queue page): built, not refused as ready already.
    mode = "hang";
    await call("POST", `/api/lesson-queue/${store.lessonQueue()[0]!.id}/retry`, {});
    await until(() => store.lessonQueue()[0]?.state === "building");
    // The models change while it is built: it waits, and is built again with the new ones.
    queue.hold(true);
    queue.modelsChanged();
    await queue.settled();
    expect(state()).toEqual([["waiting", true]]);
    // The app stops and starts again.
    store.tidyLessonQueue(true);
    expect(state()).toEqual([["waiting", true]]);
    mode = "answer";
    queue.hold(false);
    await queue.settled();
    expect(state()).toEqual([["ready", true]]);
    expect(status(old.id)).toBe("ready");
  });
});

describe("a lesson built again with a focus (QF1)", () => {
  const rebuild = (title: string, context: string | null) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title], context, front: true, rebuild: true });
  const withFocus = (title: string, context: string) => call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept[title], context });
  /** Each item's focus, and whether it is one built again. */
  const focuses = () => store.lessonQueue().map((q) => [q.context, q.rebuild]);
  const focusOf = (sessionId: string) => (store.session(sessionId).blueprint as { context?: string | null }).context ?? null;

  it("builds the new lesson with the focus asked for; the lesson there is stays as it was", async () => {
    const old = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    expect((await rebuild("Photosynthesis", "  more word problems ")).status).toBe(200);
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => i.state)).toEqual(["ready"]);
    expect(focuses()).toEqual([["more word problems", true]]);
    expect(focusOf(items[0]!.sessionId!)).toBe("more word problems");
    expect(store.session(old.id).status).toBe("ready");
    // Opened with its focus (as its row, the toast and the Queue page open it): it is the new lesson.
    expect((await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, "more word problems")).id).toBe(items[0]!.sessionId);
  });

  it("gives a lesson that was waiting the focus now asked for, or none", async () => {
    queue.hold(true);
    await withFocus("Photosynthesis", "only the light reactions");
    await rebuild("Photosynthesis", "more word problems");
    expect(focuses()).toEqual([["more word problems", true]]);
    await rebuild("Photosynthesis", null);
    expect(focuses()).toEqual([[null, true]]);
    await rebuild("Photosynthesis", "with diagrams");
    queue.hold(false);
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => i.state)).toEqual(["ready"]);
    expect(focusOf(items[0]!.sessionId!)).toBe("with diagrams");
  });

  it("gives a lesson that failed the focus now asked for, or none, and tries it again", async () => {
    mode = "fail";
    await withFocus("Photosynthesis", "only the light reactions");
    await queue.settled();
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["failed"]);
    await rebuild("Photosynthesis", "more word problems");
    await queue.settled();
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["failed"]);
    expect(focuses()).toEqual([["more word problems", true]]);
    mode = "answer";
    await rebuild("Photosynthesis", null);
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => i.state)).toEqual(["ready"]);
    expect(focuses()).toEqual([[null, true]]);
    expect(focusOf(items[0]!.sessionId!)).toBeNull();
  });

  it("refuses another focus for a lesson that is being built, rather than drop it; the same focus is the same item", async () => {
    mode = "held";
    await withFocus("Photosynthesis", "only the light reactions");
    await until(() => holding);
    expect(store.lessonQueue().map((q) => q.state)).toEqual(["building"]);
    const refused = await rebuild("Photosynthesis", "more word problems");
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('being built with the focus \\"only the light reactions\\"');
    expect(focuses()).toEqual([["only the light reactions", false]]);
    // Asked for with the focus it is being built with: it is that item, now the one built again.
    expect((await rebuild("Photosynthesis", "only the light reactions")).status).toBe(200);
    expect(focuses()).toEqual([["only the light reactions", true]]);
    release();
    await queue.settled();
    const { items } = await list();
    expect(items.map((i) => i.state)).toEqual(["ready"]);
    expect(focusOf(items[0]!.sessionId!)).toBe("only the light reactions");
  });

  it("leaves a built lesson as it was when the new one is refused (RM1)", async () => {
    await withFocus("Photosynthesis", "the Calvin cycle");
    await queue.settled();
    const built = (await list()).items[0]!;
    mode = "held";
    await withFocus("Photosynthesis", "only the light reactions");
    await until(() => holding);
    expect((await rebuild("Photosynthesis", "more word problems")).status).toBe(409);
    expect(store.lessonQueue().find((q) => q.id === built.id)?.state).toBe("ready");
    expect(store.session(built.sessionId!).status).toBe("ready");
    release();
    await queue.settled();
  });
});

describe("the lesson page takes a lesson and writes none (takeOnly, QL1)", () => {
  const take = (chosen: string | null, context: string | null = null) => preparer.ensure(goalId, undefined, false, chosen, context, true);

  it("hands over what is built: the goal's lesson, one from the queue, one set aside", async () => {
    await add("Osmosis");
    await queue.settled();
    const built = (await list()).items[0]!.sessionId;
    expect((await take(concept.Osmosis!)).id).toBe(built);
    expect((await take(concept.Osmosis!)).id).toBe(built);
    expect((await take(null)).id).toBe(built);
    expect(written).toEqual(["Osmosis"]);
  });

  it("refuses, as not ready, where a lesson would have to be written: nothing is written, canceled or set aside", async () => {
    await expect(take(concept.Osmosis!)).rejects.toThrow("isn't ready");
    await expect(take(null)).rejects.toThrow("isn't ready");
    await expect(take(null, "with a focus")).rejects.toThrow("isn't ready");
    // With a lesson under way on another concept: it stays the goal's lesson.
    const first = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(first.id, { status: "active", startedAt: true });
    written = [];
    await expect(take(concept.Osmosis!)).rejects.toThrow("isn't ready");
    expect(store.currentSession(goalId)?.id).toBe(first.id);
    expect(store.parkedLessons(goalId)).toEqual([]);
    expect(written).toEqual([]);
    // Over the route, the page is told so in words it knows.
    const res = await fetch(`${base}/api/goals/${slug}/session/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conceptId: concept.Osmosis, takeOnly: true }) });
    expect(await res.text()).toMatch(/event: error[\s\S]*isn't ready/);
    expect(written).toEqual([]);
  });

  it("joins a preparation in flight; if that lesson comes out of date, it isn't written again from here", async () => {
    mode = "held";
    const ahead = preparer.prepare(goalId);
    await until(() => holding);
    const joined = take(null);
    mode = "answer";
    release();
    expect((await joined).id).toBe((await ahead).id);
    expect(written).toHaveLength(1);

    // Again, and this time the lesson is out of date as it finishes.
    store.db.run("UPDATE sessions SET status = 'discarded' WHERE goal_id = ? AND status = 'ready'", goalId);
    mode = "held";
    const second = preparer.prepare(goalId);
    await until(() => holding);
    const fresh = vi.spyOn(preparer, "isFresh").mockReturnValue(false);
    const refused = expect(take(null)).rejects.toThrow("isn't ready");
    mode = "answer";
    release();
    await second;
    await refused;
    fresh.mockRestore();
    expect(written).toHaveLength(2);
  });

  it("makes the session of reviews alone, when there is nothing new to teach", async () => {
    const empty = store.createGoal({ kind: "competence", statement: "Nothing to teach", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
    const session = await preparer.ensure(empty.id, undefined, false, null, null, true);
    expect(session.status).toBe("ready");
    expect((session.blueprint as { focus?: unknown }).focus ?? null).toBeNull();
    expect(written).toEqual([]);
    store.deleteGoal(empty.id);
  });
});

describe("Study on another concept while a lesson is under way (QL1)", () => {
  it("is built through the queue with the lesson under way untouched; started, it sets that lesson aside", async () => {
    const first = await preparer.ensure(goalId, undefined, false, concept.Photosynthesis!, null);
    store.updateSession(first.id, { status: "active", startedAt: true, progress: { step: "check" } });
    const asked = await call("POST", "/api/lesson-queue", { goal: slug, conceptId: concept.Respiration, front: true });
    expect(asked.status).toBe(200);
    await queue.settled();
    expect((await list()).items.map((i) => [i.conceptTitle, i.state])).toEqual([["Respiration", "ready"]]);
    expect(store.currentSession(goalId)).toMatchObject({ id: first.id, status: "active" });
    const second = await preparer.ensure(goalId, undefined, false, concept.Respiration!, null);
    expect(store.currentSession(goalId)?.id).toBe(second.id);
    expect(store.parkedLessons(goalId).map((p) => [p.id, p.status, p.progress])).toEqual([[first.id, "active", { step: "check" }]]);
    expect(written).toEqual(["Photosynthesis", "Respiration"]);
  });
});

describe("lessons the planner builds ahead (BA1)", () => {
  it("stay out of the learner's queue and five places, and come after what they asked for", async () => {
    queue.hold(true);
    const other = new LessonQueue(store, preparer, queueOpts());
    others.push(other);
    other.stop();
    for (const title of ["Photosynthesis", "Respiration", "Osmosis", "Diffusion", "Mitosis"]) {
      store.enqueueLesson(goalId, concept[title]!, null, false, false, { auto: true });
    }
    // A sixth planner lesson isn't held to the learner's five.
    expect(other.addAhead(goalId, concept.Meiosis!)).not.toBeNull();
    expect(store.lessonQueue().filter((q) => q.auto)).toHaveLength(6);
    // Not in the learner's queue view.
    expect(other.view().items).toEqual([]);
    // A lesson the learner queues goes ahead of the planner's waiting items.
    const extra = store.addConcept(goalId, { title: "Ecosystems", pack: "general", masteryCriteria: "Explain ecosystems" });
    other.add(goalId, extra, null);
    const order = store.lessonQueue();
    expect(order[0]!.conceptId).toBe(extra);
    expect(other.view().items.map((i) => i.conceptId)).toEqual([extra]);
  });

  it("builds an explicit Prepare my week lesson even when the planner isn't allowed", async () => {
    queue.hold(true);
    let allowed = false;
    const other = new LessonQueue(store, preparer, { ...queueOpts(), allowedAhead: () => allowed });
    others.push(other);
    const row = other.addAhead(goalId, concept.Respiration!, false, true);
    await until(() => store.queueItem(row!.id).state === "ready");
    expect(store.queueItem(row!.id).state).toBe("ready");
    expect(allowed).toBe(false);
  });

  it("counts an attempt when a planner lesson fails before writing it", async () => {
    queue.hold(true);
    store.db.run("UPDATE concepts SET big = 1 WHERE id = ?", concept.Photosynthesis!);
    const other = new LessonQueue(store, preparer, queueOpts());
    others.push(other);
    const row = other.addAhead(goalId, concept.Photosynthesis!);
    await until(() => store.queueItem(row!.id).state === "failed");
    expect(store.queueItem(row!.id).attempts).toBe(1);
    store.db.run("UPDATE concepts SET big = 0 WHERE id = ?", concept.Photosynthesis!);
  });

  it("moves an adopted planner lesson ahead of planner ones, and a retried one behind the learner's", async () => {
    queue.hold(true);
    const other = new LessonQueue(store, preparer, queueOpts());
    others.push(other);
    other.stop();
    const a = store.enqueueLesson(goalId, concept.Photosynthesis!, null, false, false, { auto: true });
    const b = store.enqueueLesson(goalId, concept.Respiration!, null, false, false, { auto: true });
    // Adopting B makes it the learner's, ahead of the planner's A.
    other.add(goalId, concept.Respiration!, null);
    expect(store.lessonQueue().map((q) => q.id)).toEqual([b.id, a.id]);
    expect(other.view().items.map((i) => i.id)).toEqual([b.id]);
    // A failed planner item retried waits behind the learner's waiting lesson.
    store.updateQueueItem(a.id, { state: "failed", message: "down" });
    other.retry(a.id);
    expect(store.lessonQueue().map((q) => q.id)).toEqual([b.id, a.id]);
  });

  it("goes ahead only when allowed, and counts its attempts", async () => {
    queue.hold(true);
    let allowed = false;
    let clock = Date.UTC(2026, 11, 14, 12, 0, 0);
    const other = new LessonQueue(store, preparer, { ...queueOpts(), allowedAhead: () => allowed, now: () => clock });
    others.push(other);
    mode = "fail";
    const row = other.addAhead(goalId, concept.Photosynthesis!);
    expect(row).not.toBeNull();
    await new Promise((r) => setTimeout(r, 60));
    // Budget reached (not allowed): it stays waiting, with no attempt counted.
    expect(store.queueItem(row!.id)).toMatchObject({ state: "waiting", attempts: 0 });
    allowed = true;
    clock += 61_000;
    other.hold(true);
    other.hold(false);
    await until(() => store.queueItem(row!.id).state === "failed");
    expect(store.queueItem(row!.id).attempts).toBe(1);
    other.retry(row!.id);
    await until(() => store.queueItem(row!.id).state === "failed" && store.queueItem(row!.id).attempts === 2);
    expect(store.queueItem(row!.id).attempts).toBe(2);
  });
});
