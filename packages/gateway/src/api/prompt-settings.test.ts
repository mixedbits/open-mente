import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Assessments } from "../assessment/assessments.ts";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { practicePack } from "../packs/registry.ts";
import { PLANNER_SYSTEM } from "../planner/prompt.ts";
import { promptKind } from "../prompts/kinds.ts";
import { renderTemplate, templateHash, type TemplatePiece } from "../prompts/template.ts";
import { createGateway, listen } from "../server.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { LessonQueue } from "../session/queue.ts";
import { mainPromptOf, recordById } from "../state/build-records.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import type { PromptPiece } from "./prompts.ts";
import { whyNotStudyable } from "./session.ts";
import { worksheetBuilder } from "./worksheet-make.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// Settings → Prompts (PX5): a kind's instructions changed for every later fresh build of it, never for checks, and put back.

const HISTORY = practicePack("history")!.system;
/** What the changed history practice instructions say, besides the app's. */
const MINE = "Every question is about the provinces, not Paris.";

/** What each call was sent, in order. */
let sent: { system: string; user: string }[] = [];
let n = 0;
const streamer: Streamer = {
  streamSimple: (_m, c: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      const system = c.systemPrompt ?? "";
      const user = String(c.messages[0]!.content);
      sent.push({ system, user });
      yield { type: "text_delta", delta: "```json\n" + JSON.stringify(replyTo(system, user)) + "\n```" };
      yield { type: "done", reason: "stop", message: { usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } } } as StreamEvent;
    })(),
};

function replyTo(system: string, user: string): unknown {
  if (system.includes("You suggest sources")) return { sources: [{ kind: "text", title: `Doyle, The French Revolution ${++n}`, note: "The standard account.", concepts: [1], locator: null }] };
  const concept = /Concept: (.*)/.exec(user)?.[1];
  return { items: [0, 1, 2].map(() => ({ type: "short", prompt: `Explain question ${++n} about ${concept}.`, rubric: ["Names a cause", "Explains it"], solution: "A model answer.", hints: [], difficulty: 2 })) };
}

let home: string;
let store: Store;
let server: Server;
let base: string;
let assessments: Assessments;
let queue: LessonQueue;
let goal: Goal;
let conceptId: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-prompt-settings-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  goal = store.createGoal({ kind: "competence", statement: "French Revolution", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  conceptId = store.addConcept(goal.id, { title: "Old Regime", pack: "history", masteryCriteria: "Explain the Old Regime" });
  const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
  assessments = new Assessments({ store, streamer, resolve });
  const preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, {
    studyable: (g, c) => whyNotStudyable(store, g, c),
    buildPlan: async () => ({ type: "cancelled" }),
    buildWorksheet: worksheetBuilder({ store, streamer, home }),
    buildCheckpoint: async () => {
      throw new Error("not in these tests");
    },
    gapMs: 0,
  });
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, assessments, preparer, lessonQueue: queue });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  queue.stop();
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});
beforeEach(async () => {
  await queue.settled();
  sent = [];
});

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const post = (path: string, body: unknown = {}) => send("POST", path, body);
/** When a kind was changed, as an editor opened now has it (null: the app's). */
const openedAt = async (kind: string) => (await loadConfig(home)).prompts[kind]?.changedAt ?? null;
const save = async (kind: string, pieces: unknown) => send("PUT", `/api/prompt-settings/${kind}`, { pieces, changedAt: await openedAt(kind) });
const putBackKind = async (kind: string) => send("DELETE", `/api/prompt-settings/${kind}`, { changedAt: await openedAt(kind) });
const getJson = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
const sseDone = (text: string) => JSON.parse(/event: done\ndata: (.*)\n/.exec(text)?.[1] ?? "null");

type KindView = { id: string; readOnly: boolean; app: TemplatePiece[]; variants?: { label: string; app: TemplatePiece[] }[]; yours: { pieces: TemplatePiece[]; changedAt: string; updated: boolean; base: TemplatePiece[] } | null };
const kinds = async () => (await getJson<{ kinds: KindView[]; worksheets: string; checks: string }>("/api/prompt-settings")).kinds;
const kindOf = async (id: string) => (await kinds()).find((k) => k.id === id)!;

