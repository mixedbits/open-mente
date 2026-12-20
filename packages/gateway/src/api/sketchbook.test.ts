import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import { SKETCHBOOK_LIMIT, type SketchbookEntry } from "../draw/sketchbook.ts";
import { askGoalTutor, clearGoalMessages } from "../goal/tutor.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// The Sketchbook (SK8, SK10): the sketches the tutors drew, kept apart from the conversations.

let home: string;
let store: Store;
let server: Server;
let base: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-sk10-"));
  store = new Store(statePath(home), () => new Date("2026-12-01T12:00:00Z"));
  server = createGateway({ token: TEST_TOKEN, home, store, env: {}, streamer: { streamSimple: () => (async function* () {})() }, reveal: async () => {} });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const newGoal = (statement: string) => store.createGoal({ kind: "competence", statement, weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
type Book = { sketches: SketchbookEntry[]; older: number };
const book = async (slug: string): Promise<Book> => (await fetch(`${base}/api/goals/${slug}/sketches`)).json() as Promise<Book>;
const remove = (slug: string, id: number) => fetch(`${base}/api/goals/${slug}/sketches/${id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });

const SUN = 'title: The sun\nsun = circle "Sun" fill yellow';
const CELL = 'title: A cell\nc = circle "Cell"';
const CUBE = 'title: A cube\nview 3d\nbox 20 "Cube"';
const BROKEN = "%%% not a sketch\n= = =";

/** Replies saved before the Sketchbook kept its own: straight into the conversations' tables. */
function spaceReply(goalId: string, data: unknown, at: string) {
  store.db.run("INSERT INTO space_messages (goal_id, role, text, quote, data, created_at) VALUES (?, 'tutor', 'A reply.', NULL, ?, ?)", goalId, JSON.stringify(data), at);
}
function goalReply(goalId: string, text: string, at: string, role = "tutor") {
  store.db.run("INSERT INTO goal_messages (goal_id, role, text, data, created_at) VALUES (?, ?, ?, NULL, ?)", goalId, role, text, at);
}
function oldLessonReply(sessionId: string, text: string, at: string, role = "assistant") {
  store.db.run("INSERT INTO tutor_messages (session_id, role, text, ts) VALUES (?, ?, ?, ?)", sessionId, role, text, at);
}
function lesson(goalId: string, title: string, status: string): string {
  const id = store.createSession(goalId, "h", { goalId, focus: { conceptId: "c", title, pack: "math", status: "learning", masteryCriteria: "" } });
  store.db.run("UPDATE sessions SET status = ? WHERE id = ?", status, id);
  return id;
}

/** A goal tutor's model that replies with this text. */
function replying(reply: string) {
  const streamer: Streamer = {
    streamSimple: () =>
      (async function* (): AsyncGenerator<StreamEvent> {
        yield { type: "text_delta", delta: JSON.stringify({ reply, changes: [] }) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const config = ConfigSchema.parse({ models: { primary: "ollama/test" } });
  const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
  return { streamer, config, resolve };
}

describe("the Sketchbook's sketches (SK10)", () => {
  it("keeps a sketch when a lesson's tutor or the goal's tutor saves a reply, and keeps it when the conversation is cleared", async () => {
    const goal = newGoal("Learn astronomy");
    const done = lesson(goal.id, "Orbits", "done");
    store.addTutorMessage(done, "user", fenced(SUN)); // the learner's words aren't a sketch the tutor drew
    store.addTutorMessage(done, "assistant", `A cube:\n\n${fenced(CUBE)}\n\n${fenced(BROKEN)}`);
    const { reply } = await askGoalTutor(replying(`Here:\n\n${fenced(CELL)}`), store, goal, "Draw a cell");
    const kept = await book(goal.slug);
    expect(kept.sketches.map((s) => s.name)).toEqual(["A cell", "A cube"]);
    expect(kept.sketches[0]).toMatchObject({ block: CELL, from: { kind: "goal", messageId: reply.id }, linked: true });
    expect(kept.sketches[1]).toMatchObject({ from: { kind: "lesson", sessionId: done, title: "Orbits" }, linked: true });
    expect(kept.older).toBe(0);
    clearGoalMessages(store, goal.id);
    const after = await book(goal.slug);
    expect(after.sketches.map((s) => [s.name, s.linked])).toEqual([["A cell", false], ["A cube", true]]);
    // A new reply given the cleared one's id is another reply: the old sketch doesn't link to it, and the new one is kept.
    await askGoalTutor(replying(`Again:\n\n${fenced(SUN)}`), store, goal, "Draw the sun");
    const again = await book(goal.slug);
    expect(again.sketches.map((s) => [s.name, s.linked])).toEqual([["The sun", true], ["A cell", false], ["A cube", true]]);
  });

  it("copies a goal's earlier replies in on its first read, once, a lesson thrown away's too: a sketch taken out stays out", async () => {
    const goal = newGoal("Learn geometry");
    goalReply(goal.id, `${fenced(BROKEN)}\n\n${fenced(CUBE)}`, "2026-12-02T10:00:00Z");
    goalReply(goal.id, fenced(SUN), "2026-12-02T11:00:00Z", "user");
    const thrown = lesson(goal.id, "Angles", "discarded");
    oldLessonReply(thrown, fenced(SUN), "2026-12-03T10:00:00Z");
    const active = lesson(goal.id, "Shapes", "active");
    oldLessonReply(active, fenced(CELL), "2026-12-03T12:00:00Z");
    spaceReply(goal.id, { sentences: [], dropped: 0, sketch: SUN }, "2026-12-04T10:00:00Z");
    spaceReply(goal.id, { sentences: [], dropped: 0, sketch: BROKEN }, "2026-12-04T11:00:00Z");

    const first = await book(goal.slug);
    expect(first.sketches.map((s) => s.name)).toEqual(["The sun", "A cell", "The sun", "A cube"]);
    // A lesson not finished can't be read again yet, and one thrown away can't be: no link (SK11: kept all the same).
    expect(first.sketches[1]).toMatchObject({ from: { kind: "lesson", sessionId: active, title: "Shapes" }, linked: false });
    expect(first.sketches[2]).toMatchObject({ from: { kind: "lesson", sessionId: thrown, title: "Angles" }, linked: false });
    expect((await remove(goal.slug, first.sketches[0]!.id)).status).toBe(200);
    expect((await book(goal.slug)).sketches.map((s) => s.name)).toEqual(["A cell", "The sun", "A cube"]);
    expect((await remove(goal.slug, first.sketches[0]!.id)).status).toBe(404);
  });

  it("lists a reply's sketches in their order, newest reply first (SK11)", async () => {
    const goal = newGoal("Learn order");
    const session = lesson(goal.id, "Order", "done");
    store.addTutorMessage(session, "assistant", `${fenced(SUN)}\n\n${fenced(CELL)}\n\n${fenced(CUBE)}`);
    store.db.run("INSERT INTO tutor_messages (session_id, role, text, ts) VALUES (?, 'assistant', 'x', '2026-12-02T12:00:00Z')", session);
    const later = store.db.get<{ id: number }>("SELECT max(id) AS id FROM tutor_messages")!.id;
    store.db.run("INSERT INTO sketches (goal_id, kind, message_id, message_at, n, session_id, name, block) VALUES (?, 'lesson', ?, '2026-12-02T12:00:00Z', 0, ?, 'Later', ?)", goal.id, later, session, SUN);
    expect((await book(goal.slug)).sketches.map((s) => s.name)).toEqual(["Later", "The sun", "A cell", "A cube"]);
  });

  it("copies earlier replies in before taking one out, so a sketch taken out before the first read stays out (SK11)", async () => {
    const goal = newGoal("Learn first");
    const session = lesson(goal.id, "First", "done");
    store.addTutorMessage(session, "assistant", fenced(SUN));
    const id = store.db.get<{ id: number }>("SELECT id FROM sketches WHERE goal_id = ?", goal.id)!.id;
    expect((await remove(goal.slug, id)).status).toBe(200);
    expect((await book(goal.slug)).sketches).toEqual([]);
  });

  it("keeps to the goal asked about, goes with it, and says when there is no such goal", async () => {
    const one = newGoal("Learn chemistry");
    const other = newGoal("Learn biology");
    goalReply(other.id, fenced(SUN), "2026-12-02T10:00:00Z");
    store.addTutorMessage(lesson(other.id, "Cells", "done"), "assistant", fenced(CELL));
    expect((await book(one.slug)).sketches).toEqual([]);
    const theirs = (await book(other.slug)).sketches;
    expect(theirs).toHaveLength(2);
    // Not taken out through another goal.
    expect((await remove(one.slug, theirs[0]!.id)).status).toBe(404);
    expect((await fetch(`${base}/api/goals/no-such-goal/sketches`)).status).toBe(404);
    store.deleteGoal(other.id);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sketches")!.n).toBe(0);
  });

  it(`lists the newest ${SKETCHBOOK_LIMIT} and counts the older ones`, async () => {
    const goal = newGoal("Learn drawing");
    const session = lesson(goal.id, "Lines", "done");
    store.db.tx(() => {
      for (let i = 0; i < SKETCHBOOK_LIMIT + 5; i++) store.addTutorMessage(session, "assistant", fenced(`title: Sketch ${i}\na = circle "A"`));
    });
    const listed = await book(goal.slug);
    expect(listed.sketches).toHaveLength(SKETCHBOOK_LIMIT);
    expect(listed.older).toBe(5);
    expect(listed.sketches[0]!.name).toBe(`Sketch ${SKETCHBOOK_LIMIT + 4}`);
  });
});

describe("figures in the Sketchbook (FE4)", () => {
  const FLOW = JSON.stringify({ type: "flow", title: "Password reset", nodes: [{ id: "a", label: "Asked" }, { id: "b", label: "Sent" }], edges: [{ from: "a", to: "b" }] });
  const SOLID = JSON.stringify({ type: "solid", title: "A cylinder", solids: [{ id: "c", cylinder: [2, 5], material: "blue" }] });
  const figure = (spec: string) => "```figure\n" + spec + "\n```";

  it("keeps a figure beside a sketch, each with its format, in the reply's order, and leaves out one the engine refuses", async () => {
    const goal = newGoal("Learn security");
    const session = lesson(goal.id, "Resets", "done");
    store.addTutorMessage(session, "assistant", `${figure(FLOW)}\n\n${fenced(SUN)}\n\n${figure("<svg onload=alert(1)>")}`);
    const { reply } = await askGoalTutor(replying(`A solid:\n\n${figure(SOLID)}`), store, goal, "Draw a cylinder");
    const kept = await book(goal.slug);
    expect(kept.sketches.map((s) => [s.name, s.format])).toEqual([
      ["A cylinder", "figure"],
      ["Password reset", "figure"],
      ["The sun", "sketch"],
    ]);
    expect(kept.sketches[0]).toMatchObject({ block: SOLID, from: { kind: "goal", messageId: reply.id } });
  });

  it("copies earlier replies' figures in, a research reply's figure field too", async () => {
    const goal = newGoal("Learn earlier figures");
    goalReply(goal.id, figure(FLOW), "2026-12-02T10:00:00Z");
    spaceReply(goal.id, { sentences: [], dropped: 0, figure: SOLID }, "2026-12-04T10:00:00Z");
    oldLessonReply(lesson(goal.id, "Old", "done"), `Here: ${figure(FLOW)}`, "2026-12-03T10:00:00Z");
    const kept = await book(goal.slug);
    expect(kept.sketches.map((s) => [s.name, s.format, s.from.kind])).toEqual([
      ["A cylinder", "figure", "space"],
      ["Password reset", "figure", "lesson"],
      ["Password reset", "figure", "goal"],
    ]);
  });

  it("keeps heavy figures without drawing them: thirty in well under the time drawing them takes", async () => {
    const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
    const forest = (seed: number) => JSON.stringify({ type: "illustration", title: `Forest ${seed}`, parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i + seed * 100, material: "wood" })) });
    const goal = newGoal("Learn forests");
    const session = lesson(goal.id, "Forests", "done");
    const started = performance.now();
    for (let m = 0; m < 10; m++) store.addTutorMessage(session, "assistant", R(3, (k) => figure(forest(m * 3 + k))).join("\n\n"));
    goalReply(goal.id, figure(forest(99)), "2026-12-02T10:00:00Z");
    const kept = await book(goal.slug);
    // Drawing each takes about a tenth of a second.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(kept.sketches).toHaveLength(31);
    expect(kept.sketches[0]!.name).toMatch(/^Forest \d+$/);
  });

  it("reads every picture kept before as a sketch", () => {
    const goal = newGoal("Learn old rows");
    store.db.run("INSERT INTO sketches (goal_id, kind, message_id, message_at, n, name, block) VALUES (?, 'goal', 1, '2026-12-02T12:00:00Z', 0, 'Old', ?)", goal.id, SUN);
    expect(store.db.get<{ format: string }>("SELECT format FROM sketches WHERE goal_id = ?", goal.id)!.format).toBe("sketch");
  });
});
