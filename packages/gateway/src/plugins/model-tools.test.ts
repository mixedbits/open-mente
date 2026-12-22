import { fileURLToPath } from "node:url";
import type { Context } from "@openclaw/ai";
import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { resolveProvider } from "../models/providers.ts";
import { streamWithFallback, type Streamer } from "../models/runtime.ts";
import { PluginHost } from "./host.ts";
import { PLUGIN_TOOL_ROUNDS, toolRequest, withPluginTools } from "./model-tools.ts";

const host = new PluginHost([{
  manifest: {
    contract: 1, id: "fixture", title: "Fixture", subjects: ["geometry"],
    tools: [{ name: "count", description: "Count points.", arguments: { x: "number" }, givesAnswer: true }],
  },
  worker: fileURLToPath(new URL("./test-worker.mjs", import.meta.url)),
}]);
const context: Context = { systemPrompt: "Explain geometry.", messages: [{ role: "user", timestamp: 0, content: "Count the points." }] };
const request = 'OPENMENTE_TOOL {"name":"fixture.count","arguments":{"x":2}}';

function stream(replies: string[]) {
  const contexts: Context[] = [];
  const visible: string[] = [];
  const streamer: Streamer = {
    async *streamSimple(_model, context) {
      const text = replies[contexts.length] ?? "Done.";
      contexts.push(context);
      yield { type: "text_delta", delta: text };
      yield { type: "done", reason: "stop" };
    },
  };
  const ask = () => streamWithFallback(streamer, ["ollama/test"], ConfigSchema.parse({}), context, (delta) => visible.push(delta),
    async () => ({ provider: resolveProvider("ollama")!, modelId: "test", apiKey: "local" }));
  return { contexts, visible, ask };
}

describe("text tools", () => {
  it("requests on a terminal line outside fences", () => {
    expect(toolRequest("Checking.\n" + request)).toEqual({ name: "fixture.count", args: { x: 2 } });
    expect(toolRequest(request + "\nMore text.")).toBeNull();
    expect(toolRequest("\x60\x60\x60text\n" + request + "\n\x60\x60\x60")).toBeNull();
    expect(toolRequest('OPENMENTE_TOOL {"name":"fixture.count","arguments":[]}')).toBeNull();
  });

  it("feeds a worker result back and records both model calls and the tool", async () => {
    const run = stream([request, "Two points."]);
    const result = await withBuildRecord(() => withPluginTools(host, host.list(), false, run.ask));
    expect(run.visible).toEqual(["Two points."]);
    expect(result.steps.map((step) => step.kind)).toEqual(["model", "code", "model"]);
    expect(run.contexts[1]?.messages.at(-1)?.content).toContain('"count":2');
    expect(run.contexts[0]?.systemPrompt).toContain("fixture.count");
    expect(run.contexts[1]?.messages.at(-1)?.content).toContain('"name":"fixture.count"');
  });

  it("bounds rounds, supplies no answer tool inside a graded turn, and preserves a plain prompt", async () => {
    const run = stream(Array(10).fill(request));
    await expect(withPluginTools(host, host.list(), false, run.ask)).rejects.toThrow("tool limit");
    expect(run.contexts).toHaveLength(PLUGIN_TOOL_ROUNDS + 1);
    expect(run.visible).toEqual([]);
    const guarded = stream(["Please work that out yourself."]);
    await withPluginTools(host, host.list(), true, guarded.ask);
    expect(guarded.contexts[0]).toEqual(context);
    expect(guarded.contexts).toHaveLength(1);
  });
});