type RecordRow = { id: number; how: string; steps: string };
const latest = (kind: string) => store.db.get<RecordRow>("SELECT * FROM build_records WHERE kind = ? ORDER BY id DESC LIMIT 1", kind)!;
const stepsOf = (record: RecordRow) => JSON.parse(record.steps) as { kind: string; system?: string; template?: unknown }[];

/** The app's history practice instructions with a line added after the part that asks for the form. */
function historyChanged(): TemplatePiece[] {
  const app = promptKind("practice_history")!.app;
  return app.map((piece, i) => (i === app.length - 1 && "text" in piece ? { text: `${piece.text}\n- ${MINE}` } : piece));
}
const practise = async () => sseDone(await (await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2 })).text());

describe("Settings → Prompts lists every kind (PX5)", () => {
  it("lists each kind with the app's instructions, checks read only with each subject's, and nothing changed yet", async () => {
    const all = await kinds();
    expect(all.map((k) => k.id)).toEqual(expect.arrayContaining(["plan", "extension", "lesson", "practice_math", "practice_history", "practice_art", "space_goals", "suggestions", "syllabus", "checks", "check_questions"]));
    expect(all.every((k) => k.yours === null)).toBe(true);
    expect(renderTemplate((await kindOf("plan")).app)).toBe(PLANNER_SYSTEM);
    const checks = await kindOf("checks");
    expect(checks.readOnly).toBe(true);
    expect(checks.variants!.map((v) => v.label)).toContain("History");
    expect(renderTemplate(checks.variants!.find((v) => v.label === "History")!.app)).toBe(HISTORY);
    expect((await kindOf("check_questions")).readOnly).toBe(true);
  });
});

describe("a kind's instructions changed in Settings (PX5)", () => {
  let sameFrom: number;

  it("builds fresh with the app's until changed, and its record says so", async () => {
    await practise();
    expect(sent[0]!.system).toBe(HISTORY);
    const record = latest("practice");
    sameFrom = record.id;
    expect(stepsOf(record)[0]!.template).toEqual({ whose: "app", kind: "practice_history", name: "history practice" });
  });

  it("is used by fresh practice from then on, and its record says whose and when", async () => {
    const saved = await save("practice_history", historyChanged());
    expect(saved.status).toBe(200);
    const view = (await saved.json()) as KindView;
    expect(view.yours).toMatchObject({ updated: false, pieces: historyChanged() });
    expect(view.yours!.base).toEqual(promptKind("practice_history")!.app);

    await practise();
    expect(sent[0]!.system).toBe(`${HISTORY}\n- ${MINE}`);
    const step = stepsOf(latest("practice"))[0]!;
    expect(step.template).toEqual({ whose: "yours", kind: "practice_history", name: "history practice", changedAt: view.yours!.changedAt });
  });

  it("is the fresh prompt the editor opens with, and an edit starts from it", async () => {
    const fresh = await getJson<{ system: PromptPiece[] }>(`/api/prompts/practice?goal=${goal.slug}&concept=${conceptId}&start=fresh`);
    expect(fresh.system.map((p) => ("text" in p ? p.text : "")).join("")).toContain(MINE);
  });

  it("leaves Same as last time sending the prompt that was stored", async () => {
    const stored = mainPromptOf(recordById(store.db, sameFrom)!)!;
    sseDone(await (await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2, prompt: { how: "same", fromRecordId: sameFrom } })).text());
    expect(sent[0]!.system).toBe(stored.system);
    expect(sent[0]!.system).not.toContain(MINE);
    // A build with a prompt chosen says no template: it sent what was stored.
    expect(stepsOf(latest("practice"))[0]!.template).toBeUndefined();
  });

  it("is used by a worksheet made through the queue", async () => {
    const { worksheet } = sseDone(await (await post(`/api/goals/${goal.slug}/worksheets`, { conceptIds: [conceptId], count: 3 })).text());
    expect(sent[0]!.system).toContain(MINE);
    sent = [];
    const res = await post("/api/lesson-queue/worksheet/again", { worksheet: worksheet.id });
    const { item } = (await res.json()) as { item: { id: string } };
    await queue.settled();
    expect(sent[0]!.system).toContain(MINE);
    queue.remove(item.id);
  });

  it("is never used for a check: a starting-point check is written with the app's instructions", async () => {
    await assessments.create(goal, "diagnostic", null, await loadConfig(home), () => {}, undefined, true);
    expect(sent.length).toBeGreaterThan(0);
    for (const call of sent) expect(call.system).not.toContain(MINE);
    expect(sent[0]!.system).toBe(HISTORY);
    expect(stepsOf(latest("checkpoint")).some((s) => s.template !== undefined)).toBe(false);
  });

  it("is used for a kind's direct route too (suggested resources), and is that kind's only", async () => {
    const app = promptKind("suggestions")!.app;
    const changed = [...app, { text: "\n- Prefer books in French." }];
    expect((await save("suggestions", changed)).status).toBe(200);
    expect((await post(`/api/goals/${goal.slug}/library/suggest`)).status).toBe(200);
    expect(sent[0]!.system).toBe(`${renderTemplate(app)}\n- Prefer books in French.`);
    expect(sent[0]!.system).not.toContain(MINE);
  });

  it("is shown as the planner's fresh prompt in the editor", async () => {
    const app = promptKind("plan")!.app;
    expect((await save("plan", [{ text: "Plan briefly.\n\n" }, ...app])).status).toBe(200);
    const fresh = await getJson<{ system: PromptPiece[] }>(`/api/prompts/plan?goal=${goal.slug}&start=fresh`);
    expect(fresh.system.map((p) => ("text" in p ? p.text : "")).join("")).toBe(`Plan briefly.\n\n${PLANNER_SYSTEM}`);
  });

  it("Put the app's back: fresh builds use the app's again", async () => {
    const res = await putBackKind("practice_history");
    expect(((await res.json()) as KindView).yours).toBeNull();
    expect((await kindOf("practice_history")).yours).toBeNull();
    expect((await loadConfig(home)).prompts.practice_history).toBeUndefined();
    await practise();
    expect(sent[0]!.system).toBe(HISTORY);
  });

  it("saving the app's own instructions keeps nothing", async () => {
    expect((await save("practice_history", promptKind("practice_history")!.app)).status).toBe(200);
    expect((await loadConfig(home)).prompts.practice_history).toBeUndefined();
  });
});

