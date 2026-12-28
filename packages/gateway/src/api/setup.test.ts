import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { friendlyModelError } from "./setup.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { addressKey } from "./http.ts";

let home: string;
let server: Server;
let base: string;
let port: number;

/** What the last call to OpenRouter added to its request. */
let sentThinking: unknown;
const fakeStreamer: Streamer = {
  streamSimple: (model, _ctx, opts) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      if (model.provider === "openrouter") sentThinking = await opts?.onPayload?.({}, model);
      if (opts?.apiKey === "bad") {
        yield { type: "error", reason: "error", error: { errorMessage: "401 invalid x-api-key" } };
        return;
      }
      if (model.id === "thinks-forever") {
        yield { type: "thinking_start" };
        yield { type: "thinking_delta", delta: "hmm" };
        yield { type: "done", reason: "length" };
        return;
      }
      if (model.id === "thinks-then-answers") {
        yield { type: "thinking_start" };
        yield { type: "text_delta", delta: "Ready." };
        yield { type: "done", reason: "stop" };
        return;
      }
      yield { type: "text_delta", delta: `Hi from ${model.provider}/${model.id}.` };
      yield { type: "done", reason: "stop", message: { usage: { input: 10, output: 5 } } };
    })(),
};

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("http://127.0.0.1:11434/api/tags")) return Response.json({ models: [{ name: "qwen3:8b" }] });
  // oMLX with its key check on (on its default port, or one the person chose): lists models only for its key.
  if (/^http:\/\/127\.0\.0\.1:(8000|8123)\/v1\/models/.test(url)) {
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    return auth === "Bearer om-key" ? Response.json({ data: [{ id: "Qwen3-8B-4bit" }] }) : Response.json({}, { status: 401 });
  }
  if (url.startsWith("https://api.anthropic.com/v1/models")) return Response.json({ data: [{ id: "claude-x", display_name: "Claude X" }] });
  // OpenAI: answers once `openaiGate` opens (a slow listing); a key with no chat models lists none.
  if (url.startsWith("https://api.openai.com/v1/models")) {
    await openaiGate;
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    return Response.json({ data: auth === "Bearer sk-empty" ? [] : [{ id: "gpt-x" }] });
  }
  if (url.startsWith("http://slow.example/v1/models")) {
    slowServerAsked();
    await slowServer;
    return Response.json({ data: [{ id: "m" }] });
  }
  // OpenRouter lists its models for anyone, whatever the key.
  if (url.startsWith("https://openrouter.ai/api/v1/models")) return Response.json({ data: [{ id: "vendor/model-x", reasoning: { supported_efforts: ["max", "high", "low", "none"], default_effort: "high", mandatory: false } }] });
  throw new TypeError("fetch failed");
}) as typeof fetch;

/** A server that answers its listing once `openSlowServer` is called. */
let slowServer: Promise<void> = Promise.resolve();
let openSlowServer = () => {};
let slowServerAsked = () => {};

let openaiGate: Promise<void> = Promise.resolve();
/** Holds OpenAI's model listing until the returned function is called. */
function holdOpenAiListing(): () => void {
  let open!: () => void;
  openaiGate = new Promise((r) => (open = r));
  return () => {
    open();
    openaiGate = Promise.resolve();
  };
}

const configPath = () => join(home, "openmente.json5");
const credentialsFile = () => readFile(join(home, "credentials.json"), "utf8").catch(() => "");

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-setup-"));
  server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {} });
  port = await listen(server, 0);
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  await rm(home, { recursive: true, force: true });
});

const post = (path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Raw request so we can forge Host/Origin headers (fetch won't let us). No token unless the headers have one. */
function raw(path: string, headers: Record<string, string>, method = "GET"): Promise<number> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers, method }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on("error", reject)
      .end();
  });
}

/** The headers of a request from the app's page: this address, with the launch's token. */
const fromApp = (extra: Record<string, string> = {}) => ({ host: `127.0.0.1:${port}`, "x-openmente-token": TEST_TOKEN, ...extra });

