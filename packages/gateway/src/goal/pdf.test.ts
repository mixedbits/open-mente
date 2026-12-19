import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { storeApiKey } from "../models/credentials.ts";
import { OutputRecord, withOutput } from "../models/output.ts";
import { createStreamer } from "../models/runtime.ts";
import { planBuilder } from "../planner/run-build.ts";
import { whyNotStudyable } from "../api/session.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { LessonQueue } from "../session/queue.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal, type GoalInput } from "../state/store.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { OpenRouterPrices } from "../usage/prices.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import { goalPdf, hasOutline, pdfsDir, savePdf } from "./pdf.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";
import { resolvePromptChoice } from "../api/prompts.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

/**
 * A goal's PDF, from its upload to the request the planner's model gets (D133). The real model library is used: the
 * providers are a server on this computer that records each request's body. Claude is asked at its real address (the PDF
 * goes nowhere else), and `fetch` takes those requests to that server: nothing goes out to the network.
 */

const PDF = Buffer.from(`%PDF-1.7\n${"the file's own bytes ".repeat(40)}\n%%EOF`);
const PDF_BASE64 = PDF.toString("base64");
const ROADMAP = JSON.stringify({
  summary: "Vectors, then matrices.",
  capstone: { description: "Solve a system of equations and explain each step.", rubric: ["Correct", "Clear"] },
  concepts: [
    { key: "vectors", title: "Vectors", masteryCriteria: "Add and scale vectors", estHours: 3, pack: "math", prereqs: [] },
    { key: "matrices", title: "Matrices", masteryCriteria: "Multiply matrices", estHours: 5, pack: "math", prereqs: ["vectors"] },
    { key: "systems", title: "Systems of equations", masteryCriteria: "Solve a system by elimination", estHours: 4, pack: "math", prereqs: ["matrices"] },
  ],
  milestones: [{ title: "Foundations", conceptKeys: ["vectors", "matrices", "systems"], checkpoint: "Compute with vectors and matrices" }],
});

interface Asked {
  url: string;
  headers: IncomingHttpHeaders;
  raw: string;
  body: { model: string; system?: unknown; messages: { role: string; content: string | { type: string; text?: string; source?: unknown }[] }[] };
}

let home: string;
let store: Store;
let ledger: UsageLedger;
let gateway: Server;
let provider: Server;
let base: string;
let providerUrl: string;
/** Every request the models were sent, in order. */
let asked: Asked[];
/** Where those to a provider's own address were going. */
let toHosts: string[];
const OWN_ADDRESSES = ["https://api.anthropic.com", "https://api.openai.com", "https://generativelanguage.googleapis.com", "https://openrouter.ai"];
/** OpenRouter's list: what says which of its models, and of OpenAI's, read PDFs. */
let models: OpenRouterPrices;
const listed = (id: string, ...reads: string[]) => ({ id, architecture: { input_modalities: ["text", ...reads] } });
const OPENROUTER_MODELS = [listed("openai/gpt-6.3-astra", "image", "file"), listed("openai/gpt-oss-120b"), listed("google/gemini-4-neon", "image", "file"), listed("meta/llama-5", "image"), listed("x-ai/grok-6", "image", "file"), listed("openrouter/auto", "image", "file")];
/** What the next requests are answered with: a status to fail with, or a reply's text. With none left: the roadmap. */
let answers: (number | string)[];

function sendEvents(res: ServerResponse, events: [string, object][]) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(""));
}

