import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { addAssignment, AssignmentPatchSchema, getAssignment, getPage, getPdf, putPdf, listAssignments, MAX_PAGES, putPage, saveWorking, splitQuestions, updateAssignment } from "./assignments.ts";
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

  it("reads 'Problem 1', 'Question 2:', 'Q3' as questions, and '(1)' and '2)'", () => {
    expect(splitQuestions("Problem 1 First.\nQuestion 2: Second.\nQ3. Third.").questions).toEqual([
      { label: "1", prompt: "First." },
      { label: "2", prompt: "Second." },
      { label: "3", prompt: "Third." },
    ]);
    expect(splitQuestions("(1) First.\n2) Second.").questions.map((q) => q.prompt)).toEqual(["First.", "Second."]);
    // A word that starts with q isn't a header.
    expect(splitQuestions("1. Quickly: 2 ways?\nQuite 2 lines").questions).toHaveLength(1);
  });

  it("keeps steps numbered inside a question in it, however far they go", () => {
    expect(splitQuestions("1. Prove it.\n  1. base\n  2. step\n2. Next one.\n3. Last.").questions.map((q) => q.prompt)).toEqual(["Prove it.\n  1. base\n  2. step", "Next one.", "Last."]);
    expect(splitQuestions("1. A\n2. B\n  1. x\n  2. y\n  3. z\n3. C").questions.map((q) => q.prompt)).toEqual(["A", "B\n  1. x\n  2. y\n  3. z", "C"]);
  });

  it("keeps steps numbered inside a question in it without indentation, as a PDF's text comes", () => {
    expect(splitQuestions("1. Prove it.\n1. base\n2. step\n2. Next.\n3. Last.").questions.map((q) => q.prompt)).toEqual(["Prove it.\n1. base\n2. step", "Next.", "Last."]);
    expect(splitQuestions("1. A\n2. B\n1. x\n2. y\n3. z\n3. C").questions.map((q) => q.prompt)).toEqual(["A", "B\n1. x\n2. y\n3. z", "C"]);
  });

  it("doesn't take one stray header for the questions' style", () => {
    expect(splitQuestions("Q1 counts double.\n1. one\n2. two").questions.map((q) => q.label)).toEqual(["1", "2"]);
  });

  it("takes headers over a numbered list of instructions", () => {
    const { intro, questions } = splitQuestions("Rules:\n1) show work\n2) be neat\nProblem 1 First\nProblem 2 Second");
    expect(intro).toBe("Rules:\n1) show work\n2) be neat");
    expect(questions).toEqual([{ label: "1", prompt: "First" }, { label: "2", prompt: "Second" }]);
  });

  it("doesn't read a decimal or a section number as a question's", () => {
    expect(splitQuestions("1. Compute.\n2. Weigh.\n3.5 kg of flour is used.\n3. Last.").questions.map((q) => q.prompt)).toEqual(["Compute.", "Weigh.\n3.5 kg of flour is used.", "Last."]);
    expect(splitQuestions("1.1 Intro\n1.2 More\n1. Real\n2. Two").questions.map((q) => q.label)).toEqual(["1", "2"]);
  });

  it("cuts nothing: a long text with no numbering is kept whole, past the most questions the rest stays in the last", () => {
    const long = "word ".repeat(5000).trim();
    expect(splitQuestions(long).questions[0]!.prompt).toBe(long);
    const many = Array.from({ length: 70 }, (_, i) => `${i + 1}. q${i + 1}`).join("\n");
    const { questions } = splitQuestions(many);
    expect(questions).toHaveLength(60);
    expect(questions.at(-1)!.prompt).toContain("70. q70");
  });

  it("starts a list from 0 once", () => {
    expect(splitQuestions("0. warm\n0. again\n1. one").questions.map((q) => q.label)).toEqual(["0", "1"]);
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
    expect(none.questionList).toEqual([{ label: "1", prompt: "Do this.", working: "", itemId: null, grade: null, key: expect.stringMatching(/^hw:/) }]);

    saveWorking(store, soon.id, 1, "y = 2");
    expect(listAssignments(store, g.id)[0]!.worked).toBe(1);
    // The learner merges the first two questions; the working goes with them.
    const fixed = updateAssignment(store, soon.id, { questions: [{ label: "1", prompt: "x\ny", working: "y = 2" }, { label: "2", prompt: "z", working: "" }] });
    expect(fixed.questionList.map((q) => [q.label, q.prompt, q.working])).toEqual([["1", "x\ny", "y = 2"], ["2", "z", ""]]);
    expect(() => saveWorking(store, soon.id, 5, "w")).toThrow(/isn't in the assignment/);
    expect(updateAssignment(store, soon.id, { due: null }).due).toBeNull();
    expect(() => AssignmentPatchSchema.parse({ due: "2027-13-45" })).toThrow();
    expect(() => AssignmentPatchSchema.parse({ due: "2027-02-30" })).toThrow();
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

describe("an assignment's pages as pictures (HW1b)", () => {
  let server: Server;
  let base: string;
  let asked: { systemPrompt?: string; messages: { content: unknown }[] }[] = [];
  let reply = "Problem Set 2\n1. Prove it.\n2. Count them.";
  afterEach(() => (server?.listening ? new Promise<void>((r) => server.close(() => r())) : undefined));
  const jpeg = (n = 5000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(n, 7)]).toString("base64");

  it("reads a page with a model that sees pictures, keeps the pages in order, and refuses without one", async () => {
    const { createServer } = await import("node:http");
    const { ConfigSchema, saveConfig } = await import("../config.ts");
    const { forgetVision } = await import("../models/vision.ts");
    let vision = true;
    const ollama = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ capabilities: vision ? ["completion", "vision"] : ["completion"] }));
    });
    const port = await listen(ollama, 0);
    asked = [];
    server = createGateway({
      token: TEST_TOKEN,
      home,
      store,
      streamer: {
        streamSimple: (_m: unknown, c: (typeof asked)[number]) =>
          (async function* () {
            asked.push(c);
            yield { type: "text_delta", delta: reply };
            yield { type: "done", reason: "stop" };
          })(),
      },
      resolve: async () => ({ provider: { id: "ollama" }, modelId: "test", apiKey: "" }),
    } as never);
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    const call = (path: string, method = "GET", body?: unknown) =>
      fetch(base + path, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    try {
      forgetVision();
      await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test", providers: { ollama: { baseUrl: `http://127.0.0.1:${port}/v1` } } } }), home);
      const g = goal();
      expect(((await (await call(`/api/goals/${g.slug}/assignments/read`)).json()) as { readable: boolean }).readable).toBe(true);
      const page = jpeg(900_000);
      const read = await call(`/api/goals/${g.slug}/assignments/read`, "POST", { page });
      expect(read.status).toBe(200);
      expect(((await read.json()) as { text: string }).text).toBe(reply);
      const content = asked[0]!.messages[0]!.content as { type: string; data?: string }[];
      expect(content.map((c) => c.type)).toEqual(["image", "text"]);
      expect(content[0]!.data).toBe(page);
      expect(asked[0]!.systemPrompt).toContain("Do not answer, solve, hint at");
      // Not a picture: refused before any model is asked.
      expect((await call(`/api/goals/${g.slug}/assignments/read`, "POST", { page: Buffer.from("hello there, not a jpeg at all".repeat(10)).toString("base64") })).status).toBe(400);
      expect(asked).toHaveLength(1);
      // A page that shows no assignment.
      reply = "[no assignment text found]";
      expect(await (await call(`/api/goals/${g.slug}/assignments/read`, "POST", { page })).json()).toMatchObject({ text: "" });
      // No answer at all isn't a blank page.
      reply = "";
      expect((await call(`/api/goals/${g.slug}/assignments/read`, "POST", { page })).status).toBe(502);

      const a = addAssignment(store, g.id, { title: "PS2", material: "1. Prove it.\n2. Count them." });
      // The second sent twice (its first answer lost): kept once.
      for (const [position, n] of [[0, 100], [1, 200], [1, 200]]) expect((await call(`/api/assignments/${a.id}/pages`, "POST", { position, data: jpeg(n) })).status).toBe(201);
      expect((await call(`/api/assignments/${a.id}/pages`, "POST", { position: 3, data: jpeg() })).status).toBe(400);
      expect(getAssignment(store, a.id).pages).toBe(2);
      const second = await call(`/api/assignments/${a.id}/pages/1`);
      expect(second.headers.get("content-type")).toBe("image/jpeg");
      expect(second.headers.get("cache-control")).toBe("no-store");
      expect((await second.arrayBuffer()).byteLength).toBe(203);
      expect((await call(`/api/assignments/${a.id}/pages/2`)).status).toBe(404);

      vision = false;
      forgetVision();
      expect(((await (await call(`/api/goals/${g.slug}/assignments/read`)).json()) as { readable: boolean }).readable).toBe(false);
      const refused = await call(`/api/goals/${g.slug}/assignments/read`, "POST", { page });
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toMatch(/can see pictures/);
    } finally {
      await new Promise((r) => ollama.close(r));
      forgetVision();
    }
  });

  it("keeps at most so many pages, and goes with its assignment", () => {
    const g = goal();
    const a = addAssignment(store, g.id, { title: "x", material: "1. a" });
    const page = Buffer.from(jpeg(), "base64");
    for (let i = 0; i < MAX_PAGES; i++) putPage(store, a.id, i, page);
    expect(() => putPage(store, a.id, MAX_PAGES, page)).toThrow(/at most/);
    expect(getPage(store, a.id, 0).equals(page)).toBe(true);
    store.db.run("DELETE FROM assignments WHERE id = ?", a.id);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignment_files")!.n).toBe(0);
  });
});

