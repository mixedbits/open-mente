import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context, Model, SimpleStreamOptions } from "@openclaw/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { whyNotStudyable } from "../api/session.ts";
import { SessionPreparer } from "./prepare.ts";
import { LessonQueue } from "./queue.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// What a queue item's build wrote, as the Queue page is given it (QO1).

const LESSON = {
  title: "Osmosis",
  intro: "An introduction.",
  sections: [{ heading: "Idea", body: "The idea, explained." }],
  keyIdeas: ["The key idea"],
  cards: [{ front: "What is the key idea?", back: "The key idea" }],
  checkQuestions: [{ question: "Why does it work this way?", rubric: ["Because of the idea"] }],
};
const WRITTEN = JSON.stringify(LESSON);
const FIRST_PIECE = WRITTEN.slice(0, 20);

/** "answer": the lesson, in two pieces. "held": the first piece, then the rest once `release` is called. "fail": nothing usable. */
let mode: "answer" | "held" | "fail" = "answer";
let release: () => void = () => {};
let holding = false;
const streamer: Streamer = {
  streamSimple: (_m: Model, _ctx: Context, opts?: SimpleStreamOptions) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      if (mode === "fail") throw new Error("The model is out of service.");
      yield { type: "text_delta", delta: FIRST_PIECE };
      if (mode === "held") {
        holding = true;
        await new Promise<void>((resolve) => {
          release = resolve;
          opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        holding = false;
        if (opts?.signal?.aborted) throw new Error("aborted");
      }
      yield { type: "text_delta", delta: WRITTEN.slice(FIRST_PIECE.length) };
      yield { type: "done", reason: "stop" };
    })(),
};

let home: string;
let store: Store;
let queue: LessonQueue;
let server: Server;
let base: string;
let slug: string;
const concept: Record<string, string> = {};

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-queue-output-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 30 }] });
  const goal = store.createGoal({ kind: "competence", statement: "Biology basics", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
  slug = goal.slug;
  for (const title of ["Osmosis", "Diffusion"]) concept[title] = store.addConcept(goal.id, { title, pack: "general", masteryCriteria: `Explain ${title}` });
  const preparer = new SessionPreparer({ store, streamer, home });
  queue = new LessonQueue(store, preparer, { studyable: (g, c) => whyNotStudyable(store, g, c), buildPlan: async () => ({ type: "cancelled" }), gapMs: 0 });
  queue.start();
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, lessonQueue: queue });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  queue.stop();
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});
beforeEach(async () => {
  mode = "answer";
  release();
  queue.hold(false);
  await queue.settled();
  for (const q of store.lessonQueue()) store.dequeueLesson(q.id);
  store.db.run("UPDATE sessions SET status = 'discarded' WHERE status IN ('ready','active','preparing','failed')");
});

const add = async (title: string) => {
  const res = await fetch(`${base}/api/lesson-queue`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: slug, conceptId: concept[title] }) });
  return ((await res.json()) as { item: { id: string } }).item.id;
};
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
};
/** The server-sent events in a response's text, as [name, data]. */
const eventsIn = (text: string) =>
  text
    .split("\n\n")
    .filter(Boolean)
    .map((frame) => [/^event: (.+)$/m.exec(frame)![1]!, JSON.parse(/^data: (.+)$/m.exec(frame)![1]!)] as [string, Record<string, unknown>]);
const outputOf = (id: string) => fetch(`${base}/api/lesson-queue/${id}/output`);

describe("a queue item's model output (QO1)", () => {
  it("is kept call by call as the item is built: the route gives what was written, then what is written, and ends with the build", async () => {
    mode = "held";
    const id = await add("Osmosis");
    await until(() => holding);
    const kept = queue.output(id)!.snapshot();
    expect(kept.calls.map((c) => [c.purpose, c.model, c.text, c.state])).toEqual([["lesson", "ollama/a", FIRST_PIECE, "writing"]]);

    const res = await outputOf(id);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    mode = "answer";
    release();
    const events = eventsIn(await res.text());
    const [first, ...rest] = events;
    expect(first![0]).toBe("record");
    expect((first![1].calls as { text: string }[]).map((c) => c.text)).toEqual([FIRST_PIECE]);
    // QO3: with the prompt the call was sent: the lesson's system prompt and the request.
    const [sent] = first![1].calls as { prompt: { system: string; messages: { role: string; text: string }[] } }[];
    expect(sent!.prompt.system).toMatch(/\S/);
    expect(sent!.prompt.messages[0]!.role).toBe("user");
    expect(sent!.prompt.messages[0]!.text).toContain("Osmosis");
    expect(rest[0]).toEqual(["delta", { call: 1, text: WRITTEN.slice(FIRST_PIECE.length), thinking: false }]);
    expect(rest[1]).toEqual(["call-end", { call: 1, state: "done", message: null }]);
    expect(rest.at(-1)).toEqual(["end", {}]);
    await queue.settled();
    expect(store.queueItem(id).state).toBe("ready");
    // Every call of the build is there, the lesson's first.
    const after = queue.output(id)!.snapshot();
    expect(after.ended).toBe(true);
    expect(after.calls[0]!.text).toBe(WRITTEN);
    // Asked for once the build is over: what was kept, then the end.
    expect(eventsIn(await (await outputOf(id)).text()).map(([name]) => name)).toEqual(["record", "end"]);
  });

  it("is empty for an item waiting its turn; unknown items are not found", async () => {
    queue.hold(true);
    const id = await add("Diffusion");
    expect(eventsIn(await (await outputOf(id)).text())).toEqual([
      ["record", { calls: [], trimmed: false, ended: true }],
      ["end", {}],
    ]);
    expect((await outputOf("no-such-item")).status).toBe(404);
  });

  it("is let go of when the item is taken out: a page following it hears the end", async () => {
    mode = "held";
    const id = await add("Osmosis");
    await until(() => holding);
    const res = await outputOf(id);
    await fetch(`${base}/api/lesson-queue/${id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });
    expect(eventsIn(await res.text()).at(-1)).toEqual(["end", {}]);
    expect(() => queue.output(id)).toThrow(/isn't in the queue/);
  });

  it("marks the calls that failed, and is kept afresh when the item is built again", async () => {
    mode = "fail";
    const id = await add("Osmosis");
    await queue.settled();
    expect(store.queueItem(id).state).toBe("failed");
    const failed = queue.output(id)!.snapshot().calls;
    expect(failed.length).toBeGreaterThan(0);
    for (const c of failed) expect([c.state, c.message]).toEqual(["failed", "The model is out of service."]);

    mode = "answer";
    await fetch(`${base}/api/lesson-queue/${id}/retry`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await queue.settled();
    expect(store.queueItem(id).state).toBe("ready");
    const again = queue.output(id)!.snapshot().calls;
    expect(again[0]).toMatchObject({ id: 1, text: WRITTEN, state: "done" });
    expect(again.some((c) => c.state === "failed")).toBe(false);
  });
});
