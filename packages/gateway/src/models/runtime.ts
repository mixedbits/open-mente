import { runToolRounds } from "../plugins/model-tools.ts";
import { holdsObject, isObject, takePart, type Found, type TakingPart } from "../plugins/taking-part.ts";
import { createApiRegistry, createLlmRuntime, type Context, type Model, type SimpleStreamOptions } from "@openclaw/ai";
import { registerBuiltInApiProviders } from "@openclaw/ai/providers";
import type { Config } from "../config.ts";
import { resolveApiKey } from "./credentials.ts";
import { keepAliveValue, resolveProvider, type ProviderInfo, type ThinkingLevel } from "./providers.ts";
import { parseModelRef } from "./refs.ts";
import { heldBack, streamAnthropic } from "./live.ts";
import { isPdfRefusal, pdfSupport, type AttachedPdf } from "./pdf.ts";
import { withLanguage } from "../learner/language.ts";
import { currentUsageScope, recordModelCall } from "../usage/scope.ts";
import { outputFor } from "./output.ts";
import { recordModelStep } from "./build-record.ts";

/** The minimal slice of the `@openclaw/ai` runtime we use; injectable for tests. */
export interface Streamer {
  streamSimple(model: Model, context: Context, options?: SimpleStreamOptions & { live?: boolean; stablePrefix?: boolean }): AsyncIterable<StreamEvent>;
}

/** Token usage as `@openclaw/ai` reports it (hosted APIs and Ollama both report it). */
export interface EventUsage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** The subset of `AssistantMessageEvent` we read. */
export type StreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "thinking_delta"; delta: string }
  | { type: "done"; reason: string; message?: { usage?: EventUsage } }
  | { type: "error"; reason: string; error: { errorMessage?: string; errorCode?: string; usage?: EventUsage } }
  | { type: string };

/**
 * Every model call goes over HTTP (server-sent events), never the library's WebSocket transport, which some APIs pick
 * by default ("auto"): that transport opens its own sockets, past the gate (D151). It couldn't reach anything (the
 * `ws` package is a stand-in, `WebSocket` refuses), so this keeps calls from failing as well.
 */
export function overHttp<T extends SimpleStreamOptions>(options: T): T & { transport: "sse" } {
  return { ...options, transport: "sse" };
}

/**
 * Where every model call leaves the app, so where each is told the learner's language (`withLanguage`). A build's record
 * is of the prompt before that: one used again is told the language of that day, once.
 */
export function createStreamer(): Streamer {
  const registry = createApiRegistry();
  registerBuiltInApiProviders(registry);
  const runtime = createLlmRuntime(registry);
  return {
    streamSimple: (model, context, { live, stablePrefix, ...options } = {}) =>
      // Text to be read as it is written: Claude's is held back by the library, so it is asked for directly.
      live && heldBack(model)
        ? streamAnthropic(model, withLanguage(context), { ...options, ...(stablePrefix ? { stablePrefix } : {}), ...(options.reasoning === "high" ? { effort: "high" } : {}) })
        : (runtime.streamSimple(model, withLanguage(context), overHttp(options)) as unknown as AsyncIterable<StreamEvent>),
  };
}

export interface ModelTarget {
  provider: ProviderInfo;
  modelId: string;
  apiKey: string;
  /** How long the learner wants it to think (OpenRouter). Absent: the model's own way. */
  thinking?: ThinkingLevel;
}

/**
 * Build the `@openclaw/ai` Model descriptor. We don't keep a model catalog (token limits,
 * pricing, reasoning flags) yet, so these are conservative defaults. The library caps a call's
 * output at the descriptor's `maxTokens`, so a call that asks for more says so here: otherwise a
 * long reply (a lesson asks for 24,000) is cut off at 8,192 and its JSON never ends.
 */
