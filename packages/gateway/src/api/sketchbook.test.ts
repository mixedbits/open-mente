import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import type { SketchbookEntry } from "./sketchbook.ts";

// The sketchbook (SK8): the sketches the tutors drew, found in the replies already saved.

let home: string;
let store: Store;
let server: Server;
let base: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-sk8-"));
  store = new Store(statePath(home), () => new Date("2026-12-01T12:00:00Z"));
  server = createGateway({ home, store, env: {}, streamer: { streamSimple: () => (async function* () {})() }, reveal: async () => {} });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const newGoal = (statement: string) => store.createGoal({ kind: "competence", statement, weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
const sketches = async (slug: string) => ((await (await fetch(`${base}/api/goals/${slug}/sketches`)).json()) as { sketches: SketchbookEntry[] }).sketches;

const SUN = 'title: The sun\nsun = circle "Sun" fill yellow';
const CELL = 'title: A cell\nc = circle "Cell"';
const CUBE = 'title: A cube\nview 3d\nbox 20 "Cube"';
const BROKEN = "%%% not a sketch\n= = =";

function spaceReply(goalId: string, data: unknown, at: string) {
  store.db.run("INSERT INTO space_messages (goal_id, role, text, quote, data, created_at) VALUES (?, 'tutor', 'A reply.', NULL, ?, ?)", goalId, JSON.stringify(data), at);
}
function goalReply(goalId: string, text: string, at: string, role = "tutor") {
  store.db.run("INSERT INTO goal_messages (goal_id, role, text, data, created_at) VALUES (?, ?, ?, NULL, ?)", goalId, role, text, at);
}
function lessonReply(sessionId: string, text: string, at: string, role = "assistant") {
  store.db.run("INSERT INTO tutor_messages (session_id, role, text, ts) VALUES (?, ?, ?, ?)", sessionId, role, text, at);
}
function lesson(goalId: string, title: string, status: string): string {
  const id = store.createSession(goalId, "h", { goalId, focus: { conceptId: "c", title, pack: "math", status: "learning", masteryCriteria: "" } });
  store.db.run("UPDATE sessions SET status = ? WHERE id = ?", status, id);
  return id;
}

describe("the sketchbook's sketches (SK8)", () => {
  it("finds the sketches in each tutor's saved replies, newest first, with where each was drawn", async () => {
    const goal = newGoal("Learn astronomy");
    goalReply(goal.id, `Here:\n\n${fenced(SUN)}\n\nAnd:\n\n${fenced(CELL)}`, "2026-12-02T10:00:00Z");
    const done = lesson(goal.id, "Orbits", "done");
    lessonReply(done, `A cube:\n\n${fenced(CUBE)}`, "2026-12-03T10:00:00Z");
    const space = newGoal('Understand "Cells"');
    spaceReply(space.id, { sentences: [], dropped: 0, sketch: CELL }, "2026-12-04T10:00:00Z");

    const found = await sketches(goal.slug);
    expect(found.map((s) => s.title)).toEqual(["A cube", "The sun", "A cell"]);
    expect(found[0]!.from).toEqual({ kind: "lesson", sessionId: done, title: "Orbits", done: true });
    expect(found[1]!.from).toEqual({ kind: "goal" });
    expect(found[0]!.block).toBe(CUBE);
    expect(found[0]!.at).toBe("2026-12-03T10:00:00Z");

    const inSpace = await sketches(space.slug);
    expect(inSpace).toEqual([{ block: CELL, title: "A cell", at: "2026-12-04T10:00:00Z", from: { kind: "space" } }]);
  });

  it("leaves out a sketch that couldn't be drawn, the learner's words, and lessons thrown away; keeps one of solids only", async () => {
    const goal = newGoal("Learn geometry");
    goalReply(goal.id, `${fenced(BROKEN)}\n\n${fenced(CUBE)}`, "2026-12-02T10:00:00Z");
    goalReply(goal.id, fenced(SUN), "2026-12-02T11:00:00Z", "user");
    const thrown = lesson(goal.id, "Angles", "discarded");
    lessonReply(thrown, fenced(SUN), "2026-12-03T10:00:00Z");
    const active = lesson(goal.id, "Shapes", "active");
    lessonReply(active, fenced(SUN), "2026-12-03T11:00:00Z", "user");
    lessonReply(active, fenced(CELL), "2026-12-03T12:00:00Z");
    spaceReply(goal.id, { sentences: [], dropped: 0, sketch: BROKEN }, "2026-12-04T10:00:00Z");

    const found = await sketches(goal.slug);
    expect(found.map((s) => s.title)).toEqual(["A cell", "A cube"]);
    expect(found[0]!.from).toEqual({ kind: "lesson", sessionId: active, title: "Shapes", done: false });
  });

  it("keeps to the goal asked about, and says when there is no such goal", async () => {
    const one = newGoal("Learn chemistry");
    const other = newGoal("Learn biology");
    goalReply(other.id, fenced(SUN), "2026-12-02T10:00:00Z");
    lessonReply(lesson(other.id, "Cells", "done"), fenced(CELL), "2026-12-02T11:00:00Z");
    spaceReply(other.id, { sentences: [], dropped: 0, sketch: CUBE }, "2026-12-02T12:00:00Z");
    expect(await sketches(one.slug)).toEqual([]);
    expect(await sketches(other.slug)).toHaveLength(3);
    expect((await fetch(`${base}/api/goals/no-such-goal/sketches`)).status).toBe(404);
  });
});