function answerAsClaude(res: ServerResponse, text: string) {
  sendEvents(res, [
    ["message_start", { message: { id: "m", type: "message", role: "assistant", model: "claude", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9000, output_tokens: 1 } } }],
    ["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { index: 0, delta: { type: "text_delta", text } }],
    ["content_block_stop", { index: 0 }],
    ["message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 300 } }],
    ["message_stop", {}],
  ]);
}

function answerAsOpenAI(res: ServerResponse, text: string) {
  const part = { type: "output_text", text, annotations: [] };
  const item = { type: "message", id: "msg", role: "assistant", status: "completed", content: [part] };
  const response = { id: "r", object: "response", status: "completed", model: "gpt", output: [item], usage: { input_tokens: 9000, output_tokens: 300, total_tokens: 9300 } };
  sendEvents(res, [
    ["response.created", { response: { ...response, status: "in_progress", output: [] } }],
    ["response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } }],
    ["response.content_part.added", { item_id: "msg", output_index: 0, content_index: 0, part: { ...part, text: "" } }],
    ["response.output_text.delta", { item_id: "msg", output_index: 0, content_index: 0, delta: text }],
    ["response.output_item.done", { output_index: 0, item }],
    ["response.completed", { response }],
  ]);
}

function answerAsGemini(res: ServerResponse, text: string) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(`data: ${JSON.stringify({ candidates: [{ index: 0, content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 300, totalTokenCount: 9300 } })}\n\n`);
}

function answerAsOther(res: ServerResponse, text: string) {
  const chunk = (delta: object, finish: string | null) => `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(`${chunk({ role: "assistant", content: text }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
}

const KEYED = ["anthropic", "openai", "google", "openrouter", "other"];

async function useModels(primary: string, fallbacks: string[] = [], providers: object = {}) {
  const models = { primary, fallbacks, providers: { ...providers, other: { baseUrl: `${providerUrl}/v1` } } };
  await saveConfig(ConfigSchema.parse({ models, auth: Object.fromEntries(KEYED.map((id) => [id, { apiKey: { source: "store" } }])) }), home);
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-pdf-"));
  vi.stubEnv("OPENMENTE_HOME", home);
  asked = [];
  toHosts = [];
  answers = [];
  models = new OpenRouterPrices(async () => Response.json({ data: OPENROUTER_MODELS }));
  provider = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      asked.push({ url: req.url ?? "", headers: req.headers, raw, body: JSON.parse(raw) });
      const answer = answers.shift() ?? ROADMAP;
      if (typeof answer === "number") {
        res.writeHead(answer, { "content-type": "application/json" });
        // (OpenAI names the error too, and the library passes that on in place of the status.)
        const code = req.url?.includes("/responses") ? { code: answer === 429 ? "rate_limit_exceeded" : "context_length_exceeded" } : {};
        res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Not this one.", ...code } }));
      } else if (req.url?.includes("/messages")) answerAsClaude(res, answer);
      else if (req.url?.includes("/responses")) answerAsOpenAI(res, answer);
      else if (req.url?.includes("streamGenerateContent")) answerAsGemini(res, answer);
      else answerAsOther(res, answer);
    });
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const to = new URL(input instanceof Request ? input.url : input);
    if (to.hostname === "127.0.0.1") return realFetch(input, init);
    if (!OWN_ADDRESSES.includes(to.origin)) throw new Error(`a test asked ${to.origin}`);
    toHosts.push(to.hostname);
    return realFetch(new URL(to.pathname + to.search, providerUrl), init);
  });
  for (const id of KEYED) await storeApiKey(id, "test-key", home);
  await useModels("anthropic/claude-opus-5-5");
  store = new Store(statePath(home));
  ledger = new UsageLedger(store.db, { config: () => loadConfig(home) });
  setUsageRecorder(ledger.recorder);
  gateway = createGateway({ token: TEST_TOKEN, home, store, ledger, streamer: createStreamer(), openrouterPrices: models });
  base = `http://127.0.0.1:${await listen(gateway, 0)}`;
});

