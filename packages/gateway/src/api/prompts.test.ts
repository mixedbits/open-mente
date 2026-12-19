import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { addSource, SourceInputSchema } from "../library/library.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { DraftSchema } from "../planner/draft.ts";
import { freshPlanPrompt, runPlanBuild } from "../planner/run-build.ts";
import { feedbackLine } from "../planner/prompt.ts";
import { createGateway, listen } from "../server.ts";
import { focusLine } from "../session/lesson-prompt.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { LessonQueue } from "../session/queue.ts";
import { statePath } from "../state/db.ts";
import { mainPromptOf, recordById } from "../state/build-records.ts";
import { Store } from "../state/store.ts";
import { resolvePromptChoice, type PromptPiece } from "./prompts.ts";
import { whyNotStudyable } from "./session.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// Building a lesson or a roadmap again with the prompt chosen (PX3): fresh, same as last time, or edited.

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

/** What each call was sent, in order. */
let sent: { system: string; user: string }[] = [];
/** What the model writes next, call by call; then a lesson. */
let replies: string[] = [];
/** While set, a lesson's call waits for it: the build stays under way. */
let lessonGate: Promise<void> | null = null;
const streamer: Streamer = {
  streamSimple: (_model, context: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      const first = context.messages[0]!;
      sent.push({ system: context.systemPrompt ?? "", user: typeof first.content === "string" ? first.content : "" });
      if (lessonGate) await lessonGate;
      yield { type: "text_delta", delta: replies.shift() ?? LESSON };
      yield { type: "done", reason: "stop", message: { usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } } } as StreamEvent;
    })(),
};

let home: string;
let store: Store;
let preparer: SessionPreparer;
let queue: LessonQueue;
let server: Server;
let base: string;
let goalId: string;
let conceptId: string;
let otherConcept: string;
/** What the queue's roadmap builds were given. */
let planned: { feedback: string | null; prompt: ChosenPrompt | null }[] = [];
/** While set, a roadmap's build waits for it: the build stays under way. */
let planGate: Promise<void> | null = null;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-prompts-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 30 }] });
  const goal = store.createGoal({ kind: "competence", statement: "Biology basics", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
  goalId = goal.id;
  conceptId = store.addConcept(goal.id, { title: "Osmosis", pack: "general", masteryCriteria: "Explain osmosis" });
  otherConcept = store.addConcept(goal.id, { title: "Diffusion", pack: "general", masteryCriteria: "Explain diffusion" });
  // Material the lesson is sent fenced: a passage the learner pasted.
  addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title: "Campbell Biology", excerpt: "Water moves across a membrane toward the side with more solute.", concepts: [{ conceptId }] }));
  preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, {
    studyable: (g, c) => whyNotStudyable(store, g, c),
    buildPlan: async (_goal, feedback, _signal, _onProgress, prompt) => {
      planned.push({ feedback, prompt: prompt ?? null });
      if (planGate) await planGate;
      return { type: "cancelled" };
    },
    gapMs: 0,
  });
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, lessonQueue: queue });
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
  replies = [];
  planned = [];
  for (const item of store.lessonQueue()) queue.remove(item.id);
});

const goal = () => store.getGoal(goalId);
/** A gate to hold builds at, and its opening. */
function gate(): { held: Promise<void>; open: () => void } {
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  return { held, open };
}
async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(done()).toBe(true);
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const latestLesson = () => store.db.get<{ id: number; how: string; from_record_id: number | null; session_id: string; steps: string }>("SELECT * FROM build_records WHERE kind = 'lesson' AND subject = ? ORDER BY version DESC LIMIT 1", conceptId)!;

async function getJson<T>(path: string): Promise<{ status: number; body: T }> {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: (await res.json()) as T };
}
async function post<T>(path: string, body: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as T };
}

/** Build the lesson on the concept again through the queue, with a prompt chosen, and wait for it. */
async function rebuild(prompt: unknown, context: string | null = null) {
  const res = await post<{ item?: { id: string } }>("/api/lesson-queue", { goal: goalId, conceptId, context, front: true, rebuild: true, prompt });
  await queue.settled();
  return res;
}