describe("an update that changes the app's instructions (PX5)", () => {
  it("says so when the app's no longer hash to what they were when changed, with them to compare", async () => {
    const old: TemplatePiece[] = [{ text: "The app's old writer instructions." }];
    const config = await loadConfig(home);
    const pieces = [{ text: "Mine." }];
    await saveConfig({ ...config, prompts: { ...config.prompts, practice_math: { pieces, changedAt: "2026-12-01T00:00:00.000Z", baseHash: templateHash(old), base: old } } }, home);
    const math = await kindOf("practice_math");
    expect(math.yours).toMatchObject({ updated: true, base: old, pieces });
    // Saved again, it is changed from the app's of now: no longer said to be behind.
    await save("practice_math", pieces);
    expect((await kindOf("practice_math")).yours).toMatchObject({ updated: false, base: math.app });
    await putBackKind("practice_math");
  });

  it("a changed template with a part the app no longer has, or a kind it no longer has, still loads and builds", async () => {
    const config = await loadConfig(home);
    const history = historyChanged();
    const stale = [...history, { slot: "an old part" }];
    await saveConfig({ ...config, prompts: { ...config.prompts, practice_history: { pieces: stale, changedAt: "2026-12-01T00:00:00.000Z", baseHash: "0".repeat(64), base: history }, gone_kind: { pieces: [{ text: "x" }], changedAt: "2026-12-01T00:00:00.000Z", baseHash: "0".repeat(64), base: [] } } }, home);
    expect((await kinds()).some((k) => k.id === "gone_kind")).toBe(false);
    await practise();
    expect(sent[0]!.system).toBe(`${HISTORY}\n- ${MINE}`);
    await putBackKind("practice_history");
  });
});