afterEach(async () => {
  await ledger.flush();
  setUsageRecorder(null);
  for (const s of [gateway, provider]) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  store.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

async function send(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
}

/** A goal with the text read from its PDF, as the goal form makes one. */
function makeGoal(kind: GoalInput["kind"] = "competence"): Goal {
  const goal = store.createGoal({ kind, statement: `Linear algebra (${kind})`, weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
  store.setSource(goal.id, kind === "course" ? "syllabus" : "notes", kind === "course" ? "Course syllabus" : "Your document", "The text in the box: vectors, matrices.");
  return goal;
}

const keepPdf = (goal: Goal, more: object = {}) => send("POST", `/api/goals/${goal.slug}/pdf`, { name: "algebra.pdf", pages: 12, send: "pdf", sendTo: "anthropic", data: PDF_BASE64, ...more });
const keepPages = (goal: Goal) => send("POST", `/api/goals/${goal.slug}/document`, { title: "algebra", pages: ["Chapter 1, read from the whole PDF: vectors.", "Chapter 2, read from the whole PDF: matrices."] });

async function build(goal: Goal) {
  const end = await planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models })(goal, null, new AbortController().signal, () => {});
  expect(end, JSON.stringify(end).slice(0, 600)).toMatchObject({ type: "done" });
}

/** What the user's message of a request holds. */
const contentOf = (a: Asked) => a.body.messages.find((m) => m.role === "user")!.content;
const textOf = (a: Asked) => {
  const content = contentOf(a);
  return typeof content === "string" ? content : content.map((c) => c.text ?? "").join("\n");
};
const hasFile = (a: Asked) => a.raw.includes(PDF_BASE64.slice(0, 60));
const isMissing = (path: string) => stat(path).then(() => false, () => true);

describe("what the planner's model is sent (D133)", () => {
  it("is the PDF in Claude's own block, before the text, and not the document's text", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    await keepPages(goal);
    await build(goal);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe("/v1/messages");
    expect(asked[0]!.body.messages).toHaveLength(1);
    const [file, text, ...rest] = contentOf(asked[0]!) as object[];
    expect(rest).toEqual([]);
    expect(file).toEqual({ type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF_BASE64 } });
    expect(text).toMatchObject({ type: "text", text: expect.stringContaining('This is the PDF attached to this message ("algebra.pdf", 12 pages)') });
    expect(textOf(asked[0]!)).not.toContain("read from the whole PDF");
    expect(textOf(asked[0]!)).not.toContain("The text in the box");
    expect(store.journal(goal.id).some((j) => j.text.includes("generated by anthropic/claude-opus-5-5 from your PDF"))).toBe(true);
  });

  it("goes for a course too, whose syllabus it is", async () => {
    const goal = makeGoal("course");
    await keepPdf(goal);
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(true);
    expect(textOf(asked[0]!)).toContain("--- Course syllabus (syllabus) ---");
    expect(textOf(asked[0]!)).not.toContain("The text in the box");
  });

  it("goes again with a repair", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    answers = ["not a roadmap"];
    await build(goal);
    expect(asked.map(hasFile)).toEqual([true, true]);
    expect(textOf(asked[1]!)).toContain("Your previous roadmap had problems");
  });

  it("is the text alone when the learner chose that: the file never leaves", async () => {
    const goal = makeGoal();
    await keepPdf(goal, { send: "text" });
    await keepPages(goal);
    answers = ["not a roadmap"];
    await build(goal);
    expect(asked).toHaveLength(2);
    expect(asked.some(hasFile)).toBe(false);
    expect(asked.some((a) => a.raw.includes('"document"'))).toBe(false);
    expect(textOf(asked[0]!)).toContain("Chapter 2, read from the whole PDF");
    // Changed before building again.
    expect((await send("PATCH", `/api/goals/${goal.slug}/pdf`, { send: "pdf", sendTo: "anthropic" })).body.pdf.send).toBe("pdf");
    await build(goal);
    expect(hasFile(asked[2]!)).toBe(true);
  });

  it("is the text until the learner was shown the choice, whatever the model is changed to", async () => {
    // Uploaded while the planner is a model that reads text only: there was nothing to choose.
    await useModels("other/some-model");
    const goal = makeGoal();
    await keepPdf(goal, { send: null });
    const preparer = new SessionPreparer({ store, streamer: createStreamer(), home });
    const queue = new LessonQueue(store, preparer, { studyable: (g, c) => whyNotStudyable(store, g, c), buildPlan: planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models }), gapMs: 0 });
    const stateOf = () => store.lessonQueue()[0]?.state;
    answers = [500];
    queue.start();
    const item = queue.addPlan(goal.id, null);
    await vi.waitFor(() => expect(stateOf()).toBe("failed"));
    // Then Claude plans, and "Try again" is pressed on the Queue page.
    await useModels("anthropic/claude-opus-5-5");
    queue.retry(item.id);
    await vi.waitFor(() => expect(stateOf()).toBe("ready"));
    queue.stop();
    expect(asked.map((a) => [a.body.model, hasFile(a)])).toEqual([["some-model", false], ["claude-opus-5-5", false]]);
    expect(asked[1]!.raw).not.toContain("application/pdf");
  });

  it("is the text when the PDF was kept before the choice was known, though Claude plans", async () => {
    const goal = makeGoal();
    await keepPdf(goal, { send: null });
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(false);
    const e = (await send("GET", `/api/goals/${goal.slug}/estimate`)).body;
    expect(e.pdf.send).toBeNull();
    expect(e.plan).toEqual(e.pdf.text);
  });

  it("is the text where Claude is asked at another address than its own", async () => {
    await useModels("anthropic/claude-opus-5-5", [], { anthropic: { baseUrl: providerUrl } });
    const goal = makeGoal();
    await keepPdf(goal);
    await build(goal);
    expect(asked).toHaveLength(1);
    expect(hasFile(asked[0]!)).toBe(false);
    expect((await send("GET", `/api/goals/${goal.slug}/estimate`)).body.pdf).toBeNull();
    expect((await send("POST", "/api/usage/pdf-choice", { pages: 3, encrypted: false, textChars: 10 })).body.choice).toBeNull();
  });

  it("is the text past 100 pages, for a locked PDF, and where the planner's model isn't Claude", async () => {
    const long = makeGoal();
    await keepPdf(long, { pages: 101 });
    await build(long);
    const locked = makeGoal();
    await keepPdf(locked, { encrypted: true });
    await build(locked);
    const most = makeGoal();
    await keepPdf(most, { pages: 100 });
    await build(most);
    expect(asked.map(hasFile)).toEqual([false, false, true]);
    // Another model plans, Claude only stands in for it: the learner was never told the file could go there.
    await useModels("other/some-model", ["anthropic/claude-opus-5-5"]);
    answers = [500, ROADMAP];
    await build(most);
    expect(asked.at(-1)!.url).toBe("/v1/messages");
    expect(asked.slice(3).some(hasFile)).toBe(false);
  });

  it.each([400, 413, 429])("is the text when the file is refused (%i), and a repair doesn't send it again", async (status) => {
    const goal = makeGoal();
    await keepPdf(goal);
    await keepPages(goal);
    answers = [status, "not a roadmap"];
    await build(goal);
    expect(asked.map(hasFile)).toEqual([true, false, false]);
    expect(asked.every((a) => a.body.model === "claude-opus-5-5")).toBe(true);
    expect(textOf(asked[1]!)).toContain("Chapter 2, read from the whole PDF");
    expect(store.journal(goal.id).some((j) => j.text.includes("the PDF itself couldn't be sent"))).toBe(true);
  });

  it("is the text for the next model when Claude fails and that one can't read PDFs", async () => {
    await useModels("anthropic/claude-opus-5-5", ["other/some-model"]);
    const goal = makeGoal();
    await keepPdf(goal);
    await keepPages(goal);
    answers = [500];
    await build(goal);
    expect(asked.map((a) => [a.body.model, hasFile(a)])).toEqual([["claude-opus-5-5", true], ["some-model", false]]);
    expect(textOf(asked[1]!)).toContain("Chapter 2, read from the whole PDF");
  });

  it("is the learner's corrected text, not the PDF or its pages, unless they ask for the PDF after all", async () => {
    const goal = makeGoal();
    await keepPdf(goal, { corrected: true, send: null });
    await keepPages(goal);
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(false);
    expect(textOf(asked[0]!)).toContain("The text in the box: vectors, matrices.");
    expect(textOf(asked[0]!)).not.toContain("read from the whole PDF");
    await send("PATCH", `/api/goals/${goal.slug}/pdf`, { send: "pdf", sendTo: "anthropic" });
    await build(goal);
    expect(hasFile(asked[1]!)).toBe(true);
  });

  it("is the text when the kept file is gone", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    await rm(pdfsDir(home), { recursive: true });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(false);
    expect(said).toHaveBeenCalledOnce();
    said.mockRestore();
  });
});