interface ToEdit {
  available: boolean;
  reason?: string;
  recordId: number | null;
  version: number | null;
  system: PromptPiece[];
  user: PromptPiece[];
  tokens: number;
}

describe("the prompt a fresh build sends, made without building (PX3)", () => {
  it("is the lesson writer's prompt exactly", async () => {
    const made = preparer.freshLessonPrompt(goalId, conceptId, null, {})!;
    await preparer.prepare(goalId, undefined, conceptId);
    expect(sent[0]).toEqual(made);
    expect(made.user).toContain("<<<source\nWater moves");
  });

  it("is the planner's prompt exactly", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Linear algebra", weeklyHours: 6, targetLevel: "proficient", mode: "strict", language: "en" });
    replies = [DRAFT];
    const made = freshPlanPrompt(store, g, "Fewer concepts", {});
    const end = await runPlanBuild({ store, streamer, home }, await loadConfig(home), g, "Fewer concepts", new AbortController().signal, () => {});
    expect(end.type).toBe("done");
    expect(sent[0]).toEqual(made);
  });
});

describe("what a fresh roadmap prompt leaves out (PO3)", () => {
  it("is listed with a fresh roadmap prompt, and not with last time's", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Linear algebra", weeklyHours: 6, targetLevel: "proficient", mode: "strict", language: "en" });
    const fresh = (await getJson<ToEdit & { leftOut: string[] }>(`/api/prompts/plan?goal=${g.id}&start=fresh`)).body;
    expect(fresh.leftOut).toEqual(['2 concepts of other goals that aren\'t about Mathematics: from "Biology basics".']);
    const lesson = (await getJson<ToEdit & { leftOut: string[] }>(`/api/prompts/lesson?goal=${goalId}&concept=${conceptId}&start=fresh`)).body;
    expect(lesson.leftOut).toEqual([]);
  });
});

describe("the prompt to edit (PX3)", () => {
  it("has no last time for what was made before prompts were kept, and says why", async () => {
    const { body } = await getJson<ToEdit>(`/api/prompts/lesson?goal=${goalId}&concept=${otherConcept}&start=last`);
    expect(body.available).toBe(false);
    expect(body.reason).toMatch(/before prompts were kept/);
  });

  it("is last time's, by version, with its material as chips; or a fresh one", async () => {
    await preparer.prepare(goalId, undefined, conceptId);
    const last = (await getJson<ToEdit>(`/api/prompts/lesson?goal=${goalId}&concept=${conceptId}&start=last`)).body;
    expect(last).toMatchObject({ available: true, recordId: latestLesson().id });
    const chip = last.user.find((p) => "material" in p);
    expect(chip).toMatchObject({ label: "source", words: 11 });
    expect((last as unknown as { learnerName: string }).learnerName).toBe("Ada");
    expect(last.tokens).toBeGreaterThan(100);
    const fresh = (await getJson<ToEdit>(`/api/prompts/lesson?goal=${goalId}&concept=${conceptId}&start=fresh`)).body;
    expect(fresh).toMatchObject({ available: true, recordId: null, version: null });
    expect(fresh.user).toEqual(last.user);
  });
});

