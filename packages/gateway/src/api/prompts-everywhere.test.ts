import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Assessments, KEPT_STARTED } from "../assessment/assessments.ts";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { suggestPrompt } from "../library/library.ts";
import { UNREADABLE_AFTER_EDIT } from "../models/chosen-prompt.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { freshPracticePrompt } from "../packs/practice-prompt.ts";
import { DraftSchema } from "../planner/draft.ts";
import { extensionPrompt, ExtensionSchema } from "../planner/extend.ts";
import { extensionInputs } from "../planner/extend-inputs.ts";
import { timeFit } from "../planner/timefit.ts";
import { createGateway, listen } from "../server.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { LessonQueue } from "../session/queue.ts";
import { recommendPrompt } from "../space/recommend.ts";
import { mainPromptOf, mainPromptsByConcept, recordById, saveBuildRecord } from "../state/build-records.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import type { PromptPiece } from "./prompts.ts";
import { whyNotStudyable } from "./session.ts";
import { conceptsForWorksheet, freshWorksheetPrompts, MakeSchema, worksheetBuilder } from "./worksheet-make.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// The choice of prompt everywhere else (PX4): a concept's practice, a raised target's additions, a space's goals,
// suggested resources, a worksheet made again and a check made again before it is started.

const DRAFT = DraftSchema.parse({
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
});
const EXTENSION = ExtensionSchema.parse({
  summary: "Proofs and abstract vector spaces, on top of the computational core.",
  concepts: [{ key: "spaces", title: "Abstract vector spaces", masteryCriteria: "Prove a set is a subspace", estHours: 6, pack: "math", prereqs: ["matrices"] }],
  milestones: [{ title: "Beyond computation", conceptKeys: ["spaces"], checkpoint: "Prove subspace facts" }],
});

/** An edit with this in it makes the model answer with something that can't be read. */
const BREAK = "BREAK THE FORM";
/** What each call was sent, in order. */
let sent: { system: string; user: string }[] = [];
/** Run as a call is made, once: something that happens while a build is under way. */
let duringCall: (() => void) | null = null;
let n = 0;
const streamer: Streamer = {
  streamSimple: (_m, c: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      const system = c.systemPrompt ?? "";
      const user = String(c.messages[0]!.content);
      sent.push({ system, user });
      const during = duringCall;
      duringCall = null;
      during?.();
      yield { type: "text_delta", delta: user.includes(BREAK) ? "Not what was asked for." : "```json\n" + JSON.stringify(replyTo(system, user)) + "\n```" };
      yield { type: "done", reason: "stop", message: { usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } } } as StreamEvent;
    })(),
};

