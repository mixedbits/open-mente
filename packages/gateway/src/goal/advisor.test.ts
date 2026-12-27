import { mkdtemp, rm, stat } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@openclaw/ai";
import { SKETCH_HELP } from "@openmente/sketch";
import { FIGURES_HELP } from "figurefactory";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { advisorMessages, archiveAdvisor, archivedAdvisor, keepAdvisorTurn, lastAdvisorMessage } from "./advisor.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { goalDir } from "../workspace/write.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

let home: string;
let store: Store;
let server: Server;
let base: string;
let prompts: { system: string; user: string }[];
let replies: string[];
const json = { "content-type": "application/json" };
const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: json, body: JSON.stringify(body) });
/** Ask, and read the streamed reply's events. */
const ask = async (question: string) => {
  const text = await (await post("/api/advisor", { question })).text();
  const events = [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map((m) => ({ event: m[1]!, data: JSON.parse(m[2]!) as { text?: string; message?: string } }));
  // As the page shows it: each delta added, a replace in place of all.
  let reply = "";
  for (const e of events) {
    if (e.event === "delta") reply += e.data.text;
    if (e.event === "replace") reply = e.data.text!;
  }
  return { events, reply };
};

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-advisor-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  store.createGoal({ kind: "competence", statement: "Become competent at linear algebra", weeklyHours: 6, targetLevel: "proficient", mode: "relaxed", language: "en" });
  prompts = [];
  replies = [];
  const streamer: Streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        prompts.push({ system: ctx.systemPrompt ?? "", user: typeof content === "string" ? content : content.map((c) => (c as { text?: string }).text ?? "").join("") });
        const reply = replies.shift() ?? "Nothing queued.";
        // In two pieces, as a model streams.
        yield { type: "text_delta", delta: reply.slice(0, 10) };
        yield { type: "text_delta", delta: reply.slice(10) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }) });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