export function buildModel(target: ModelTarget, images = false, maxTokens = 8192): Model {
  return {
    id: target.modelId,
    name: target.modelId,
    api: target.provider.api,
    provider: target.provider.id,
    baseUrl: target.provider.baseUrl,
    reasoning: false,
    // Pictures are sent only where a call says it has one (a photo of handwritten work, PH2).
    input: images ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    maxTokens,
  } as Model;
}

/** The provider said the prompt is longer than the model reads. */
export function isTooLong(err: ModelCallError): boolean {
  return /prompt is too long|too many tokens|context[ _-]?(length|window)|maximum context|input is too long|exceeds? the context/i.test(err.message);
}

/** The caller canceled (e.g. the learner stopped preparing a session). Never retried or failed over. */
export class CancelledError extends Error {
  constructor(message = "Canceled.") {
    super(message);
    this.name = "CancelledError";
  }
}

export class ModelCallError extends Error {
  readonly ref: string;
  /** The provider's code for it, when it gave one ("400", "429"). */
  readonly code: string | undefined;
  constructor(ref: string, message: string, code?: string) {
    super(message);
    this.ref = ref;
    this.code = code;
  }
}

export interface StreamResult {
  ref: string;
  text: string;
  /** "stop" | "length" | "toolUse" — "length" means max tokens ran out. */
  stopReason?: string | undefined;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined;
  /** What a plugin's code found wrong in a reply that was read as it came and is in a shape of its own (JSON): for the caller to say. */
  checked?: Found;
}

export interface StreamOptions {
  maxTokens?: number;
  signal?: AbortSignal;
  onThinking?: () => void;
  /** The learner reads the text as it arrives: it must not be held until the reply is finished. */
  live?: boolean;
  /** The request holds a picture: the model is asked as one that reads images. */
  images?: boolean;
  /** An earlier model in the chain failed (recorded in the usage ledger). */
  fallback?: boolean;
  /** A PDF to send with the request, where the model can read it (D133). Never kept: not in the ledger, nor with the call's output. */
  pdf?: AttachedPdf;
  /**
   * How hard to think: "low" to think briefly (Claude 5 models always think, and thinking spends the output limit),
   * "high" where it pays (a turn that draws, a look at a figure). Sent to those models only: on any other model
   * asking for an effort can turn thinking on. A reply read as it is written is asked at "low" unless this is "high".
   */
  effort?: "low" | "high";
  /**
   * The first message's first block is the same from one call to the next (a document read whole, RT1): on Claude
   * asked directly it gets a cache breakpoint of its own. Other models ignore it.
   */
  stablePrefix?: boolean;
  /** Asked `live` only for what that brings (a cached start): nobody reads the reply as it comes. */
  unread?: boolean;
  /**
   * What the call's record and the Queue page keep as its prompt, when that isn't all that was sent: without what plugins
   * added, which has steps of its own. A prompt used again is then the app's, and works with no plugin there.
   */
  recordAs?: { context: Context; pdf?: Context };
}

/** What is changed in the request the library has made, just before it goes out; null: nothing. */
function payloadChange({ provider, thinking }: ModelTarget, pdf: AttachedPdf | undefined): ((payload: unknown) => object) | null {
  const support = pdf ? pdfSupport(provider, pdf.pages) : null;
  if (!provider.keepAlive && provider.thinking !== false && !thinking && !support) return null;
  return (payload) => {
    const changed = {
      ...(payload as object),
      // Ollama's own field, beside the OpenAI ones its /v1 endpoint reads; "none" is how that endpoint is told not to think.
      ...(provider.keepAlive ? { keep_alive: keepAliveValue(provider.keepAlive) } : {}),
      ...(provider.thinking === false ? { reasoning_effort: "none" } : {}),
      ...(thinking ? { reasoning: { effort: thinking } } : {}),
    };
    return pdf && support ? support.addTo(changed, pdf) : changed;
  };
}

const finite = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Stream one model call. `onDelta` sees text as it arrives. Every call — finished, failed or
 * canceled — is recorded in the usage ledger with the attribution from `withUsage`.
 */
