import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { advisorMessages } from "../goal/advisor.ts";
import { goalMessages } from "../goal/tutor.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { abortOnClose } from "./http.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// Stop (TS1): the browser drops the request, the model call is cancelled, and nothing of the turn is kept.

let home: string;
let store: Store;
let server: Server;
let base: string;
let ledger: UsageLedger;
/** What each model call was sent. */
let asked: string[];
/** The next call writes a few words, then waits until it is stopped. */
let hang: boolean;
/** Called once a hanging call has written its first words. */
let onStarted: () => void;
/** Calls that saw their signal abort. */
let cancelled: number;
/** While set, the next call writes a few words, then waits for it before it finishes (JB1: the page leaves meanwhile). */
let holdReply: Promise<void> | null;

/** Resolves when the signal aborts. */
const abortOf = (signal: AbortSignal | undefined) =>
  new Promise<void>((resolve) => {
    if (!signal || signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });

const streamer: Streamer = {
  streamSimple: (_m, c: Context, options) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      const content = c.messages[0]!.content;
      asked.push(typeof content === "string" ? content : "");
      if (holdReply) {
        const held = holdReply;
        holdReply = null;
        yield { type: "text_delta", delta: "The first words, " };
        onStarted();
        await held;
        yield { type: "text_delta", delta: "and the rest." };
        yield { type: "done", reason: "stop" };
        return;
      }
      if (hang) {
        hang = false;
        yield { type: "text_delta", delta: "The first words" };
        onStarted();
        await abortOf(options?.signal);
        cancelled++;
        throw new Error("Request was aborted.");
      }
      const goalTutor = (c.systemPrompt ?? "").includes("on the page of one of their learning goals");
      yield { type: "text_delta", delta: goalTutor ? JSON.stringify({ reply: "A finished answer." }) : "A finished answer." };
      yield { type: "done", reason: "stop" };
    })(),
};

beforeEach(async () => {
  asked = [];
  hang = false;
  cancelled = 0;
  holdReply = null;
  home = await mkdtemp(join(tmpdir(), "om-stop-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  ledger = new UsageLedger(store.db, { config: () => loadConfig(home) });
  setUsageRecorder(ledger.recorder);
  const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
  const preparer = new SessionPreparer({ store, streamer, home, resolve });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, ledger });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  setUsageRecorder(null);
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const post = (path: string, body: unknown, signal?: AbortSignal) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });

/**
 * Ask, and press Stop once the model has started: the request is dropped, as the browser drops it, and where the turn is
 * the gateway's (JB1) Stop is said to it at `stopPath`. Resolves once the gateway has finished with the stopped turn.
 */
async function askThenStop(path: string, body: unknown, stopPath?: string): Promise<void> {
  hang = true;
  const started = new Promise<void>((r) => (onStarted = r));
  const stop = new AbortController();
  const pending = post(path, body, stop.signal)
    .then((r) => r.text())
    .catch(() => null);
  await started;
  stop.abort();
  if (stopPath) await post(stopPath, {});
  await pending;
  // The model call ends as cancelled, and is in the usage ledger like any other (what it spent is counted): one call, no more.
  await vi.waitFor(async () => {
    await ledger.flush();
    expect(ledger.calls()).not.toHaveLength(0);
  });
  await new Promise((r) => setTimeout(r, 30));
  await ledger.flush();
  expect(ledger.calls().map((c) => c.status)).toEqual(["cancelled"]);
  expect(cancelled).toBe(1);
}

describe("a request dropped before the gateway listened for it", () => {
  /** A response as Node gives it: `close` when the connection goes, and `destroyed` once it has gone. */
  const response = (destroyed: boolean) => Object.assign(new EventEmitter(), { destroyed }) as unknown as ServerResponse;

  it("is stopped at once when the connection had already closed while the body and config were read", () => {
    expect(abortOnClose(response(true)).signal.aborted).toBe(true);
  });

  it("is stopped when the connection closes later, and not before", () => {
    const open = response(false);
    const abort = abortOnClose(open);
    expect(abort.signal.aborted).toBe(false);
    open.emit("close");
    expect(abort.signal.aborted).toBe(true);
  });
});

