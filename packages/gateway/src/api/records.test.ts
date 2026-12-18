import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { recordCodeStep, withBuildRecord } from "../models/build-record.ts";
import { resolveProvider } from "../models/providers.ts";
import { streamText, type StreamEvent, type Streamer } from "../models/runtime.ts";
import { runPlanBuild } from "../planner/run-build.ts";
import { DraftSchema } from "../planner/draft.ts";
import { createGateway, listen } from "../server.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { LessonQueue } from "../session/queue.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";
import { whyNotStudyable } from "./session.ts";
import type { RecordView } from "./records.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// How a lesson or a roadmap was made (PX1): recorded as it is built, kept when it is saved, read by the page.

const LESSON = JSON.stringify({
  title: "Osmosis",
  intro: "An introduction.",
  sections: [{ heading: "Idea", body: "The idea, explained." }],
  keyIdeas: ["The key idea"],
  cards: [{ front: "What is the key idea?", back: "The key idea" }],
  checkQuestions: [{ question: "Why does it work this way?", rubric: ["Because of the idea"] }],
});
const DRAFT = JSON.stringify(
  DraftSchema.parse({
    summary: "Vectors first, then matrices, then eigen-things.",
    capstone: { description: "Implement PCA from scratch.", rubric: ["Correct SVD", "Clear explanation"] },
    concepts: [
      { key: "vectors", title: "Vectors", masteryCriteria: "Add, scale, dot product", estHours: 3, pack: "math" },
      { key: "matrices", title: "Matrices", masteryCriteria: "Multiply and invert", estHours: 5, pack: "math", prereqs: ["vectors"] },
      { key: "eigen", title: "Eigenvalues", masteryCriteria: "Find eigenpairs of 3x3 matrices", estHours: 6, pack: "math", prereqs: ["matrices"] },
    ],
    milestones: [
      { title: "Foundations", conceptKeys: ["vectors", "matrices"], checkpoint: "Compute with vectors and matrices" },
      { title: "Spectral", conceptKeys: ["eigen"], checkpoint: "Find and interpret eigenpairs" },
    ],
  }),
);

/** What the model writes next, call by call; then the lesson. "fail": every call fails. */
let replies: string[] = [];
let failing = false;
const streamer: Streamer = {
  streamSimple: () =>
    (async function* (): AsyncGenerator<StreamEvent> {
      if (failing) throw new Error("The model is out of service.");
      yield { type: "text_delta", delta: replies.shift() ?? LESSON };
      yield { type: "done", reason: "stop", message: { usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } } } as StreamEvent;
    })(),
};

let home: string;
let store: Store;
let preparer: SessionPreparer;
let server: Server;
let base: string;
let goalId: string;
let conceptId: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-records-api-"));
  // A price for the model, so a step's cost can be told.
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" }, usage: { prices: { "ollama/a": { input: 1, output: 2 } } } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 30 }] });
  const goal = store.createGoal({ kind: "competence", statement: "Biology basics", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
  goalId = goal.id;
  conceptId = store.addConcept(goal.id, { title: "Osmosis", pack: "general", masteryCriteria: "Explain osmosis" });
  preparer = new SessionPreparer({ store, streamer, home });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});
beforeEach(() => {
  replies = [];
  failing = false;
});

const target = { provider: resolveProvider("ollama")!, modelId: "a", apiKey: "local" };
const lessonOn = async () => (await preparer.prepare(goalId, undefined, conceptId)).id;
const read = async (path: string) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: (await res.json()) as { versions: { version: number; model: string }[]; current: number | null; record: RecordView | null } };
};

