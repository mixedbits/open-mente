import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { addSource, SourceInputSchema } from "../library/library.ts";
import { pasteSnapshot } from "../library/reader.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import { mainPromptOf, recordOfSession } from "../state/build-records.ts";
import { keepVersion, lessonVersions } from "./lesson-versions.ts";
import { lessonModeFor, setLessonMode } from "./guided.ts";
import { LessonQueue } from "./queue.ts";
import { SessionScheduler } from "./scheduler.ts";
import { SessionPreparer, type SessionAssets } from "./prepare.ts";

// A guided lesson (GU1b, GU2): the course's readings are the lesson; one call writes its frame and its check.

const READING = "Induction. A proof by induction shows the base case, then that each case implies the next. Strong induction assumes every earlier case when it proves the next one. ".repeat(3);
const GUIDED = {
  title: "Induction",
  objectives: ["You will be able to prove a statement by induction."],
  read: "Read pages 3–4 of the course notes, and look for the two parts every proof by induction has.",
  workedExamples: [{ objective: "O1", problem: "Show that 1 + 2 + … + n = n(n+1)/2.", steps: "Show it for n = 1, then add n + 1 to both sides." }, { problem: "?" }],
  keyIdeas: ["A proof by induction has a base case and a step."],
  commonMistakes: ["Forgetting the base case."],
  cards: [{ front: "The two parts of a proof by induction?", back: "The base case and the step." }],
  checkQuestions: [{ question: "Why does a proof by induction need a base case?", rubric: ["the chain needs a start"], objective: "O1" }],
};

/** A model that sets up guided lessons, and says what it was sent. */
function model(): Streamer & { sent: { system: string; user: string; content: unknown; maxTokens?: number | undefined }[]; replies: string[] } {
  const sent: { system: string; user: string; content: unknown; maxTokens?: number | undefined }[] = [];
  /** Replies to give first, in order; then the guided lesson. */
  const replies: string[] = [];
  return {
    sent,
    replies,
    streamSimple: (_m, c, o) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = c.messages[0]!.content;
        sent.push({ system: String(c.systemPrompt ?? ""), user: Array.isArray(content) ? content.map((x: { text?: string }) => x.text ?? "").join("") : String(content), content, maxTokens: o?.maxTokens });
        yield { type: "text_delta", delta: replies.shift() ?? JSON.stringify(GUIDED) };
        yield { type: "done", reason: "stop" };
      })(),
  };
}