export async function streamText(
  streamer: Streamer,
  target: ModelTarget,
  context: Context,
  onDelta: (text: string) => void,
  options: StreamOptions = {},
): Promise<StreamResult> {
  const ref = `${target.provider.id}/${target.modelId}`;
  let text = "";
  let usage: StreamResult["usage"];
  let stopReason: string | undefined;
  let thinkingSeen = false;
  let reported: EventUsage | undefined;
  let status: "ok" | "error" | "cancelled" = "error";
  let failure: string | null = null;
  const started = performance.now();
  // Inside a queue item's build, what the model writes is kept for the Queue page to show (QO1).
  const asked = (options.pdf ? options.recordAs?.pdf : undefined) ?? options.recordAs?.context ?? context;
  const output = outputFor(ref, asked);
  try {
    const model = buildModel(target, options.images ?? false, options.maxTokens);
    const onPayload = payloadChange(target, options.pdf);
    for await (const event of streamer.streamSimple(model, context, {
      apiKey: target.apiKey,
      ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
      ...(options.effort && heldBack(model) ? { reasoning: options.effort } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.live ? { live: true } : {}),
      ...(options.stablePrefix ? { stablePrefix: true } : {}),
      ...(onPayload ? { onPayload } : {}),
    })) {
      if (event.type.startsWith("thinking") && !thinkingSeen) {
        // Current Claude models always think before answering; let the UI say so.
        thinkingSeen = true;
        options.onThinking?.();
      }
      if (event.type === "thinking_delta" && "delta" in event) output?.thinking(event.delta);
      if (event.type === "text_delta" && "delta" in event) {
        text += event.delta;
        output?.text(event.delta);
        onDelta(event.delta);
      } else if (event.type === "error" && "error" in event) {
        reported = event.error.usage;
        throw new ModelCallError(ref, event.error.errorMessage || "The model returned an error.", event.error.errorCode);
      } else if (event.type === "done" && "reason" in event) {
        stopReason = event.reason;
        if ("message" in event && event.message?.usage) {
          reported = event.message.usage;
          usage = { input: event.message.usage.input, output: event.message.usage.output, cacheRead: finite(event.message.usage.cacheRead), cacheWrite: finite(event.message.usage.cacheWrite) };
        }
      }
    }
    status = "ok";
  } catch (err) {
    if (options.signal?.aborted) status = "cancelled";
    failure = err instanceof Error ? err.message : String(err);
    if (err instanceof ModelCallError) throw err;
    throw new ModelCallError(ref, failure);
  } finally {
    output?.end(status, failure);
    // Inside a lesson's or a roadmap's build, the call is a step of its record (PX1).
    recordModelStep({
      model: ref,
      context: asked,
      reply: text,
      tokens: { input: finite(reported?.input), output: finite(reported?.output), cacheRead: finite(reported?.cacheRead), cacheWrite: finite(reported?.cacheWrite) },
      status,
      pdf: options.pdf ? { name: options.pdf.name, pages: options.pdf.pages } : undefined,
    });
    recordModelCall({
      ...currentUsageScope(),
      provider: target.provider.id,
      model: target.modelId,
      input: finite(reported?.input),
      output: finite(reported?.output),
      cacheRead: finite(reported?.cacheRead),
      cacheWrite: finite(reported?.cacheWrite),
      durationMs: performance.now() - started,
      status,
      fallback: options.fallback ?? false,
      ...(options.pdf ? { pdfPages: options.pdf.pages } : {}),
    });
  }
  return { ref, text, stopReason, usage };
}

