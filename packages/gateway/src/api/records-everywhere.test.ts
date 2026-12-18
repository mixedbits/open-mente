import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { Assessments } from "../assessment/assessments.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import type { RecordView } from "./records.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// How the rest of what a model makes was made (PX2): a batch of problems, a worksheet, a check, suggested resources.

// Multiple-choice options keep the order they were written in: the key check below answers 1.
beforeEach(() => void vi.spyOn(Math, "random").mockReturnValue(0.999));

/** Writes multiple-choice questions (answer: option 1), passes their key check, and suggests two resources. "failing": every call fails. */
let n = 0;
let failing = false;
/** Suggest the same resource each time: once it is in the library, a call adds nothing. */
let suggestSame = false;
const streamer: Streamer = {
  streamSimple: (_m, c: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      if (failing) throw new Error("The model is out of service.");
      const sys = c.systemPrompt ?? "";
      const user = String(c.messages[0]!.content);
      let reply: unknown;
      if (sys.includes("careful subject expert")) reply = { answers: [...user.matchAll(/^\d+\. /gm)].map(() => 1) };
      else if (sys.includes("You suggest sources")) {
        const title = suggestSame ? "Schama, Citizens" : `Doyle, The Oxford History of the French Revolution ${++n}`;
        reply = { sources: [{ kind: "text", title, note: "The standard account.", concepts: [1], locator: null }, { kind: "video", title: `${title}: the lectures`, note: "Clear.", concepts: [1], locator: null }] };
      }
      else reply = { items: [0, 1, 2].map(() => ({ type: "choice", prompt: `Question ${++n} about ${/Concept: (.*)/.exec(user)?.[1]}?`, options: ["wrong", "right", "also wrong"], correct: 1, solution: "Because it is right.", difficulty: 2 })) };
      yield { type: "text_delta", delta: "```json\n" + JSON.stringify(reply) + "\n```" };
      yield { type: "done", reason: "stop", message: { usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } } } as StreamEvent;
    })(),
};

let home: string;
let store: Store;
let server: Server;
let base: string;
let assessments: Assessments;
let goal: Goal;
let conceptId: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-records-everywhere-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  goal = store.createGoal({ kind: "competence", statement: "French Revolution", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  conceptId = store.addConcept(goal.id, { title: "Old Regime", pack: "history", masteryCriteria: "Explain the Old Regime" });
  assessments = new Assessments({ store, streamer, resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, assessments });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});
beforeEach(() => {
  failing = false;
});

const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const sseDone = (text: string) => JSON.parse(/event: done\ndata: (.*)\n/.exec(text)?.[1] ?? "null");
const read = async (path: string) => (await (await fetch(`${base}/api/records/${path}`)).json()) as { versions: { version: number; model: string }[]; current: number | null; record: RecordView | null };
const labels = (record: RecordView | null) => (record?.steps ?? []).map((s) => `${s.kind} ${s.label}`);
const count = () => store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM build_records")!.n;

describe("how practice problems were made (PX2)", () => {
  let recordId: number;

  it("keeps each batch's record, with the call that wrote it, the key check and what code checked; its problems say which batch they are", async () => {
    const { items } = sseDone(await (await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2 })).text());
    expect(items).toHaveLength(3);
    recordId = items[0].recordId;
    expect(items.every((i: { recordId: number }) => i.recordId === recordId)).toBe(true);
    const { versions, record } = await read(`practice/${recordId}`);
    expect(versions.map((v) => [v.version, v.model])).toEqual([[1, "ollama/test"]]);
    expect(labels(record)).toEqual(["model Write the problems", "code Read the problems", "code Check each problem", "model Check the answer keys", "code Check the answer keys", "code Keep the problems"]);
    expect(record!.steps.find((s) => s.label === "Keep the problems")).toMatchObject({ found: "3 of 3 problems asked for were kept." });
    const main = record!.steps[0]!;
    expect(main.kind === "model" && main.messages[0]!.text).toContain("Old Regime");
    // The practice page knows each problem's batch.
    const page = await (await fetch(`${base}/api/concepts/${conceptId}/practice`)).json();
    expect(page.items.map((i: { recordId: number }) => i.recordId)).toEqual([recordId, recordId, recordId]);
  });

  it("gives the next batch its own record", async () => {
    const { items } = sseDone(await (await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2 })).text());
    expect(items[0].recordId).not.toBe(recordId);
    expect((await read(`practice/${items[0].recordId}`)).versions).toHaveLength(1);
  });

  it("keeps nothing of a batch that failed", async () => {
    const before = count();
    failing = true;
    expect(await (await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2 })).text()).toContain("event: error");
    expect(count()).toBe(before);
  });

  it("is read only for the learner shown", async () => {
    const ada = store.currentLearner()!.id;
    const other = store.addLearner({ name: "Grace", language: "en", timezone: "UTC", slots: [] });
    store.switchLearner(other.id);
    expect(await read(`practice/${recordId}`)).toEqual({ versions: [], current: null, record: null });
    store.switchLearner(ada);
    expect((await read(`practice/${recordId}`)).versions).toHaveLength(1);
  });
});