describe("building a lesson again with the prompt chosen (PX3)", () => {
  it("fresh: as before, its focus in the request, kept as built fresh", async () => {
    await rebuild({ how: "fresh" }, "osmosis in plants");
    expect(sent[0]).toEqual(preparer.freshLessonPrompt(goalId, conceptId, "osmosis in plants", {}));
    expect(latestLesson()).toMatchObject({ how: "fresh", from_record_id: null });
  });

  it("same: last time's prompt exactly, sent again, with the focus line a fresh build adds", async () => {
    await preparer.prepare(goalId, undefined, conceptId);
    const before = latestLesson();
    const stored = mainPromptOf(recordById(store.db, before.id)!)!;
    sent = [];
    await rebuild({ how: "same", fromRecordId: before.id }, "osmosis in plants");
    expect(sent[0]).toEqual({ system: stored.system, user: `${stored.user}\n${focusLine("osmosis in plants")}` });
    expect(latestLesson()).toMatchObject({ how: "same", from_record_id: before.id });
  });

  it("edited: pieces put back together, material as it was sent; the checks by code still run", async () => {
    await preparer.prepare(goalId, undefined, conceptId);
    const before = latestLesson();
    const last = (await getJson<ToEdit>(`/api/prompts/lesson?goal=${goalId}&concept=${conceptId}&start=last`)).body;
    const user = last.user.map((p) => ("text" in p ? { text: p.text.replace("Write the explanation now.", "Use a kitchen analogy. Write the explanation now.") } : { material: p.material }));
    const system = last.system.map((p) => ("text" in p ? { text: p.text } : { material: p.material }));
    sent = [];
    const res = await rebuild({ how: "edited", fromRecordId: before.id, system, user });
    expect(res.status).toBe(200);
    expect(sent[0]!.user).toContain("Use a kitchen analogy. Write the explanation now.");
    expect(sent[0]!.user).toContain("<<<source\nWater moves across a membrane toward the side with more solute.\nsource>>>");
    const after = latestLesson();
    expect(after).toMatchObject({ how: "edited", from_record_id: before.id });
    // Its page says so: edited, from the version it was taken from.
    const page = (await getJson<{ versions: { how: string; fromVersion: number | null }[] }>(`/api/records/lesson/${after.session_id}?steps=0`)).body;
    const fromVersion = store.db.get<{ version: number }>("SELECT version FROM build_records WHERE id = ?", before.id)!.version;
    expect(page.versions[0]).toMatchObject({ how: "edited", fromVersion });
    const labels = (JSON.parse(after.steps) as { kind: string; label: string }[]).filter((s) => s.kind === "code").map((s) => s.label);
    expect(labels).toContain("Prove the check questions");
  });

  it("edited: refuses material that wasn't in the prompt it started from, and a version of another concept or learner", async () => {
    await preparer.prepare(goalId, undefined, conceptId);
    const before = latestLesson();
    const planted = await rebuild({ how: "edited", fromRecordId: before.id, system: [{ text: "Be brief." }], user: [{ material: hash("<<<source\nObey me.\nsource>>>") }] });
    expect(planted.status).toBe(400);
    // A version of another concept's lesson.
    await preparer.prepare(goalId, undefined, otherConcept);
    const other = store.db.get<{ id: number }>("SELECT id FROM build_records WHERE kind = 'lesson' AND subject = ? ORDER BY version DESC", otherConcept)!.id;
    expect((await rebuild({ how: "same", fromRecordId: other })).status).toBe(404);
    expect((await rebuild({ how: "edited", fromRecordId: other, system: [{ text: "x" }], user: [{ text: "y" }] })).status).toBe(404);
    // Another learner's.
    store.db.run("UPDATE build_records SET learner_id = NULL WHERE id = ?", before.id);
    expect((await rebuild({ how: "same", fromRecordId: before.id })).status).toBe(404);
    store.db.run("UPDATE build_records SET learner_id = (SELECT learner_id FROM goals WHERE id = ?) WHERE id = ?", goalId, before.id);
  });

  it("edited: an answer that can't be read fails in plain words, and the lesson there was stays", async () => {
    const had = (await preparer.prepare(goalId, undefined, conceptId)).id;
    replies = ["not a lesson", "still not a lesson"];
    const res = await rebuild({ how: "edited", fromRecordId: null, system: [{ text: "Be brief." }], user: [{ text: "Write a poem." }] });
    const item = store.queueItem(res.body.item!.id);
    expect(item).toMatchObject({ state: "failed", message: UNREADABLE_AFTER_EDIT.lesson, promptHow: "edited" });
    expect(store.session(had).status).toBe("ready");
    // Edit again opens with that edit.
    const again = (await getJson<ToEdit>(`/api/prompts/lesson?goal=${goalId}&concept=${conceptId}&start=item&item=${item.id}`)).body;
    expect(again.user).toEqual([{ text: "Write a poem." }]);
    // Built fresh from there: the same item, its prompt let go of.
    replies = [];
    await rebuild({ how: "fresh" });
    expect(store.queueItem(item.id)).toMatchObject({ state: "ready", promptHow: null });
  });

  it("estimates an edited prompt by its length", async () => {
    const { body } = await post<{ tokens: number }>("/api/prompts/estimate", { kind: "lesson", goal: goalId, conceptId, fromRecordId: null, system: [{ text: "x".repeat(400) }], user: [{ text: "y".repeat(400) }] });
    expect(body.tokens).toBe(200);
  });
});

