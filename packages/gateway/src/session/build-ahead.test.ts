import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, type Config } from "../config.ts";
import { planCalendar } from "../calendar/engine.ts";
import type { QueueRow, Store } from "../state/store.ts";
import { Store as StoreClass } from "../state/store.ts";
import { aheadFresh, aheadSnapshot, cannotMakeAhead, readingsOf } from "./ahead.ts";
import { BuildPlanner, classesAhead, lessonStatus, prepareWeekPreview } from "./build-ahead.ts";
import type { Blueprint } from "./blueprint.ts";
import type { LessonQueue } from "./queue.ts";

let dir: string;
let store: Store;
const NOW = new Date("2026-12-14T12:00:00Z"); // Monday

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "om-ahead-"));
  store = new StoreClass(join(dir, "state", "openmente.sqlite"), () => NOW);
  store.saveProfile({
    name: "Ada",
    language: "en",
    timezone: "UTC",
    slots: [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, start: "18:00", minutes: 60 })),
  });
});
afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

function goal(statement: string, over: { mode?: "relaxed" | "strict"; weeklyHours?: number } = {}) {
  return store.createGoal({ kind: "course", statement, weeklyHours: over.weeklyHours ?? 5, targetLevel: "working", mode: over.mode ?? "relaxed", language: "en" });
}

function concept(goalId: string, title: string, extra: { estHours?: number; prerequisite?: string } = {}): string {
  const id = store.addConcept(goalId, { title, pack: "general", masteryCriteria: `Master ${title}`, estHours: extra.estHours ?? 0.8 });
  if (extra.prerequisite) store.addPrereq(extra.prerequisite, id);
  return id;
}

const cfg = (usage: Record<string, unknown> = {}): Config => ConfigSchema.parse({ usage });

