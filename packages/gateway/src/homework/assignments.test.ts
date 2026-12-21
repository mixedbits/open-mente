import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { addAssignment, getAssignment, listAssignments, saveWorking, splitQuestions, updateAssignment } from "./assignments.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

let home: string;
let store: Store;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-hw-"));
  store = new Store(statePath(home));
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});
const goal = () => store.createGoal({ kind: "competence", statement: "Discrete math", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
const concept = (goalId: string, id = "c1", title = "Induction") =>
  store.db.run("INSERT INTO concepts (id, goal_id, title, pack, mastery_criteria, position) VALUES (?, ?, ?, 'math', 'x', 0)", id, goalId, title);

describe("splitting an assignment into questions (HW1a)", () => {
  it("splits by its numbering, keeps the instructions apart, and keeps subparts and inner steps in their question", () => {
    const text = [
      "Problem Set 3. Due Friday.",
      "Show your work.",
      "",
      "1. Prove that 2^n > n for all n.",
      "(a) the base case",
      "(b) the step",
      "2) Count the subsets of {1,2,3}.",
      "  1. list them",
      "  2. count them",
      "3. Show that sqrt 2 is irrational.",
    ].join("\n");
    const { intro, questions } = splitQuestions(text);
    expect(intro).toBe("Problem Set 3. Due Friday.\nShow your work.");
    expect(questions.map((q) => q.label)).toEqual(["1", "2", "3"]);
    expect(questions[0]!.prompt).toBe("Prove that 2^n > n for all n.\n(a) the base case\n(b) the step");
    expect(questions[1]!.prompt).toBe("Count the subsets of {1,2,3}.\n  1. list them\n  2. count them");
  });

  it("reads 'Problem 1', 'Question 2:', 'Q3' and '(4)' as questions", () => {
    const { questions } = splitQuestions("Problem 1 First.\nQuestion 2: Second.\nQ3. Third.\n(4) Fourth.");
    expect(questions).toEqual([
      { label: "1", prompt: "First." },
      { label: "2", prompt: "Second." },
      { label: "3", prompt: "Third." },
      { label: "4", prompt: "Fourth." },
    ]);
  });

  it("takes text with no numbering as one question, and a number in the middle of a line as text", () => {
    expect(splitQuestions("Write an essay on graphs.\nUse 3. examples").questions).toEqual([{ label: "1", prompt: "Write an essay on graphs.\nUse 3. examples" }]);
    expect(splitQuestions("Read pages 3. to 9 and answer.").questions).toHaveLength(1);
  });
});

describe("assignments (HW1a)", () => {
  it("adds one from its text, lists a goal's by due date (none last), and keeps the corrected split and the working", () => {
    const g = goal();
    concept(g.id);
    const late = addAssignment(store, g.id, { title: "PS2", due: "2027-02-01", material: "1. a\n2. b" });
    const none = addAssignment(store, g.id, { title: "Extra", material: "Do this." });
    const soon = addAssignment(store, g.id, { title: "PS1", due: "2027-01-10", conceptId: "c1", material: "1. x\n2. y\n3. z" });
    expect(listAssignments(store, g.id).map((a) => a.title)).toEqual(["PS1", "PS2", "Extra"]);
    expect(listAssignments(store, g.id, "c1").map((a) => [a.title, a.lesson, a.questions, a.graded])).toEqual([["PS1", "Induction", 3, true]]);
    expect(late.questionList.map((q) => q.prompt)).toEqual(["a", "b"]);
    expect(none.questionList).toEqual([{ label: "1", prompt: "Do this.", working: "" }]);

    saveWorking(store, soon.id, 1, "y = 2");
    expect(listAssignments(store, g.id)[0]!.worked).toBe(1);
    // The learner merges the first two questions; the working goes with them.
    const fixed = updateAssignment(store, soon.id, { questions: [{ label: "1", prompt: "x\ny", working: "y = 2" }, { label: "2", prompt: "z", working: "" }] });
    expect(fixed.questionList.map((q) => [q.label, q.prompt, q.working])).toEqual([["1", "x\ny", "y = 2"], ["2", "z", ""]]);
    expect(() => saveWorking(store, soon.id, 5, "w")).toThrow(/isn't in the assignment/);
    expect(updateAssignment(store, soon.id, { due: null }).due).toBeNull();
  });

  it("refuses a lesson from another goal, and goes with its goal", () => {
    const g = goal();
    const other = store.createGoal({ kind: "competence", statement: "Chemistry", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    concept(other.id, "c2", "Moles");
    expect(() => addAssignment(store, g.id, { title: "x", conceptId: "c2", material: "1. a" })).toThrow(/isn't in this goal/);
    const a = addAssignment(store, g.id, { title: "x", material: "1. a" });
    store.db.run("DELETE FROM goals WHERE id = ?", g.id);
    expect(() => getAssignment(store, a.id)).toThrow(/doesn't exist/);
  });

  describe("over HTTP", () => {
    let server: Server;
    let base: string;
    beforeEach(async () => {
      server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() } });
      base = `http://127.0.0.1:${await listen(server, 0)}`;
    });
    afterEach(() => new Promise<void>((r) => server.close(() => r())));
    const call = (path: string, method = "GET", body?: unknown) =>
      fetch(base + path, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

    it("adds, lists, corrects, saves working on and deletes an assignment", async () => {
      const g = goal();
      const made = await call(`/api/goals/${g.slug}/assignments`, "POST", { title: "PS1", due: "2027-01-10", material: "Intro\n1. a\n2. b" });
      expect(made.status).toBe(201);
      const { assignment } = (await made.json()) as { assignment: { id: number; intro: string; questionList: unknown[] } };
      expect([assignment.intro, assignment.questionList.length]).toEqual(["Intro", 2]);
      expect((await call(`/api/assignments/${assignment.id}/questions/1/working`, "PUT", { working: "b = 1" })).status).toBe(200);
      const listed = (await (await call(`/api/goals/${g.slug}/assignments`)).json()) as { assignments: { worked: number }[] };
      expect(listed.assignments[0]!.worked).toBe(1);
      const patched = await call(`/api/assignments/${assignment.id}`, "PATCH", { title: "Problem set 1", questions: [{ label: "1", prompt: "a and b" }] });
      expect(((await patched.json()) as { assignment: { title: string; questions: number } }).assignment).toMatchObject({ title: "Problem set 1", questions: 1 });
      expect((await call(`/api/goals/${g.slug}/assignments`, "POST", { title: "x", material: "   " })).status).toBe(400);
      expect((await call(`/api/assignments/${assignment.id}`, "DELETE")).status).toBe(200);
      expect((await call(`/api/assignments/${assignment.id}`)).status).toBe(404);
    });
  });
});
