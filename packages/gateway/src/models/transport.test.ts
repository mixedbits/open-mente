import { describe, expect, it, vi } from "vitest";

// The library's WebSocket transport opens its own sockets, past the gate (D151): every call asks for HTTP.
const asked: Record<string, unknown>[] = [];
vi.mock("@openclaw/ai", () => ({
  createApiRegistry: () => ({}),
  createLlmRuntime: () => ({
    streamSimple: (_model: unknown, _context: unknown, options: Record<string, unknown>) => {
      asked.push(options);
      return (async function* () {})();
    },
  }),
}));
vi.mock("@openclaw/ai/providers", () => ({ registerBuiltInApiProviders: () => {} }));

const { createStreamer } = await import("./runtime.ts");

describe("a model call", () => {
  it("goes over HTTP for every API, whatever it asked for", async () => {
    const streamer = createStreamer();
    for (const api of ["openai-responses", "openai-chatgpt-responses", "openai-completions", "google-generative-ai", "anthropic-messages"]) {
      const model = { id: "m", api, provider: "p", baseUrl: "https://example.org" } as never;
      for await (const _ of streamer.streamSimple(model, { messages: [] } as never, { transport: "websocket" } as never)) void _;
    }
    expect(asked).toHaveLength(5);
    expect(asked.every((o) => o.transport === "sse")).toBe(true);
  });
});