describe("recording a build (PX1)", () => {
  it("writes down each model call inside it, with its prompt, reply and tokens, and each check by code", async () => {
    const context = { systemPrompt: "Be brief.", messages: [{ role: "user" as const, content: "Say hi.", timestamp: 0 }] };
    const { steps } = await withBuildRecord(async () => {
      await withUsage({ purpose: "lesson" }, () => streamText(streamer, target, context, () => {}));
      recordCodeStep("Prove the worked examples", "1 of 1 proved right by code.");
      return null;
    });
    expect(steps).toEqual([
      { kind: "model", label: "Write the lesson", purpose: "lesson", model: "ollama/a", system: "Be brief.", messages: [{ role: "user", text: "Say hi." }], reply: LESSON, tokens: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, status: "ok" },
      { kind: "code", label: "Prove the worked examples", found: "1 of 1 proved right by code." },
    ]);
    // Outside a build nothing is written down.
    recordCodeStep("Nowhere", "nothing");
    await streamText(streamer, target, context, () => {});
  });

  it("keeps a lesson's record when it is saved, and the page reads its steps with their text and cost", async () => {
    const sessionId = await lessonOn();
    const { status, body } = await read(`/api/records/lesson/${sessionId}`);
    expect(status).toBe(200);
    expect(body.versions.map((v) => [v.version, v.model])).toEqual([[1, "ollama/a"]]);
    expect(body.current).toBe(1);
    const [main] = body.record!.steps;
    expect(main).toMatchObject({ kind: "model", label: "Write the lesson", model: "ollama/a", tokens: { input: 100, output: 50 }, costUsd: 0.0002 });
    expect(main?.kind === "model" && main.system).toMatch(/\S/);
    expect(main?.kind === "model" && main.messages[0]!.text).toContain("Osmosis");
    // The reply isn't sent to the page.
    expect(main).not.toHaveProperty("reply");
    expect(body.record!.steps.some((s) => s.kind === "code" && s.label === "Prove the check questions")).toBe(true);
    expect(body.record).toMatchObject({ version: 1, calls: 1, costUsd: 0.0002 });
  });

  it("counts a lesson's versions on its concept; the versions alone, or another one, can be asked for", async () => {
    const sessionId = await lessonOn();
    const versions = (await read(`/api/records/lesson/${sessionId}?steps=0`)).body;
    expect(versions.record).toBeNull();
    expect(versions.current).toBe(versions.versions[0]!.version);
    expect(versions.versions.length).toBeGreaterThan(1);
    const older = versions.versions[1]!.version;
    expect((await read(`/api/records/lesson/${sessionId}?version=${older}`)).body.record!.version).toBe(older);
    expect((await read(`/api/records/lesson/${sessionId}?version=99`)).status).toBe(404);
  });

  it("keeps nothing of a build that failed, and has nothing to say of a lesson with no record", async () => {
    const before = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM build_records")!.n;
    failing = true;
    await expect(lessonOn()).rejects.toThrow();
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM build_records")!.n).toBe(before);
    expect((await read("/api/records/lesson/no-such-session")).body).toEqual({ versions: [], current: null, record: null });
  });

  it("keeps a roadmap's record with its repairs and its checks, counted on its goal", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Linear algebra", weeklyHours: 6, targetLevel: "proficient", mode: "strict", language: "en" });
    replies = ["not a roadmap", DRAFT];
    const end = await runPlanBuild({ store, streamer, home }, await loadConfig(home), goal, null, new AbortController().signal, () => {});
    expect(end.type).toBe("done");
    const planId = end.type === "done" ? end.plan.id : 0;
    const { body } = await read(`/api/records/plan/${planId}`);
    expect(body.record!.steps.map((s) => [s.kind, s.label])).toEqual([
      ["model", "Write the roadmap"],
      ["code", "Check the roadmap"],
      ["model", "Write the roadmap"],
      ["code", "Check the roadmap"],
    ]);
    const [, firstCheck, , lastCheck] = body.record!.steps;
    expect(firstCheck?.kind === "code" && firstCheck.found).toMatch(/Asked to repair it\.$/);
    expect(lastCheck?.kind === "code" && lastCheck.found).toBe("The draft can be read, and its checks pass.");
  });

  it("is read for the learner shown only", async () => {
    const sessionId = await lessonOn();
    const ada = store.db.get<{ id: string }>("SELECT id FROM learners WHERE current = 1")!.id;
    store.switchLearner(store.addLearner({ name: "Grace", language: "en", timezone: "UTC", slots: [] }).id);
    expect((await read(`/api/records/lesson/${sessionId}`)).body.versions).toEqual([]);
    store.switchLearner(ada);
  });
});

describe("the queue's Model output from the record (PX1)", () => {
  it("shows a built lesson's calls after the app was started again", async () => {
    const studyable = (g: string, c: string) => whyNotStudyable(store, g, c);
    const first = new LessonQueue(store, preparer, { studyable, buildPlan: async () => ({ type: "cancelled" }), gapMs: 0 });
    first.start();
    const other = store.addConcept(goalId, { title: "Diffusion", pack: "general", masteryCriteria: "Explain diffusion" });
    const item = first.add(goalId, other, null);
    await first.settled();
    first.stop();
    expect(store.queueItem(item.id).state).toBe("ready");
    // Started again: nothing is held in memory, and the record says what the calls were sent and wrote.
    const again = new LessonQueue(store, preparer, { studyable, buildPlan: async () => ({ type: "cancelled" }), gapMs: 0 });
    expect(again.output(item.id)).toBeNull();
    const kept = again.keptOutput(item.id)!;
    expect(kept.ended).toBe(true);
    expect(kept.calls[0]).toMatchObject({ id: 1, purpose: "lesson", model: "ollama/a", text: LESSON, state: "done" });
    expect(kept.calls[0]!.prompt.messages[0]!.text).toContain("Diffusion");
  });

  it("has nothing for an item no longer in the queue (the route then sends nothing kept, and ends)", async () => {
    const queue = new LessonQueue(store, preparer, { studyable: (g, c) => whyNotStudyable(store, g, c), buildPlan: async () => ({ type: "cancelled" }), gapMs: 0 });
    expect(queue.keptOutput("no-such-item")).toBeNull();
  });
});