function replyTo(system: string, user: string): unknown {
  if (system.includes("You suggest sources")) return { sources: [{ kind: "text", title: `Doyle, The French Revolution ${++n}`, note: "The standard account.", concepts: [1], locator: null }] };
  if (system.includes("decide what to study")) {
    const section = /<<<section (.+?) \(\d+ words\)/.exec(user)?.[1] ?? "";
    return { background: [{ title: `Learn the background ${++n}`, why: "The document assumes it.", sections: [section], hours: 3 }], ideas: [] };
  }
  if (system.includes("raised their target level")) return EXTENSION;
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
let otherConcept: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-prompts-everywhere-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  goal = store.createGoal({ kind: "competence", statement: "French Revolution", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  conceptId = store.addConcept(goal.id, { title: "Old Regime", pack: "history", masteryCriteria: "Explain the Old Regime" });
  otherConcept = store.addConcept(goal.id, { title: "Estates-General", pack: "history", masteryCriteria: "Explain the Estates-General" });
  const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
  assessments = new Assessments({ store, streamer, resolve });
  const preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, {
    studyable: (g, c) => whyNotStudyable(store, g, c),
    buildPlan: async () => ({ type: "cancelled" }),
    buildWorksheet: worksheetBuilder({ store, streamer, home }),
    buildCheckpoint: async (goalId, milestoneId, signal, onProgress, prompt) =>
      assessments.create(store.getGoal(goalId), milestoneId ? "checkpoint" : "diagnostic", milestoneId, await loadConfig(home), onProgress, signal, true, prompt ?? null),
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

const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const postJson = async <T>(path: string, body: unknown = {}) => {
  const res = await post(path, body);
  return { status: res.status, body: (await res.json()) as T };
};
const getJson = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
const sseDone = (text: string) => JSON.parse(/event: done\ndata: (.*)\n/.exec(text)?.[1] ?? "null");
const sseError = (text: string) => JSON.parse(/event: error\ndata: (.*)\n/.exec(text)?.[1] ?? "null") as { message: string } | null;

type RecordRow = { id: number; how: string; from_record_id: number | null; steps: string };
const latest = (kind: string) => store.db.get<RecordRow>("SELECT * FROM build_records WHERE kind = ? ORDER BY id DESC LIMIT 1", kind)!;
/** A record's main step's first call, as it was sent; null when none is marked. */
function mainOf(record: RecordRow): { system: string; user: string } | null {
  const prompt = mainPromptOf(recordById(store.db, record.id)!);
  return prompt && { system: prompt.system, user: prompt.user };
}
/** A worksheet's or a check's main prompts, one for each concept. */
const mainsOf = (record: RecordRow) => [...mainPromptsByConcept(recordById(store.db, record.id)!).values()];

/** The pieces of a prompt as the editor sends them back, with `change` made to its text. */
function edited(pieces: PromptPiece[], change: (text: string) => string): ({ text: string } | { material: string })[] {
  let changed = false;
  return pieces.map((p) => {
    if (!("text" in p)) return { material: p.material };
    if (changed) return { text: p.text };
    changed = true;
    return { text: change(p.text) };
  });
}
type ToEdit = { available: boolean; reason?: string; recordId: number | null; system: PromptPiece[]; user: PromptPiece[]; noEdit: string | null };

async function until(done: () => boolean) {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(done()).toBe(true);
}

describe("5 more problems with the prompt chosen (PX4)", () => {
  const practise = async (body: unknown) => await (await post(`/api/concepts/${conceptId}/practice`, body)).text();

  it("fresh is the prompt it always was: what it sends is what the editor's fresh prompt is", async () => {
    const fresh = freshPracticePrompt(store, conceptId, 2, {})!;
    const done = sseDone(await practise({ count: 5, difficulty: 2 }));
    expect(done.items.length).toBeGreaterThan(0);
    expect(sent[0]).toEqual(fresh);
    expect(latest("practice")).toMatchObject({ how: "fresh", from_record_id: null });
    expect(mainOf(latest("practice"))).toEqual(fresh);
  });

  it("same sends the latest batch's prompt as it was, and later rounds name what was kept", async () => {
    const last = latest("practice");
    const toEdit = await getJson<ToEdit>(`/api/prompts/practice?goal=${goal.slug}&concept=${conceptId}`);
    expect(toEdit).toMatchObject({ available: true, recordId: last.id, noEdit: null });
    const stored = mainOf(last);
    sseDone(await practise({ count: 3, difficulty: 2, prompt: { how: "same", fromRecordId: last.id } }));
    expect(sent[0]).toEqual(stored);
    expect(latest("practice")).toMatchObject({ how: "same", from_record_id: last.id });
  });

  it("edited sends the edit, and an answer that can't be read adds nothing and says why", async () => {
    const fresh = await getJson<ToEdit>(`/api/prompts/practice?goal=${goal.slug}&concept=${conceptId}&start=fresh`);
    const user = edited(fresh.user, (t) => `${t}\nWrite them about Paris.`);
    sseDone(await practise({ count: 3, difficulty: 2, prompt: { how: "edited", fromRecordId: null, system: edited(fresh.system, (t) => t), user } }));
    expect(sent[0]!.user).toContain("Write them about Paris.");
    expect(latest("practice")).toMatchObject({ how: "edited", from_record_id: null });

    const items = store.items(conceptId).length;
    const broken = edited(fresh.user, (t) => `${t}\n${BREAK}`);
    const error = sseError(await practise({ count: 3, difficulty: 2, prompt: { how: "edited", fromRecordId: null, system: edited(fresh.system, (t) => t), user: broken } }));
    expect(error?.message).toBe(UNREADABLE_AFTER_EDIT.practice);
    expect(store.items(conceptId)).toHaveLength(items);
  });

  it("takes a prompt only from this concept's batches, and the learner's", async () => {
    sseDone(await (await post(`/api/concepts/${otherConcept}/practice`, { count: 3, difficulty: 2 })).text());
    const other = latest("practice");
    const res = await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2, prompt: { how: "same", fromRecordId: other.id } });
    expect(res.status).toBe(404);
    const ada = store.currentLearner()!.id;
    const grace = store.addLearner({ name: "Grace", language: "en", timezone: "UTC", slots: [] });
    const hers = store.createGoal({ kind: "competence", statement: "Napoleon", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const herConcept = store.addConcept(hers.id, { title: "Austerlitz", pack: "history", masteryCriteria: "Explain Austerlitz" });
    sseDone(await (await post(`/api/concepts/${herConcept}/practice`, { count: 3, difficulty: 2 })).text());
    const herRecord = latest("practice");
    store.switchLearner(ada);
    expect((await post(`/api/concepts/${conceptId}/practice`, { count: 3, difficulty: 2, prompt: { how: "same", fromRecordId: herRecord.id } })).status).toBe(404);
    expect(grace.id).not.toBe(ada);
  });
});

describe("suggest resources with the prompt chosen (PX4)", () => {
  it("fresh is as before; same sends the latest call's prompt; edited sends the edit; another goal's is refused", async () => {
    const fresh = suggestPrompt(store, goal, {});
    expect((await post(`/api/goals/${goal.slug}/library/suggest`)).status).toBe(200);
    expect(sent[0]).toEqual(fresh);
    const first = latest("suggestions");
    sent = [];
    expect((await post(`/api/goals/${goal.slug}/library/suggest`, { prompt: { how: "same", fromRecordId: first.id } })).status).toBe(200);
    expect(sent[0]).toEqual(fresh);
    expect(latest("suggestions")).toMatchObject({ how: "same", from_record_id: first.id });

    const toEdit = await getJson<ToEdit>(`/api/prompts/suggestions?goal=${goal.slug}&start=fresh`);
    sent = [];
    const user = edited(toEdit.user, (t) => `${t}\nOnly books, please.`);
    expect((await post(`/api/goals/${goal.slug}/library/suggest`, { prompt: { how: "edited", fromRecordId: null, system: edited(toEdit.system, (t) => t), user } })).status).toBe(200);
    expect(sent[0]!.user).toContain("Only books, please.");

    const sources = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM library_sources")!.n;
    const broken = await postJson<{ message: string }>(`/api/goals/${goal.slug}/library/suggest`, { prompt: { how: "edited", fromRecordId: null, system: edited(toEdit.system, (t) => t), user: edited(toEdit.user, (t) => `${t}\n${BREAK}`) } });
    expect(broken).toMatchObject({ status: 502, body: { message: UNREADABLE_AFTER_EDIT.suggestions } });
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM library_sources")!.n).toBe(sources);

    const elsewhere = store.createGoal({ kind: "competence", statement: "Revolutions", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(elsewhere.id, { title: "1848", pack: "history", masteryCriteria: "Explain 1848" });
    expect((await post(`/api/goals/${elsewhere.slug}/library/suggest`, { prompt: { how: "same", fromRecordId: first.id } })).status).toBe(404);
  });
});

describe("a worksheet's Make it again (PX4)", () => {
  let worksheetId: string;

  it("fresh makes the same request as a new worksheet, and the old one stays", async () => {
    const { worksheet } = sseDone(await (await post(`/api/goals/${goal.slug}/worksheets`, { conceptIds: [conceptId], count: 3, wording: "Set in Lyon" })).text());
    worksheetId = worksheet.id;
    const body = MakeSchema.parse({ conceptIds: [conceptId], count: 3, wording: "Set in Lyon" });
    const fresh = freshWorksheetPrompts(store, goal, body, conceptsForWorksheet({ store }, goal, body), {}).get(conceptId)!;
    sent = [];
    const { item } = (await postJson<{ item: { id: string; againOf: string } }>("/api/lesson-queue/worksheet/again", { worksheet: worksheetId })).body;
    expect(item.againOf).toBe(worksheetId);
    await queue.settled();
    const made = store.lessonQueue().find((q) => q.id === item.id)!;
    expect(made.state).toBe("ready");
    expect(made.worksheetId).not.toBe(worksheetId);
    // Asked for as the first was: the same concepts, count and wording.
    expect(sent[0]).toEqual(fresh);
    expect(fresh.user).toContain("Set in Lyon");
    expect(store.worksheet(worksheetId).itemIds).toHaveLength(3);
    expect(store.worksheet(made.worksheetId!).title).toBe(store.worksheet(worksheetId).title);
    queue.remove(item.id);
  });

  it("same sends its concepts' prompts as they were; edited sends the edit; another goal's worksheet's version is refused", async () => {
    const record = store.db.get<RecordRow>("SELECT * FROM build_records WHERE kind = 'worksheet' AND worksheet_id = ?", worksheetId)!;
    const last = await getJson<ToEdit>(`/api/prompts/worksheet?worksheet=${worksheetId}`);
    expect(last).toMatchObject({ available: true, recordId: record.id, noEdit: null });
    sent = [];
    const { item } = (await postJson<{ item: { id: string } }>("/api/lesson-queue/worksheet/again", { worksheet: worksheetId, prompt: { how: "same", fromRecordId: record.id } })).body;
    await queue.settled();
    expect(sent[0]).toEqual(mainsOf(record)[0]);
    expect(latest("worksheet")).toMatchObject({ how: "same", from_record_id: record.id });
    queue.remove(item.id);

    sent = [];
    const user = edited(last.user, (t) => `${t}\nMake them harder.`);
    const again = (await postJson<{ item: { id: string } }>("/api/lesson-queue/worksheet/again", { worksheet: worksheetId, prompt: { how: "edited", fromRecordId: record.id, system: edited(last.system, (t) => t), user } })).body.item;
    await queue.settled();
    expect(sent[0]!.user).toContain("Make them harder.");
    expect(latest("worksheet")).toMatchObject({ how: "edited", from_record_id: record.id });
    queue.remove(again.id);

    const other = store.createGoal({ kind: "competence", statement: "Empire", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const its = store.addConcept(other.id, { title: "Coronation", pack: "history", masteryCriteria: "Explain it" });
    const { worksheet } = sseDone(await (await post(`/api/goals/${other.slug}/worksheets`, { conceptIds: [its], count: 3 })).text());
    expect((await post("/api/lesson-queue/worksheet/again", { worksheet: worksheet.id, prompt: { how: "same", fromRecordId: record.id } })).status).toBe(404);
  });

  it("an edit whose answers can't be read fails in plain words, and adds no worksheet", async () => {
    const fresh = await getJson<ToEdit>(`/api/prompts/worksheet?worksheet=${worksheetId}&start=fresh`);
    const before = store.worksheets(goal.id).length;
    const user = edited(fresh.user, (t) => `${t}\n${BREAK}`);
    const { item } = (await postJson<{ item: { id: string } }>("/api/lesson-queue/worksheet/again", { worksheet: worksheetId, prompt: { how: "edited", fromRecordId: null, system: edited(fresh.system, (t) => t), user } })).body;
    await queue.settled();
    expect(store.lessonQueue().find((q) => q.id === item.id)).toMatchObject({ state: "failed", message: UNREADABLE_AFTER_EDIT.worksheet, promptHow: "edited", againOf: worksheetId });
    expect(store.worksheets(goal.id)).toHaveLength(before);
    // Edit again starts from that edit.
    const again = await getJson<ToEdit>(`/api/prompts/worksheet?worksheet=${worksheetId}&start=item&item=${item.id}`);
    expect(JSON.stringify(again.user)).toContain(BREAK);
    queue.remove(item.id);
  });

  it("a worksheet over several concepts is made again fresh or the same, not edited", async () => {
    const { worksheet } = sseDone(await (await post(`/api/goals/${goal.slug}/worksheets`, { conceptIds: [conceptId, otherConcept], count: 4 })).text());
    const last = await getJson<ToEdit>(`/api/prompts/worksheet?worksheet=${worksheet.id}`);
    expect(last.available).toBe(true);
    expect(last.noEdit).toContain("several concepts");
    const record = latest("worksheet");
    const refused = await post("/api/lesson-queue/worksheet/again", { worksheet: worksheet.id, prompt: { how: "edited", fromRecordId: record.id, system: [{ text: "x" }], user: [{ text: "y" }] } });
    expect(refused.status).toBe(409);
    sent = [];
    const { item } = (await postJson<{ item: { id: string } }>("/api/lesson-queue/worksheet/again", { worksheet: worksheet.id, prompt: { how: "same", fromRecordId: record.id } })).body;
    await queue.settled();
    const users = sent.map((s) => s.user);
    expect(users.some((u) => u.includes("Old Regime"))).toBe(true);
    expect(users.some((u) => u.includes("Estates-General"))).toBe(true);
    queue.remove(item.id);
  });
});

describe("a check's Make a different one (PX4)", () => {
  it("is made fresh or the same before it is started, never edited, and not at all once started", async () => {
    const check = await assessments.create(goal, "diagnostic", null, await loadConfig(home), () => {}, undefined, true);
    const record = latest("checkpoint");
    const last = await getJson<ToEdit>(`/api/prompts/checkpoint?assessment=${check.id}`);
    expect(last).toMatchObject({ available: true, recordId: record.id });
    expect(last.noEdit).toContain("not edited");

    const refused = await postJson<{ error: string }>("/api/lesson-queue/checkpoint/again", { assessment: check.id, prompt: { how: "edited", fromRecordId: record.id, system: [{ text: "x" }], user: [{ text: "y" }] } });
    expect(refused).toMatchObject({ status: 400, body: { error: "not_editable" } });

    sent = [];
    const { item } = (await postJson<{ item: { id: string; againOf: string } }>("/api/lesson-queue/checkpoint/again", { assessment: check.id, prompt: { how: "same", fromRecordId: record.id } })).body;
    expect(item.againOf).toBe(check.id);
    await queue.settled();
    const made = store.lessonQueue().find((q) => q.id === item.id)!;
    expect(made.state).toBe("ready");
    const users = sent.map((s) => s.user);
    for (const prompt of mainsOf(record)) expect(users).toContain(prompt.user);
    expect(latest("checkpoint")).toMatchObject({ how: "same", from_record_id: record.id });
    // The one it replaced is abandoned once the new one is open.
    expect(assessments.get(check.id).status).toBe("abandoned");
    queue.remove(item.id);

    // Once an answer is given, it stays as it is.
    const started = assessments.get(made.assessmentId!);
    const firstItem = assessments.itemIds(started.id)[0]!;
    store.db.run("INSERT INTO attempts (item_id, kind, response, score, correct, ts) VALUES (?, 'answer', '1', 1, 1, ?)", firstItem, new Date().toISOString());
    const after = await postJson<{ error: string }>("/api/lesson-queue/checkpoint/again", { assessment: started.id });
    expect(after).toMatchObject({ status: 409, body: { error: "started" } });
  });
});

describe("a check made again while the one it replaces is started (PX4)", () => {
  it("keeps the started one, answers and all, and doesn't open the new one", async () => {
    const other = store.createGoal({ kind: "competence", statement: "The Terror", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(other.id, { title: "Committee of Public Safety", pack: "history", masteryCriteria: "Explain it" });
    store.addConcept(other.id, { title: "Thermidor", pack: "history", masteryCriteria: "Explain it" });
    const check = await assessments.create(other, "diagnostic", null, await loadConfig(home), () => {}, undefined, true);
    const { item } = (await postJson<{ item: { id: string } }>("/api/lesson-queue/checkpoint/again", { assessment: check.id })).body;
    // While the new one is being written, the learner answers a question of the open one.
    duringCall = () => store.db.run("INSERT INTO attempts (item_id, kind, response, score, correct, ts) VALUES (?, 'answer', '1', 1, 1, ?)", assessments.itemIds(check.id)[0]!, new Date().toISOString());
    await queue.settled();
    expect(store.lessonQueue().find((q) => q.id === item.id)).toMatchObject({ state: "failed", message: KEPT_STARTED });
    expect(assessments.get(check.id).status).toBe("open");
    const opened = store.db.all<{ id: string }>("SELECT id FROM assessments WHERE goal_id = ? AND status = 'open'", other.id);
    expect(opened.map((a) => a.id)).toEqual([check.id]);
    queue.remove(item.id);
  });
});

describe("Recommend again and Propose again with the prompt chosen (PX4)", () => {
  it("recommends a space's goals fresh (the prompt it always was), the same, or edited; an unreadable edit keeps the goals there were", async () => {
    const text = ["# 1 Introduction", "The question this paper asks is how attention can replace recurrence in models that read sequences of words.", "# 2 Method", "We describe the model in detail: its layers, its attention heads and how they are trained on long texts.", "# 3 Results", "The model reads faster and better than the earlier ones on every benchmark that was tried here, by a wide margin."].join("\n\n").repeat(2);
    const { slug } = (await postJson<{ slug: string }>("/api/spaces", { title: "Attention", text, depth: "working" })).body;
    const space = store.getGoal(slug);
    const fresh = recommendPrompt(store, space, {});
    sent = [];
    expect((await post(`/api/goals/${slug}/space/goals`)).status).toBe(201);
    expect(sent[0]).toEqual(fresh);
    const first = latest("space_goals");
    sent = [];
    expect((await post(`/api/goals/${slug}/space/goals`, { prompt: { how: "same", fromRecordId: first.id } })).status).toBe(201);
    expect(sent[0]).toEqual(fresh);
    expect(latest("space_goals")).toMatchObject({ how: "same", from_record_id: first.id });

    const toEdit = await getJson<ToEdit>(`/api/prompts/space_goals?goal=${slug}&start=last`);
    const kept = (await getJson<{ recommended: unknown }>(`/api/goals/${slug}/space/goals`)).recommended;
    const broken = await postJson<{ message: string }>(`/api/goals/${slug}/space/goals`, { prompt: { how: "edited", fromRecordId: toEdit.recordId, system: edited(toEdit.system, (t) => t), user: edited(toEdit.user, (t) => `${t}\n${BREAK}`) } });
    expect(broken).toMatchObject({ status: 502, body: { message: UNREADABLE_AFTER_EDIT.space_goals } });
    expect((await getJson<{ recommended: unknown }>(`/api/goals/${slug}/space/goals`)).recommended).toEqual(kept);
    // Material stays what it was: a section's text can't be typed in.
    expect(toEdit.user.some((p) => "material" in p)).toBe(true);
  });

  it("proposes a raised target's additions fresh (the prompt it always was), the same (with the changes asked for), or edited", async () => {
    const algebra = store.createGoal({ kind: "competence", statement: "Linear algebra", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const plan = store.saveDraftPlan(algebra.id, { draft: DRAFT, timeFit: timeFit({ studyHours: 14, weeklyHours: 6, deadline: null, profileWeeklyHours: 6 }), model: "ollama/test", attempts: 1 });
    store.approvePlan(algebra.id, plan.id);
    const fresh = extensionPrompt(extensionInputs(store, store.getGoal(algebra.id), store.currentPlan(algebra.id)!, "proficient", null, null), {});
    sent = [];
    const propose = async (body: unknown) => sseDone(await (await post(`/api/goals/${algebra.slug}/plan/extend`, body)).text());
    expect((await propose({ targetLevel: "proficient" })).extension).toBeTruthy();
    expect(sent[0]).toEqual(fresh);
    const first = latest("extension");

    sent = [];
    await propose({ targetLevel: "proficient", feedback: "Fewer proofs.", prompt: { how: "same", fromRecordId: first.id } });
    expect(sent[0]!.system).toBe(fresh.system);
    expect(sent[0]!.user.startsWith(fresh.user)).toBe(true);
    expect(sent[0]!.user).toContain("asked for these changes: Fewer proofs.");
    expect(latest("extension")).toMatchObject({ how: "same", from_record_id: first.id });
    // Proposed for another level, it isn't sent again as if for this one.
    expect((await post(`/api/goals/${algebra.slug}/plan/extend`, { targetLevel: "expert", prompt: { how: "same", fromRecordId: first.id } })).status).toBe(409);

    const toEdit = await getJson<ToEdit>(`/api/prompts/extension?goal=${algebra.slug}&level=proficient&start=fresh`);
    sent = [];
    await propose({ targetLevel: "proficient", prompt: { how: "edited", fromRecordId: null, system: edited(toEdit.system, (t) => t), user: edited(toEdit.user, (t) => `${t}\nKeep it short.`) } });
    expect(sent[0]!.user).toContain("Keep it short.");

    const pending = store.pendingExtension(algebra.id)!.id;
    const text = await (await post(`/api/goals/${algebra.slug}/plan/extend`, { targetLevel: "proficient", prompt: { how: "edited", fromRecordId: null, system: edited(toEdit.system, (t) => t), user: edited(toEdit.user, (t) => `${t}\n${BREAK}`) } })).text();
    expect(sseError(text)?.message).toBe(UNREADABLE_AFTER_EDIT.extension);
    expect(store.pendingExtension(algebra.id)!.id).toBe(pending);
  });

  it("refuses a version of another kind or goal for these too", async () => {
    const id = saveBuildRecord(store.db, { kind: "space_goals", goalId: goal.id, subject: goal.id, model: null, steps: [] });
    expect((await post(`/api/goals/${goal.slug}/library/suggest`, { prompt: { how: "same", fromRecordId: id } })).status).toBe(404);
  });
});