describe("the advisor (AD1, AD2)", () => {
  it("is given the figures help only in a turn that asks for a picture, after the question, never the sketch help; its instructions stay the same (SK2, FE4)", async () => {
    replies.push("Tell me more.", "Here it is.");
    await ask("What should I learn next?");
    await ask("Can you draw a map of how my goals connect?");
    expect(prompts[1]!.system).toBe(prompts[0]!.system);
    expect(prompts[0]!.user).not.toContain(FIGURES_HELP);
    expect(prompts[1]!.user).toContain(FIGURES_HELP);
    for (const p of prompts) expect(`${p.system}${p.user}`).not.toContain(SKETCH_HELP.slice(0, 80));
    expect(prompts[1]!.user).toMatch(/Learner: Can you draw a map of how my goals connect\?\n\n\(If a picture would help answer this, you can draw one:/);
    // What is kept is the question alone.
    const view = await (await fetch(`${base}/api/advisor`)).json();
    expect(view.messages[2].text).toBe("Can you draw a map of how my goals connect?");
  });

  it("looks at its figure and fixes it; the broken one is never shown, and the fix is what is kept (D166)", async () => {
    const good = JSON.stringify({ type: "flow", title: "Your goals", nodes: [{ id: "a", label: "Algebra" }, { id: "b", label: "Music" }], edges: [{ from: "a", to: "b" }] });
    const broken = '{"type":"flow","nodes":';
    replies.push(`Like this:\n\n\`\`\`figure\n${broken}\n\`\`\`\n\nThen pick one.`, `\`\`\`figure\n${good}\n\`\`\``);
    const { reply } = await ask("Can you draw how my goals connect?");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.system).toContain("You check one figure");
    expect(prompts[1]!.user).toContain(broken);
    expect(prompts[1]!.user).toContain("The learner asked: Can you draw how my goals connect?");
    expect(reply).toBe(`Like this:\n\n\`\`\`figure\n${good}\n\`\`\`\n\nThen pick one.`);
    expect(reply).not.toContain(broken);
    const view = await (await fetch(`${base}/api/advisor`)).json();
    expect(view.messages.at(-1).text).toBe(reply);
  });

  it("answers as a tutor does, streamed, told it plans courses and shown the learner's goals; the turn is kept, with what a reply costs", async () => {
    replies.push("What draws you to music, and how much time do you have a week?");
    const { events, reply } = await ask("I'd like to learn something about music");
    expect(events.map((e) => e.event)).toEqual(["delta", "delta", "done"]);
    expect(reply).toBe("What draws you to music, and how much time do you have a week?");
    expect(prompts[0]!.system).toContain("learning advisor");
    expect(prompts[0]!.system).toContain("GOAL: <what they would learn");
    expect(prompts[0]!.system).toContain('"Become competent at linear algebra": no roadmap yet; 6 h a week; target proficient; active');
    const view = await (await fetch(`${base}/api/advisor`)).json();
    expect(view.messages.map((m: { role: string; text: string }) => [m.role, m.text])).toEqual([
      ["user", "I'd like to learn something about music"],
      ["assistant", "What draws you to music, and how much time do you have a week?"],
    ]);
    expect(view.ask.model).toBe("ollama/test");
    expect(view.ask.estimate).toBeTruthy();

    // The next question goes with the conversation so far.
    replies.push("Good.");
    await ask("Piano, two hours a week");
    expect(prompts[1]!.user).toBe("Conversation so far:\nLearner: I'd like to learn something about music\n\nAdvisor: What draws you to music, and how much time do you have a week?\n\nLearner: Piano, two hours a week");
  });

  it("starts a course it proposed with no model call, once, as an ordinary goal with a folder", async () => {
    const calls = prompts.length;
    const { slug } = await (await post("/api/advisor/goals", { title: "Read sheet music fluently", why: "You want to play from scores." })).json();
    expect(prompts).toHaveLength(calls);
    const goal = store.getGoal(slug);
    expect(goal).toMatchObject({ statement: "Read sheet music fluently", why: "You want to play from scores.", kind: "competence", weeklyHours: 3, targetLevel: "working", mode: "relaxed" });
    expect(await stat(goalDir(home, slug))).toBeTruthy();
    // Again, or a goal of that name already there (case aside): the same goal.
    expect((await (await post("/api/advisor/goals", { title: "read sheet music FLUENTLY", why: "" })).json()).slug).toBe(slug);
    expect((await (await post("/api/advisor/goals", { title: "Become competent at Linear Algebra." })).json()).slug).toBe(store.listGoals()[0]!.slug);
    expect(store.listGoals()).toHaveLength(2);
    expect((await post("/api/advisor/goals", { title: "x" })).status).toBe(400);
  });

  it("shows a reply from before AD2 with its proposed goals as GOAL lines, and clears the conversation on request", async () => {
    const learner = store.currentLearner()!;
    store.db.run("INSERT INTO advisor_messages (learner_id, role, text, data, created_at) VALUES (?, 'advisor', 'Try this.', ?, '2026-12-10T00:00:00Z')", learner.id, JSON.stringify({ goals: [{ statement: "Draw portraits", why: "You like faces." }] }));
    const view = await (await fetch(`${base}/api/advisor`)).json();
    expect(view.messages[0]).toMatchObject({ role: "assistant", text: "Try this.\nGOAL: Draw portraits | You like faces." });
    expect((await (await fetch(`${base}/api/advisor`, { method: "DELETE", headers: json, body: "{}" })).json()).messages).toEqual([]);
    expect((await (await fetch(`${base}/api/advisor`)).json()).messages).toEqual([]);
  });

  it("archives the conversation, which goes with no later question, and reads, goes on with and deletes one (AR2)", async () => {
    const send = async (method: string, path: string) => {
      const response = await fetch(`${base}${path}`, { method, headers: json, ...(method === "GET" ? {} : { body: "{}" }) });
      return { status: response.status, ...((await response.json()) as { messages: { text: string }[]; archived: { at: string; title: string; questions: number }[] }) };
    };
    const texts = ({ messages }: { messages: { text: string }[] }) => messages.map(({ text }) => text);
    expect((await send("POST", "/api/advisor/archive")).archived).toEqual([]); // nothing said yet
    replies.push("Try chemistry.", "Then biology.", "Drawing is good.");
    await ask("What first?");
    await ask("And then?");
    const { messages, archived } = await send("POST", "/api/advisor/archive");
    expect(messages).toEqual([]);
    expect(archived).toMatchObject([{ title: "What first?", questions: 2 }]);
    const first = `/api/advisor/archive/${encodeURIComponent(archived[0]!.at)}`;

    await ask("Something new?");
    expect(prompts.at(-1)!.user).not.toContain("What first?");
    expect(texts(await send("GET", first))).toEqual(["What first?", "Try chemistry.", "And then?", "Then biology."]);
    expect((await send("GET", "/api/advisor")).archived).toHaveLength(1);
    // Another learner has none of it.
    const own = store.currentLearner()!.id;
    store.addLearner({ name: "Maya", language: "en-US", timezone: "UTC", slots: [] });
    expect((await send("GET", "/api/advisor")).archived).toEqual([]);
    expect((await send("GET", first)).status).toBe(404);
    store.switchLearner(own);

    // Going on with one puts the other away; starting over leaves what was archived.
    const back = await send("POST", first);
    expect(texts(back)[0]).toBe("What first?");
    expect(back.archived).toMatchObject([{ title: "Something new?", questions: 1 }]);
    await send("DELETE", "/api/advisor");
    const other = `/api/advisor/archive/${encodeURIComponent(back.archived[0]!.at)}`;
    expect(texts(await send("GET", other))).toHaveLength(2);
    expect((await send("DELETE", other)).archived).toEqual([]);
    expect((await send("GET", other)).status).toBe(404);
    expect((await send("POST", other)).status).toBe(404);
  });

  it("keeps a turn with the conversation it was asked in (AR2)", () => {
    const learner = store.currentLearner()!.id;
    keepAdvisorTurn(store, learner, "First?", "One.");
    const before = lastAdvisorMessage(store, learner);
    archiveAdvisor(store, learner); // from another window, while the advisor answers
    keepAdvisorTurn(store, learner, "Second?", "Two.", before);
    expect(advisorMessages(store, learner)).toEqual([]);
    expect(archivedAdvisor(store, learner)).toMatchObject([{ title: "First?", questions: 2 }]);
  });

  it("starts over only the conversation that was shown (AR2)", async () => {
    const clear = (shown: number | null) => fetch(`${base}/api/advisor`, { method: "DELETE", headers: json, body: JSON.stringify({ shown }) });
    replies.push("One.", "Two.");
    const last = async () => (await (await fetch(`${base}/api/advisor`)).json()).last as number | null;
    expect((await clear(null)).status).toBe(200); // nothing there, as shown
    const { events } = await ask("First?");
    const shown = await last();
    expect(events.at(-1)!.data).toEqual({ last: shown });
    await post("/api/advisor/archive");
    await ask("Second?"); // in another window
    expect((await clear(shown)).status).toBe(409);
    expect((await clear(null)).status).toBe(409);
    expect(advisorMessages(store, store.currentLearner()!.id)).toHaveLength(2);
    expect((await clear(await last())).status).toBe(200);
    expect(advisorMessages(store, store.currentLearner()!.id)).toEqual([]);
  });
});