let home: string;
let store: Store;
let goal: Goal;
let conceptId: string;
let server: Server;
let base: string;
let streamer: ReturnType<typeof model>;
let preparer: SessionPreparer;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-guided-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [] });
  goal = store.createGoal({ kind: "course", statement: "Discrete mathematics", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  conceptId = store.addConcept(goal.id, { title: "Induction", pack: "general", masteryCriteria: "Prove a statement by induction." });
  streamer = model();
  preparer = new SessionPreparer({ store, streamer, home, resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

/** A reading kept for the lesson, as a CSV course's row keeps one (SC2a). */
function keepReading() {
  const source = addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title: "Course notes", excerpt: READING, concepts: [{ conceptId, locator: "pages 3–4" }] }));
  pasteSnapshot(store, source.id, READING);
  return source;
}
const asCsvCourse = () => store.db.run("INSERT INTO course_resources (goal_id, concept_id, position, address, status) VALUES (?, ?, 0, 'notes.pdf', 'kept')", goal.id, conceptId);

describe("how a lesson is taught (GU2)", () => {
  it("is guided by default for a CSV course's lesson with a reading kept, written otherwise, and as the learner chose it", () => {
    expect(lessonModeFor(store, goal.id, conceptId)).toEqual({ mode: "written", guidable: false });
    keepReading();
    expect(lessonModeFor(store, goal.id, conceptId)).toEqual({ mode: "written", guidable: true });
    asCsvCourse();
    expect(lessonModeFor(store, goal.id, conceptId)).toEqual({ mode: "guided", guidable: true });
    setLessonMode(store, conceptId, "written");
    expect(lessonModeFor(store, goal.id, conceptId).mode).toBe("written");
  });

  it("never guides a lesson with no reading, whatever was chosen", () => {
    setLessonMode(store, conceptId, "guided");
    expect(lessonModeFor(store, goal.id, conceptId)).toEqual({ mode: "written", guidable: false });
  });
});

describe("a guided lesson (GU1b)", () => {
  it("is its frame and check, written from its reading, with no text of its own; and switching keeps the other way", async () => {
    keepReading();
    asCsvCourse();
    const ready = await preparer.prepare(goal.id, undefined, conceptId);
    const assets = ready.assets as unknown as SessionAssets;
    expect(assets.lesson).toMatchObject({ guided: true, sections: [], intro: GUIDED.read, keyIdeas: GUIDED.keyIdeas });
    expect(assets.lesson!.checkQuestions).toMatchObject([{ kind: "explain", question: GUIDED.checkQuestions[0]!.question, rubric: ["the chain needs a start"], objective: "O1" }]);
    // Worked examples come after the reading (GU4); one that can't be used is left out.
    expect(assets.lesson!.workedExamples).toMatchObject([{ problem: GUIDED.workedExamples[0]!.problem, verified: false }]);
    // One call, sent the reading as material.
    expect(streamer.sent).toHaveLength(1);
    expect(streamer.sent[0]!.user).toContain("Strong induction assumes every earlier case");

    const mode = await (await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`)).json();
    expect(mode).toMatchObject({ mode: "guided", guidable: true, canSwitch: true, other: { mode: "written", kept: false } });

    // A written one kept as the other way (as switching to it would keep it): switching to it and back costs nothing.
    const written = { ...assets.lesson!, guided: undefined, intro: "A lesson written for you about induction.", sections: [{ heading: "The idea", body: "Show the first case, then the step." }] };
    store.updateSession(ready.id, { assets: { ...assets, otherLesson: { mode: "written", lesson: written, model: "ollama/test" } } });
    const post = (m: string) => fetch(`${base}/api/sessions/${ready.id}/lesson-mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: m }) });
    const toWritten = await (await post("written")).json();
    expect(toWritten.session.lesson).toMatchObject({ intro: "A lesson written for you about induction." });
    expect(toWritten.session.lesson.guided).toBeUndefined();
    expect(lessonModeFor(store, goal.id, conceptId).mode).toBe("written");
    const back = await (await post("guided")).json();
    expect(back.session.lesson).toMatchObject({ guided: true, intro: GUIDED.read });
    expect(streamer.sent).toHaveLength(1);

    // Started, it can still be written for the learner, and the reading gone back to (GU4)…
    await fetch(`${base}/api/sessions/${ready.id}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await (await post("written")).json()).session).toMatchObject({ status: "active", lesson: { intro: "A lesson written for you about induction." } });
    expect((await (await post("guided")).json()).session.lesson.guided).toBe(true);
    // The written one's versions aren't the reading's: none are shown, and none brought back over it.
    const written1 = (store.session(ready.id).assets as unknown as SessionAssets).otherLesson!.lesson;
    keepVersion(store.db, ready.id, written1, { ...written1, intro: "Changed by the tutor." }, { kind: "change", summary: "Shorter" }, new Date().toISOString());
    const restore = await fetch(`${base}/api/sessions/${ready.id}/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n: 1, latest: 2 }) });
    expect(restore.status).toBe(409);
    expect((store.session(ready.id).assets as unknown as SessionAssets).lesson).toMatchObject({ guided: true, intro: GUIDED.read });
    // A worked example corrected after a report: the reading's lesson, and no version of the written one.
    streamer.replies.push(JSON.stringify({ verdict: "right", reason: "You're right.", edits: [{ part: "e1.steps", find: "Show it for n = 1", replace: "Check it for n = 1" }] }));
    const report = await fetch(`${base}/api/sessions/${ready.id}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quote: "Show it for n = 1", problem: "It should say check." }) });
    expect(report.status).toBe(200);
    expect((store.session(ready.id).assets as unknown as SessionAssets).lesson!.workedExamples[0]!.steps).toContain("Check it for n = 1");
    expect(lessonVersions(store.db, ready.id)).toHaveLength(2);
    // Its check open on another page: its questions aren't changed under an answer.
    store.updateSession(ready.id, { progress: { step: "check" } });
    expect((await post("written")).status).toBe(409);
    // …until its check is begun: then it is taught as it is.
    store.updateSession(ready.id, { progress: { checks: [{ index: 0, answer: "It starts the chain.", score: 1, feedback: "", misconception: null, model: null }] } });
    expect((await post("written")).status).toBe(409);
    expect((await (await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`)).json()).canSwitch).toBe(false);
  });

  it("is read as a guided one when it is built again with the same prompt, whatever the concept's way is now", async () => {
    keepReading();
    asCsvCourse();
    const first = await preparer.prepare(goal.id, undefined, conceptId);
    const from = recordOfSession(store.db, first.id)!;
    const { system, user } = mainPromptOf(from)!;
    const again = () => preparer.build(goal.id, conceptId, null, () => {}, new AbortController().signal, { how: "same", fromRecordId: from.id, system, user: `${user}\nFocus on the base case.` });
    const guided = { guided: true, sections: [], intro: GUIDED.read };
    expect(((await again()).assets as unknown as SessionAssets).lesson).toMatchObject(guided);
    // Its own prompt was sent, once.
    expect(streamer.sent).toHaveLength(2);
    expect(streamer.sent[1]).toMatchObject({ system, user: `${user}\nFocus on the base case.` });
    setLessonMode(store, conceptId, "written");
    expect(((await again()).assets as unknown as SessionAssets).lesson).toMatchObject(guided);
    // Nor does it need the version it was taken from; but it does need its reading.
    store.db.run("DELETE FROM build_records");
    expect(((await again()).assets as unknown as SessionAssets).lesson).toMatchObject(guided);
    store.db.run("DELETE FROM source_concepts");
    await expect(again()).rejects.toThrow(/no longer has the reading/);
  });

  it("asks again when the reply is short of what a lesson needs (no card)", async () => {
    keepReading();
    asCsvCourse();
    streamer.replies.push(JSON.stringify({ ...GUIDED, cards: [] }));
    const ready = await preparer.prepare(goal.id, undefined, conceptId);
    expect(ready.status).toBe("ready");
    expect(streamer.sent).toHaveLength(2);
    expect(streamer.sent[1]!.user).toContain("couldn't be used: cards");
    // How it was made names the guided writer's prompt (PX3).
    expect(mainPromptOf(recordOfSession(store.db, ready.id)!)?.system).toContain("You set up a guided lesson");
  });

  it("asks a model that can't write that much for a shorter reply", async () => {
    keepReading();
    asCsvCourse();
    const stream = streamer.streamSimple;
    streamer.streamSimple = (m, c, o) => {
      if ((o?.maxTokens ?? 0) > 8192) throw new Error("max_tokens: 48000 > 8192, which is the maximum allowed number of output tokens");
      return stream(m, c, o);
    };
    expect((await preparer.prepare(goal.id, undefined, conceptId)).status).toBe("ready");
    expect(streamer.sent.map((s) => s.maxTokens)).toEqual([8192]);
  });

  it("has room for a model that thinks at length, and takes a rubric given as one text", async () => {
    keepReading();
    asCsvCourse();
    streamer.replies.push(JSON.stringify({ ...GUIDED, checkQuestions: [{ ...GUIDED.checkQuestions[0], rubric: "1. the chain needs a start\n2. each case needs the one before" }] }));
    const ready = await preparer.prepare(goal.id, undefined, conceptId);
    expect((ready.assets as unknown as SessionAssets).lesson!.checkQuestions[0]!.rubric).toEqual(["1. the chain needs a start", "2. each case needs the one before"]);
    expect(streamer.sent).toHaveLength(1);
    expect(streamer.sent[0]!.maxTokens).toBe(48_000);
  });

  it("keeps the concept's way only once the lesson is taught so, and switches one at a time", async () => {
    keepReading();
    asCsvCourse();
    const ready = await preparer.prepare(goal.id, undefined, conceptId);
    // The written lesson can't be written: the switch fails, and the concept stays guided.
    streamer.replies.push("not json", "not json either");
    const res = await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "written" }) });
    expect(res.ok).toBe(false);
    expect(store.db.get<{ lesson_mode: string | null }>("SELECT lesson_mode FROM concepts WHERE id = ?", conceptId)?.lesson_mode).toBeNull();
    expect((store.session(ready.id).assets as unknown as SessionAssets).lesson!.guided).toBe(true);
    // A second switch while one is under way is refused, not built twice.
    const first = preparer.switchMode(store.session(ready.id), "written");
    await expect(preparer.switchMode(store.session(ready.id), "written")).rejects.toThrow(/already/);
    await first.catch(() => {});
  });
});

