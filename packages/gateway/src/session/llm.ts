import type { z } from "zod";
import type { Config, Role } from "../config.ts";
import { chainFor, resolveTarget, streamWithFallback, type ModelTarget, type Streamer } from "../models/runtime.ts";
import { extractJson } from "../planner/draft.ts";
import { withUsage, type Purpose } from "../usage/scope.ts";
import { recordCodeStep } from "../models/build-record.ts";

/** A structured call whose reply couldn't be used, after its second try. */
export class UnreadableReplyError extends Error {}

export interface LlmDeps {
  streamer: Streamer;
  config: Config;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  signal?: AbortSignal;
}

/**
 * One structured call through a role's model chain: JSON out, validated by `schema`, with one
 * repair attempt that shows the model its reply and what was wrong.
 */
export interface JsonCallOpts {
  maxTokens?: number;
  /** See `StreamOptions.effort`. */
  effort?: "low" | "high";
  onThinking?: () => void;
  /** JPEG photos shown with the prompt (PH9); then `chain` must hold only models that can see them. */
  images?: Buffer[];
  /** The models to try, in order, instead of the role's own. */
  chain?: string[];
  /**
   * A reply cut off at `maxTokens`: what of it can still be used, or null when nothing can (then it is asked again, as
   * any reply that can't be used). What it gives is checked by `schema`, and the result says it was `cut`.
   */
  salvageCut?: (text: string) => unknown;
  /**
   * A start of the prompt the same from one call to the next (a research copy, RT8): sent as a block of its own before
   * `user`, asked for directly with its own cache breakpoint, as the research tutor's questions send it. A reply that
   * can't be used is asked again with the note in `user`, after it, so the start is still read from the cache.
   */
  stablePrefix?: string;
}

/**
 * A lesson, written or guided, is long JSON. Thinking counts against the output limit, so the model thinks briefly
 * and the limit leaves room to spare; only the tokens used are paid for.
 */
export const LESSON_CALL = { maxTokens: 48_000, effort: "low" } as const;

export async function jsonCall<S extends z.ZodType>(
  deps: LlmDeps,
  role: Role,
  purpose: Purpose,
  system: string,
  user: string,
  schema: S,
  opts: JsonCallOpts = {},
): Promise<{ value: z.infer<S>; model: string; text: string; cut?: boolean }> {
  return withUsage({ role, purpose }, () => jsonCallInner(deps, role, system, user, schema, opts));
}

async function jsonCallInner<S extends z.ZodType>(
  deps: LlmDeps,
  role: Role,
  system: string,
  user: string,
  schema: S,
  opts: JsonCallOpts,
): Promise<{ value: z.infer<S>; model: string; text: string; cut?: boolean }> {
  let prompt = user;
  const images = opts.images ?? [];
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await streamWithFallback(
      deps.streamer,
      opts.chain ?? chainFor(deps.config, role),
      deps.config,
      {
        systemPrompt: system,
        messages: [
          {
            role: "user",
            content: contentOf(prompt, images, opts.stablePrefix),
            timestamp: Date.now(),
          },
        ],
      },
      () => {},
      deps.resolve ?? resolveTarget,
      { maxTokens: opts.maxTokens ?? 16_000, ...(opts.stablePrefix ? { live: true, unread: true, stablePrefix: true } : {}), ...(opts.effort ? { effort: opts.effort } : {}), ...(images.length ? { images: true } : {}), ...(deps.signal ? { signal: deps.signal } : {}), ...(opts.onThinking ? { onThinking: opts.onThinking } : {}) },
    );
    try {
      const parsed = schema.safeParse(extractJson(r.text));
      if (parsed.success) return { value: parsed.data, model: r.ref, text: r.text };
      lastError = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    } catch (err) {
      lastError = (err as Error).message;
    }
    // Cut off at the output limit (and not usable as it is): what of it can be used, if the caller can tell.
    const cut = r.stopReason === "length";
    if (cut && opts.salvageCut) {
      const salvaged = schema.safeParse(opts.salvageCut(r.text));
      if (salvaged.success) return { value: salvaged.data, model: r.ref, text: r.text, cut: true };
    }
    // Otherwise say so, rather than what that did to the JSON ("Unterminated string").
    if (cut) lastError = `it was cut off at the ${(opts.maxTokens ?? 16_000).toLocaleString("en-US")}-token limit before it ended`;
    // In a build being recorded (PX1): why there is a second call.
    recordCodeStep("Read the reply", `It couldn't be used: ${lastError}.${attempt === 0 ? " Asked again." : ""}`);
    // Its reply is shown to it, or it writes the parts that were right again from nothing, and may leave some out. Not one that was cut off (that is to be written anew, shorter), nor one with no JSON in it.
    const reply = cut ? "" : r.text.replace(/<think>[\s\S]*?(<\/think>|$)/gi, "").trim();
    const shown = reply.includes("{");
    prompt = `${user}\n\n${shown ? `Your previous reply:\n${reply}\n\n` : ""}Your previous reply couldn't be used: ${lastError}${cut ? ". Write it more briefly." : shown ? "\nPut that right and keep the rest." : ""}\nReturn the complete JSON object only, with every part of it, in a \`\`\`json code block.`;
  }
  throw new UnreadableReplyError(`The model's reply couldn't be used: ${lastError}`);
}

/** A call's message: the photos and the prompt, or a stable start of the prompt as a block of its own and the rest after it. */
function contentOf(prompt: string, images: Buffer[], stablePrefix: string | undefined) {
  if (images.length) return [...images.map((d) => ({ type: "image" as const, data: d.toString("base64"), mimeType: "image/jpeg" })), { type: "text" as const, text: prompt }];
  if (stablePrefix) return [{ type: "text" as const, text: stablePrefix }, { type: "text" as const, text: prompt }];
  return prompt;
}
