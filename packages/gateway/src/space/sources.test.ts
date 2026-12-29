import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import type { Fetch } from "../library/reader.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { estimateCalls } from "../usage/estimate.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import { CITATIONS_OUTPUT } from "./tutor.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// Answers without references by default, and sources on request (RT7).

const PARAGRAPH = "The buffer cache keeps recently read pages of the table in memory so that a second read of the same page does not go to the disk again.";
const PAPER = `<!doctype html><html><head><title>Storage Engines</title></head><body><article><h1>Storage Engines</h1>
<p>Opening: this document describes how a database engine stores and reads its pages, with enough words to be an opening.</p>
<h2>1 Buffer Cache</h2><p>${PARAGRAPH}</p><p>Pages leave the cache when it is full and the least recently used one is chosen to go.</p></article></body></html>`;

let home: string;
let store: Store;
let server: Server;
let base: string;
let prompts: string[];
let systems: string[];
let maxTokens: (number | undefined)[];
/** Each call's `live` and `stablePrefix`: the copies' block is cached only when both are set. */
let sent: { live: boolean; stablePrefix: boolean }[];
let replies: unknown[];
/** The purpose each model call was recorded under. */
let purposes: (string | undefined)[];
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-sources-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  prompts = [];
  systems = [];
  maxTokens = [];
  sent = [];
  purposes = [];
  setUsageRecorder((r) => purposes.push(r.purpose));
  replies = [];
  const streamer: Streamer = {
    streamSimple: (_model, ctx, options) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        prompts.push(typeof content === "string" ? content : content.map((c) => (c.type === "text" ? c.text : "")).join("\n\n"));
        systems.push(ctx.systemPrompt ?? "");
        maxTokens.push(options?.maxTokens);
        sent.push({ live: options?.live === true, stablePrefix: options?.stablePrefix === true });
        const reply = replies.shift();
        yield { type: "text_delta", delta: typeof reply === "string" ? reply : JSON.stringify(reply) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const fetchPage: Fetch = async () => new Response(PAPER, { headers: { "content-type": "text/html" } });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, fetchPage, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }) });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  setUsageRecorder(null);
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const ANSWER = { sentences: [{ text: "A buffer cache keeps recently read pages in memory." }, { text: "So a second read skips the disk." }] };
const QUOTE = "keeps recently read pages of the table in memory";
const space = async () => (await (await post("/api/spaces", { url: "https://papers.test/html/1", depth: "gist" })).json()).slug as string;
const ask = async (slug: string, body: object) => (await (await post(`/api/goals/${slug}/space/tutor`, body)).json()).messages;
const count = () => purposes.filter((p) => p === "tutor_sources").length;

