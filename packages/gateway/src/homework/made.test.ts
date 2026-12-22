import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { phoneQuestions } from "../api/phone.ts";
import { openCheckGuard } from "../api/practice-ask.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { Verifier } from "../verify/verifier.ts";
import { answerHeld } from "./made.ts";

/** What the homework tutor writes. */
let tutorReply = "What have you tried?";
let call = 0;
const streamer: Streamer = {
  streamSimple: (_m, context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      const system = context.systemPrompt ?? "";
      let text: string;
      if (system.startsWith("You review a tutor's reply")) text = '```json\n{"result": null, "confirms": null, "step": null, "copy": null}\n```';
      else if (system.includes("HOMEWORK")) text = tutorReply;
      else {
        const n = ++call * 10;
        const items = [1, 2, 3, 4].map((k) => ({ type: "numeric", prompt: `Compute $${n + k} + ${k}$.`, answer: String(n + 2 * k), check: `${n + k} + ${k}`, solution: "Add them.", hints: [], difficulty: 1 }));
        text = "```json\n" + JSON.stringify({ items }) + "\n```";
      }
      yield { type: "text_delta", delta: text };
      yield { type: "done", reason: "stop" };
    })(),
};

let home: string;
let store: Store;
let verifier: Verifier;
let server: Server;
let base: string;
let slug: string;
let goalId: string;
let adding: string;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-made-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  // (Kindergarten to grade 2: a number is checked by code, on the answer line.)
  store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", grade: "2", slots: [{ weekday: 1, start: "18:00", minutes: 60 }] });
  const goal = store.createGoal({ kind: "course", statement: "Arithmetic", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  slug = goal.slug;
  goalId = goal.id;
  adding = store.addConcept(goal.id, { title: "Adding", pack: "math", masteryCriteria: "Add two numbers" });
  verifier = new Verifier();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, verifier, resolve: async () => ({ provider: { id: "ollama" }, modelId: "test", apiKey: "" }) } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
}, 180_000);
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await verifier.close();
  store.close();
  await rm(home, { recursive: true, force: true });
});