describe("saving a kind's instructions is checked (PX5)", () => {
  const put = (kind: string, body: object) => send("PUT", `/api/prompt-settings/${kind}`, { changedAt: null, ...body });
  const lesson = () => promptKind("lesson")!.app;

  it("refuses a kind the app doesn't have, and a check's", async () => {
    expect((await put("nothing", { pieces: [{ text: "x" }] })).status).toBe(404);
    expect((await put("checks", { pieces: [{ text: "x" }] })).status).toBe(400);
    expect((await put("check_questions", { pieces: [{ text: "x" }] })).status).toBe(400);
    expect((await putBackKind("checks")).status).toBe(400);
  });

  it("refuses a part the kind doesn't have, one used twice, empty instructions and malformed pieces", async () => {
    expect((await put("lesson", { pieces: [...lesson(), { slot: "nope" }] })).status).toBe(400);
    expect((await put("lesson", { pieces: [...lesson(), { slot: "math rules" }] })).status).toBe(400);
    expect((await put("plan", { pieces: [{ text: "  " }] })).status).toBe(400);
    expect((await put("lesson", { pieces: [{ text: "x", material: "y" }] })).status).toBe(400);
    expect((await put("lesson", { pieces: [] })).status).toBe(400);
  });

  it("keeps a lesson's parts for check questions as the app's: none removed, changed, repeated or added", async () => {
    const app = lesson();
    const lockedAt = app.findIndex((p) => p.locked && "text" in p);
    const without = app.filter((_, i) => i !== lockedAt);
    const changed = app.map((p, i) => (i === lockedAt && "text" in p ? { ...p, text: `${p.text} Or none.` } : p));
    const twice = [...app, app[lockedAt]!];
    const slotGone = app.filter((p) => !("slot" in p && p.slot === "check rules"));
    const mine = [...app, { text: "\n- Mine.", locked: true }];
    for (const pieces of [without, changed, twice, slotGone, mine]) {
      const res = await put("lesson", { pieces });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("locked");
    }
    expect((await loadConfig(home)).prompts.lesson).toBeUndefined();
  });

  it("caps its length and the request's size", async () => {
    expect((await put("lesson", { pieces: [{ text: "x".repeat(60_000) }, { text: "y".repeat(60_000) }] })).status).toBe(413);
    expect((await put("lesson", { pieces: [{ text: "x".repeat(600_000) }] })).status).toBe(413);
    expect((await loadConfig(home)).prompts.lesson).toBeUndefined();
  });

  it("keeps a lesson's slots it was given, or leaves one out", async () => {
    const without = lesson().filter((p) => !("slot" in p && p.slot === "picture rules"));
    expect((await put("lesson", { pieces: without })).status).toBe(200);
    expect((await kindOf("lesson")).yours!.pieces).toEqual(without);
    await putBackKind("lesson");
  });
});

describe("saving from two places (PX5)", () => {
  it("keeps both of two saves of different kinds made at once", async () => {
    const plan = [{ text: "Plan briefly.\n\n" }, ...promptKind("plan")!.app];
    const suggestions = [...promptKind("suggestions")!.app, { text: "\n- Books only." }];
    const [a, b] = await Promise.all([save("plan", plan), save("suggestions", suggestions)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const prompts = (await loadConfig(home)).prompts;
    expect(prompts.plan?.pieces).toEqual(plan);
    expect(prompts.suggestions?.pieces).toEqual(suggestions);
    await putBackKind("plan");
    await putBackKind("suggestions");
  });

  it("refuses a save or a put back from an editor opened before another change", async () => {
    const opened = await openedAt("practice_math");
    expect((await save("practice_math", [{ text: "Mine." }])).status).toBe(200);
    const stale = await send("PUT", "/api/prompt-settings/practice_math", { pieces: [{ text: "Other." }], changedAt: opened });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { message: string }).message).toBe("Changed elsewhere; reload to see it.");
    expect((await send("DELETE", "/api/prompt-settings/practice_math", { changedAt: opened })).status).toBe(409);
    expect((await loadConfig(home)).prompts.practice_math?.pieces).toEqual([{ text: "Mine." }]);
    expect((await putBackKind("practice_math")).status).toBe(200);
  });
});
