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
import { asksForSources, CITATIONS_OUTPUT } from "./tutor.ts";

// Short answers, and sources on request (RT7).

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
let replies: unknown[];
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-sources-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  prompts = [];
  systems = [];
  maxTokens = [];
  replies = [];
  const streamer: Streamer = {
    streamSimple: (_model, ctx, options) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        prompts.push(typeof content === "string" ? content : content.map((c) => (c.type === "text" ? c.text : "")).join("\n\n"));
        systems.push(ctx.systemPrompt ?? "");
        maxTokens.push(options?.maxTokens);
        const reply = replies.shift();
        yield { type: "text_delta", delta: typeof reply === "string" ? reply : JSON.stringify(reply) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const fetchPage: Fetch = async () => new Response(PAPER, { headers: { "content-type": "text/html" } });
  server = createGateway({ home, store, streamer, fetchPage, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }) });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const ANSWER = { sentences: [{ text: "A buffer cache keeps recently read pages in memory." }, { text: "So a second read skips the disk." }] };

describe("the research tutor answers briefly and cites on request (RT7)", () => {
  it("asks for an answer with no citations, and the answer has no sources", async () => {
    const { slug } = await (await post("/api/spaces", { url: "https://papers.test/html/1", depth: "gist" })).json();
    // A quote the model gives anyway isn't checked or shown.
    replies.push({ sentences: [{ text: "It keeps pages in memory.", passage: 3, quote: "keeps recently read pages of the table in memory" }, ...ANSWER.sentences] });
    const { messages } = await (await post(`/api/goals/${slug}/space/tutor`, { question: "What is a buffer cache?" })).json();
    // Nothing asks for quotes or passage numbers; the reply's length is as before.
    expect(systems[0]).toContain("Don't cite the passages or say which passage something is in, unless the request below asks for sources.");
    expect(systems[0]).not.toContain('"quote"');
    expect(prompts[0]).not.toContain("The learner asks for sources");
    expect(maxTokens[0]).toBe(3500);
    const reply = messages[1];
    expect(reply.cited).toBe(false);
    expect(reply.sentences).toHaveLength(3);
    expect(reply.dropped).toBe(0);
    expect(reply.sentences.every((s: { quote: string | null; sourceId: number | null }) => s.quote === null && s.sourceId === null)).toBe(true);
  });

  it("Sources on an answer is one call, and adds the quotes that check out", async () => {
    const { slug } = await (await post("/api/spaces", { url: "https://papers.test/html/1", depth: "gist" })).json();
    const sourceId = store.db.get<{ id: number }>("SELECT id FROM library_sources")!.id;
    replies.push(ANSWER);
    const { messages } = await (await post(`/api/goals/${slug}/space/tutor`, { question: "What is a buffer cache?" })).json();
    const before = prompts.length;
    replies.push({ sources: [{ sentence: 1, passage: 3, quote: "keeps recently read pages of the table in memory" }, { sentence: 2, passage: 3, quote: "words that are nowhere in the document at all" }] });
    const res = await post(`/api/goals/${slug}/space/tutor/${messages[1].id}/sources`, { open: sourceId });
    expect(res.status).toBe(200);
    const { message } = await res.json();
    expect(prompts.length - before).toBe(1);
    // The same instructions as a question (the copy stays cached), the answer's sentences, and what is asked of them.
    expect(systems.at(-1)).toBe(systems[0]);
    expect(prompts.at(-1)).toContain("1. A buffer cache keeps recently read pages in memory.");
    expect(prompts.at(-1)).toContain('{"sources": [{"sentence": 1');
    expect(message.cited).toBe(true);
    expect(message.sentences[0]).toMatchObject({ text: "A buffer cache keeps recently read pages in memory.", quote: "keeps recently read pages of the table in memory", sourceId, where: "1 Buffer Cache" });
    // A quote that isn't in the document leaves its sentence the tutor's own.
    expect(message.sentences[1]).toMatchObject({ quote: null, sourceId: null });
    // Kept: the conversation has it, and asking again calls nothing.
    const saved = await (await fetch(`${base}/api/goals/${slug}/space/tutor`)).json();
    expect(saved.messages[1].sentences[0].sourceId).toBe(sourceId);
    await post(`/api/goals/${slug}/space/tutor/${messages[1].id}/sources`, { open: sourceId });
    expect(prompts.length - before).toBe(1);
    // A question isn't an answer to find sources for.
    expect((await post(`/api/goals/${slug}/space/tutor/${messages[0].id}/sources`, {})).status).toBe(404);
  });

  it("a question that asks for sources is cited as before", async () => {
    expect(asksForSources("What is a buffer cache? With sources please")).toBe(true);
    expect(asksForSources("Where does it say pages leave the cache?")).toBe(true);
    expect(asksForSources("What is a buffer cache?")).toBe(false);
    const { slug } = await (await post("/api/spaces", { url: "https://papers.test/html/1", depth: "gist" })).json();
    replies.push({ sentences: [{ text: "It keeps pages in memory.", passage: 3, quote: "keeps recently read pages of the table in memory" }] });
    const { messages } = await (await post(`/api/goals/${slug}/space/tutor`, { question: "What is a buffer cache? Cite the document." })).json();
    expect(prompts[0]).toContain("The learner asks for sources: cite this reply.");
    expect(prompts[0]).toContain("5 to 40 consecutive words copied character for character");
    expect(maxTokens[0]).toBe(3500);
    expect(messages[1].cited).toBe(true);
    expect(messages[1].sentences[0].quote).toBe("keeps recently read pages of the table in memory");
  });

  it("estimates an answer without quotes, and Sources on one", async () => {
    const { slug } = await (await post("/api/spaces", { url: "https://papers.test/html/1", depth: "gist" })).json();
    const { ask } = await (await fetch(`${base}/api/goals/${slug}/space/ask`)).json();
    expect(ask.estimate.tokens[1]).toBeGreaterThan(0);
    // One call, writing a few quotes: less than a question at its most (asked again when unusable).
    expect(ask.sources.tokens[1]).toBeGreaterThan(0);
    expect(ask.sources.tokens[1]).toBeLessThan(ask.estimate.tokens[1]);
    // An answer without quotes writes less than the tutor's usual, by what the quotes cost.
    const ctx = { db: store.db, config: await loadConfig(home) };
    const usual = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1] }]);
    const uncited = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], extraOutput: -CITATIONS_OUTPUT }]);
    expect(usual.tokens[1] - uncited.tokens[1]).toBe(Math.round(CITATIONS_OUTPUT * 1.8));
  });
});