describe("a lesson written the other way, through the queue (FX6)", () => {
  const WRITTEN = { ...GUIDED, intro: "A lesson written for you about induction.", sections: [{ heading: "The idea", body: "Show the first case, then the step." }] };
  let queue: LessonQueue;
  beforeEach(() => {
    queue = new LessonQueue(store, preparer, { studyable: () => null, buildPlan: async () => ({ type: "cancelled" }), gapMs: 0 });
  });
  afterEach(() => queue.stop());
  const assetsOf = (id: string) => store.session(id).assets as unknown as SessionAssets;
  async function started() {
    keepReading();
    asCsvCourse();
    const { id } = await preparer.prepare(goal.id, undefined, conceptId);
    store.updateSession(id, { status: "active", startedAt: true, progress: { step: "learn" } });
    return id;
  }

  it("is kept beside the one being read, until the learner goes to it", async () => {
    const id = await started();
    streamer.replies.push(JSON.stringify(WRITTEN));
    const item = queue.addRewrite(id, "written");
    expect(item).toMatchObject({ kind: "rewrite", sessionId: id, context: "written", conceptId });
    // Asked for twice, it is one item.
    expect(queue.addRewrite(id, "written").id).toBe(item.id);
    await queue.settled();
    expect(store.queueItem(item.id).state).toBe("ready");
    expect(assetsOf(id).lesson).toMatchObject({ guided: true, intro: GUIDED.read });
    expect(assetsOf(id).otherLesson).toMatchObject({ mode: "written", lesson: { intro: WRITTEN.intro } });
    // How the lesson was made is still the guided one's, which is what is taught.
    const madeWith = () => mainPromptOf(recordOfSession(store.db, id)!)?.system ?? "";
    expect(madeWith()).toContain("You set up a guided lesson");
    // Gone to: no call more, and its item leaves the queue.
    const calls = streamer.sent.length;
    await preparer.switchMode(store.session(id), "written");
    expect(assetsOf(id).lesson!.intro).toBe(WRITTEN.intro);
    expect(madeWith()).not.toContain("You set up a guided lesson");
    await preparer.switchMode(store.session(id), "guided");
    expect(madeWith()).toContain("You set up a guided lesson");
    await preparer.switchMode(store.session(id), "written");
    expect(streamer.sent).toHaveLength(calls);
    store.tidyLessonQueue();
    expect(store.lessonQueue()).toEqual([]);
  });

  it("stops being written when its lesson is finished, and is in the queue until it has", async () => {
    const id = await started();
    const stream = streamer.streamSimple;
    let aborted = false;
    streamer.streamSimple = (m, c, o) => {
      const signal = (o as { signal?: AbortSignal } | undefined)?.signal;
      return (async function* () {
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true }));
        throw new Error("aborted");
        yield* stream(m, c, o);
      })();
    };
    queue.addRewrite(id, "written");
    await vi.waitFor(() => expect(store.lessonQueue()[0]?.state).toBe("building"));
    await new Promise((r) => setTimeout(r, 50));
    store.updateSession(id, { status: "done" });
    store.tidyLessonQueue();
    expect(queue.building()).toMatchObject({ kind: "rewrite" });
    queue.dropPractice(id);
    await queue.settled();
    expect(aborted).toBe(true);
    expect(store.lessonQueue()).toEqual([]);
  });

  it("isn't written once the lesson's check is begun, and says so when it can't be written", async () => {
    const id = await started();
    streamer.replies.push("not json", "not json either");
    const item = queue.addRewrite(id, "written");
    await queue.settled();
    expect(store.queueItem(item.id)).toMatchObject({ state: "failed" });
    expect(assetsOf(id).lesson!.guided).toBe(true);
    store.updateSession(id, { progress: { step: "check", checks: [{ index: 0, answer: "It starts the chain.", score: 1, feedback: "", misconception: null, model: null }] } });
    store.tidyLessonQueue();
    expect(store.lessonQueue()).toEqual([]);
    expect(() => queue.addRewrite(id, "written")).toThrow(/check is begun/);
  });
});