describe("the research tutor cites on request (RT7)", () => {
  it("is told to cite only when asked, and an answer without quotes has no sources", async () => {
    const slug = await space();
    replies.push(ANSWER);
    const messages = await ask(slug, { question: "What is a buffer cache?" });
    expect(systems[0]).toContain("Don't cite the passages or say which passage something is in, unless the learner asks where the document says something or for its sources");
    expect(systems[0]).toContain("Only then is the reply cited");
    expect(maxTokens[0]).toBe(3500);
    expect(messages[1].cited).toBe(false);
    expect(messages[1].sentences.every((s: { quote: string | null }) => s.quote === null)).toBe(true);
  });

  it("a reply that cites, as asked, has its quotes checked, and is cited", async () => {
    const slug = await space();
    replies.push({ sentences: [{ text: "It keeps pages in memory.", passage: 3, quote: QUOTE }, { text: "It never forgets.", passage: 3, quote: "words that are nowhere in the document at all" }] });
    const messages = await ask(slug, { question: "Where in the text does it say what a buffer cache is?" });
    expect(messages[1]).toMatchObject({ cited: true, dropped: 1 });
    expect(messages[1].sentences).toEqual([expect.objectContaining({ text: "It keeps pages in memory.", quote: QUOTE, where: "1 Buffer Cache" })]);
  });

  it("an answer quoted before RT7 counts as cited", async () => {
    const slug = await space();
    const goal = store.getGoal(slug);
    const data = { sentences: [{ text: "It keeps pages in memory.", quote: QUOTE, sourceId: 1, title: "Storage Engines", where: "1 Buffer Cache" }], dropped: 0 };
    store.db.run("INSERT INTO space_messages (goal_id, role, text, quote, data, created_at) VALUES (?, 'tutor', 'It keeps pages in memory.', NULL, ?, ?)", goal.id, JSON.stringify(data), new Date().toISOString());
    const saved = await (await fetch(`${base}/api/goals/${slug}/space/tutor`)).json();
    expect(saved.messages[0]).toMatchObject({ cited: true, sentences: [{ quote: QUOTE }] });
  });

  it("Sources on an answer is one call from the cached copy, and adds the quotes that check out", async () => {
    const slug = await space();
    const sourceId = store.db.get<{ id: number }>("SELECT id FROM library_sources")!.id;
    replies.push(ANSWER);
    const messages = await ask(slug, { question: "What is a buffer cache?" });
    const before = prompts.length;
    // One entry can't be read and one names a sentence as text: the rest are still used.
    replies.push({ sources: ["not an entry", { sentence: "1", passage: 3, quote: QUOTE }, { sentence: 2, passage: 3, quote: "words that are nowhere in the document at all" }] });
    const res = await post(`/api/goals/${slug}/space/tutor/${messages[1].id}/sources`, { open: sourceId });
    expect(res.status).toBe(200);
    const { message, found } = await res.json();
    expect(prompts.length - before).toBe(1);
    expect(count()).toBe(1);
    // The same instructions as a question, and the copy as its own block marked stable, asked for live: it stays cached.
    expect(systems.at(-1)).toBe(systems[0]);
    expect(sent.at(-1)).toEqual({ live: true, stablePrefix: true });
    expect(prompts.at(-1)).toContain("1. A buffer cache keeps recently read pages in memory.");
    expect(prompts.at(-1)).toContain('{"sources": [{"sentence": 1');
    expect(found).toBe(1);
    expect(message.cited).toBe(true);
    expect(message.sentences[0]).toMatchObject({ text: "A buffer cache keeps recently read pages in memory.", quote: QUOTE, sourceId, where: "1 Buffer Cache" });
    // A quote that isn't in the document leaves its sentence the tutor's own.
    expect(message.sentences[1]).toMatchObject({ quote: null, sourceId: null });
    // Kept: the conversation has it, and asking again calls nothing.
    const saved = await (await fetch(`${base}/api/goals/${slug}/space/tutor`)).json();
    expect(saved.messages[1].sentences[0].sourceId).toBe(sourceId);
    await post(`/api/goals/${slug}/space/tutor/${messages[1].id}/sources`, { open: sourceId });
    expect(prompts.length - before).toBe(1);
    // A question isn't an answer to find sources for, nor is another space's answer.
    expect((await post(`/api/goals/${slug}/space/tutor/${messages[0].id}/sources`, {})).status).toBe(404);
    const other = (await (await post("/api/spaces", { title: "Other notes", text: PARAGRAPH.repeat(5), depth: "gist" })).json()).slug as string;
    expect(other).not.toBe(slug);
    expect((await post(`/api/goals/${other}/space/tutor/${messages[1].id}/sources`, {})).status).toBe(404);
  });

  it("looks in the passages the question was given: a selection", async () => {
    const slug = await space();
    const sourceId = store.db.get<{ id: number }>("SELECT id FROM library_sources")!.id;
    replies.push(ANSWER);
    const messages = await ask(slug, { question: "What does this mean?", selection: { sourceId, text: PARAGRAPH } });
    replies.push({ sources: [{ sentence: 1, passage: 3, quote: QUOTE }] });
    const { found } = await (await post(`/api/goals/${slug}/space/tutor/${messages[1].id}/sources`, { open: sourceId })).json();
    const prompt = prompts.at(-1)!;
    expect(prompt).toMatch(/<<<passage_[0-9a-f]{16}\n3 — Storage Engines\n/);
    expect(prompt).toContain(PARAGRAPH);
    expect(prompt).toContain('The learner asked: "What does this mean?" (about: "The buffer cache keeps');
    expect(found).toBe(1);
  });

  it("an answer nothing backs, or a reply that can't be read, saves nothing, and Sources can be asked again", async () => {
    const slug = await space();
    replies.push(ANSWER);
    const messages = await ask(slug, { question: "What is a buffer cache?" });
    const path = `/api/goals/${slug}/space/tutor/${messages[1].id}/sources`;
    replies.push("I couldn't find any.");
    expect(await (await post(path, {})).json()).toMatchObject({ found: 0, message: { cited: false } });
    replies.push({ sources: [{ sentence: 1, passage: 3, quote: "words that are nowhere in the document at all" }] });
    expect(await (await post(path, {})).json()).toMatchObject({ found: 0, message: { cited: false } });
    expect(count()).toBe(2);
    replies.push({ sources: [{ sentence: 1, passage: 3, quote: QUOTE }] });
    expect(await (await post(path, {})).json()).toMatchObject({ found: 1, message: { cited: true } });
  });

  it("estimates a question without the quotes' output until calibrated, and Sources as its own job", async () => {
    const slug = await space();
    const { ask: estimate } = await (await fetch(`${base}/api/goals/${slug}/space/ask`)).json();
    expect(estimate.sources.tokens[1]).toBeGreaterThan(0);
    expect(estimate.sources.tokens[1]).toBeLessThan(estimate.estimate.tokens[1]);
    const ctx = { db: store.db, config: await loadConfig(home) };
    const usual = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1] }]);
    const uncited = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], extraOutputUntilCalibrated: -CITATIONS_OUTPUT }]);
    expect(usual.tokens[1] - uncited.tokens[1]).toBe(Math.round(CITATIONS_OUTPUT * 1.8));
    // Once the learner's history says what a reply writes, it isn't taken off again; never below nothing.
    const at = new Date().toISOString();
    for (let i = 0; i < 3; i++) store.db.run("INSERT INTO model_calls (ts, purpose, role, provider, model, input, output, duration_ms, status) VALUES (?, 'tutor', 'tutor', 'ollama', 'test', 1000, 100, 10, 'ok')", at);
    const calibrated = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], extraOutputUntilCalibrated: -CITATIONS_OUTPUT }]);
    expect(calibrated.tokens).toEqual((await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1] }])).tokens);
    const none = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], extraOutput: -10_000 }]);
    expect(none.tokens[1]).toBe(Math.round(1000 * 1.3));
  });
});
