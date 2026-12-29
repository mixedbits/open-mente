import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig, type Config } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { SessionScheduler } from "../session/scheduler.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { budgetStatus } from "./budget.ts";
import { DEFAULT_PROFILES, DEFAULT_SESSION_CALLS, estimateCalls, estimatePlan, estimateSession, estimateSessionWithLesson, estimateTestMessage, sessionsFor, TEST_MESSAGE } from "./estimate.ts";
import { LOOK_MAY_ADD_INPUT, LOOK_MAY_ADD_OUTPUT } from "../draw/figure-look.ts";
import { FIGURE_OUTPUT_TOKENS, LESSON_FIGURE_LOOKS, LESSON_FIGURE_RULE_TOKENS, LESSON_FIGURES_MOST, SUBJECT_GUIDANCE_TOKENS } from "../draw/figure-rule.ts";
import { UsageLedger } from "./ledger.ts";
import type { ModelCallRecord } from "./scope.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

const cfg = (raw: unknown = {}): Config => ConfigSchema.parse(raw);
const NOW = new Date("2026-12-15T12:00:00Z");

let home: string;
let store: Store;
let ledger: UsageLedger;
let config: Config;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-estimate-"));
  store = new Store(statePath(home));
  config = cfg({ models: { primary: "anthropic/claude-opus-5-5", roles: { drill: "ollama/qwen3-vl:8b" } } });
  ledger = new UsageLedger(store.db, { config: async () => config, now: () => NOW });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const call = (r: Partial<ModelCallRecord>, ts = NOW.toISOString()) =>
  ledger.record({ provider: "anthropic", model: "claude-opus-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, durationMs: 1, status: "ok", fallback: false, ...r }, ts);

describe("estimates", () => {
  it("prices a roadmap build with the planner's model, from defaults until there's history", async () => {
    const e = await estimatePlan({ db: store.db, config });
    expect(e.calibrated).toBe(false);
    expect(e.models.planner).toBe("anthropic/claude-opus-5-5");
    const one = (DEFAULT_PROFILES.plan.input * 4 + DEFAULT_PROFILES.plan.output * 20) / 1e6;
    expect(e.costUsd![0]).toBeCloseTo(one * 0.6); // one call, low spread
    expect(e.costUsd![1]).toBeCloseTo(one * 2 * 1.8); // a repair round, high spread
  });

  it("prices tokens read from or written to the cache at their own rates (RT1)", async () => {
    const question = { purpose: "tutor" as const, calls: [1, 1] as [number, number], wholeInput: 1000 };
    const sent = await estimateCalls({ db: store.db, config }, [{ ...question, wholeInput: 51_000, cache: { read: 0, write: 0 } }]);
    const written = await estimateCalls({ db: store.db, config }, [{ ...question, cache: { read: 0, write: 50_000 } }]);
    const read = await estimateCalls({ db: store.db, config }, [{ ...question, cache: { read: 50_000, write: 0 } }]);
    // Claude Opus 5.5: $4 a million in, $5 written to the cache, $0.20 read from it; the same tokens each time.
    const output = DEFAULT_PROFILES.tutor.output * 20;
    expect(sent.costUsd![0]).toBeCloseTo(((51_000 * 4 + output) / 1e6) * 0.6);
    expect(written.costUsd![0]).toBeCloseTo(((1000 * 4 + 50_000 * 5 + output) / 1e6) * 0.6);
    expect(read.costUsd![0]).toBeCloseTo(((1000 * 4 + 50_000 * 0.2 + output) / 1e6) * 0.6);
    expect(read.tokens).toEqual(sent.tokens);
    // Known from the last call: counted as it is, and only the rest strays.
    const known = await estimateCalls({ db: store.db, config }, [{ ...question, cache: { read: 50_000, write: 0, measured: true } }]);
    const rest = 1000 + DEFAULT_PROFILES.tutor.output;
    expect(known.tokens).toEqual([Math.round(50_000 + rest * 0.6), Math.round(50_000 + rest * 1.8)]);
    expect(known.costUsd![1]).toBeCloseTo((50_000 * 0.2 + (1000 * 4 + output) * 1.8) / 1e6);
  });

  it("counts input a call carries only sometimes at the high end alone (the sketch help, SK2)", async () => {
    const reply = { purpose: "tutor" as const, calls: [1, 1] as [number, number] };
    const usual = await estimateCalls({ db: store.db, config }, [reply]);
    const maybe = await estimateCalls({ db: store.db, config }, [{ ...reply, mayAddInput: 1000 }]);
    expect(maybe.tokens[0]).toBe(usual.tokens[0]);
    expect(maybe.tokens[1]).toBe(usual.tokens[1] + Math.round(1000 * 1.8));
    expect(maybe.costUsd![0]).toBeCloseTo(usual.costUsd![0]);
    // Claude Opus 5.5: $4 a million in.
    expect(maybe.costUsd![1]).toBeCloseTo(usual.costUsd![1] + ((1000 * 4) / 1e6) * 1.8);
  });

  it("calibrates to the learner's own calls once there are a few", async () => {
    for (let i = 0; i < 3; i++) await call({ purpose: "plan", input: 1000, output: 1000 });
    const e = await estimatePlan({ db: store.db, config });
    expect(e.calibrated).toBe(true);
    expect(e.tokens).toEqual([Math.round(2000 * 0.8), Math.round(2000 * 2 * 1.3)]);
  });

  it("splits a session across roles: local drills are free, unknown prices make the cost unknown", async () => {
    const session = await estimateSession({ db: store.db, config });
    // A goal with a course document (D97): the pages each lesson reads are counted, once (the lesson call only).
    const withPages = await estimateSession({ db: store.db, config }, [1, 1], 2000);
    expect(withPages.tokens[1]).toBeGreaterThan(session.tokens[1]);
    // (The high end allows for the lesson being asked for twice, and for the spread of a first estimate.)
    expect(withPages.tokens[1] - session.tokens[1]).toBeLessThanOrEqual(2000 * 3);
    expect(withPages.tokens[0] - session.tokens[0]).toBeGreaterThan(0);
    expect(session.models).toMatchObject({ tutor: "anthropic/claude-opus-5-5", drill: "ollama/qwen3-vl:8b" });
    expect(session.costUsd![0]).toBeGreaterThan(0);
    // The model on this computer is named as the free one, so the page can say what the price is for.
    expect(session.free).toEqual(["ollama/qwen3-vl:8b"]);
    const unknown = await estimateSession({ db: store.db, config: cfg({ models: { primary: "openai/gpt-x" } }) });
    expect(unknown.costUsd).toBeNull();
    expect(unknown.unpriced).toEqual(["openai/gpt-x"]);
  });

  it("learns calls per session from finished sessions", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Stats", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    for (let i = 0; i < 2; i++) {
      const id = store.createSession(goal.id, `h${i}`, {});
      store.updateSession(id, { status: "done" });
      await call({ purpose: "lesson", sessionId: id, input: 100, output: 100 });
      if (i === 0) await call({ purpose: "tutor", sessionId: id, input: 100, output: 100 });
    }
    const e = await estimateSession({ db: store.db, config });
    // lesson ×1 and tutor ×0–1 only; no practice or grading in these sessions. Two calls each are
    // too few to calibrate the per-call profile, so those stay at their defaults (high spread 1.8).
    const per = (p: keyof typeof DEFAULT_PROFILES) => DEFAULT_PROFILES[p].input + DEFAULT_PROFILES[p].output;
    expect(e.tokens).toEqual([Math.round(per("lesson") * 0.6), Math.round((per("lesson") + per("tutor")) * 1.8)]);
  });

  it("turns remaining hours into a range of sessions", () => {
    expect(sessionsFor(30, 60)).toEqual([27, 38]);
    expect(sessionsFor(0, 60)).toEqual([0, 0]);
  });

  it("counts the call that works a lesson's check answers out again (LQ2)", async () => {
    expect(DEFAULT_SESSION_CALLS.proofs).toEqual([0, 2]);
    const ctx = { db: store.db, config };
    const session = await estimateSession(ctx);
    const rest = Object.entries(DEFAULT_SESSION_CALLS)
      .filter(([purpose]) => purpose !== "proofs")
      .map(([purpose, calls]) => ({ purpose: purpose as keyof typeof DEFAULT_PROFILES, calls: calls!, ...(purpose === "tutor" ? { among: "lesson" as const } : {}) }));
    const without = await estimateCalls(ctx, rest);
    const one = DEFAULT_PROFILES.proofs.input + DEFAULT_PROFILES.proofs.output;
    expect(session.costUsd![0]).toBe(without.costUsd![0]); // no answer check on a lesson without problems (low end)
    expect(session.tokens[1] - without.tokens[1]).toBeCloseTo(one * 2 * 1.8, -1);
  });
});