describe("worked examples after the reading (GU4)", () => {
  it("are proved as a written lesson's are: a wrong answer isn't shown", async () => {
    const math = store.addConcept(goal.id, { title: "Sums", pack: "math", masteryCriteria: "Add." });
    const source = addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title: "Course notes", excerpt: READING, concepts: [{ conceptId: math }] }));
    pasteSnapshot(store, source.id, READING);
    setLessonMode(store, math, "guided");
    const example = (answer: string) => ({ problem: `What is 2 + 2? (${answer})`, steps: "Add them.", answer, check: "2 + 2", variables: [] });
    streamer.replies.push(JSON.stringify({ ...GUIDED, workedExamples: [example("4"), example("5")] }));
    const verifier = { call: async (_fn: string, args: unknown[]) => ({ ok: args[2] === "4", reason: "stated answer 5 != computed 4" }) };
    const proving = new SessionPreparer({ store, streamer, home, verifier: verifier as never, resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) });
    const ready = await proving.prepare(goal.id, undefined, math);
    expect((ready.assets as unknown as SessionAssets).lesson!.workedExamples).toMatchObject([{ answer: "4", verified: true }]);
    expect(streamer.sent.at(-1)!.system).toContain("computes it independently with SymPy");
  });
});

describe("a lesson whose readings aren't downloaded yet (GU4)", () => {
  it("isn't written ahead without them", async () => {
    store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "10:00", minutes: 60 })) });
    const scheduler = new SessionScheduler(store, preparer);
    const add = (status: string, address: string) => store.db.run("INSERT INTO course_resources (goal_id, concept_id, position, address, status) VALUES (?, ?, 0, ?, ?)", goal.id, conceptId, address, status);
    expect(scheduler.due()).toEqual([goal.id]);
    add("waiting", "chapter.pdf");
    add("waiting", "https://example.edu/chapter.pdf");
    expect(scheduler.due()).toEqual([]);
    // None could be kept: the learner adds the file, or asks for the lesson without it.
    store.db.run("UPDATE course_resources SET status = 'failed'");
    expect(scheduler.due()).toEqual([]);
    store.db.run("UPDATE course_resources SET status = 'kept' WHERE address LIKE 'https%'");
    expect(scheduler.due()).toEqual([goal.id]);
  });
});

