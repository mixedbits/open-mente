import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { addAssignment, getAssignment, saveWorking, updateAssignment, type Assignment } from "./assignments.ts";

let home: string;
let store: Store;
let server: Server;
let base: string;
let asked: { system: string; user: string }[];
let reply: Record<string, unknown>;
/** What the reviewer of the feedback answers. */
let review: Record<string, unknown>;
/** Done while the grader is at work. */
let meanwhile: () => unknown;
beforeEach(async () => {
  asked = [];
  reply = { solution: "2^3 = 8", answer: "eight subsets", score: 0.4, feedback: "You listed the single ones. What about the empty set?" };
  review = { found: null, feedback: null };
  meanwhile = () => {};
  home = await mkdtemp(join(tmpdir(), "om-hw-grade-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  const streamer = {
    streamSimple: (_m: unknown, c: { systemPrompt?: string; messages: { content: unknown }[] }) =>
      (async function* () {
        asked.push({ system: c.systemPrompt ?? "", user: JSON.stringify(c.messages[0]!.content) });
        const isReview = c.systemPrompt?.startsWith("You check the feedback");
        if (!isReview) await meanwhile();
        yield { type: "text_delta", delta: `\`\`\`json\n${JSON.stringify(isReview ? review : reply)}\n\`\`\`` };
        yield { type: "done", reason: "stop" };
      })(),
  };
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, resolve: async () => ({ provider: { id: "ollama" }, modelId: "test", apiKey: "" }) } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const goal = (over = {}) => store.createGoal({ kind: "course", statement: "Discrete math", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en", ...over });
const homework = (goalId: string) => addAssignment(store, goalId, { title: "PS1", material: "Show your work.\n1. Prove that 2^n > n.\n2. How many subsets does {1,2,3} have?" });
const submit = (a: Assignment, at: number, answer: string) =>
  fetch(`${base}/api/assignments/${a.id}/grade`, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ key: a.questionList[at]!.key, answer }) });

describe("grading a homework answer (HW6)", () => {
  it("grades the answer, keeps it with its question, and shows nothing of the grader's own solution", async () => {
    const a = homework(goal().id);
    const res = await submit(a, 1, "Three: {1}, {2}, {3}");
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toMatch(/2\^3|eight subsets/);
    expect(asked[0]!.user).toContain("How many subsets");
    expect(asked[0]!.user).toContain("Three: {1}, {2}, {3}");
    const q = getAssignment(store, a.id).questionList[1]!;
    expect(q).toMatchObject({ working: "Three: {1}, {2}, {3}", grade: { answer: "Three: {1}, {2}, {3}", score: 0.4, feedback: reply.feedback } });
    expect(store.journal(a.goalId).some((j) => j.text === 'Answer to "PS1", question 2, graded: 40%.')).toBe(true);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM evidence")!.n).toBe(0);
  });

  it("holds back feedback that says the result, unless the answer is right", async () => {
    const a = homework(goal().id);
    reply.feedback = "Not quite: there are eight subsets.";
    expect((await (await submit(a, 1, "Three")).json()).grade.feedback).not.toContain("eight subsets");
    reply.score = 1;
    expect((await (await submit(a, 1, "Eight")).json()).grade.feedback).toContain("eight subsets");
  });

  it("shows the feedback as its reviewer puts it, who is told the result", async () => {
    const a = homework(goal().id);
    Object.assign(reply, { answer: 8, feedback: "Not quite: there are 8." });
    review = { found: "there are 8", feedback: "Not quite. What about the empty set?" };
    expect((await (await submit(a, 1, "Three")).json()).grade.feedback).toBe("Not quite. What about the empty set?");
    expect(asked[1]!.user).toContain("The right result: 8");
    // One that can't be read shows nothing of the feedback, and the score still.
    review = { found: 5 };
    expect((await (await submit(a, 1, "Four")).json()).grade).toMatchObject({ score: 0.4, feedback: expect.stringMatching(/^Not all of it is right yet/) });
  });

  it("finds the result after an equals sign by code, and leaves a yes or no to the reviewer", async () => {
    const a = homework(goal().id);
    Object.assign(reply, { answer: "x = 12", feedback: "It should come to 12." });
    expect((await (await submit(a, 1, "Three")).json()).grade.feedback).not.toContain("12");
    Object.assign(reply, { answer: "no", feedback: "There is no reason given for the second case." });
    expect((await (await submit(a, 1, "Three")).json()).grade.feedback).toBe(reply.feedback);
  });

  it("grades one answer to a question at a time, and leaves the split as it is meanwhile", async () => {
    const a = homework(goal().id);
    const q = a.questionList[1]!;
    let during: number[] = [];
    meanwhile = async () => {
      meanwhile = () => {};
      const patch = await fetch(`${base}/api/assignments/${a.id}`, { method: "PATCH", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ questions: [{ label: "2a", prompt: q.prompt, working: q.working, key: q.key }] }) });
      during = [(await submit(a, 1, "Four")).status, patch.status];
    };
    expect((await submit(a, 1, "Three")).status).toBe(200);
    expect(during).toEqual([409, 409]);
    expect(getAssignment(store, a.id).questionList[1]!.grade?.answer).toBe("Three");
    expect((await submit(a, 1, "Four")).status).toBe(200);
  });

  it("says when a question can't be graded from its text", async () => {
    const a = homework(goal().id);
    reply = { solution: "", answer: null, score: null, feedback: "It goes by a figure that isn't in the text." };
    expect((await (await submit(a, 0, "x")).json()).grade).toMatchObject({ score: null });
  });

  it("keeps what is written while it is graded, and the grade with its question as the split is corrected", async () => {
    const a = homework(goal().id);
    meanwhile = () => saveWorking(store, a.id, 1, "Three, or more");
    await submit(a, 1, "Three");
    const [one, two] = getAssignment(store, a.id).questionList;
    expect(two).toMatchObject({ working: "Three, or more", grade: { answer: "Three" } });
    const as = (q: typeof one, over = {}) => ({ label: q!.label, prompt: q!.prompt, working: q!.working, key: q!.key, ...over });
    expect(updateAssignment(store, a.id, { questions: [as(two), as(one)] }).questionList.map((q) => q.grade?.answer ?? null)).toEqual(["Three", null]);
    const now = getAssignment(store, a.id).questionList;
    expect(updateAssignment(store, a.id, { questions: [as(now[0], { prompt: "Another question" }), as(now[1])] }).questionList.map((q) => q.grade)).toEqual([null, null]);
  });

  it("grades nothing where the course allows no outside help", async () => {
    const a = homework(goal({ integrity: "no_outside_help" }).id);
    const res = await submit(a, 1, "Three");
    expect([res.status, asked.length]).toEqual([409, 0]);
  });
});