describe("Stop: the model call is cancelled and nothing is kept", () => {
  it("the lesson's tutor keeps neither the question nor a part of the reply, and the next question has no orphan before it", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(goal.id, { title: "Chain rule", pack: "math", masteryCriteria: "Differentiate compositions" });
    const id = store.createSession(goal.id, "h", { goalId: goal.id, focus: null, remediation: [], minutes: 60, plan: {}, practiceCount: 0, mode: "relaxed", nextSlot: null });
    store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: null, itemIds: [], models: {}, rejectedPractice: 0 } });

    await askThenStop(`/api/sessions/${id}/ask`, { question: "A question I stop" }, `/api/sessions/${id}/ask/stop`);
    expect(store.tutorMessages(id)).toEqual([]);

    expect(await (await post(`/api/sessions/${id}/ask`, { question: "Why multiply?" })).text()).toContain("event: done");
    expect(store.tutorMessages(id).map((m) => m.text)).toEqual(["Why multiply?", "A finished answer."]);
    expect(asked.at(-1)).not.toContain("A question I stop");
  });

  it("the lesson's tutor about graded work: stopped while the reply is written to be checked, so no check runs", async () => {
    const goal = store.createGoal({ kind: "course", statement: "Writing 101", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en", integrity: "feedback" });
    store.addConcept(goal.id, { title: "Thesis statements", pack: "writing", masteryCriteria: "Write an arguable thesis" });
    const id = store.createSession(goal.id, "h", { goalId: goal.id, focus: null, remediation: [], minutes: 60, plan: {}, practiceCount: 0, mode: "relaxed", nextSlot: null });
    store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: null, itemIds: [], models: {}, rejectedPractice: 0 } });
    const journal = store.journal(goal.id).length;

    await askThenStop(`/api/sessions/${id}/ask`, { question: "Is my thesis arguable?", graded: true }, `/api/sessions/${id}/ask/stop`);
    expect(asked).toHaveLength(1); // the checker was never called
    expect(store.tutorMessages(id)).toEqual([]);
    expect(store.journal(goal.id)).toHaveLength(journal);
  });

  it("the advisor keeps nothing", async () => {
    await askThenStop("/api/advisor", { question: "What should I learn next?" });
    expect(advisorMessages(store, store.currentLearner()!.id)).toEqual([]);
  });

  it("the tutor beside practice stops its model call", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Algebra", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    await askThenStop(`/api/goals/${goal.slug}/practice/ask`, { question: "Where do I start?" });
    expect(asked).toHaveLength(1);
  });

  it("the goal's tutor, asked without streaming, notices the request dropped and keeps nothing", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Linear algebra", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    await askThenStop(`/api/goals/${goal.slug}/tutor`, { question: "Why are matrices first?" });
    expect(goalMessages(store, goal.id)).toEqual([]);

    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "And then?" })).json();
    expect(messages.map((m: { text: string }) => m.text)).toEqual(["And then?", "A finished answer."]);
    expect(asked.at(-1)).not.toContain("Why are matrices first?");
  });
});

describe("leaving the page doesn't stop the lesson's tutor (JB1)", () => {
  it("the reply is finished and kept after the connection drops, and the page that comes back finds it", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(goal.id, { title: "Chain rule", pack: "math", masteryCriteria: "Differentiate compositions" });
    const id = store.createSession(goal.id, "h", { goalId: goal.id, focus: null, remediation: [], minutes: 60, plan: {}, practiceCount: 0, mode: "relaxed", nextSlot: null });
    store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: null, itemIds: [], models: {}, rejectedPractice: 0 } });
    let release!: () => void;
    holdReply = new Promise((r) => (release = r));
    const started = new Promise<void>((r) => (onStarted = r));
    const leave = new AbortController();
    const pending = post(`/api/sessions/${id}/ask`, { question: "Why multiply?" }, leave.signal)
      .then((r) => r.text())
      .catch(() => null);
    await started;
    leave.abort();
    await pending;
    const { turn } = await (await fetch(`${base}/api/sessions/${id}/ask/turn`)).json();
    expect(turn).toMatchObject({ state: "running", asked: "Why multiply?" });
    release();
    await vi.waitFor(() => expect(store.tutorMessages(id).map((m) => m.text)).toEqual(["Why multiply?", "The first words, and the rest."]));
    await ledger.flush();
    expect(ledger.calls().map((c) => c.status)).toEqual(["ok"]);
    expect(cancelled).toBe(0);
  });
});