describe("the page on screen, seen as a picture (GU3b)", () => {
  it("is sent with a question where the tutor's model sees pictures, and not where it doesn't", async () => {
    // The local model's server says whether it sees pictures (Ollama's /api/show).
    let vision = true;
    const { createServer } = await import("node:http");
    const ollama = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ capabilities: vision ? ["completion", "vision"] : ["completion"] }));
    });
    const port = await listen(ollama, 0);
    try {
      const { forgetVision } = await import("../models/vision.ts");
      await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test", providers: { ollama: { baseUrl: `http://127.0.0.1:${port}/v1` } } } }), home);
      const source = keepReading();
      asCsvCourse();
      const ready = await preparer.prepare(goal.id, undefined, conceptId);
      await fetch(`${base}/api/sessions/${ready.id}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const picture = Buffer.from("a jpeg, as the page sends it").toString("base64");
      const ask = async (question: string) => {
        const res = await fetch(`${base}/api/sessions/${ready.id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, reading: { sourceId: source.id, block: null, page: 1, picture } }) });
        await res.text();
        return streamer.sent.at(-1)!;
      };
      streamer.replies.push("The figure shows the chain of cases.");
      const seen = await ask("What does the figure show?");
      expect(seen.content).toEqual([expect.objectContaining({ type: "image", data: picture, mimeType: "image/jpeg" }), expect.objectContaining({ type: "text" })]);
      expect(seen.user).toContain("That page is also attached as a picture");

      vision = false;
      forgetVision();
      streamer.replies.push("I can't see the figure.");
      const unseen = await ask("And the table?");
      expect(typeof unseen.content).toBe("string");
      expect(unseen.user).not.toContain("attached as a picture");
    } finally {
      await new Promise((r) => ollama.close(r));
    }
  });

  it("asks about a photo of the learner's work from the phone, and keeps the question saying so (PT1)", async () => {
    let vision = true;
    const { createServer } = await import("node:http");
    const ollama = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ capabilities: vision ? ["completion", "vision"] : ["completion"] }));
    });
    const port = await listen(ollama, 0);
    try {
      const { forgetVision } = await import("../models/vision.ts");
      const { replyOfTurn } = await import("../api/phone.ts");
      forgetVision();
      await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test", providers: { ollama: { baseUrl: `http://127.0.0.1:${port}/v1` } } } }), home);
      keepReading();
      asCsvCourse();
      const ready = await preparer.prepare(goal.id, undefined, conceptId);
      await fetch(`${base}/api/sessions/${ready.id}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const photo = Buffer.from("a phone's jpeg").toString("base64");
      const ask = async () => (await fetch(`${base}/api/sessions/${ready.id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "Where did I go wrong?", photo }) })).text();
      streamer.replies.push("Your second line drops a sign.");
      const events = await ask();
      expect(replyOfTurn(events)).toBe("Your second line drops a sign.");
      const sent = streamer.sent.at(-1)!;
      expect(sent.content).toEqual([expect.objectContaining({ type: "image", data: photo }), expect.objectContaining({ type: "text" })]);
      expect(sent.user).toContain("a photo of the learner's own work, taken on their phone");
      expect(store.tutorMessages(ready.id).map((m) => m.text)).toEqual(["Where did I go wrong?\n\n*With a photo of my work, from my phone.*", "Your second line drops a sign."]);

      // No model of the tutor's sees pictures: it says so, and nothing is asked or kept.
      vision = false;
      forgetVision();
      const calls = streamer.sent.length;
      await expect(ask().then(replyOfTurn)).rejects.toThrow(/can't see pictures/);
      expect(streamer.sent).toHaveLength(calls);
      expect(store.tutorMessages(ready.id)).toHaveLength(2);
    } finally {
      await new Promise((r) => ollama.close(r));
    }
  });
});

