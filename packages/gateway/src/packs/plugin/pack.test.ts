import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginManifest } from "@openmente/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_TOKEN } from "../../../scripts/test-token.ts";
import { phoneQuestions } from "../../api/phone.ts";
import { sessionView } from "../../api/session-view.ts";
import { Assessments } from "../../assessment/assessments.ts";
import { ConfigSchema, saveConfig } from "../../config.ts";
import type { StreamEvent, Streamer } from "../../models/runtime.ts";
import { manifestSchema, PluginHost } from "../../plugins/host.ts";
import { setPlugins } from "../../plugins/taking-part.ts";
import { setPluginOff } from "../../plugins/widgets.ts";
import { createGateway, listen } from "../../server.ts";
import { SessionPreparer } from "../../session/prepare.ts";
import { statePath } from "../../state/db.ts";
import { Store } from "../../state/store.ts";
import type { Verifier } from "../../verify/verifier.ts";
import { freshPracticePrompt } from "../practice-prompt.ts";
import { makeItems, packFor } from "../registry.ts";

const manifest: PluginManifest = {
  contract: 3, id: "chess", title: "Chess", subjects: ["chess"],
  kinds: [{ name: "board", help: "Rows.", tasks: ["move"], asks: true }],
  exercises: { kind: "board", task: "move", topics: ["fork", "rook endgames"] },
};
const worker = fileURLToPath(new URL("./test-worker.mjs", import.meta.url));
const LESSON = { title: "Forks", intro: "Two things at once.", sections: [{ heading: "The idea", body: "One piece attacks two." }], keyIdeas: ["Two targets."], cards: [{ front: "Fork?", back: "Two at once." }], checkQuestions: [{ kind: "explain", question: "Why does a fork win something?", rubric: ["only one can be saved"] }] };

/** As many coding problems as were asked for, and one of the few extra. */
const coding = (prompt: string) => ({ items: Array.from({ length: Number(/Write (\d+) exercises/.exec(prompt)![1]) }, (_, n) => ({ type: "code", prompt: `Coding problem ${++written}, number ${n}.`, starter: "def f():\n    pass", reference: "def f():\n    return 1", tests: "assert f() == 1", solution: "Return it.", hints: [], difficulty: 1 })) });
let written = 0;
let failsProof = false;
const verifier = { call: async (_: string, [code]: [string]) => ({ passed: code.includes("return") && !failsProof ? 3 : 0, total: 3 }) } as unknown as Verifier;

let calls = 0;
const streamer: Streamer = {
  streamSimple: (_model, context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      calls++;
      const asked = JSON.stringify(context.messages);
      yield { type: "text_delta", delta: `\`\`\`json\n${JSON.stringify(/Write \d+ exercises/.test(asked) ? coding(asked) : LESSON)}\n\`\`\`` };
      yield { type: "done", reason: "stop" };
    })(),
};
const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });

let home: string;
let store: Store;
let server: Server;
let base: string;
let preparer: SessionPreparer;
let goalId: string;
let slug: string;
let forks: string;
let plans: string;