const send = (method: string, path: string, body?: unknown) => fetch(`${base}${path}`, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const done = (sse: string) => JSON.parse(/event: done\ndata: (.*)\n/.exec(sse)![1]!);
const evidence = () => store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM evidence WHERE concept_id = ?", adding)!.n;
const answerOf = (itemId: string) => (store.item(itemId).body as { answer: string }).answer;

describe("assignments the app makes (HW3)", { timeout: 180_000 }, () => {
  let id: number;
  type Item = { id: string; exam: boolean; solution?: string };
  const read = async () => (await (await send("GET", `/api/assignments/${id}`)).json()) as { assignment: { worked: number; questionList: { key: string; itemId: string }[] }; items: Item[] };

  it("is made of proved problems, held: not on the practice page, no solution, no answer counted", async () => {
    const sse = await (await send("POST", `/api/goals/${slug}/assignments/make`, { conceptIds: [adding], count: 3, conceptId: adding, due: "2027-01-05" })).text();
    expect(sse).toContain("event: progress");
    const made = done(sse).assignment;
    id = made.id;
    expect(made).toMatchObject({ title: "Adding", made: true, handedInAt: null, questions: 3, worked: 0, lesson: "Adding" });
    const { items, band } = (await read()) as Awaited<ReturnType<typeof read>> & { band: string };
    expect(band).toBe("k2");
    expect(items.map((i) => i.exam)).toEqual([true, true, true]);
    expect((await (await send("GET", `/api/concepts/${adding}/practice`)).json()).items).toEqual([]);
    expect((await send("POST", `/api/items/${items[0]!.id}/reveal`, {})).status).toBe(409);
    const answered = await (await send("POST", `/api/items/${items[0]!.id}/attempt`, { response: "999" })).json();
    expect(answered).toMatchObject({ recorded: true, correct: false, score: 0 });
    // Changed, and right this time: the latest is the one kept.
    await send("POST", `/api/items/${items[0]!.id}/attempt`, { response: answerOf(items[0]!.id) });
    expect(store.item(items[0]!.id).attempts).toHaveLength(1);
    expect(evidence()).toBe(0);
    const now = await read();
    expect(now.assignment.worked).toBe(1);
    expect(JSON.stringify(now.items)).not.toContain('"solution"');
    // The phone's page has them too, to answer.
    expect(phoneQuestions(store, `assignment:${id}`)!.questions.map((q) => [q.exam, q.answered])).toEqual([[true, true], [true, false], [true, false]]);
    expect((await send("PATCH", `/api/assignments/${id}`, { questions: [{ label: "1", prompt: "x" }] })).status).toBe(409);
  });

  it("is named to the practice tutor, which isn't to solve it, and not to its own tutor as off limits", async () => {
    const goal = store.getGoal(goalId);
    expect(openCheckGuard(store, goal)).toContain("Compute");
    expect(openCheckGuard(store, goal, false)).toBeNull();
  });

  it("keeps its proved answers out of the tutor's replies, by code", async () => {
    const q = (await read()).assignment.questionList[1]!;
    tutorReply = `It comes to $${answerOf(q.itemId)}$.`;
    const events = await (await send("POST", `/api/assignments/${id}/tutor/${encodeURIComponent(q.key)}`, { question: "Help" })).text();
    expect(events).not.toContain("It comes to");
    expect(events).toContain("held back");
  });

  it("counts the answers when handed in, a blank as not known, and shows the solutions", async () => {
    const res = await send("POST", `/api/assignments/${id}/hand-in`, {});
    const body = (await res.json()) as { assignment: { handedInAt: string }; items: Item[] };
    expect(body.assignment.handedInAt).toBeTruthy();
    expect(body.items.map((i) => [i.exam, !!i.solution])).toEqual([[false, true], [false, true], [false, true]]);
    expect(evidence()).toBe(3);
    expect(store.db.all<{ score: number }>("SELECT score FROM evidence WHERE concept_id = ? ORDER BY id", adding).map((r) => r.score)).toEqual([1, 0, 0]);
    expect((await send("POST", `/api/assignments/${id}/hand-in`, {})).status).toBe(409);
    // A blank is not one worked.
    expect((await read()).assignment.worked).toBe(1);
    expect(phoneQuestions(store, `assignment:${id}`)).toBeNull();
    expect(store.journal(goalId).some((j) => j.text === 'Handed in "Adding": 1 of 3 right.')).toBe(true);
  });

  it("takes its uncounted problems with it when deleted before being handed in", async () => {
    const made = done(await (await send("POST", `/api/goals/${slug}/assignments/make`, { conceptIds: [adding], count: 3 })).text()).assignment;
    const list = ((await (await send("GET", `/api/assignments/${made.id}`)).json()) as { items: Item[] }).items;
    await send("DELETE", `/api/assignments/${made.id}`);
    for (const i of list) expect(store.db.get("SELECT 1 FROM items WHERE id = ? AND retired_at IS NULL", i.id)).toBeUndefined();
  });

  it("finds an answer as a word of its own, not one the question already holds", () => {
    expect(answerHeld("The total is 42.", ["42"], "Compute 40 + 2.")).toBe("42");
    expect(answerHeld("So $42$", ["42"], "")).toBe("42");
    expect(answerHeld("Look at 142 and 4.2", ["42"], "")).toBeNull();
    expect(answerHeld("You wrote 42.", ["42"], "my working: 42")).toBeNull();
    expect(answerHeld("1. Start.", ["1"], "")).toBeNull();
    expect(answerHeld("Paris is the capital.", ["paris"], "Which city?")).toBe("paris");
    for (const [answer, reply] of [["3*x**2", "$3x^2$"], ["3*x^2 + 1", "$3x^{2}+1$"], ["2*x + 1", "you get 2x+1"], ["2*x + 1", "it is 2x + 1."], ["1/2", "$\\frac{1}{2}$"], ["1250", "1,250"], ["-12", "it is \u221212"], ["14", "**14**"], ["x**2", "x**2"], ["14", "the answer is *14*"], ["3*4", "that is 3 * 4"]])
      expect(answerHeld(reply!, [answer!], ""), `${answer} in ${reply}`).toBe(answer);
    expect(answerHeld("Out of 10,000 people", ["10"], "")).toBeNull();
    expect(answerHeld("Is 3 * 4 right?", ["34"], "")).toBeNull();
  });
});