describe("an assignment's PDF (HW5)", () => {
  const pdf = (text = "x") => Buffer.from(`%PDF-1.4\n${text}`).toString("base64");

  it("is kept and given back, in place of the one before, and goes with its assignment", () => {
    const a = addAssignment(store, goal().id, { title: "x", material: "1. a" });
    expect(a.pdf).toBe(false);
    expect(() => getPdf(store, a.id)).toThrow(/isn't kept/);
    expect(() => putPdf(store, a.id, Buffer.from("not one").toString("base64"))).toThrow(/isn't a PDF/);
    putPdf(store, a.id, pdf("one"));
    putPdf(store, a.id, pdf("two"));
    expect(getPdf(store, a.id).toString()).toBe("%PDF-1.4\ntwo");
    expect(getAssignment(store, a.id).pdf).toBe(true);
    store.db.run("DELETE FROM assignments WHERE id = ?", a.id);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignment_pdfs")!.n).toBe(0);
  });

  it("goes through the API", async () => {
    const a = addAssignment(store, goal().id, { title: "x", material: "1. a" });
    const server: Server = createGateway({ store, home, token: TEST_TOKEN, streamer: { streamSimple: () => (async function* () {})() } });
    const url = `http://127.0.0.1:${await listen(server, 0)}`;
    const headers = { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" };
    try {
      expect((await fetch(`${url}/api/assignments/${a.id}/pdf`, { headers })).status).toBe(404);
      expect((await fetch(`${url}/api/assignments/${a.id}/pdf`, { method: "PUT", headers, body: JSON.stringify({ data: pdf() }) })).status).toBe(200);
      const got = await fetch(`${url}/api/assignments/${a.id}/pdf`, { headers });
      expect([got.headers.get("content-type"), got.headers.get("cache-control"), await got.text()]).toEqual(["application/pdf", "no-store", "%PDF-1.4\nx"]);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
