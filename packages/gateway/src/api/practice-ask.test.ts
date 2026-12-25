import { mkdtemp, rm } from "node:fs/promises";
import { NO_FIGURE_OF_THE_PROBLEM } from "../session/integrity.ts";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// The tutor beside an open check (CT1), and the tutor beside practice while a check is open.

let asked: Context[] = [];
const streamer: Streamer = {
  streamSimple: (_m, c: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      asked.push(c);
      yield { type: "text_delta", delta: "Think about what the Estates-General was for." };
      yield { type: "done", reason: "stop" };
    })(),
};

let home: string;
let store: Store;
let server: Server;
let base: string;

beforeEach(async () => {
  asked = [];
  home = await mkdtemp(join(tmpdir(), "om-practice-ask-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

/** A goal with an open checkpoint of one question. */
function openCheck(mode: "relaxed" | "strict") {
  const goal = store.createGoal({ kind: "competence", statement: `French Revolution ${mode}`, weeklyHours: 3, targetLevel: "working", mode, language: "en" });
  const conceptId = store.addConcept(goal.id, { title: "Causes", pack: "history", masteryCriteria: "Explain the causes" });
  const assessmentId = `a-${goal.id}`;
  store.db.run("INSERT INTO assessments (id, goal_id, kind, status, concept_ids, created_at) VALUES (?, ?, 'checkpoint', 'open', '[]', ?)", assessmentId, goal.id, new Date().toISOString());
  const itemId = store.addItem(conceptId, "history", "short", { type: "short", prompt: "Why did the Estates-General meet in 1789?", rubric: ["the debt", "the king called it"], solution: "To fix the debt.", hints: [], difficulty: 2 }, 2, null);
  store.db.run("UPDATE items SET assessment_id = ? WHERE id = ?", assessmentId, itemId);
  return { goal, assessmentId };
}

const ask = (slug: string, body: Record<string, unknown>) => fetch(`${base}/api/goals/${slug}/practice/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "What was the Estates-General?", ...body }) });

describe("the tutor beside an open check (CT1)", () => {
  it("explains, and is told the check's questions so it answers and hints at none of them", async () => {
    const { goal, assessmentId } = openCheck("relaxed");
    const res = await ask(goal.slug, { assessmentId });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("event: done");
    const system = asked[0]!.systemPrompt ?? "";
    expect(system).toContain("Never answer, solve, start, check or hint at any of the check's questions");
    expect(system).toContain("- Why did the Estates-General meet in 1789?");
    // The tutors may draw unasked (SK13): not a sketch of a check's question.
    expect(system).toContain(NO_FIGURE_OF_THE_PROBLEM);
    // Nothing of how to answer it goes to the tutor.
    expect(system).not.toContain("To fix the debt");
    expect(system).not.toContain("the king called it");
  });

  it("is closed-book where the goal asks for answers on one's own, and for a check that isn't open", async () => {
    const strict = openCheck("strict");
    expect((await ask(strict.goal.slug, { assessmentId: strict.assessmentId })).status).toBe(409);
    const relaxed = openCheck("relaxed");
    store.db.run("UPDATE assessments SET status = 'done' WHERE id = ?", relaxed.assessmentId);
    expect((await ask(relaxed.goal.slug, { assessmentId: relaxed.assessmentId })).status).toBe(409);
    // Another goal's check isn't asked about from here.
    expect((await ask(relaxed.goal.slug, { assessmentId: strict.assessmentId })).status).toBe(409);
    expect(asked).toEqual([]);
  });

  it("keeps the tutor beside practice on while a check waits, told the check's questions to stay clear of (CT2)", async () => {
    const { goal } = openCheck("relaxed");
    const res = await ask(goal.slug, {});
    expect(res.status).toBe(200);
    const system = asked[0]!.systemPrompt ?? "";
    expect(system).toContain("The learner is practicing problems");
    expect(system).toContain("A check of this goal is waiting");
    expect(system).toContain("- Why did the Estates-General meet in 1789?");
    expect(system).toContain("plainly one of them reworded or split into parts");
    expect(system).toContain(NO_FIGURE_OF_THE_PROBLEM);
    expect(system).not.toContain("To fix the debt");
    expect(system).not.toContain("the king called it");
  });

  it("tells the tutor beside practice of no check once none is open", async () => {
    const { goal, assessmentId } = openCheck("relaxed");
    store.db.run("UPDATE assessments SET status = 'done' WHERE id = ?", assessmentId);
    expect((await ask(goal.slug, {})).status).toBe(200);
    expect(asked[0]!.systemPrompt ?? "").not.toContain("A check of this goal is waiting");
    expect(asked[0]!.systemPrompt ?? "").not.toContain(NO_FIGURE_OF_THE_PROBLEM);
  });

  it("leaves the tutor beside practice waiting while a check waits where checks are closed-book", async () => {
    const { goal } = openCheck("strict");
    const res = await ask(goal.slug, {});
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toMatch(/answer on your own/);
    expect(asked).toEqual([]);
  });
});

describe("a photo of the learner's work, to the tutor beside practice (PT1b)", () => {
  it("is shown to a tutor's model that sees pictures, and refused where none does", async () => {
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
      const goal = store.createGoal({ kind: "competence", statement: "Algebra", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
      const conceptId = store.addConcept(goal.id, { title: "Linear equations", pack: "math", masteryCriteria: "Solve one" });
      // A phone's photo, near the largest the phone sends.
      const photo = Buffer.alloc(900_000, 7).toString("base64");
      const res = await ask(goal.slug, { question: "Where did I go wrong?", photo, conceptId });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("event: done");
      const content = asked.at(-1)!.messages[0]!.content as { type: string; data?: string; text?: string }[];
      expect(content.map((c) => c.type)).toEqual(["image", "text"]);
      expect(content[0]!.data).toBe(photo);
      expect(content[1]!.text).toContain("a photo of the learner's own work, taken on their phone");
      // No model of the tutor's sees pictures: refused, and nothing asked.
      vision = false;
      forgetVision();
      const calls = asked.length;
      const refused = await ask(goal.slug, { question: "Where did I go wrong?", photo, conceptId });
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toMatch(/can't see pictures/);
      expect(asked).toHaveLength(calls);
    } finally {
      await new Promise((r) => ollama.close(r));
    }
  });
});