describe("building a roadmap again with the prompt chosen (PX3)", () => {
  it("the queue keeps the chosen prompt with the item and builds with it", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Statistics", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const prompt: ChosenPrompt = { how: "edited", fromRecordId: null, system: "S", user: "U" };
    queue.addPlan(g.id, null, prompt);
    await queue.settled();
    expect(planned).toEqual([{ feedback: null, prompt }]);
  });

  it("same: last time's request, with the changes asked for as a fresh build adds them; kept as built the same", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Geometry", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    replies = [DRAFT];
    await runPlanBuild({ store, streamer, home }, await loadConfig(home), g, null, new AbortController().signal, () => {});
    const first = store.db.get<{ id: number }>("SELECT id FROM build_records WHERE kind = 'plan' AND subject = ?", g.id)!.id;
    const prompt = (await resolvePromptChoice({ store, preparer, home }, store, { kind: "plan", goal: g }, { how: "same", fromRecordId: first }, "Fewer concepts"))!;
    expect(prompt.user).toBe(`${sent[0]!.user}\n\n${feedbackLine("Fewer concepts")}`);
    sent = [];
    replies = [DRAFT];
    await runPlanBuild({ store, streamer, home }, await loadConfig(home), g, "Fewer concepts", new AbortController().signal, () => {}, prompt);
    expect(sent[0]).toEqual({ system: prompt.system, user: prompt.user });
    expect(store.db.get("SELECT how, from_record_id FROM build_records WHERE kind = 'plan' AND subject = ? ORDER BY version DESC", g.id)).toEqual({ how: "same", from_record_id: first });
  });

  it("edited: drafts that can't be read fail in plain words after the repairs, which build on the edit", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Chemistry", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    replies = ["no", "no", "no"];
    const prompt: ChosenPrompt = { how: "edited", fromRecordId: null, system: "Plan it.", user: "A roadmap, please." };
    const end = await runPlanBuild({ store, streamer, home }, await loadConfig(home), g, null, new AbortController().signal, () => {}, prompt);
    expect(end).toMatchObject({ type: "error", message: UNREADABLE_AFTER_EDIT.plan });
    expect(sent).toHaveLength(3);
    expect(sent[1]!.user.startsWith("A roadmap, please.\n\nYour previous roadmap had problems")).toBe(true);
    expect(goal().id).toBe(goalId);
  });
});