describe("budget", () => {
  it("warns at 80% and stops background spending at 100% of this month", async () => {
    await call({ input: 1e6 }, "2026-11-30T12:00:00Z"); // last month: $4, not counted
    await call({ input: 1e6 }); // $4 this month
    expect(budgetStatus(store.db, config, "UTC", NOW)).toMatchObject({ state: "none", spentUsd: 4, backgroundAllowed: true });
    expect(budgetStatus(store.db, cfg({ ...config, usage: { monthlyBudgetUsd: 10 } }), "UTC", NOW)).toMatchObject({ state: "ok", fraction: 0.4 });
    expect(budgetStatus(store.db, cfg({ ...config, usage: { monthlyBudgetUsd: 5 } }), "UTC", NOW)).toMatchObject({ state: "warning", backgroundAllowed: true });
    expect(budgetStatus(store.db, cfg({ ...config, usage: { monthlyBudgetUsd: 4 } }), "UTC", NOW)).toMatchObject({ state: "reached", backgroundAllowed: false });
    expect(budgetStatus(store.db, cfg({ ...config, usage: { prepareAhead: false } }), "UTC", NOW)).toMatchObject({ backgroundAllowed: false, prepareWindow: "off" });
    expect(budgetStatus(store.db, cfg({ ...config, usage: { prepareWindow: "week" } }), "UTC", NOW)).toMatchObject({ backgroundAllowed: true, prepareWindow: "week" });
  });

  it("the scheduler prepares nothing in the background when it isn't allowed", async () => {
    const prepared: string[] = [];
    const preparer = { isPreparing: () => false, isFresh: () => false, prepare: async (id: string) => void prepared.push(id) } as unknown as SessionPreparer;
    store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: NOW.getUTCDay(), start: "18:00", minutes: 60 }] });
    const goal = store.createGoal({ kind: "competence", statement: "Stats", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(goal.id, { title: "Means", pack: "math", masteryCriteria: "Compute a mean" });
    let allowed = false;
    const sched = new SessionScheduler(store, preparer, () => NOW, () => allowed);
    expect(sched.due()).toEqual([goal.id]);
    await sched.tick();
    expect(prepared).toEqual([]);
    allowed = true;
    await sched.tick();
    expect(prepared).toEqual([goal.id]);
  });
});

