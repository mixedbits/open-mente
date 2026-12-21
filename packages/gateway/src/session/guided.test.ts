import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { addSource, SourceInputSchema } from "../library/library.ts";
import { pasteSnapshot } from "../library/reader.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import { lessonModeFor, setLessonMode } from "./guided.ts";
import { SessionPreparer, type SessionAssets } from "./prepare.ts";

// A guided lesson (GU1b, GU2): the course's readings are the lesson; one call writes its frame and its check.

const READING = "Induction. A proof by induction shows the base case, then that each case implies the next. Strong induction assumes every earlier case when it proves the next one. ".repeat(3);
const GUIDED = {
  title: "Induction",
  objectives: ["You will be able to prove a statement by induction."],
  read: "Read pages 3–4 of the course notes, and look for the two parts every proof by induction has.",
  keyIdeas: ["A proof by induction has a base case and a step."],
  commonMistakes: ["Forgetting the base case."],
  cards: [{ front: "The two parts of a proof by induction?", back: "The base case and the step." }],
  checkQuestions: [{ question: "Why does a proof by induction need a base case?", rubric: ["the chain needs a start"], objective: "O1" }],
};

/** A model that sets up guided lessons, and says what it was sent. */
function model(): Streamer & { sent: { system: string; user: string }[] } {
  const sent: { system: string; user: string }[] = [];
  return {
    sent,
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        sent.push({ system: String(c.systemPrompt ?? ""), user: String(c.messages[0]!.content) });
        yield { type: "text_delta", delta: JSON.stringify(GUIDED) };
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
    expect(assets.lesson).toMatchObject({ guided: true, sections: [], workedExamples: [], intro: GUIDED.read, keyIdeas: GUIDED.keyIdeas });
    expect(assets.lesson!.checkQuestions).toMatchObject([{ kind: "explain", question: GUIDED.checkQuestions[0]!.question, rubric: ["the chain needs a start"], objective: "O1" }]);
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

    // Once it is started, it is taught as it is.
    await fetch(`${base}/api/sessions/${ready.id}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await post("written")).status).toBe(409);
    expect((await (await fetch(`${base}/api/sessions/${ready.id}/lesson-mode`)).json()).canSwitch).toBe(false);
  });
});