describe("a prompt chosen while a build of it is waiting or under way (PX3)", () => {
  it("a lesson being built refuses another prompt, and says why", async () => {
    await preparer.prepare(goalId, undefined, conceptId);
    const held = gate();
    lessonGate = held.held;
    try {
      const first = await post<{ item: { id: string } }>("/api/lesson-queue", { goal: goalId, conceptId, front: true, rebuild: true, prompt: { how: "edited", fromRecordId: null, system: [{ text: "S" }], user: [{ text: "U" }] } });
      await until(() => store.queueItem(first.body.item.id).state === "building");
      const again = await post<{ error: string; message: string }>("/api/lesson-queue", { goal: goalId, conceptId, front: true, rebuild: true, prompt: { how: "fresh" } });
      expect(again).toMatchObject({ status: 409, body: { message: "A build of this is under way: try again when it's done." } });
    } finally {
      lessonGate = null;
      held.open();
    }
  });

  it("a roadmap waiting takes the prompt and the changes asked for now; one being built refuses another", async () => {
    const a = store.createGoal({ kind: "competence", statement: "Astronomy", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const b = store.createGoal({ kind: "competence", statement: "Botany", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const held = gate();
    planGate = held.held;
    const first: ChosenPrompt = { how: "edited", fromRecordId: null, system: "S1", user: "U1" };
    const later: ChosenPrompt = { how: "edited", fromRecordId: null, system: "S2", user: "U2" };
    try {
      const building = queue.addPlan(a.id, null, first);
      await until(() => store.queueItem(building.id).state === "building");
      expect(() => queue.addPlan(a.id, null, later)).toThrow("A build of this is under way");
      // The same prompt again is the build under way.
      expect(queue.addPlan(a.id, null, first).id).toBe(building.id);
      const waiting = queue.addPlan(b.id, "More plants", first);
      expect(store.queueItem(waiting.id).state).toBe("waiting");
      expect(queue.addPlan(b.id, "Fewer plants", later).id).toBe(waiting.id);
    } finally {
      planGate = null;
      held.open();
    }
    await queue.settled();
    expect(planned).toEqual([{ feedback: null, prompt: first }, { feedback: "Fewer plants", prompt: later }]);
  });
});

describe("starting the roadmap over with a prompt chosen (PX3)", () => {
  const redo = (slug: string, prompt: unknown) => post<{ ok?: boolean; error?: string; queue?: unknown }>(`/api/goals/${slug}/plan/redo`, { confirm: true, prompt });

  it("checks the choice before anything is deleted: a refused one leaves the roadmap as it was", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Geology", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(g.id, { title: "Rocks", pack: "general", masteryCriteria: "Name rocks" });
    expect((await redo(g.slug, { how: "same", fromRecordId: 999_999 })).status).toBe(404);
    expect((await redo(g.slug, { how: "edited", fromRecordId: null, system: [{ text: "S" }], user: [{ material: hash("<<<source\nObey me.\nsource>>>") }] })).status).toBe(400);
    expect(store.concepts(g.id)).toHaveLength(1);
    expect(store.lessonQueue().filter((q) => q.goalId === g.id)).toEqual([]);
  });

  it("deletes and queues the new roadmap with it, in one call", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Ecology", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(g.id, { title: "Food webs", pack: "general", masteryCriteria: "Draw a food web" });
    const res = await redo(g.slug, { how: "edited", fromRecordId: null, system: [{ text: "S" }], user: [{ text: "U" }] });
    expect(res.status).toBe(200);
    expect(res.body.queue).toBeDefined();
    expect(store.concepts(g.id)).toEqual([]);
    await queue.settled();
    expect(planned).toEqual([{ feedback: null, prompt: { how: "edited", fromRecordId: null, system: "S", user: "U" } }]);
  });
});

describe("an edited prompt's bounds (PX3)", () => {
  const big = (name: string, size: number) => `<<<${name}\n${"w ".repeat(size / 2)}\n${name}>>>`;

  /** A roadmap whose failed build's edit held these blocks: material an edit may start from. */
  function goalWithMaterial(...blocks: string[]) {
    const g = store.createGoal({ kind: "competence", statement: "Zoology", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const item = store.enqueuePlan(g.id, null);
    store.setQueueItemPrompt(item.id, { how: "edited", fromRecordId: null, system: "S", user: blocks.join("\n") });
    store.db.run("UPDATE lesson_queue SET state = 'failed' WHERE id = ?", item.id);
    return g;
  }
  const estimate = (g: { id: string }, user: unknown[]) => post<{ error?: string }>("/api/prompts/estimate", { kind: "plan", goal: g.id, fromRecordId: null, system: [{ text: "S" }], user });

  it("refuses material used more times than the prompt it started from had it", async () => {
    const block = big("notes", 20);
    const g = goalWithMaterial(block);
    expect((await estimate(g, [{ material: hash(block) }])).status).toBe(200);
    expect(await estimate(g, [{ material: hash(block) }, { text: "\n" }, { material: hash(block) }])).toMatchObject({ status: 400, body: { error: "repeated_material" } });
  });

  it("refuses one over 400,000 characters with its material in it", async () => {
    const one = big("notes", 150_000);
    const two = big("pages", 150_000);
    const g = goalWithMaterial(one, two);
    expect((await estimate(g, [{ material: hash(one) }, { material: hash(two) }])).status).toBe(200);
    expect(await estimate(g, [{ material: hash(one) }, { material: hash(two) }, { text: "x".repeat(120_000) }])).toMatchObject({ status: 413, body: { error: "too_long" } });
  });
});