describe("lessons built ahead (BA1)", () => {
  it("judges a built-ahead lesson by its goals, length and results on what it builds on", () => {
    const g = goal("History");
    const a = concept(g.id, "A");
    const b = concept(g.id, "B", { prerequisite: a });
    const bp = { goalId: g.id, focus: { conceptId: b, title: "B", pack: "general", status: "ready", masteryCriteria: "Master B" } } as Blueprint;
    const session = { goalId: g.id, blueprint: { ...bp, ahead: aheadSnapshot(store, bp) } };
    expect(aheadFresh(store, session)).toBe(true);
    // A result on what it builds on makes it out of date.
    store.recordEvidence(a, { kind: "problem", score: 1, grader: "deterministic" });
    expect(aheadFresh(store, session)).toBe(false);
    const fresh = { goalId: g.id, blueprint: { ...bp, ahead: aheadSnapshot(store, bp) } };
    // So do changed goals and a changed length.
    store.db.run("UPDATE concepts SET mastery_criteria = 'New goals' WHERE id = ?", b);
    expect(aheadFresh(store, fresh)).toBe(false);
    const changedGoals = { goalId: g.id, blueprint: { ...bp, ahead: aheadSnapshot(store, fresh.blueprint as Blueprint) } };
    expect(aheadFresh(store, changedGoals)).toBe(true);
    store.db.run("UPDATE concepts SET lesson_length = 'long' WHERE id = ?", b);
    expect(aheadFresh(store, changedGoals)).toBe(false);

    // A score changed in place on what it builds on (a re-answer or second opinion) also makes it out of date.
    const g2 = goal("Chemistry 2");
    const x = concept(g2.id, "X");
    const y = concept(g2.id, "Y", { prerequisite: x });
    store.recordEvidence(x, { kind: "problem", score: 0.5, grader: "llm" });
    const bp2 = { goalId: g2.id, focus: { conceptId: y, title: "Y", pack: "general", status: "ready", masteryCriteria: "Master Y" } } as Blueprint;
    const s2 = { goalId: g2.id, blueprint: { ...bp2, ahead: aheadSnapshot(store, bp2) } };
    expect(aheadFresh(store, s2)).toBe(true);
    store.db.run("UPDATE evidence SET score = 1 WHERE concept_id = ?", x);
    expect(aheadFresh(store, s2)).toBe(false);
  });

  it("takes classes inside the window, soonest first, and skips what can't be built ahead", async () => {
    const g = goal("Geography");
    const ids = ["A", "B", "C", "D"].map((t) => concept(g.id, t));
    const calls: [string, string, boolean][] = [];
    const queue = {
      addAhead: (goalId: string, conceptId: string, rebuilt = false) => {
        calls.push([goalId, conceptId, rebuilt]);
        return { id: `q-${conceptId}` } as QueueRow;
      },
      retry: () => ({} as QueueRow),
      remove: () => {},
    } as unknown as LessonQueue;
    // Utils survive even when focus is empty.
    expect(typeof classesAhead).toBe("function");
    const planner = new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "3d" }), allowed: () => true });
    const queued = await planner.tick();
    // Three days: Monday, Tuesday and Wednesday; Thursday is outside.
    expect(queued).toHaveLength(3);
    expect(calls.map((c) => c[1])).toEqual(ids.slice(0, 3));
    // A week covers all four.
    calls.length = 0;
    const week = new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "week" }), allowed: () => true });
    expect(await week.prepareWeek()).toHaveLength(4);
    expect(calls.map((c) => c[1])).toEqual(ids);
  });

  it("doesn't build a class locked in a strict goal, with readings waiting, or when the window is off", async () => {
    const g = goal("Law", { mode: "strict" });
    const first = concept(g.id, "First", { estHours: 0.8 });
    const locked = concept(g.id, "Locked", { estHours: 0.8, prerequisite: first });
    expect(cannotMakeAhead(store, g, locked)?.reason).toMatch(/Locked|Pass|Master/);
    const calls: string[] = [];
    const queue = {
      addAhead: (_g: string, c: string) => {
        calls.push(c);
        return { id: c, conceptId: c } as QueueRow;
      },
      retry: () => ({} as QueueRow),
      remove: () => {},
    } as unknown as LessonQueue;
    // Off builds nothing.
    expect(await new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "off" }), allowed: () => true }).tick()).toEqual([]);
    // Next class is still today's preparing, not the planner's.
    expect(await new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "next" }), allowed: () => true }).tick()).toEqual([]);
    // Week: only the first class can be built ahead; the locked one waits.
    const queued = await new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "week" }), allowed: () => true }).tick();
    expect(queued.map((q) => q.conceptId)).toEqual([first]);
    expect(calls).toEqual([first]);
  });

  it("tries a failed planner build again after an hour, up to three times", async () => {
    const g = goal("Biology");
    const a = concept(g.id, "Cells");
    const b = concept(g.id, "Genes");
    const c = concept(g.id, "Tissues");
    const item = store.enqueueLesson(g.id, a, null, false, false, { auto: true });
    store.updateQueueItem(item.id, { state: "failed", message: "Model down", endedAt: "2026-12-14T09:00:00.000Z" });
    store.db.run("UPDATE lesson_queue SET attempts = 1 WHERE id = ?", item.id);
    const retried: string[] = [];
    const added: string[] = [];
    const queue = {
      addAhead: (_g: string, conceptId: string) => {
        added.push(conceptId);
        return { id: conceptId } as QueueRow;
      },
      retry: (id: string) => {
        retried.push(id);
        return store.queueItem(id);
      },
      remove: () => {},
    } as unknown as LessonQueue;
    const planner = new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "week" }), allowed: () => true });
    await planner.tick();
    // Two hours after it failed: tried again; the others are queued.
    expect(retried).toEqual([item.id]);
    expect(added).toEqual(expect.arrayContaining([b, c]));
    // At three attempts it is left alone.
    store.updateQueueItem(item.id, { state: "failed", endedAt: "2026-12-14T09:00:00.000Z" });
    store.db.run("UPDATE lesson_queue SET attempts = 3 WHERE id = ?", item.id);
    retried.length = 0;
    await planner.tick();
    expect(retried).toEqual([]);
  });

  it("remakes a stale lesson once, near its day", async () => {
    const g = goal("Chemistry");
    const a = concept(g.id, "Atoms");
    const b = concept(g.id, "Bonds", { prerequisite: a });
    const bp = { goalId: g.id, focus: { conceptId: b, title: "Bonds", pack: "general", status: "ready", masteryCriteria: "Master Bonds" }, minutes: 60, plan: { reviewsMin: 0, learnMin: 40, checkMin: 20, practiceMin: 0 }, practiceCount: 0, mode: "relaxed", nextSlot: null } as Blueprint;
    const snapshot = aheadSnapshot(store, bp, 0);
    const sid = store.createSession(g.id, "h", { ...bp, ahead: snapshot }, true);
    store.updateSession(sid, { status: "ready", preparedAt: true });
    store.enqueueLesson(g.id, b, null, false, false, { auto: true });
    store.db.run("UPDATE lesson_queue SET session_id = ?, state = 'ready' WHERE concept_id = ?", sid, b);
    // A result on what Bonds builds on makes the lesson stale.
    store.recordEvidence(a, { kind: "problem", score: 1, grader: "deterministic" });
    const added: [string, boolean][] = [];
    const removed: string[] = [];
    const queue = {
      addAhead: (_g: string, conceptId: string, rebuilt = false) => {
        added.push([conceptId, rebuilt]);
        return { id: conceptId } as QueueRow;
      },
      retry: () => ({} as QueueRow),
      remove: (id: string) => removed.push(id),
    } as unknown as LessonQueue;
    const planner = new BuildPlanner({ store, queue, now: () => NOW, config: async () => cfg({ prepareWindow: "week" }), allowed: () => true });
    await planner.tick();
    const planned = planCalendar(store, { now: NOW }).classes.find((x) => x.conceptId === b)!;
    // Bonds is on Monday or Tuesday (near), so it is remade once with the rebuilt marker.
    if (planned.days[0]!.date <= "2026-12-15") {
      expect(removed).toHaveLength(1);
      expect(added).toContainEqual([b, true]);
    }
  });
});