describe("OpenAI, Gemini and OpenRouter (PF2)", () => {
  const goalFor = async (sendTo: string, more: object = {}) => {
    const goal = makeGoal();
    await keepPdf(goal, { sendTo, ...more });
    return goal;
  };
  const DATA_URL = `data:application/pdf;base64,${PDF_BASE64}`;
  const attached = expect.stringContaining("This is the PDF attached to this message");
  /** The whole body of a request, in its provider's own shape. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bodyOf = (a: Asked) => a.body as any;
  const READERS = [["openai", "openai/gpt-6.3-astra"], ["google", "google/gemini-4-neon"], ["openrouter/google", "openrouter/google/gemini-4-neon"]] as const;

  it("OpenAI is sent it as an input file, before the text", async () => {
    await useModels("openai/gpt-6.3-astra");
    await build(await goalFor("openai"));
    expect(toHosts).toEqual(["api.openai.com"]);
    const message = bodyOf(asked[0]!).input.find((m: { role: string }) => m.role === "user");
    expect(message.content).toEqual([{ type: "input_file", filename: "algebra.pdf", file_data: DATA_URL }, { type: "input_text", text: attached }]);
  });

  it("Gemini is sent it as inline data, before the text", async () => {
    await useModels("google/gemini-4-neon");
    await build(await goalFor("google"));
    expect(toHosts).toEqual(["generativelanguage.googleapis.com"]);
    expect(bodyOf(asked[0]!).contents).toEqual([{ role: "user", parts: [{ inlineData: { mimeType: "application/pdf", data: PDF_BASE64 } }, { text: attached }] }]);
  });

  it("OpenRouter is sent it for the model to read itself, never for another company to", async () => {
    await useModels("openrouter/google/gemini-4-neon");
    await build(await goalFor("openrouter/google"));
    expect(toHosts).toEqual(["openrouter.ai"]);
    const body = bodyOf(asked[0]!);
    const message = body.messages.find((m: { role: string }) => m.role === "user");
    expect(message.content).toEqual([{ type: "file", file: { filename: "algebra.pdf", file_data: DATA_URL } }, { type: "text", text: attached }]);
    expect(body.plugins).toEqual([{ id: "file-parser", pdf: { engine: "native" } }]);
  });

  it.each([413, 429])("OpenAI's own name for an error (%i) is still a refusal", async (status) => {
    await useModels("openai/gpt-6.3-astra");
    answers = [status];
    await build(await goalFor("openai"));
    expect(asked.map(hasFile)).toEqual([true, false]);
  });

  it("a dated snapshot, or a way to run a model, reads what its model reads", async () => {
    for (const [provider, model] of [["openai", "openai/gpt-6.3-astra-2026-11-03"], ["openrouter/google", "openrouter/google/gemini-4-neon:nitro"]] as const) {
      await useModels(model);
      await build(await goalFor(provider));
    }
    expect(asked.map(hasFile)).toEqual([true, true]);
  });

  it("through OpenRouter, another company's model asks again, and isn't sent it as a stand-in", async () => {
    const goal = await goalFor("openrouter/google");
    await useModels("openrouter/x-ai/grok-6");
    await build(goal);
    await useModels("openrouter/google/gemini-4-neon", ["openrouter/x-ai/grok-6"]);
    answers = [500];
    await build(goal);
    expect(asked.map(hasFile)).toEqual([false, true, false]);
  });

  it("says so, and asks again, while OpenRouter's list can't be had", async () => {
    let tries = 0;
    models = new OpenRouterPrices(async () => {
      tries++;
      throw new Error("offline");
    });
    await useModels("openai/gpt-6.3-astra");
    const scan = store.createGoal({ kind: "course", statement: "Scanned linear algebra notes", weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
    await keepPdf(scan, { sendTo: "openai" });
    const end = await planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models })(scan, null, new AbortController().signal, () => {});
    expect(end).toMatchObject({ type: "error", message: expect.stringMatching(/couldn't be checked/) });
    expect(asked).toEqual([]);
    // A failure is remembered for a while: the pages that ask don't each wait for it.
    expect(tries).toBe(1);
  });

  it.each(READERS)("%s: a refusal goes on with the text, and for a scan ends the build", async (provider, model) => {
    await useModels(model);
    answers = [400];
    await build(await goalFor(provider));
    expect(asked.map(hasFile)).toEqual([true, false]);
    const scan = store.createGoal({ kind: "course", statement: "Scanned linear algebra notes", weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
    await keepPdf(scan, { sendTo: provider });
    answers = [400];
    const end = await planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models })(scan, null, new AbortController().signal, () => {});
    expect(end.type).toBe("error");
    expect(asked.map(hasFile)).toEqual([true, false, true]);
  });

  it("only models that read files are sent it: the text where OpenRouter's list says no, or can't be had", async () => {
    for (const [provider, model] of [["openai", "openai/gpt-oss-120b"], ["openai", "openai/unheard-of"], ["openrouter/meta", "openrouter/meta/llama-5"], ["openrouter/openrouter", "openrouter/openrouter/auto"]] as const) {
      await useModels(model);
      await build(await goalFor(provider));
    }
    models = new OpenRouterPrices(async () => {
      throw new Error("offline");
    });
    await useModels("openai/gpt-6.3-astra");
    await build(await goalFor("openai"));
    expect(asked).toHaveLength(5);
    expect(asked.some(hasFile)).toBe(false);
  });

  it("agreeing to one provider isn't agreeing to another: the text, until the learner is asked again", async () => {
    const goal = await goalFor("anthropic");
    await useModels("openai/gpt-6.3-astra");
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(false);
    const { pdf } = (await send("GET", `/api/goals/${goal.slug}/estimate`)).body;
    expect(pdf).toMatchObject({ provider: "OpenAI", providerId: "openai", send: null });
    await send("PATCH", `/api/goals/${goal.slug}/pdf`, { send: "pdf", sendTo: pdf.providerId });
    await build(goal);
    expect(hasFile(asked[1]!)).toBe(true);
  });

  it("a model of another provider that stands in is sent the text, though it reads PDFs; the same provider's is sent the PDF", async () => {
    await useModels("anthropic/claude-opus-5-5", ["openai/gpt-6.3-astra"]);
    const goal = await goalFor("anthropic");
    answers = [500];
    await build(goal);
    expect(toHosts).toEqual(["api.anthropic.com", "api.openai.com"]);
    expect(asked.map(hasFile)).toEqual([true, false]);
    await useModels("anthropic/claude-opus-5-5", ["anthropic/claude-haiku-5-5"]);
    answers = [500];
    await build(goal);
    expect(asked.slice(2).map(hasFile)).toEqual([true, true]);
  });

  it("the form is told who it goes to, up to the pages each takes, and what a page costs there", async () => {
    const ask = async (pages: number) => (await send("POST", "/api/usage/pdf-choice", { pages, encrypted: false, textChars: 8000 })).body.choice;
    await useModels("google/gemini-4-neon");
    expect(await ask(1000)).toMatchObject({ provider: "Google (Gemini)", providerId: "google" });
    expect(await ask(1001)).toBeNull();
    const gemini = await ask(100);
    await useModels("openrouter/google/gemini-4-neon");
    expect(await ask(100)).toMatchObject({ provider: "OpenRouter, and whoever runs google/gemini-4-neon for it,", providerId: "openrouter/google", pdf: { tokens: gemini.pdf.tokens } });
    expect(await ask(101)).toBeNull();
    await useModels("openai/gpt-6.3-astra");
    expect((await ask(100)).pdf.tokens[0]).toBeGreaterThan(gemini.pdf.tokens[0]);
  });
});

describe("a scan: a PDF with no text in it (PF3)", () => {
  const scanned = async (kind: GoalInput["kind"] = "competence") => {
    const goal = store.createGoal({ kind, statement: `Linear algebra (${kind})`, weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
    await keepPdf(goal);
    return goal;
  };
  const buildEnd = (goal: Goal) => planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models })(goal, null, new AbortController().signal, () => {});

  it("is sent itself, named as the document it is", async () => {
    await build(await scanned());
    const course = await scanned("course");
    await build(course);
    expect(asked.map(hasFile)).toEqual([true, true]);
    expect(textOf(asked[0]!)).toContain("--- Your document (notes) ---");
    expect(textOf(asked[1]!)).toContain("--- Course syllabus (syllabus) ---");
    expect((await send("GET", `/api/goals/${course.slug}/estimate`)).body.pdf).toMatchObject({ scan: true, send: "pdf" });
  });

  it("is never planned without: no model is asked where none can read it", async () => {
    const goal = await scanned();
    await useModels("other/some-model", ["anthropic/claude-opus-5-5"]);
    expect(await buildEnd(goal)).toMatchObject({ type: "error", message: expect.stringMatching(/is a scan/) });
    await useModels("anthropic/claude-opus-5-5");
    await keepPdf(goal, { pages: 101 });
    expect(await buildEnd(goal)).toMatchObject({ type: "error", message: expect.stringMatching(/too long: 100 pages/) });
    await keepPdf(goal);
    await rm(pdfsDir(home), { recursive: true });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await buildEnd(goal)).toMatchObject({ type: "error", message: expect.stringMatching(/couldn't be read from this computer/) });
    said.mockRestore();
    expect(asked).toEqual([]);
  });

  it("ends the build when it is refused: not asked again without it, nor of a model that can't read it", async () => {
    await useModels("anthropic/claude-opus-5-5", ["other/some-model"]);
    const goal = await scanned();
    answers = [400];
    expect(await buildEnd(goal)).toMatchObject({ type: "error", message: expect.stringContaining("Not this one.") });
    expect(asked.map(hasFile)).toEqual([true]);
  });

  it("is a course's syllabus, whose units its lessons are told, and only a document to learn from elsewhere", async () => {
    expect(hasOutline(store, await scanned("course"))).toBe(true);
    expect(hasOutline(store, await scanned("exam"))).toBe(true);
    expect(hasOutline(store, await scanned())).toBe(false);
    expect(hasOutline(store, makeGoal("course"))).toBe(true);
  });

  it("is an ordinary document once text is typed for it", async () => {
    const goal = makeGoal();
    await keepPdf(goal, { corrected: true, send: null });
    await build(goal);
    expect(hasFile(asked[0]!)).toBe(false);
    expect(textOf(asked[0]!)).toContain("The text in the box");
    expect((await send("GET", `/api/goals/${goal.slug}/estimate`)).body.pdf.scan).toBe(false);
  });
});

describe("keeping a goal's PDF", () => {
  it("keeps the file under the app's folder, for this computer's user only, and deletes it with the goal", async () => {
    const goal = makeGoal("exam");
    expect((await keepPdf(goal)).body.pdf).toEqual({ name: "algebra.pdf", pages: 12, bytes: PDF.length, encrypted: false, corrected: false, send: "pdf", sendTo: "anthropic" });
    const path = join(pdfsDir(home), `${goal.id}.pdf`);
    expect((await readFile(path)).equals(PDF)).toBe(true);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await send("DELETE", `/api/goals/${goal.slug}`, {})).status).toBe(200);
    expect(await isMissing(path)).toBe(true);
    expect(store.db.all("SELECT * FROM goal_pdfs")).toEqual([]);
  });

  it("lets go of it when another text takes the document's place", async () => {
    const goal = makeGoal("course");
    await keepPdf(goal);
    await send("PUT", `/api/goals/${goal.slug}/sources`, { kind: "syllabus", text: "Another syllabus altogether: Unit 1, tensors." });
    expect(await isMissing(join(pdfsDir(home), `${goal.id}.pdf`))).toBe(true);
    expect((await send("PATCH", `/api/goals/${goal.slug}/pdf`, { send: "pdf", sendTo: "anthropic" })).status).toBe(404);
  });

  it("keeps nothing for a goal deleted while its PDF was on the way", async () => {
    const goal = makeGoal();
    const saving = savePdf(store, home, goal.id, { name: "a.pdf", pages: 1, encrypted: false, corrected: false, send: null, sendTo: null }, PDF, new Date());
    store.deleteGoal(goal.id);
    await expect(saving).rejects.toMatchObject({ code: "not_found" });
    expect(await readdir(pdfsDir(home))).toEqual([]);
  });

  it("leaves the PDF it had when another can't be kept in its place", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    store.db.raw.exec("CREATE TRIGGER no_more BEFORE INSERT ON goal_pdfs BEGIN SELECT RAISE(ABORT, 'no room'); END");
    const another = Buffer.from("%PDF-1.7 another one");
    await expect(savePdf(store, home, goal.id, { name: "b.pdf", pages: 1, encrypted: false, corrected: false, send: null, sendTo: null }, another, new Date())).rejects.toThrow("no room");
    expect(await readdir(pdfsDir(home))).toEqual([`${goal.id}.pdf`]);
    expect((await readFile(join(pdfsDir(home), `${goal.id}.pdf`))).equals(PDF)).toBe(true);
    expect(goalPdf(store, goal.id)).toMatchObject({ name: "algebra.pdf", bytes: PDF.length });
  });

  it("deletes a sub-goal's when the roadmap above it is started over", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    const topic = store.createSubgoal(store.addConcept(goal.id, { title: "Vectors", pack: "math", masteryCriteria: "Add vectors" }), null);
    await keepPdf(topic);
    expect((await send("POST", `/api/goals/${goal.slug}/plan/redo`, { confirm: true })).status).toBe(200);
    expect(await readdir(pdfsDir(home))).toEqual([`${goal.id}.pdf`]);
  });

  it("refuses what isn't a PDF, or is over 30 MB", async () => {
    const goal = makeGoal();
    expect((await keepPdf(goal, { data: Buffer.from("just text").toString("base64") })).status).toBe(400);
    const big = Buffer.alloc(30 * 1024 * 1024 + 1);
    big.write("%PDF-");
    expect(await keepPdf(goal, { data: big.toString("base64") })).toMatchObject({ status: 400, body: { message: "That PDF is over 30 MB." } });
  });

  it("never puts the file in the usage ledger, the kept model output or the log", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    answers = [400];
    const logged: unknown[] = [];
    const spies = (["log", "error", "warn", "info"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...args) => void logged.push(...args)));
    const record = new OutputRecord();
    await withOutput(record, () => build(goal));
    await ledger.flush();
    for (const s of spies) s.mockRestore();
    const calls = store.db.all<{ status: string; pdf_pages: number | null }>("SELECT * FROM model_calls ORDER BY id");
    expect(calls.map((c) => [c.status, c.pdf_pages])).toEqual([["error", 12], ["ok", null]]);
    const output = record.snapshot();
    expect(output.calls[0]!.prompt.messages[0]!.text).toContain("This is the PDF attached to this message");
    const plans = store.db.all("SELECT * FROM plans");
    expect(JSON.stringify([calls, output, plans, logged.map(String)])).not.toContain(PDF_BASE64.slice(0, 40));
  });
});

describe("what it costs", () => {
  const estimateOf = async (goal: Goal) => (await send("GET", `/api/goals/${goal.slug}/estimate`)).body;

  it("counts the pages when the PDF is sent, and the text when it isn't", async () => {
    const goal = makeGoal();
    const before = await estimateOf(goal);
    expect(before.pdf).toBeNull();
    await keepPdf(goal, { pages: 50 });
    const e = await estimateOf(goal);
    expect(e.pdf).toMatchObject({ name: "algebra.pdf", provider: "Anthropic (Claude)", send: "pdf", corrected: false });
    expect(e.plan).toEqual(e.pdf.pdf);
    // 50 pages of 3,800 tokens, once at the low end (0.6 of a first estimate).
    expect(e.plan.tokens[0] - before.extend.tokens[0]).toBe(50 * 3800 * 0.6);
    expect(e.plan.costUsd[0]).toBeGreaterThan(e.pdf.text.costUsd[0]);
    // Starting over builds the same roadmap; going further with an approved one never sends the PDF.
    expect((await send("GET", `/api/goals/${goal.slug}/plan/redo`)).body.estimate).toEqual(e.plan);
    expect(e.extend).toEqual(before.extend);
    await send("PATCH", `/api/goals/${goal.slug}/pdf`, { send: "text" });
    const text = await estimateOf(goal);
    expect(text.plan).toEqual(e.pdf.text);
    expect(text.plan).toEqual(before.plan);
  });

  it("offers the choice before the goal is made, and not where only text can be sent", async () => {
    const ask = async (more: object = {}) => (await send("POST", "/api/usage/pdf-choice", { pages: 20, encrypted: false, textChars: 8000, ...more })).body.choice;
    const choice = await ask();
    expect(choice.provider).toBe("Anthropic (Claude)");
    expect(choice.pdf.tokens[0]).toBeGreaterThan(choice.text.tokens[0]);
    expect(await ask({ pages: 101 })).toBeNull();
    expect(await ask({ encrypted: true })).toBeNull();
    await useModels("ollama/test");
    expect(await ask()).toBeNull();
    const goal = makeGoal();
    await keepPdf(goal);
    expect((await estimateOf(goal)).pdf).toBeNull();
  });

  it("doesn't take the calls that carried a PDF for what a roadmap usually costs", async () => {
    const goal = makeGoal();
    const before = await estimateOf(goal);
    for (let i = 0; i < 4; i++) await ledger.record({ purpose: "plan", provider: "anthropic", model: "claude-opus-5-5", input: 300_000, output: 5000, cacheRead: 0, cacheWrite: 0, durationMs: 1, status: "ok", fallback: false, pdfPages: 80 });
    expect((await estimateOf(goal)).plan).toEqual(before.plan);
  });

  it("goes by past roadmaps for the text, and counts the PDF's pages without a document's text beside them", async () => {
    const goal = makeGoal();
    await keepPdf(goal, { pages: 50 });
    // (Planned from documents' text: 14,000 tokens in.)
    for (let i = 0; i < 4; i++) await ledger.record({ purpose: "plan", provider: "anthropic", model: "claude-opus-5-5", input: 14_000, output: 5000, cacheRead: 0, cacheWrite: 0, durationMs: 1, status: "ok", fallback: false });
    const { pdf } = await estimateOf(goal);
    // (0.8: the low end of an estimate that goes by history.)
    expect(pdf.text.tokens[0]).toBe((14_000 + 5000) * 0.8);
    expect(pdf.pdf.tokens[0]).toBe((2500 + 50 * 3800 + 5000) * 0.8);
  });
});

describe("a roadmap built again with the prompt chosen (PX3)", () => {
  const buildWith = (goal: Goal, prompt: ChosenPrompt) => planBuilder({ store, streamer: createStreamer(), home, openrouterPrices: models })(goal, null, new AbortController().signal, () => {}, prompt);
  const lastRecord = (goal: Goal) => store.db.get<{ id: number; steps: string }>("SELECT id, steps FROM build_records WHERE kind = 'plan' AND subject = ? ORDER BY version DESC LIMIT 1", goal.id)!;
  const pdfOfSteps = (steps: string) => (JSON.parse(steps) as { kind: string; pdf?: object }[]).filter((s) => s.kind === "model").map((s) => s.pdf ?? null);

  it("is sent with the PDF wherever a fresh build would send it, and its steps say so", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    await build(goal);
    const first = lastRecord(goal);
    expect(pdfOfSteps(first.steps)).toEqual([{ name: "algebra.pdf", pages: 12 }]);
    const prompt = (await resolvePromptChoice({ store, home, openrouterPrices: models }, store, { kind: "plan", goal }, { how: "same", fromRecordId: first.id }, null))!;
    expect(await buildWith(goal, prompt)).toMatchObject({ type: "done" });
    expect(asked.map(hasFile)).toEqual([true, true]);
    expect(pdfOfSteps(lastRecord(goal).steps)).toEqual([{ name: "algebra.pdf", pages: 12 }]);
    // An edited one too.
    expect(await buildWith(goal, { how: "edited", fromRecordId: null, system: "Plan it.", user: "A roadmap, please." })).toMatchObject({ type: "done" });
    expect(hasFile(asked[2]!)).toBe(true);
  });

  it("isn't sent the same as last time when that was planned from the PDF and it can't be sent now", async () => {
    const goal = makeGoal();
    await keepPdf(goal);
    await build(goal);
    const { id } = lastRecord(goal);
    expect((await send("GET", `/api/prompts/plan?goal=${goal.slug}&start=last`)).body).toMatchObject({ available: true });
    await useModels("other/some-model");
    const last = (await send("GET", `/api/prompts/plan?goal=${goal.slug}&start=last`)).body;
    expect(last).toMatchObject({ available: false, reason: expect.stringContaining("planned from the goal's PDF") });
    const again = await send("POST", `/api/goals/${goal.slug}/plan/redo`, { confirm: true, prompt: { how: "same", fromRecordId: id } });
    expect(again).toMatchObject({ status: 409, body: { error: "pdf_not_sendable" } });
    expect(lastRecord(goal).id).toBe(id);
  });

  it("of a scan, is never planned without the PDF", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Linear algebra (scan)", weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
    await keepPdf(goal);
    await useModels("other/some-model");
    const end = await buildWith(goal, { how: "edited", fromRecordId: null, system: "Plan it.", user: "A roadmap, please." });
    expect(end).toMatchObject({ type: "error", message: expect.stringMatching(/is a scan/) });
    expect(asked).toEqual([]);
  });
});