/** A lesson written for the learner, as the writer answers. */
const WRITTEN = { title: "Induction", objectives: ["You will be able to prove a statement by induction."], intro: "Induction proves a statement for every number, one step at a time.", explore: [], sections: [{ heading: "The idea", body: "Show the first case, then show that each case gives the next one. Together they reach every number." }], workedExamples: [], keyIdeas: ["Base case and step."], commonMistakes: ["Forgetting the base case."], cards: [{ front: "Base case?", back: "Where the chain starts." }], checkQuestions: [{ kind: "explain", question: "Why a base case?", rubric: ["chain starts"], objective: "O1" }], tooBig: null };

describe("a lesson guided by a scan (GU3c)", () => {
  it("reads the pages its locator names when the scan has them, else its first, at most thirty", async () => {
    const { scanRange } = await import("../course/documents.ts");
    expect(scanRange("12–14", 40)).toEqual([12, 13, 14]);
    expect(scanRange("p. 4", 40)).toEqual([4]);
    expect(scanRange("pages 30-90", 40)).toEqual(Array.from({ length: 11 }, (_, i) => 30 + i));
    expect(scanRange(null, 3)).toEqual([1, 2, 3]);
    expect(scanRange("Chapter 2", 50)).toHaveLength(30);
    // Printed numbers past the PDF's end: its first pages instead.
    expect(scanRange("120–130", 20)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("gives each lesson reading a shared scan its own pages, to draw and to be written from", async () => {
    const { scanPicturesWanted, scanPagesForConcept, addScanPicture } = await import("../course/documents.ts");
    const { source, doc } = await keepScan([], "pages 1–2");
    const other = store.addConcept(goal.id, { title: "Strong induction", pack: "general", masteryCriteria: "Use strong induction." });
    store.db.run("INSERT INTO source_concepts (source_id, concept_id, locator, assign) VALUES (?, ?, 'pages 3–4', 0)", source.id, other);
    expect(scanPicturesWanted(store, source.id, conceptId)).toEqual([1, 2]);
    expect(scanPicturesWanted(store, source.id, other)).toEqual([3, 4]);
    const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, n)]);
    for (const page of [1, 2]) await addScanPicture(store, home, doc.id, page, jpeg(page));
    // The other lesson's pages aren't drawn yet: it isn't guided by the first lesson's.
    expect(scanPicturesWanted(store, source.id, conceptId)).toEqual([]);
    expect(lessonModeFor(store, goal.id, other).guidable).toBe(false);
    expect(await scanPagesForConcept(store, home, other)).toBeNull();
    for (const page of [3, 4]) await addScanPicture(store, home, doc.id, page, jpeg(page));
    expect((await scanPagesForConcept(store, home, other))!.images.map((b) => b.at(-1))).toEqual([3, 4]);
  });

  /** A scan kept for the lesson (no text on its pages), with pictures of `pictured` of its pages. */
  async function keepScan(pictured: number[], locator: string | null = "pages 2–3") {
    const { stashCoursePdf, saveCourseDocument, addScanPicture } = await import("../course/documents.ts");
    const source = addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title: "Scanned notes", excerpt: "", concepts: [{ conceptId, locator }] }));
    await stashCoursePdf(home, goal.id, 9, Buffer.from("%PDF-1.4 a scan"));
    const doc = await saveCourseDocument(store, home, goal.id, source.id, 9, { title: "Scanned notes", pages: ["", "", "", ""] }, new Date());
    for (const page of pictured) await addScanPicture(store, home, doc.id, page, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, page)]));
    return { source, doc };
  }

  it("keeps a scan's pages as pictures, only a scan's, and only JPEGs; and they go with it", async () => {
    const { addScanPicture, scanPagesForConcept, documentFilesOfSource } = await import("../course/documents.ts");
    expect(lessonModeFor(store, goal.id, conceptId).guidable).toBe(false);
    const { source, doc } = await keepScan([1, 2, 3]);
    // A scan with pictures guides its lesson.
    expect(lessonModeFor(store, goal.id, conceptId).guidable).toBe(true);
    await expect(addScanPicture(store, home, doc.id, 2, Buffer.from("not a picture".repeat(20)))).rejects.toThrow(/JPEG/);
    await expect(addScanPicture(store, home, doc.id, 9, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]))).rejects.toThrow(/page/);
    // The pages it reads ("pages 2–3"), in order, each said to be which.
    const pages = await scanPagesForConcept(store, home, conceptId);
    expect(pages!.images.map((b) => b.at(-1))).toEqual([2, 3]);
    expect(await scanPagesForConcept(store, home, conceptId, false)).toMatchObject({ pages: 2, images: [] });
    expect(pages!.prompt).toContain("picture 1 is page 2, picture 2 is page 3");
    expect(documentFilesOfSource(store, source.id)!.pictures).toEqual([`d${doc.id}-p1.jpg`, `d${doc.id}-p2.jpg`, `d${doc.id}-p3.jpg`]);
    // A document with text isn't a scan: its pages aren't kept as pictures.
    const text = addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title: "Typed notes", excerpt: READING }));
    const { stashCoursePdf, saveCourseDocument } = await import("../course/documents.ts");
    await stashCoursePdf(home, goal.id, 10, Buffer.from("%PDF-1.4 typed"));
    const typed = await saveCourseDocument(store, home, goal.id, text.id, 10, { title: "Typed", pages: [READING] }, new Date());
    await expect(addScanPicture(store, home, typed.id, 1, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]))).rejects.toThrow(/scan/);
  });

  it("is written from its pages' pictures by a tutor's model that sees them, and is written for the learner where none does", async () => {
    let vision = true;
    const { createServer } = await import("node:http");
    const ollama = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ capabilities: vision ? ["completion", "vision"] : ["completion"] }));
    });
    const port = await listen(ollama, 0);
    try {
      const { forgetVision } = await import("../models/vision.ts");
      forgetVision();
      await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test", providers: { ollama: { baseUrl: `http://127.0.0.1:${port}/v1` } } } }), home);
      await keepScan([1, 2, 3]);
      setLessonMode(store, conceptId, "guided");
      const ready = await preparer.prepare(goal.id, undefined, conceptId);
      expect((ready.assets as unknown as SessionAssets).lesson).toMatchObject({ guided: true, intro: GUIDED.read });
      const sent = streamer.sent.at(-1)!;
      expect(sent.system).toContain("You set up a guided lesson");
      expect((sent.content as { type: string }[]).map((c) => c.type)).toEqual(["image", "image", "text"]);
      expect(sent.user).toContain("a scan, so its pages are the pictures attached");

      // Guided, it can be switched to written; and back, while a model sees the pictures.
      expect(await (await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`)).json()).toMatchObject({ mode: "guided", guidable: true });

      // Built again with the same prompt, it is sent the pictures again, without the lines that stand for them in the kept prompt.
      const kept = recordOfSession(store.db, ready.id)!;
      const again = () => preparer.build(goal.id, conceptId, null, () => {}, new AbortController().signal, { how: "same", fromRecordId: kept.id, ...mainPromptOf(kept)! });
      await again();
      expect((streamer.sent.at(-1)!.content as { type: string }[]).map((c) => c.type)).toEqual(["image", "image", "text"]);
      expect(streamer.sent.at(-1)!.user).toBe(sent.user);
      vision = false;
      forgetVision();
      await expect(again()).rejects.toThrow(/guided by a scan/);
      vision = true;
      forgetVision();

      // None of the tutor's models sees pictures: it isn't guided by the scan (a lesson is written instead), nor offered so.
      vision = false;
      forgetVision();
      // A lesson guided already can still be switched to written: that needs no model that sees pictures.
      expect(await (await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`)).json()).toMatchObject({ mode: "guided", guidable: true, canSwitch: true });
      store.db.run("DELETE FROM sessions");
      const calls = streamer.sent.length;
      streamer.replies.push(JSON.stringify(WRITTEN));
      const written = await preparer.prepare(goal.id, undefined, conceptId);
      expect(streamer.sent[calls]!.system).not.toContain("You set up a guided lesson");
      expect(streamer.sent[calls]!.content).toEqual(expect.any(String));
      const lesson = (written.assets as unknown as SessionAssets).lesson!;
      expect(lesson.guided).toBeFalsy();
      expect(lesson.sections.length).toBeGreaterThan(0);
      expect(await (await fetch(`${base}/api/sessions/${written.id}/lesson-mode`)).json()).toMatchObject({ mode: "written", guidable: false, canSwitch: false });
      const post = await fetch(`${base}/api/sessions/${written.id}/lesson-mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "guided" }) });
      expect(post.status).toBe(409);
      expect((await post.json()).message).toMatch(/none of your tutor's models can see pictures/);
    } finally {
      await new Promise((r) => ollama.close(r));
    }
  });
});
