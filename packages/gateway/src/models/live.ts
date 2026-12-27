import Anthropic from "@anthropic-ai/sdk";
import type { Context, Model } from "@openclaw/ai";
import type { StreamEvent } from "./runtime.ts";

/**
 * A Claude reply as it is written (D70). `@openclaw/ai` holds everything a current Claude model
 * writes until the reply is finished, because the model can still decline at the end and take back
 * what it wrote. Where the learner should read along (the document tutor's sentences), the request
 * goes to Anthropic through its own SDK instead and each piece of text is passed on as it arrives.
 * A reply the model declines ends in an error, so what was shown of it is taken back by the caller.
 * Text and pictures (a figure's drawing, for the tutor to look at), no tools. Thinking is what the library sends for
 * these models; the effort is low unless the call asks for high (a turn that draws, a look at a figure).
 */
/** The models whose text the library holds back: only these are asked directly. */
export const heldBack = (model: Model): boolean => asksDirectly(model.provider, model.api, model.id);

/** Whether a model is one asked directly (by provider, API and model id): where the reply is read as it is written, only these mark a stable start of the prompt for the cache. */
export function asksDirectly(provider: string, api: string, modelId: string): boolean {
  return provider === "anthropic" && api === "anthropic-messages" && /^claude-[a-z]+-5(-|$)/.test(modelId);
}

type Content = Context["messages"][number]["content"];
type Part = { type: string; text?: string; data?: string; mimeType?: string };
const textOf = (content: Content): string =>
  typeof content === "string" ? content : (content as Part[]).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n");

/** A message's pictures, as Anthropic takes them: base64 data and its type, before the text. */
function imagesOf(content: Content) {
  if (typeof content === "string") return [];
  return (content as Part[]).flatMap((c) => (c.type === "image" && c.data && c.mimeType ? [{ type: "image" as const, source: { type: "base64" as const, media_type: c.mimeType as "image/png" | "image/jpeg", data: c.data } }] : []));
}

/**
 * A message's content as sent. With `stable`, the message's first block is the same from one call to the
 * next (a document read whole, RT1): it goes as a block of its own with a cache breakpoint, and the rest after it.
 */
function contentFor(content: Content, stable: boolean) {
  const images = imagesOf(content);
  const parts = typeof content === "string" ? [] : content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : []));
  if (!stable || parts.length < 2) return images.length ? [...images, { type: "text" as const, text: textOf(content) }] : textOf(content);
  return [
    { type: "text" as const, text: parts[0]!, cache_control: { type: "ephemeral" as const } },
    ...images,
    { type: "text" as const, text: parts.slice(1).join("\n") },
  ];
}

export async function* streamAnthropic(
  model: Model,
  context: Context,
  /** `stablePrefix`: the first message's first block is the same from one call to the next, and is cached. */
  options: { apiKey?: string; maxTokens?: number; signal?: AbortSignal; stablePrefix?: boolean; effort?: "low" | "high" } = {},
  fetchImpl?: typeof fetch,
): AsyncIterable<StreamEvent> {
  // As the library does it: the key given and no other credential, and no retries of its own (the chain of models decides what happens next).
  const client = new Anthropic({ apiKey: options.apiKey ?? "", authToken: null, baseURL: model.baseUrl, maxRetries: 0, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const stream = client.messages.stream(
    {
      model: model.id,
      max_tokens: options.maxTokens ?? model.maxTokens,
      thinking: { type: "adaptive" },
      output_config: { effort: options.effort ?? "low" },
      ...(context.systemPrompt ? { system: [{ type: "text" as const, text: context.systemPrompt, cache_control: { type: "ephemeral" as const } }] } : {}),
      messages: context.messages.flatMap((m, i) => (m.role === "user" || m.role === "assistant" ? [{ role: m.role, content: contentFor(m.content, options.stablePrefix === true && i === 0) }] : [])),
    },
    options.signal ? { signal: options.signal } : {},
  );
  // What the call has used so far: a reply that fails or is stopped midway is still paid for, and recorded.
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const count = (u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) => {
    usage.input = u.input_tokens ?? usage.input;
    usage.output = u.output_tokens ?? usage.output;
    usage.cacheRead = u.cache_read_input_tokens ?? usage.cacheRead;
    usage.cacheWrite = u.cache_creation_input_tokens ?? usage.cacheWrite;
  };
  let stop: string | null = null;
  try {
    for await (const event of stream) {
      if (event.type === "message_start") count(event.message.usage);
      else if (event.type === "message_delta") {
        count(event.usage);
        stop = event.delta.stop_reason;
      } else if (event.type === "content_block_start" && event.content_block.type === "thinking") yield { type: "thinking_start" };
      else if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { type: "text_delta", delta: event.delta.text };
    }
  } catch (err) {
    yield { type: "error", reason: "error", error: { errorMessage: err instanceof Error ? err.message : String(err), usage } };
    return;
  }
  if (stop === "refusal") yield { type: "error", reason: "error", error: { errorMessage: "The model declined to answer this.", usage } };
  else yield { type: "done", reason: stop === "max_tokens" || stop === "model_context_window_exceeded" ? "length" : "stop", message: { usage } };
}