describe("estimate & budget API", () => {
  let server: Server;
  let base: string;
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  beforeEach(async () => {
    await saveConfig(config, home);
    store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 90 }] });
    server = createGateway({ token: TEST_TOKEN, home, store, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }), now: () => NOW, streamer: { streamSimple: () => (async function* () {})() } });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
  });

  it("estimates a goal's next actions; the roadmap needs a plan", async () => {
    const created = await (await send("POST", "/api/goals", { kind: "competence", statement: "Learn statistics", weeklyHours: 3, targetLevel: "working", mode: "relaxed" })).json();
    const e = await (await send("GET", `/api/goals/${created.goal.slug}/estimate`)).json();
    expect(e.plan.costUsd[0]).toBeGreaterThan(0);
    expect(e.session.tokens[0]).toBeGreaterThan(0);
    expect(e.roadmap).toBeNull();
  });

  it("previews model choices before they're saved", async () => {
    const cheap = await (await send("POST", "/api/usage/estimate", { roles: { planner: "anthropic/claude-haiku-5-5" } })).json();
    const saved = await (await send("POST", "/api/usage/estimate", {})).json();
    expect(cheap.plan.models.planner).toBe("anthropic/claude-haiku-5-5");
    expect(cheap.plan.costUsd[1]).toBeLessThan(saved.plan.costUsd[1] / 10);
  });

  it("estimates every kind of action that calls a model, for the models that would do it", async () => {
    const { actions } = await (await send("GET", "/api/usage/actions")).json();
    for (const k of ["tutor", "grade", "appeal", "teach", "teachAnswer", "simplify", "reexplain", "finish", "lower", "sorting", "session", "plan"]) {
      expect(actions[k].tokens[1], k).toBeGreaterThan(0);
    }
    // Grading uses the grader model; a tutor reply the tutor (and the grader for graded-work checks).
    expect(Object.keys(actions.grade.models)).toEqual(["grader"]);
    expect(actions.tutor.models.tutor).toBeTruthy();
  });

  it("saves the budget and prepare-ahead settings", async () => {
    const r = await (await send("PUT", "/api/usage/settings", { monthlyBudgetUsd: 20, prepareAhead: false })).json();
    expect(r).toMatchObject({ budgetUsd: 20, state: "ok", prepareAhead: false, backgroundAllowed: false });
    expect((await loadConfig(home)).usage).toMatchObject({ monthlyBudgetUsd: 20, prepareAhead: false });
    const w = await (await send("PUT", "/api/usage/settings", { prepareWindow: "3d" })).json();
    expect(w).toMatchObject({ prepareWindow: "3d", backgroundAllowed: true });
    expect((await loadConfig(home)).usage).toMatchObject({ prepareWindow: "3d" });
    await send("PUT", "/api/usage/settings", { monthlyBudgetUsd: null });
    expect((await (await send("GET", "/api/usage/budget")).json()).state).toBe("none");
  });
});