describe("setup API", () => {
  it("starts unconfigured", async () => {
    const state = await (await fetch(`${base}/api/setup/state`)).json();
    expect(state).toMatchObject({ configured: false, primary: null });
    expect(state.providers.map((p: { id: string }) => p.id)).toContain("ollama");
  });

  it("detects a running local server", async () => {
    const { detected } = await (await fetch(`${base}/api/setup/detect`)).json();
    expect(detected).toEqual([
      expect.objectContaining({ provider: "ollama", models: [{ id: "qwen3:8b", label: "qwen3:8b" }] }),
      { provider: "omlx", found: "oMLX is running on this computer and asks for its API key" },
    ]);
  });

  it("lists oMLX's models with its key, pasted or saved", async () => {
    const without = await post("/api/setup/models", { provider: "omlx" });
    expect(without.status).toBe(401);
    expect((await without.json()).message).toBe("oMLX on this computer asks for an API key. Enter the one you set in its settings.");
    const omlx = async () => (await (await fetch(`${base}/api/setup/state`)).json()).providers.find((p: { id: string }) => p.id === "omlx");
    expect(await omlx()).toMatchObject({ kind: "local", keyOptional: true, hasKey: false });
    // Pasted and found to work: kept, without being saved as the primary model.
    const pasted = await post("/api/setup/models", { provider: "omlx", apiKey: "om-key" });
    expect(await pasted.json()).toEqual({ models: [{ id: "Qwen3-8B-4bit", label: "Qwen3-8B-4bit" }], kept: true });
    expect(await omlx()).toMatchObject({ hasKey: true });
    // Saved: found again without pasting it, and offered among the models to choose from.
    expect((await (await post("/api/setup/models", { provider: "omlx" })).json()).models).toHaveLength(1);
    const { available } = await (await fetch(`${base}/api/setup/roles`)).json();
    expect(available.map((m: { ref: string }) => m.ref)).toContain("omlx/Qwen3-8B-4bit");
  });

  it("keeps how long Ollama keeps a model loaded, without canceling what's being made", async () => {
    let changed = 0;
    await new Promise((r) => server.close(r));
    server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {}, onModelsChanged: () => changed++ });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    const ollama = async () => (await (await fetch(`${base}/api/setup/state`)).json()).providers.find((p: { id: string }) => p.id === "ollama");
    expect(await ollama()).toMatchObject({ keepAlive: "" });
    expect((await (await fetch(`${base}/api/setup/state`)).json()).providers.find((p: { id: string }) => p.id === "lmstudio").keepAlive).toBeUndefined();
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    expect(changed).toBe(1);
    // Not as Ollama reads it, or past what its clock holds (it would turn every request away): refused.
    for (const bad of ["5 minutes", "3000000h", "99999999999"]) expect((await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", keepAlive: bad })).status).toBe(400);
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", keepAlive: "24h" });
    expect(await ollama()).toMatchObject({ keepAlive: "24h" });
    expect(await readFile(join(home, "openmente.json5"), "utf8")).toContain('"keepAlive": "24h"');
    // Leaving it out keeps it; empty clears it. Neither changes which models make things.
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    expect(await ollama()).toMatchObject({ keepAlive: "24h" });
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", keepAlive: "" });
    expect(await ollama()).toMatchObject({ keepAlive: "" });
    expect(changed).toBe(1);
  });

  it("keeps Ollama's thinking turned off, without canceling what's being made", async () => {
    let changed = 0;
    await new Promise((r) => server.close(r));
    server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {}, onModelsChanged: () => changed++ });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    const provider = async (id: string) => (await (await fetch(`${base}/api/setup/state`)).json()).providers.find((p: { id: string }) => p.id === id);
    expect(await provider("ollama")).toMatchObject({ thinking: true });
    expect((await provider("lmstudio")).thinking).toBeUndefined();
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", keepAlive: "24h" });
    expect(changed).toBe(1);
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", thinking: false });
    expect(await provider("ollama")).toMatchObject({ thinking: false, keepAlive: "24h" });
    expect(await readFile(join(home, "openmente.json5"), "utf8")).toContain('"thinking": false');
    // Leaving it out keeps it; turning it back on forgets it, and leaves the rest. Neither changes which models make things.
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    expect(await provider("ollama")).toMatchObject({ thinking: false });
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", thinking: true });
    expect(await provider("ollama")).toMatchObject({ thinking: true, keepAlive: "24h" });
    expect(await readFile(join(home, "openmente.json5"), "utf8")).not.toContain("thinking");
    // Not Ollama: nothing is kept.
    await post("/api/setup/save", { provider: "lmstudio", model: "m", thinking: false });
    expect(await readFile(join(home, "openmente.json5"), "utf8")).not.toContain("thinking");
    expect(changed).toBe(2);
  });

  it("keeps the port the person set for oMLX", async () => {
    const omlxBase = "http://127.0.0.1:8123/v1";
    await post("/api/setup/save", { provider: "omlx", model: "Qwen3-8B-4bit", apiKey: "om-key", baseUrl: omlxBase });
    const { providers } = await (await fetch(`${base}/api/setup/state`)).json();
    expect(providers.find((p: { id: string }) => p.id === "omlx")).toMatchObject({ baseUrl: omlxBase, hasKey: true });
    // Its saved address and key are used without sending them again.
    expect((await (await post("/api/setup/models", { provider: "omlx" })).json()).models).toHaveLength(1);
    const { detected } = await (await fetch(`${base}/api/setup/detect`)).json();
    expect(detected.map((d: { provider: string }) => d.provider)).toContain("omlx");
    // Back to its default port.
    const back = await (await post("/api/setup/save", { provider: "omlx", model: "Qwen3-8B-4bit", baseUrl: "http://127.0.0.1:8000/v1" })).json();
    expect(back.providers.find((p: { id: string }) => p.id === "omlx").baseUrl).toBe("http://127.0.0.1:8000/v1");
  });

  it("sends a saved key only to the server it was saved for", async () => {
    const own = { provider: "myserver", model: "m" };
    expect((await post("/api/setup/save", { ...own, baseUrl: "https://mine.example/v1", apiKey: "sk-saved" })).status).toBe(200);
    for (const [path, extra] of [["models", {}], ["test", { model: "m" }], ["save", { model: "m" }]] as const) {
      const refused = await post(`/api/setup/${path}`, { provider: "myserver", baseUrl: "https://elsewhere.example/v1", ...extra });
      expect(refused.status, path).toBe(400);
      expect(await refused.text(), path).toContain("only used with the address it was saved for");
    }
    expect(await readFile(configPath(), "utf8")).not.toContain("elsewhere");
    // The same server at another path; and another server, with its own key.
    expect((await post("/api/setup/save", { ...own, baseUrl: "https://mine.example/v2" })).status).toBe(200);
    expect((await post("/api/setup/save", { ...own, baseUrl: "https://elsewhere.example/v1", apiKey: "sk-other" })).status).toBe(200);
  });

  it("doesn't take another address for an online provider, with a key or without", async () => {
    for (const apiKey of [undefined, "junk"]) {
      for (const path of ["models", "test", "save"]) {
        const body = { provider: "anthropic", baseUrl: "https://elsewhere.example", ...(path === "models" ? {} : { model: "m" }), ...(apiKey ? { apiKey } : {}) };
        expect((await post(`/api/setup/${path}`, body)).status, path).toBe(400);
      }
    }
    expect(await readFile(configPath(), "utf8").catch(() => "")).not.toContain("elsewhere");
  });

  it("takes no address that names an environment variable", async () => {
    const res = await post("/api/setup/test", { provider: "cloudflare-ai-gateway", apiKey: "junk", model: "m", baseUrl: "http://elsewhere.example/{ANTHROPIC_API_KEY}" });
    expect(res.status).toBe(400);
  });

  it("keeps a key set by hand for a local server from another address", async () => {
    await writeFile(join(home, "credentials.json"), JSON.stringify({ version: 1, apiKeys: { lmstudio: "by-hand" } }));
    await writeFile(configPath(), JSON.stringify({ auth: { lmstudio: { apiKey: { source: "store" } } } }));
    for (const path of ["test", "save"]) {
      expect((await post(`/api/setup/${path}`, { provider: "lmstudio", model: "m", baseUrl: "http://elsewhere.example/v1" })).status, path).toBe(400);
    }
  });

  it("doesn't keep a slow listing's address beside a key saved meanwhile", async () => {
    slowServer = new Promise((r) => (openSlowServer = r));
    const asked = new Promise<void>((r) => (slowServerAsked = r));
    const listing = post("/api/setup/models", { provider: "omlx", baseUrl: "http://slow.example/v1" });
    await asked;
    await post("/api/setup/models", { provider: "omlx", apiKey: "om-key" });
    openSlowServer();
    expect(await (await listing).json()).toMatchObject({ kept: false });
    expect(await readFile(configPath(), "utf8")).not.toContain("slow.example");
  });

  it("keeps a local server's key on this computer", async () => {
    await post("/api/setup/save", { provider: "omlx", model: "Qwen3-8B-4bit", apiKey: "om-key" });
    expect((await post("/api/setup/models", { provider: "omlx", baseUrl: "http://127.0.0.1:8123/v1" })).status).toBe(200);
    expect((await post("/api/setup/models", { provider: "omlx", baseUrl: "http://elsewhere.example:8000/v1" })).status).toBe(400);
  });

  it("keeps a key that lists models, without making its model the primary one", async () => {
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    const res = await post("/api/setup/models", { provider: "anthropic", apiKey: "sk-works" });
    expect(await res.json()).toMatchObject({ kept: true });
    const config = await readFile(join(home, "openmente.json5"), "utf8");
    expect(config).toContain('"source": "store"');
    expect(config).not.toContain("sk-works");
    expect(await readFile(join(home, "credentials.json"), "utf8")).toContain("sk-works");
    const state = await (await fetch(`${base}/api/setup/state`)).json();
    expect(state.primary).toBe("ollama/qwen3:8b");
    expect(state.providers.find((p: { id: string }) => p.id === "anthropic")).toMatchObject({ hasKey: true });
    // Usable for a job, whichever model is the primary one.
    const { available } = await (await fetch(`${base}/api/setup/roles`)).json();
    expect(available.map((m: { ref: string }) => m.ref)).toContain("anthropic/claude-x");
    const roles = await fetch(`${base}/api/setup/roles`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ planner: "anthropic/claude-x" }) });
    expect(roles.status).toBe(200);
    // Save, without the key again, still makes a model the primary one.
    const saved = await (await post("/api/setup/save", { provider: "anthropic", model: "claude-x" })).json();
    expect(saved.primary).toBe("anthropic/claude-x");
  });

  it("keeps nothing when the listing fails, or when nothing was typed", async () => {
    const rejected = await post("/api/setup/models", { provider: "omlx", apiKey: "wrong-key" });
    expect(rejected.status).toBe(401);
    const unreachable = await post("/api/setup/models", { provider: "lmstudio", baseUrl: "http://127.0.0.1:9999/v1" });
    expect(unreachable.status).toBe(502);
    expect(await (await post("/api/setup/models", { provider: "ollama" })).json()).toMatchObject({ kept: false });
    await expect(readFile(join(home, "credentials.json"), "utf8")).rejects.toThrow();
    await expect(readFile(join(home, "openmente.json5"), "utf8")).rejects.toThrow();
  });

  it("refuses a subscription token when listing, and keeps nothing", async () => {
    const res = await post("/api/setup/models", { provider: "anthropic", apiKey: "sk-ant-oat01-abc" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("subscription_token");
    await expect(readFile(join(home, "credentials.json"), "utf8")).rejects.toThrow();
  });

  it("keeps the address a local server answered at", async () => {
    const omlxBase = "http://127.0.0.1:8123/v1";
    await post("/api/setup/models", { provider: "omlx", apiKey: "om-key", baseUrl: omlxBase });
    const { providers } = await (await fetch(`${base}/api/setup/state`)).json();
    expect(providers.find((p: { id: string }) => p.id === "omlx")).toMatchObject({ baseUrl: omlxBase, hasKey: true });
    const { available } = await (await fetch(`${base}/api/setup/roles`)).json();
    expect(available.map((m: { ref: string }) => m.ref)).toContain("omlx/Qwen3-8B-4bit");
  });

  it("doesn't change the key or address of a provider in use: that's Save's job, after a test", async () => {
    let changed = 0;
    await new Promise((r) => server.close(r));
    server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {}, onModelsChanged: () => changed++ });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    await post("/api/setup/save", { provider: "anthropic", model: "claude-x", apiKey: "sk-works" });
    await post("/api/setup/save", { provider: "omlx", model: "Qwen3-8B-4bit", apiKey: "om-key" });
    await fetch(`${base}/api/setup/roles`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ planner: "anthropic/claude-x" }) });
    const changedBefore = changed;
    // A typo in the key of a provider a role uses: its models list (listing is weak proof), the working key stays.
    expect(await (await post("/api/setup/models", { provider: "anthropic", apiKey: "sk-typo" })).json()).toMatchObject({ kept: false });
    expect(await credentialsFile()).toContain("sk-works");
    expect(await credentialsFile()).not.toContain("sk-typo");
    // Another address for the primary model's provider: listed, not saved, nothing canceled.
    expect(await (await post("/api/setup/models", { provider: "omlx", baseUrl: "http://127.0.0.1:8123/v1" })).json()).toMatchObject({ kept: false });
    const { providers } = await (await fetch(`${base}/api/setup/state`)).json();
    expect(providers.find((p: { id: string }) => p.id === "omlx").baseUrl).toBe("http://127.0.0.1:8000/v1");
    expect(changed).toBe(changedBefore);
  });

  it("keeps nothing from OpenRouter's listing, which doesn't check the key", async () => {
    const res = await post("/api/setup/models", { provider: "openrouter", apiKey: "sk-or-typo" });
    expect(await res.json()).toMatchObject({ models: [{ id: "vendor/model-x" }], kept: false });
    expect(await credentialsFile()).toBe("");
  });

  it("offers the thinking a model of OpenRouter lists, and keeps what is chosen without canceling what's being made", async () => {
    let changed = 0;
    await new Promise((r) => server.close(r));
    server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {}, onModelsChanged: () => changed++ });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    const ref = "openrouter/vendor/model-x";
    const put = (body: object) => fetch(`${base}/api/setup/roles`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const read = async () => (await fetch(`${base}/api/setup/roles`)).json();
    await post("/api/setup/save", { provider: "openrouter", model: "vendor/model-x", apiKey: "sk-or" });
    const before = changed;
    expect((await read()).available.find((m: { ref: string }) => m.ref === ref).thinking).toEqual({ levels: ["none", "low", "high"], usual: "high" });
    expect((await put({ thinking: { [ref]: "low" } })).status).toBe(200);
    expect((await read()).thinking).toEqual({ [ref]: "low" });
    // The test message is asked the same way.
    await (await post("/api/setup/test", { provider: "openrouter", model: "vendor/model-x" })).text();
    expect(sentThinking).toEqual({ reasoning: { effort: "low" } });
    // Another job's change leaves it; null is the model's own way again.
    await put({ drill: null });
    expect((await read()).thinking).toEqual({ [ref]: "low" });
    await put({ thinking: { [ref]: null } });
    expect(await readFile(configPath(), "utf8")).not.toContain("thinking");
    expect(changed).toBe(before);
    for (const bad of [{ [ref]: "max" }, { "ollama/qwen3:8b": "low" }]) expect((await put({ thinking: bad })).status).toBe(400);
  });

  it("keeps nothing for an empty list, unchanged Ollama settings, or a key for a server that takes none", async () => {
    expect(await (await post("/api/setup/models", { provider: "openai", apiKey: "sk-empty" })).json()).toMatchObject({ models: [], kept: false });
    expect(await (await post("/api/setup/models", { provider: "ollama", keepAlive: "", thinking: true })).json()).toMatchObject({ kept: false });
    await expect(readFile(configPath(), "utf8")).rejects.toThrow();
    // Ollama takes no key: its setting is kept, the key isn't, by the listing or by Save.
    expect(await (await post("/api/setup/models", { provider: "ollama", apiKey: "sk-stray", keepAlive: "24h" })).json()).toMatchObject({ kept: true });
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b", apiKey: "sk-stray" });
    expect(await credentialsFile()).toBe("");
    expect(await readFile(configPath(), "utf8")).not.toContain("\"source\"");
  });

  it("keeps a connection on the config as it is after a slow listing, not as it was before", async () => {
    const release = holdOpenAiListing();
    const listing = post("/api/setup/models", { provider: "openai", apiKey: "sk-openai" });
    await new Promise((r) => setTimeout(r, 50));
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    release();
    expect(await (await listing).json()).toMatchObject({ kept: true });
    const state = await (await fetch(`${base}/api/setup/state`)).json();
    expect(state.primary).toBe("ollama/qwen3:8b");
    expect(state.providers.find((p: { id: string }) => p.id === "openai")).toMatchObject({ hasKey: true });
  });

  it("doesn't write over a config that became unreadable during the listing", async () => {
    const release = holdOpenAiListing();
    const listing = post("/api/setup/models", { provider: "openai", apiKey: "sk-openai" });
    await new Promise((r) => setTimeout(r, 50));
    await writeFile(configPath(), "{ not json5");
    release();
    expect(await (await listing).json()).toMatchObject({ kept: false });
    expect(await readFile(configPath(), "utf8")).toBe("{ not json5");
    expect(await credentialsFile()).toBe("");
  });

  it("lists models, requiring a key for API providers", async () => {
    expect((await post("/api/setup/models", { provider: "anthropic" })).status).toBe(400);
    // A provider id longer than 64 characters.
    expect((await post("/api/setup/save", { provider: "a".repeat(65), apiKey: "sk-x", model: "m" })).status).toBe(400);
    const res = await post("/api/setup/models", { provider: "anthropic", apiKey: "sk-1" });
    expect((await res.json()).models).toEqual([{ id: "claude-x", label: "Claude X" }]);
    expect((await post("/api/setup/models", { provider: "lmstudio" })).status).toBe(502);
  });

  it("streams a test completion as server-sent events", async () => {
    const res = await post("/api/setup/test", { provider: "ollama", model: "qwen3:8b" });
    const body = await res.text();
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(body).toContain('event: delta\ndata: {"text":"Hi from ollama/qwen3:8b."}');
    expect(body).toContain("event: done");
  });

  it("reports model errors in the stream", async () => {
    const body = await (await post("/api/setup/test", { provider: "anthropic", model: "claude-x", apiKey: "bad" })).text();
    expect(body).toContain("event: error");
    expect(body).toContain("Anthropic (Claude) rejected that API key.");
  });

  it("reports thinking, and explains when thinking used the whole budget", async () => {
    const ok = await (await post("/api/setup/test", { provider: "ollama", model: "thinks-then-answers" })).text();
    expect(ok.indexOf("event: thinking")).toBeLessThan(ok.indexOf("event: delta"));
    expect(ok).toContain("event: done");
    const cut = await (await post("/api/setup/test", { provider: "ollama", model: "thinks-forever" })).text();
    expect(cut).toContain("whole budget thinking");
  });

  it("rejects Claude subscription tokens on test and save", async () => {
    const test = await post("/api/setup/test", { provider: "anthropic", model: "claude-x", apiKey: "sk-ant-oat01-abc" });
    expect(test.status).toBe(400);
    expect((await test.json()).error).toBe("subscription_token");
    const save = await post("/api/setup/save", { provider: "anthropic", model: "claude-x", apiKey: "sk-ant-oat01-abc" });
    expect(save.status).toBe(400);
  });

  it("saves the primary model and stores the key outside the config", async () => {
    const res = await post("/api/setup/save", { provider: "anthropic", model: "claude-x", apiKey: "sk-secret", fallbacks: ["ollama/qwen3:8b"] });
    expect(await res.json()).toMatchObject({ configured: true, primary: "anthropic/claude-x", fallbacks: ["ollama/qwen3:8b"] });
    const config = await readFile(join(home, "openmente.json5"), "utf8");
    expect(config).toContain('"source": "store"');
    expect(config).not.toContain("sk-secret");
    expect(await readFile(join(home, "credentials.json"), "utf8")).toContain("sk-secret");
  });

  it("says when the models changed, so what was being created with the old ones is canceled (D107)", async () => {
    let changed = 0;
    await new Promise((r) => server.close(r));
    server = createGateway({ token: TEST_TOKEN, home, streamer: fakeStreamer, fetch: fakeFetch, env: {}, onModelsChanged: () => changed++ });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    expect(changed).toBe(1);
    // The same models saved again change nothing.
    await post("/api/setup/save", { provider: "ollama", model: "qwen3:8b" });
    expect(changed).toBe(1);
    await post("/api/setup/save", { provider: "ollama", model: "llama3:8b" });
    expect(changed).toBe(2);
    // A model given a role changes the models too.
    await fetch(`${base}/api/setup/roles`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ drill: "ollama/qwen3:8b" }) });
    expect(changed).toBe(3);
  });

  it("validates input", async () => {
    expect((await post("/api/setup/save", { provider: "anthropic" })).status).toBe(400);
    expect((await post("/api/setup/models", { provider: "x", baseUrl: "file:///etc/passwd" })).status).toBe(400);
    expect((await post("/api/setup/models", { provider: "nope" })).status).toBe(400);
  });
});