describe("how a class's lesson stands (BA2)", () => {
  it("says ready, being made, failed or waiting and why", () => {
    const g = goal("Physics");
    const a = concept(g.id, "Motion");
    const b = concept(g.id, "Energy");
    const c = concept(g.id, "Waves");
    const d = concept(g.id, "Optics");
    // A ready lesson on the shelf.
    const sid = store.createSession(g.id, "h", { goalId: g.id, focus: { conceptId: a, title: "Motion" } }, true);
    store.updateSession(sid, { status: "ready", preparedAt: true });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: a, status: "planned" }, { due: true })).toEqual({ state: "ready" });
    // Being made, failed with its queue item, and waiting for its turn.
    const making = store.enqueueLesson(g.id, b, null, false, false, { auto: true });
    store.updateQueueItem(making.id, { state: "building" });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: b, status: "planned" }, { due: true })).toEqual({ state: "making", itemId: making.id });
    const failed = store.enqueueLesson(g.id, c, null, false, false, { auto: true });
    store.updateQueueItem(failed.id, { state: "failed", message: "No model" });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: c, status: "planned" }, { due: true })).toEqual({ state: "failed", message: "No model", itemId: failed.id });
    const waiting = store.enqueueLesson(g.id, d, null, false, false, { auto: true });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: d, status: "planned" }, { due: true })).toEqual({ state: "waiting", message: "Waiting for its turn", itemId: waiting.id });
    // A ready lesson is the answer even when an older planner item for it failed.
    const e = concept(g.id, "Heat");
    const failedOld = store.enqueueLesson(g.id, e, null, false, false, { auto: true });
    store.updateQueueItem(failedOld.id, { state: "failed", message: "Old failure" });
    const ready = store.createSession(g.id, "h", { goalId: g.id, focus: { conceptId: e, title: "Heat" } }, true);
    store.updateSession(ready, { status: "ready", preparedAt: true });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: e, status: "planned" }, { due: true })).toEqual({ state: "ready" });
  });

  it("says nothing when a class isn't due to be made yet, and says what waits on readings", () => {
    const g = goal("Art");
    const a = concept(g.id, "Line");
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: a, status: "planned" }, { due: false })).toBeUndefined();
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: a, status: "planned" }, { due: true })).toEqual({ state: "waiting", message: "Waiting to be made" });
    store.db.run(
      "INSERT INTO course_resources (goal_id, concept_id, position, address, status, pages) VALUES (?, ?, 0, 'https://course.test/reading.pdf', 'waiting', NULL)",
      g.id,
      a,
    );
    expect(readingsOf(store, g.id, a)).toMatchObject({ waiting: true, sites: ["course.test"], count: 1 });
    expect(lessonStatus(store, { goalId: g.id, goalSlug: g.slug, conceptId: a, status: "planned" }, { due: true })).toMatchObject({
      state: "waiting",
      message: "Readings not downloaded",
      readings: { sites: ["course.test"], count: 1 },
    });
  });

  it("lists the next seven days for Prepare my week, what can't be made, reading sites and count", () => {
    const g = goal("Design");
    const a = concept(g.id, "Line");
    const b = concept(g.id, "Shape");
    const big = concept(g.id, "Whole studio");
    store.db.run("UPDATE concepts SET big = 1 WHERE id = ?", big);
    store.db.run("INSERT INTO course_resources (goal_id, concept_id, position, address, status, pages) VALUES (?, ?, 0, 'https://books.test/line.pdf', 'waiting', NULL)", g.id, a);
    // Shape is outside the window on this week's plan, so leave it out of the first check by having the same days.
    void b;
    const preview = prepareWeekPreview(store, store.currentLearner()!.id, NOW, cfg({ prepareWindow: "off" }));
    expect(preview.from).toBe("2026-12-14");
    expect(preview.to).toBe("2026-12-20");
    // Line waits on readings (can be built after downloading); the big topic can't be made ahead.
    const line = preview.classes.find((c) => c.conceptId === a)!;
    expect(line.toBuild).toBe(true);
    expect(line.readings.sites).toEqual(["books.test"]);
    const whole = preview.classes.find((c) => c.conceptId === big)!;
    expect(whole).toBeDefined();
    expect(whole.cannot).toMatch(/big topic/i);
    expect(whole.toBuild).toBe(false);
    expect(preview.sites).toContain("books.test");
  });

  it("counts a queued lesson waiting for its turn as already being prepared (BA3)", () => {
    const g = goal("Writing");
    const c = concept(g.id, "Scene");
    const row = store.enqueueLesson(g.id, c, null, false, false, { auto: true, explicit: true });
    store.updateQueueItem(row.id, { state: "waiting" });
    const preview = prepareWeekPreview(store, store.currentLearner()!.id, NOW, cfg({ prepareWindow: "off" }));
    const scene = preview.classes.find((x) => x.conceptId === c)!;
    expect(scene.status).toMatchObject({ state: "waiting", message: "Waiting for its turn" });
    expect(scene.toBuild).toBe(false);
    expect(preview.toBuild).toBe(0);
  });
});
