import { describe, expect, it } from "vitest";
import { createStreamer, buildModel, streamText, type StreamEvent, type Streamer } from "./runtime.ts";
import { resolveProvider } from "./providers.ts";

// D165: a look at a figure sends its drawing, and a turn that draws thinks harder, on the models that take each.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
const withPicture = { messages: [{ role: "user" as const, content: [{ type: "image" as const, data: PNG, mimeType: "image/png" }, { type: "text" as const, text: "Is it right?" }], timestamp: 0 }] };

/** The request the library would send to a provider for this model, caught before it goes out (nothing is listening there). */
async function payloadFor(provider: string, modelId: string): Promise<Record<string, unknown>> {
  const info = { ...resolveProvider(provider)!, baseUrl: "http://127.0.0.1:9/v1" };
  const model = buildModel({ provider: info, modelId, apiKey: "k" }, true);
  let payload: Record<string, unknown> | null = null;
  const options = { apiKey: "k", maxTokens: 100, onPayload: (p: unknown) => ((payload = p as Record<string, unknown>), p as object) };
  for await (const _ of createStreamer().streamSimple(model, withPicture as never, options as never)) void _;
  return payload!;
}

describe("a picture in a model call", () => {
  it("goes to Anthropic as a base64 image before the words", async () => {
    const body = await payloadFor("anthropic", "claude-test");
    expect(JSON.stringify(body.messages)).toContain(`"type":"image","source":{"type":"base64","media_type":"image/png","data":"${PNG}"}`);
  });

  it("goes to OpenAI and the OpenAI-compatible local servers (Ollama, LM Studio) as a data URL", async () => {
    for (const provider of ["openai", "ollama", "lmstudio"]) {
      const body = await payloadFor(provider, "some-model");
      expect(JSON.stringify(body), provider).toContain(`data:image/png;base64,${PNG}`);
    }
  });
});

describe("the effort a call asks for", () => {
  async function asked(provider: string, modelId: string, effort?: "low" | "high", live = false) {
    const options: Record<string, unknown>[] = [];
    const streamer: Streamer = {
      streamSimple: (_m, _c, o) => {
        options.push(o as Record<string, unknown>);
        return (async function* (): AsyncGenerator<StreamEvent> {
          yield { type: "done", reason: "stop" };
        })();
      },
    };
    await streamText(streamer, { provider: resolveProvider(provider)!, modelId, apiKey: "k" }, { messages: [] }, () => {}, { ...(effort ? { effort } : {}), ...(live ? { live } : {}) });
    return options[0]!;
  }

  it("is sent to the Claude models that take it, as asked, and to no other model", async () => {
    expect((await asked("anthropic", "claude-opus-5-5", "high")).reasoning).toBe("high");
    expect((await asked("anthropic", "claude-opus-5-5", "low")).reasoning).toBe("low");
    expect((await asked("anthropic", "claude-opus-5-5")).reasoning).toBeUndefined();
    expect((await asked("ollama", "some-model", "high")).reasoning).toBeUndefined();
    expect((await asked("openai", "some-model", "high")).reasoning).toBeUndefined();
  });
});