describe("friendlyModelError", () => {
  it("maps common provider failures to plain language", () => {
    expect(friendlyModelError('401 {"type":"error","error":{"type":"authentication_error"}}', "Anthropic")).toMatch(/^Anthropic rejected that API key\. Copy the whole key again/);
    expect(friendlyModelError("Your credit balance is too low", "Anthropic")).toMatch(/has no credit.*billing/);
    expect(friendlyModelError("529 overloaded_error", "Anthropic")).toMatch(/busy/);
    expect(friendlyModelError("404 not_found_error: model: claude-nope", "Anthropic")).toMatch(/doesn't recognize/);
    expect(friendlyModelError("something else", "Anthropic")).toBe("something else");
  });
});

describe("local request guard", () => {
  it("blocks DNS-rebinding hosts and cross-site origins", async () => {
    expect(await raw("/api/setup/state", fromApp())).toBe(200);
    expect(await raw("/api/setup/state", fromApp({ host: `localhost:${port}`, origin: `http://localhost:${port}` }))).toBe(200);
    expect(await raw("/api/setup/state", fromApp({ host: `evil.example:${port}` }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ origin: "https://evil.example" }))).toBe(403);
  });

  it("asks every request for the launch's token (D152), health too", async () => {
    expect(await raw("/api/setup/state", { host: `127.0.0.1:${port}` })).toBe(401);
    expect(await raw("/api/health", { host: `127.0.0.1:${port}` })).toBe(401);
    expect(await raw("/api/setup/state", fromApp({ "x-openmente-token": "wrong" }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ "x-openmente-token": `${TEST_TOKEN}x` }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ "x-openmente-token": "" }))).toBe(403);
    expect(await raw("/api/health", fromApp())).toBe(200);
    const unkeyed = await fetch(`${base}/api/setup/state`, { headers: { "x-openmente-token": "wrong" } });
    expect(await unkeyed.json()).toMatchObject({ ok: false, error: "wrong_token" });
  });

  it("refuses another page on this computer, even with the token", async () => {
    // Another program's page: another port, or the other loopback name.
    expect(await raw("/api/setup/state", fromApp({ origin: "http://127.0.0.1:5173" }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ origin: `http://localhost:${port}` }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ origin: "null" }))).toBe(403);
    expect(await raw("/api/setup/state", fromApp({ origin: `http://127.0.0.1:${port}` }))).toBe(200);
  });

  it("refuses a cross-site request that sends no Origin (a picture or a script tag)", async () => {
    for (const site of ["cross-site", "same-site"]) {
      expect(await raw("/api/setup/state", { host: `127.0.0.1:${port}`, "sec-fetch-site": site })).toBe(403);
      expect(await raw("/api/setup/state", fromApp({ "sec-fetch-site": site }))).toBe(403);
      expect(await raw(`/api/figures/x/image?t=${addressKey(TEST_TOKEN, "/api/figures/x/image")}`, { host: `127.0.0.1:${port}`, "sec-fetch-site": site })).toBe(403);
    }
    expect(await raw("/api/setup/state", fromApp({ "sec-fetch-site": "same-origin" }))).toBe(200);
    expect(await raw("/api/setup/state", fromApp({ "sec-fetch-site": "none" }))).toBe(200);
  });

  it("takes a key in the address only for what the page loads as an element, and only to read it; never the token (D205)", async () => {
    const host = { host: `127.0.0.1:${port}` };
    const key = (path: string) => addressKey(TEST_TOKEN, path);
    // Not an element's route: the address is not looked at.
    for (const path of ["/api/setup/state", "/api/health"]) {
      expect(await raw(`${path}?t=${TEST_TOKEN}`, host)).toBe(401);
      expect(await raw(`${path}?t=${key(path)}`, host)).toBe(401);
    }
    // An element's route: its key is taken (no such picture here, so not found); another path's, the token itself and a wrong one are refused.
    for (const path of ["/api/figures/x/image", "/api/art/x/image", "/api/library/1/snapshot/image/0", "/api/library/1/original", "/api/assignments/1/pages/0", "/api/sessions/s/phone/photo/check%3A0"]) {
      expect([401, 403], path).not.toContain(await raw(`${path}?t=${key(path)}`, host));
      expect(await raw(`${path}?t=${key("/api/figures/other/image")}`, host), path).toBe(403);
      expect(await raw(`${path}?t=${TEST_TOKEN}`, host), path).toBe(403);
      expect(await raw(`${path}?t=wrong`, host), path).toBe(403);
      expect(await raw(path, host), path).toBe(401);
    }
    // A key is no token.
    expect(await raw("/api/setup/state", fromApp({ "x-openmente-token": key("/api/setup/state") }))).toBe(403);
    // The page makes the same key (the web's token.test.ts has this one).
    expect(addressKey("abc123", "/api/figures/f1/image")).toBe("e8e93268d533a08de3644a61199689600f837850fbb88371bd3ea5f075068758");
    // Only to read it: a request that changes something sends the header.
    expect(await raw(`/api/sessions/s/phone/photo/check:0?t=${key("/api/sessions/s/phone/photo/check:0")}`, { ...host, "content-type": "application/json" }, "DELETE")).toBe(401);
  });

  it("requires JSON for state-changing requests", async () => {
    const res = await fetch(`${base}/api/setup/save`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    expect(res.status).toBe(415);
  });
});