beforeEach(async () => {
  calls = 0;
  home = await mkdtemp(join(tmpdir(), "om-exercises-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  setPlugins({ store, host: new PluginHost([{ manifest, worker }]) });
  ({ id: goalId, slug } = store.createGoal({ kind: "skill", statement: "Get good at chess", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" }));
  forks = store.addConcept(goalId, { title: "Fork: the double attack", kind: "skill", pack: "general", masteryCriteria: "Finds a fork" });
  plans = store.addConcept(goalId, { title: "Making a plan", kind: "skill", pack: "general", masteryCriteria: "Makes one" });
  const assessments = new Assessments({ store, streamer, resolve, verifier });
  preparer = new SessionPreparer({ store, streamer, home, resolve, verifier });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, assessments, preparer, verifier } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  vi.restoreAllMocks();
  setPlugins(undefined);
  await new Promise((done) => server.close(done));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const done = async (response: Response) => JSON.parse(/event: done\ndata: (.*)\n/.exec(await response.text())?.[1] ?? "null");

describe("which practice a concept has", () => {
  it("is its plugin's where the title names a topic, in a goal the plugin is on for", () => {
    const concept = (title: string, pack = "general") => ({ title, pack, kind: "skill" });
    expect(packFor(concept("Forks"), goalId)?.id).toBe("skill");
    expect(packFor(concept("The fork"), goalId)?.id).toBe("plugin");
    expect(packFor(concept("Basic rook endgames"), goalId)?.id).toBe("plugin");
    // A subject with practice of its own keeps it; and paper and exams, which name no goal, have none of a plugin's.
    expect(packFor(concept("The fork", "math"), goalId)?.id).toBe("math");
    expect(packFor(concept("The fork"))?.id).toBe("skill");
    const cooking = store.createGoal({ kind: "skill", statement: "Cook well", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" }).id;
    expect(packFor(concept("Knife and fork"), cooking)?.id).toBe("skill");
    setPluginOff(store, "chess", true);
    expect(packFor(concept("The fork"), goalId)?.id).toBe("skill");
  });

  it("is only declared for a kind it draws and a task it grades, from contract 3", () => {
    const read = (more: object) => manifestSchema.safeParse({ ...manifest, ...more }).success;
    expect(read({})).toBe(true);
    expect(read({ contract: 2 })).toBe(false);
    expect(read({ exercises: { kind: "board", task: "mate", topics: ["fork"] } })).toBe(false);
    expect(read({ exercises: { kind: "table", task: "move", topics: ["fork"] } })).toBe(false);
  });
});

describe("practice", () => {
  it("is set and graded by the plugin, with no model, and its key never leaves", async () => {
    const before = await (await fetch(`${base}/api/concepts/${forks}/practice`)).json();
    expect(before).toMatchObject({ supported: true, estimate: null });
    const made = await done(await post(`/api/concepts/${forks}/practice`, { count: 3, difficulty: 2 }));
    expect(made.items).toHaveLength(3);
    expect(made.items[0]).toMatchObject({ type: "figure", pack: "plugin", difficulty: 2, prompt: "Find square 0.\n\n```interactive\nkind: chess.board\ntitle: Square 0\n```" });
    expect(JSON.stringify(made)).not.toMatch(/secret|sq0|number 0/);
    const more = await done(await post(`/api/concepts/${forks}/practice`, { count: 2, difficulty: 2 }));
    expect(more.items.map(({ prompt }: { prompt: string }) => prompt.slice(0, 14))).toEqual(["Find square 3.", "Find square 4."]);

    const right = await (await post(`/api/items/${made.items[0].id}/attempt`, { response: "sq0" })).json();
    expect(right).toMatchObject({ correct: true, grader: "deterministic", feedback: "Yes.", item: { answer: "sq0", solution: expect.stringContaining("It is number 0.\n\n```interactive\n"), appealable: false } });
    expect(await (await post(`/api/items/${made.items[1].id}/attempt`, { response: "sq9" })).json()).toMatchObject({ correct: false, score: 0 });
    expect(store.concepts(goalId).find(({ id }) => id === forks)!.mastery.evidenceCount).toBe(2);
    expect(calls).toBe(0);
  });

  it("counts nothing when the plugin is off, gone or fails", async () => {
    const { items } = await done(await post(`/api/concepts/${forks}/practice`, { count: 1 }));
    const answer = async (response: string) => {
      const sent = await post(`/api/items/${items[0].id}/attempt`, { response });
      return { status: sent.status, said: JSON.stringify(await sent.json()) };
    };
    expect(await answer("crash")).toMatchObject({ status: 409, said: expect.stringContaining("try again") });
    setPluginOff(store, "chess", true);
    expect(await answer("sq0")).toMatchObject({ status: 409, said: expect.stringContaining("turned off") });
    // None to be had is said, not shown as nothing.
    setPluginOff(store, "chess", false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setPlugins({ store, host: new PluginHost([{ manifest, worker: "/nowhere.mjs" }]) });
    expect(await (await post(`/api/concepts/${forks}/practice`, { count: 1 })).text()).toContain("event: error");
    setPlugins({ store, host: new PluginHost() });
    expect(await answer("sq0")).toMatchObject({ status: 409, said: expect.stringContaining("isn't installed") });
    expect(store.item(items[0].id).attempts).toEqual([]);
    // The page still shows it.
    expect(await (await fetch(`${base}/api/concepts/${forks}/practice`)).json()).toMatchObject({ items: [{ type: "figure" }] });
  });
});

describe("a programming concept, which has practice of its own (ALG5)", () => {
  let coded: string;
  const packs = (ids: string[]) => ids.map((id) => store.item(id).pack);
  beforeEach(() => {
    written = 0;
    failsProof = false;
    coded = store.addConcept(goalId, { title: "Fork in code", pack: "programming", masteryCriteria: "Writes one" });
  });

  it("has about one of the plugin's for every two coding problems, wherever problems are made for the screen", async () => {
    // The prompt shown to edit asks for what the model writes: three, and two to spare.
    expect(freshPracticePrompt(store, coded, 1, undefined)!.user).toContain("Write 5 exercises");
    const practice = async (count: number) => packs((await makeItems(packFor({ pack: "programming" })!, { streamer, resolve, verifier, config: ConfigSchema.parse({ models: { primary: "ollama/test" } }), goal: store.getGoal(goalId) }, { use: "practice", concept: store.concepts(goalId).find(({ id }) => id === coded)!, count, difficulty: 1 })).items.map(({ item, pack, model }) => store.addItem(coded, pack, item.type, item, 1, model)));
    expect(await practice(1)).toEqual(["programming"]);
    expect(await practice(2)).toEqual(["plugin", "programming"]);
    expect(await practice(5)).toEqual(["plugin", "programming", "programming", "plugin", "programming"]);

    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m', ?, 'Code', 'Writes it', 0)", goalId);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m', ?)", coded);
    const { assessment } = await done(await post(`/api/goals/${slug}/assessments`, { kind: "checkpoint", milestoneId: "m" }));
    expect(packs(assessment.items.map(({ id }: { id: string }) => id))).toEqual(["plugin", "programming"]);

    const { id } = await preparer.prepare(goalId, undefined, coded);
    store.updateSession(id, { status: "active" });
    expect(sessionView(store, store.session(id), true).lesson!.checkQuestions.map(({ kind }) => kind)).toEqual(["explain", "figure"]);
    const { itemIds } = (await preparer.practice(id)).assets as unknown as { itemIds: string[] };
    expect(packs(itemIds)).toContain("plugin");
    expect(packs(itemIds).filter((pack) => pack === "programming").length).toBeGreaterThan(itemIds.length / 2);
  });

  it("is never asked the plugin's alone: with no coding problem that holds, nothing is made, and it is said", async () => {
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m', ?, 'Code', 'Writes it', 0)", goalId);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m', ?)", coded);
    failsProof = true;
    expect(await (await post(`/api/goals/${slug}/assessments`, { kind: "checkpoint", milestoneId: "m" })).text()).toContain("event: error");
    expect((await done(await post(`/api/concepts/${coded}/practice`, { count: 5, difficulty: 1 }))).items).toEqual([]);
  });

  it("doesn't tell the writer of the plugin's questions the learner had", async () => {
    await post(`/api/concepts/${coded}/practice`, { count: 3, difficulty: 1 }).then(done);
    const { user } = freshPracticePrompt(store, coded, 1, undefined)!;
    expect(user).toContain("- Coding problem 1");
    expect(user).not.toMatch(/interactive|Find square/);
  });

  it("has coding problems alone when the plugin has none to give, is off, or knows nothing of it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const made = async (concept = coded) => (await done(await post(`/api/concepts/${concept}/practice`, { count: 3, difficulty: 1 }))).items.map(({ pack }: { pack: string }) => pack);
    expect(await made()).toEqual(["plugin", "programming", "programming"]);
    expect(await made(store.addConcept(goalId, { title: "Loops", pack: "programming", masteryCriteria: "Writes one" }))).toEqual(["programming", "programming", "programming"]);
    setPlugins({ store, host: new PluginHost([{ manifest, worker: "/nowhere.mjs" }]) });
    expect(await made()).toEqual(["programming", "programming", "programming"]);
    setPlugins({ store, host: new PluginHost([{ manifest, worker }]) });
    setPluginOff(store, "chess", true);
    expect(await made()).toEqual(["programming", "programming", "programming"]);
  });
});

describe("checks", () => {
  it("a checkpoint asks the plugin's, says nothing of how it went until it is finished, and lets an answer change", async () => {
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m', ?, 'Tactics', 'Finds them', 0)", goalId);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m', ?)", forks);
    const { assessment } = await done(await post(`/api/goals/${slug}/assessments`, { kind: "checkpoint", milestoneId: "m" }));
    expect(assessment.items).toHaveLength(2);
    const attempt = async (response: string) => (await post(`/api/items/${assessment.items[0].id}/attempt`, { response })).json();
    const wrong = await attempt("sq9");
    expect(wrong).toMatchObject({ recorded: true, feedback: "" });
    expect(JSON.stringify(wrong)).not.toMatch(/sq0|number 0|Not sq9/);
    await attempt("sq0");
    await post(`/api/items/${assessment.items[1].id}/attempt`, { response: "sq1" });
    const finished = await (await post(`/api/assessments/${assessment.id}/finish`)).json();
    expect(JSON.stringify(finished)).toContain("sq0");
    expect(store.item(assessment.items[0].id).attempts.at(-1)).toMatchObject({ response: "sq0", correct: true });
    expect(calls).toBe(0);
  });

  it("a lesson's check has one of the plugin's, last, graded by it once", async () => {
    const { id } = await preparer.prepare(goalId, undefined, forks);
    store.updateSession(id, { status: "active" });
    const shown = sessionView(store, store.session(id), true);
    const { checkQuestions } = shown.lesson!;
    expect(checkQuestions).toMatchObject([{ kind: "explain" }, { kind: "figure", question: expect.stringContaining("Find square 0.") }]);
    expect(JSON.stringify(shown)).not.toMatch(/secret|sq0|number 0/);
    expect(phoneQuestions(store, id)!.questions.map(({ key }) => key)).not.toContain("check:1");

    const before = calls;
    const answered = await (await post(`/api/sessions/${id}/check`, { index: 1, answer: "sq0" })).json();
    expect(answered).toMatchObject({ result: { score: 1, feedback: "Yes.", model: null }, answer: "sq0", solution: expect.stringContaining("It is number 0.") });
    // The first answer is the one that counts: the key is known after it.
    await post(`/api/sessions/${id}/check`, { index: 1, answer: "sq5" });
    expect(store.concepts(goalId).find((concept) => concept.id === forks)!.mastery).toMatchObject({ evidenceCount: 1, estimate: 1 });
    expect((await post(`/api/sessions/${id}/check-appeal`, { index: 1 })).status).toBe(409);
    expect(calls).toBe(before);
    // Its practice asks others, and so does another concept's.
    const rooks = store.addConcept(goalId, { title: "Rook endgames", kind: "skill", pack: "general", masteryCriteria: "Wins them" });
    expect(JSON.stringify(await done(await post(`/api/concepts/${rooks}/practice`, { count: 1 })))).not.toContain("square 0.");
    const practised = await preparer.practice(id);
    const prompts = (practised.assets as unknown as { itemIds: string[] }).itemIds.map((item) => (store.item(item).body as { prompt: string }).prompt);
    expect(prompts.length).toBeGreaterThan(2);
    expect(prompts.join()).not.toContain("square 0.");
  });

  it("a plugin that goes away holds up neither a lesson's check nor a checkpoint, and locks nothing", async () => {
    const { id } = await preparer.prepare(goalId, undefined, forks);
    store.recordEvidence(forks, { kind: "explain", score: 0.9, grader: "llm", artifactRef: `check:${id}:0` });
    expect(store.concepts(goalId).find((concept) => concept.id === forks)!.status).toBe("proficient");

    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m', ?, 'Tactics', 'Finds them', 0)", goalId);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m', ?)", forks);
    const { assessment } = await done(await post(`/api/goals/${slug}/assessments`, { kind: "checkpoint", milestoneId: "m" }));
    await post(`/api/items/${assessment.items[0].id}/attempt`, { response: (store.item(assessment.items[0].id).body as { answer: string }).answer });
    setPluginOff(store, "chess", true);
    await post(`/api/assessments/${assessment.id}/finish`);
    expect(store.db.get("SELECT status, score FROM assessments WHERE id = ?", assessment.id)).toMatchObject({ status: "done", score: 1 });
  });

  it("a lesson on something else, or with a plugin that fails, is as it was written", async () => {
    const questions = async (concept: string) => ((await preparer.prepare(goalId, undefined, concept)).assets as unknown as { lesson: { checkQuestions: unknown[] } }).lesson.checkQuestions;
    expect(await questions(plans)).toHaveLength(1);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setPlugins({ store, host: new PluginHost([{ manifest, worker: "/nowhere.mjs" }]) });
    expect(await questions(forks)).toHaveLength(1);
  });
});