/** Resolve `provider/model` against config + credentials. */
export async function resolveTarget(ref: string, config: Config): Promise<ModelTarget> {
  const parsed = parseModelRef(ref);
  if (!parsed) throw new ModelCallError(ref, `"${ref}" is not a provider/model reference.`);
  const provider = resolveProvider(parsed.provider, config.models.providers);
  if (!provider) throw new ModelCallError(ref, `Unknown provider "${parsed.provider}".`);
  const apiKey = await resolveApiKey(provider, config);
  if (!apiKey) throw new ModelCallError(ref, `No API key for ${provider.label}.`);
  const thinking = config.models.thinking?.[ref];
  return { provider, modelId: parsed.model, apiKey, ...(thinking ? { thinking } : {}) };
}

/**
 * Failover (OpenClaw semantics): try the chain in order, but only fall back when a model
 * failed before producing any text. Once text has streamed, a failure is surfaced, not
 * silently retried on another model.
 *
 * With `options.pdf`, each of its readers is sent the PDF; another model, or one that refuses
 * it, is asked with the ordinary context, which holds the text instead (unless the file is all there is: `only`).
 */
export async function streamWithFallback(
  streamer: Streamer,
  chain: readonly string[],
  config: Config,
  context: Context,
  onDelta: (text: string) => void,
  resolve: (ref: string, config: Config) => Promise<ModelTarget> = resolveTarget,
  options: Omit<StreamOptions, "fallback"> = {},
): Promise<StreamResult & { failures: ModelCallError[]; sentPdf: boolean }> {
  const call = (input: Context, emit: (text: string) => void, given = options) => streamOnce(streamer, chain, config, input, emit, resolve, given);
  let part: TakingPart | null;
  try {
    part = await takePart(context, options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw new CancelledError();
    throw error;
  }
  // With no plugin on for the goal the call is made as it always was.
  return part ? streamWithPlugins(part, call, context, onDelta, options) : call(context, onDelta);
}

/** What is said under a reply already read, of what a plugin's code found wrong in it. */
export function checkedNote({ by, notes }: Found): string {
  return `*Checked by the ${by} plugin: ${notes}*`;
}

/** A call plugins take part in. Whatever goes wrong on their side, the learner has the reply the model wrote. */
async function streamWithPlugins<T extends StreamResult>(
  part: TakingPart, call: (input: Context, emit: (text: string) => void, options?: Omit<StreamOptions, "fallback">) => Promise<T>,
  context: Context, onDelta: (text: string) => void, options: Omit<StreamOptions, "fallback">,
): Promise<T> {
  const { signal, pdf } = options;
  const live = options.live === true && options.unread !== true;
  const given = { ...options, recordAs: { context, ...(pdf ? { pdf: pdf.context } : {}) }, ...(pdf ? { pdf: { ...pdf, context: part.add(pdf.context) } } : {}) };
  // No rounds of tools with a PDF, which goes with one request (D133), nor for a reply read as JSON while it comes, which has to be one piece.
  const tools = pdf || (live && options.stablePrefix !== undefined) ? null : part.tools;
  const ask = (input: Context, emit: (text: string) => void) =>
    tools ? runToolRounds(tools, input, (round, pass) => call(round, pass, given), emit, live, signal) : call(input, emit, given);
  let shown = false;
  const emit = (text: string) => {
    shown = true;
    onDelta(text);
  };
  let result: T;
  try {
    result = await ask(part.add(context), emit);
  } catch (error) {
    if (signal?.aborted) throw new CancelledError();
    // What plugins add makes a request longer, and may be why it failed: with nothing read yet, it is made without.
    const fault = error instanceof ModelCallError ? error : null;
    if ((live && shown) || (fault && !isTooLong(fault))) throw error;
    result = await call(context, onDelta);
  }
  let wrong: Found | null;
  try {
    wrong = await part.review(result.text, signal);
  } catch (error) {
    if (signal?.aborted) throw new CancelledError();
    throw error;
  }
  if (wrong !== null && live) {
    // It has been read already, and can't be taken back.
    if (options.stablePrefix !== undefined || isObject(result.text)) result = { ...result, checked: wrong };
    else {
      const note = `\n\n${checkedNote(wrong)}`;
      onDelta(note);
      result = { ...result, text: result.text + note };
    }
  } else if (wrong !== null && !pdf) {
    const again = `Your reply was:\n${result.text}\n\nCode that knows the subject found this wrong in it: ${JSON.stringify(wrong.notes)}\nWrite the whole reply again with that put right, in the same format as before.`;
    const input = part.add(context);
    try {
      const second = await ask({ ...input, messages: [...input.messages, { role: "user", content: again, timestamp: Date.now() }] }, () => {});
      // Only a whole reply takes the first one's place: not one cut off, nor one that lost its shape.
      const whole = second.text.trim() !== "" && second.stopReason !== "length" && (!holdsObject(result.text) || holdsObject(second.text));
      if (whole) result = second;
    } catch {
      if (signal?.aborted) throw new CancelledError();
      // The first reply is what there is.
    }
  }
  part.keep(result.text);
  return result;
}

async function streamOnce(
  streamer: Streamer,
  chain: readonly string[],
  config: Config,
  context: Context,
  onDelta: (text: string) => void,
  resolve: (ref: string, config: Config) => Promise<ModelTarget>,
  options: Omit<StreamOptions, "fallback">,
): Promise<StreamResult & { failures: ModelCallError[]; sentPdf: boolean }> {
  if (chain.length === 0) throw new ModelCallError("", "No model is configured yet.");
  const failures: ModelCallError[] = [];
  const { pdf: givenPdf, ...plainOptions } = options;
  let pdf = givenPdf;
  for (const ref of chain) {
    if (options.signal?.aborted) throw new CancelledError();
    let emitted = false;
    try {
      const target = await resolve(ref, config);
      const ask = (attached: AttachedPdf | undefined) =>
        streamText(
          streamer,
          target,
          attached?.context ?? context,
          (d) => {
            // Text nobody reads as it comes can still be thrown away for the next model's.
            emitted = options.unread !== true;
            onDelta(d);
          },
          { ...plainOptions, fallback: failures.length > 0, ...(attached ? { pdf: attached } : {}) },
        );
      const readsPdf = !!pdf && pdf.readers.includes(ref) && !!pdfSupport(target.provider, pdf.pages);
      if (pdf?.only && !readsPdf) continue;
      if (pdf && readsPdf) {
        try {
          return { ...(await ask(pdf)), failures, sentPdf: true };
        } catch (err) {
          const refused = !emitted && !options.signal?.aborted && err instanceof ModelCallError && isPdfRefusal(err.code, err.message);
          if (!refused || pdf.only) throw err;
          // Not sent to anyone again: this model is asked with the text, and so is whichever comes after it.
          pdf = undefined;
        }
      }
      return { ...(await ask(undefined)), failures, sentPdf: false };
    } catch (err) {
      // A canceled call isn't a model failure: don't fall back to the next model.
      if (options.signal?.aborted) throw new CancelledError();
      const failure = err instanceof ModelCallError ? err : new ModelCallError(ref, String(err));
      if (emitted) throw failure;
      failures.push(failure);
    }
  }
  throw new ModelCallError(failures.at(-1)?.ref ?? chain.at(-1) ?? "", failures.map((f) => `${f.ref}: ${f.message}`).join("\n"));
}

/**
 * The model chain for a role: role override (if any) first, then primary, then fallbacks. OpenRouter's ":batch" models
 * can't chat, and were offered once. A job still set to one goes to the main model, as the Model page says; a main model that is one, to the model it is a variant of.
 */
export function chainFor(config: Config, role?: keyof Config["models"]["roles"]): string[] {
  const { primary, fallbacks, roles } = config.models;
  const batch = /^(openrouter\/.+):batch$/;
  const own = role && roles[role];
  const chain = [own && !batch.test(own) ? own : undefined, ...[primary, ...fallbacks].map((ref) => ref?.replace(batch, "$1"))].filter((r): r is string => !!r);
  return [...new Set(chain)];
}