describe("roadmap estimates", () => {
  it("are narrower per session than one session's range, since extremes even out", async () => {
    const one = await estimateSession({ db: store.db, config });
    const forty = await estimateSession({ db: store.db, config }, [40, 40]);
    const ratio = (e: { tokens: [number, number] }) => e.tokens[1] / e.tokens[0];
    expect(ratio(forty)).toBeLessThan(ratio(one));
    expect(ratio(forty)).toBeCloseTo(1.8 / 0.6, 5); // only the per-call spread remains
  });
});

describe("the test message sent when connecting a model (T7)", () => {
  it("is priced at the model's list price, from a short reply up to the whole budget", async () => {
    const e = await estimateTestMessage({ config: cfg() }, "anthropic", "claude-opus-5-5");
    expect(e.tokens).toEqual([TEST_MESSAGE.input + TEST_MESSAGE.shortestReply, TEST_MESSAGE.input + TEST_MESSAGE.maxOutput]);
    expect(e.costUsd).not.toBeNull();
    expect(e.costUsd![0]).toBeGreaterThan(0);
    expect(e.costUsd![1]).toBeGreaterThan(e.costUsd![0]);
    expect(e.unpriced).toEqual([]);
    expect(e.free).toEqual([]);
    expect(e.models).toEqual({ tutor: "anthropic/claude-opus-5-5" });
  });

  it("costs nothing on a model on this computer, even before it is saved", async () => {
    const e = await estimateTestMessage({ config: cfg() }, "ollama", "qwen3-vl:8b");
    expect(e.costUsd).toEqual([0, 0]);
    expect(e.free).toEqual(["ollama/qwen3-vl:8b"]);
  });

  it("names a model with no price instead of guessing one", async () => {
    const e = await estimateTestMessage({ config: cfg() }, "openai", "a-model-with-no-list-price");
    expect(e.costUsd).toBeNull();
    expect(e.unpriced).toEqual(["openai/a-model-with-no-list-price"]);
  });

  it("uses a price the learner set", async () => {
    const e = await estimateTestMessage({ config: cfg({ usage: { prices: { "openai/a-model-with-no-list-price": { input: 1, output: 2 } } } }) }, "openai", "a-model-with-no-list-price");
    expect(e.costUsd![1]).toBeCloseTo((TEST_MESSAGE.input * 1 + TEST_MESSAGE.maxOutput * 2) / 1e6);
  });
});

describe("a lesson that draws figures (FE4)", () => {
  const lessonCalls = DEFAULT_SESSION_CALLS.lesson!;
  /** The high end of a lesson's looks: one at each of its figures, each with the subject's guidance (D166). */
  const looksMost = async () => {
    const looks = await estimateCalls({ db: store.db, config }, [{ purpose: "figure_look", calls: [0, LESSON_FIGURE_LOOKS], mayAddInput: LOOK_MAY_ADD_INPUT + SUBJECT_GUIDANCE_TOKENS, mayAddOutput: LOOK_MAY_ADD_OUTPUT }]);
    return looks.tokens[1];
  };

  it("counts the figure rule, its figures and a look at each, only when the lesson draws", async () => {
    const plain = await estimateSession({ db: store.db, config });
    const drawn = await estimateSession({ db: store.db, config }, [1, 1], 0, true);
    // Low end: the rule's text in each lesson's input; high end: that, the figures written and their looks.
    expect(drawn.tokens[0] - plain.tokens[0]).toBeCloseTo(lessonCalls[0] * 0.6 * LESSON_FIGURE_RULE_TOKENS, -1);
    const most = lessonCalls[1] * 1.8 * (LESSON_FIGURE_RULE_TOKENS + LESSON_FIGURES_MOST * FIGURE_OUTPUT_TOKENS) + (await looksMost());
    expect(drawn.tokens[1] - plain.tokens[1]).toBeCloseTo(most, -1);
    expect(drawn.costUsd![1]).toBeGreaterThan(plain.costUsd![1]);
  });

  it("with a writer's prompt of a known length, adds only the figures and their looks (the rule is in the prompt)", async () => {
    const plain = await estimateSessionWithLesson({ db: store.db, config }, 9000);
    const drawn = await estimateSessionWithLesson({ db: store.db, config }, 9000, true);
    expect(drawn.tokens[0]).toBe(plain.tokens[0]);
    expect(drawn.tokens[1] - plain.tokens[1]).toBeCloseTo(lessonCalls[1] * 1.8 * LESSON_FIGURES_MOST * FIGURE_OUTPUT_TOKENS + (await looksMost()), -1);
  });
});