describe("how a worksheet, a check and suggested resources were made (PX2)", () => {
  it("keeps a worksheet's record, every batch of it in one, and it goes when the worksheet is deleted", async () => {
    const { worksheet } = sseDone(await (await post(`/api/goals/${goal.slug}/worksheets`, { conceptIds: [conceptId], count: 3 })).text());
    const { versions, record } = await read(`worksheet/${worksheet.id}`);
    expect(versions).toHaveLength(1);
    expect(labels(record)).toContain("model Write the problems");
    expect(labels(record)).toContain("code Check each problem");
    // The worksheet's problems aren't a practice batch of their own.
    expect(worksheet.items.every((i: { recordId: number | null }) => i.recordId === null)).toBe(true);
    expect((await fetch(`${base}/api/worksheets/${worksheet.id}`, { method: "DELETE", headers: { "content-type": "application/json" } })).status).toBe(200);
    expect((await read(`worksheet/${worksheet.id}`)).versions).toEqual([]);
    // Text no record uses any more went with it.
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM prompt_texts WHERE hash NOT IN (SELECT hash FROM build_record_texts)")!.n).toBe(0);
  });

  it("keeps a check's record once it is open, and nothing of one that couldn't be made", async () => {
    const config = await loadConfig(home);
    const check = await assessments.create(goal, "diagnostic", null, config);
    const { record } = await read(`checkpoint/${check.id}`);
    expect(labels(record)).toEqual(expect.arrayContaining(["model Write the problems", "model Check the answer keys", "code Keep the problems"]));
    const before = count();
    failing = true;
    await expect(assessments.create(goal, "diagnostic", null, config)).rejects.toThrow();
    expect(count()).toBe(before);
  });

  it("keeps each call's suggested resources as a batch, each marked with it; a call that adds nothing keeps nothing", async () => {
    type Suggested = { id: number; status: string; recordId: number | null };
    const suggest = async () => ((await (await post(`/api/goals/${goal.slug}/library/suggest`)).json()) as { sources: Suggested[]; suggested: number });
    await suggest();
    const { sources } = await suggest();
    const suggested = sources.filter((s) => s.status === "suggested");
    expect(suggested).toHaveLength(4);
    const batches = [...new Set(suggested.map((s) => s.recordId))];
    expect(batches).toHaveLength(2);
    // Each call's two, side by side.
    expect(suggested.map((s) => s.recordId)).toEqual([batches[0], batches[0], batches[1], batches[1]]);
    const { versions, record } = await read(`suggestions/${batches[1]}`);
    expect(versions).toHaveLength(1);
    expect(labels(record)).toEqual(["model Suggest resources", "code Leave out what you have"]);
    // The same suggestions again: nothing new, so nothing is kept of the call.
    suggestSame = true;
    expect((await suggest()).suggested).toBe(2);
    const before = count();
    const again = await suggest();
    suggestSame = false;
    expect(again.suggested).toBe(0);
    expect(count()).toBe(before);
  });

  it("goes with its goal, and so does text no other record uses", async () => {
    expect(count()).toBeGreaterThan(0);
    store.deleteGoal(goal.id);
    expect(count()).toBe(0);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM prompt_texts")!.n).toBe(0);
  });
});
