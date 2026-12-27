import Anthropic from "@anthropic-ai/sdk";
import { THINKING_LEVELS, type ProviderInfo, type ThinkingLevel } from "./providers.ts";

export interface ModelOption {
  id: string;
  label: string;
  /** The one of the provider's models we suggest, preselected in onboarding. */
  recommended?: boolean;
  /** How long it can be asked to think, and what it does when it isn't asked. Absent: it can't be. */
  thinking?: { levels: ThinkingLevel[]; usual?: string };
}

export class DiscoveryError extends Error {
  readonly kind: "auth" | "unreachable" | "bad_response";
  constructor(kind: "auth" | "unreachable" | "bad_response", message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Said wherever a key turns out not to work: what to do about it. */
export const rejectedKey = (label: string): string => `${label} rejected that API key. Copy the whole key again, or make a new one.`;

type Fetch = typeof fetch;

/** Model ids that can't hold a tutoring conversation (embeddings, speech, images, moderation). */
const NON_CHAT = /embed|tts|whisper|dall-e|moderation|transcribe|audio|realtime|image|search-preview/i;

/** OpenRouter lists models that only take batch jobs (":batch") beside the others: a chat with one is refused. */
const canChat = ({ endpoints }: Record<string, unknown>): boolean => !Array.isArray(endpoints) || endpoints.some((path) => String(path).endsWith("/chat/completions"));

const TIMEOUT_MS = 8000;

async function getJson(fetchImpl: Fetch, url: string, headers: Record<string, string>, label: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new DiscoveryError("unreachable", label.includes("on this computer") ? `No answer from ${label}. Open it, start its server if it has one, and try again.` : `Couldn't reach ${label}. Check your internet connection, and try again.`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new DiscoveryError("auth", rejectedKey(label));
  }
  if (!res.ok) throw new DiscoveryError("bad_response", `${label} returned HTTP ${res.status}.`);
  try {
    return await res.json();
  } catch {
    throw new DiscoveryError("bad_response", `${label} returned something that isn't JSON.`);
  }
}

function arrayAt(value: unknown, key: string): Record<string, unknown>[] {
  const arr = (value as Record<string, unknown> | null)?.[key];
  return Array.isArray(arr) ? (arr.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : [];
}

/**
 * What OpenRouter's list says of a model's thinking: `supported_efforts`, null for every one of them. A model without
 * them can't be asked for more or less, one with `default_enabled` false thinks only when asked, and one that must think refuses "none".
 */
function thinkingOf(provider: ProviderInfo, model: Record<string, unknown>): Pick<ModelOption, "thinking"> {
  const reasoning = model.reasoning as { supported_efforts?: unknown; default_effort?: unknown; default_enabled?: unknown; mandatory?: unknown } | null | undefined;
  const efforts = reasoning?.supported_efforts;
  if (provider.id !== "openrouter" || (efforts !== null && !Array.isArray(efforts))) return {};
  const levels = THINKING_LEVELS.filter((level) => (efforts === null || efforts.includes(level)) && !(level === "none" && reasoning!.mandatory));
  const usual = reasoning!.default_enabled === false ? "none" : str(reasoning!.default_effort);
  return levels.length ? { thinking: { levels, ...(usual ? { usual } : {}) } } : {};
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

function originOf(baseUrl: string): string {
  return new URL(baseUrl).origin;
}

/** Ask the provider which models this key can use. Live lists beat a hard-coded catalog that goes stale. */
export async function listModels(
  provider: ProviderInfo,
  apiKey: string | undefined,
  fetchImpl: Fetch = fetch,
): Promise<ModelOption[]> {
  const label = provider.kind === "local" ? `${provider.label} on this computer` : provider.label;
  const base = provider.baseUrl.replace(/\/+$/, "");
  let models: ModelOption[];

  switch (provider.listing) {
    case "anthropic": {
      models = await listAnthropicModels(provider, apiKey, fetchImpl);
      break;
    }
    case "google": {
      const body = await getJson(
        fetchImpl,
        `${base}/models?pageSize=200`,
        // In a header, not the address: an address can end up in a log.
        { "x-goog-api-key": apiKey ?? "" },
        label,
      );
      models = arrayAt(body, "models").flatMap((m) => {
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        const name = str(m.name);
        if (!name || !methods.includes("generateContent")) return [];
        const id = name.replace(/^models\//, "");
        return [{ id, label: str(m.displayName) ?? id }];
      });
      break;
    }
    case "ollama": {
      const body = await getJson(fetchImpl, `${originOf(base)}/api/tags`, {}, label);
      models = arrayAt(body, "models").flatMap((m) => {
        const id = str(m.name) ?? str(m.model);
        return id ? [{ id, label: id }] : [];
      });
      break;
    }
    case "openai": {
      const sendKey = apiKey && (provider.kind !== "local" || provider.keyOptional);
      const headers: Record<string, string> = sendKey ? { authorization: `Bearer ${apiKey}` } : {};
      const body = await getJson(fetchImpl, `${base}/models`, headers, label).catch((err: unknown) => {
        // A local server that wants a key it wasn't given: say so, rather than "rejected that key".
        if (err instanceof DiscoveryError && err.kind === "auth" && !sendKey && provider.keyOptional) {
          throw new DiscoveryError("auth", `${label} asks for an API key. Enter the one you set in its settings.`);
        }
        throw err;
      });
      models = arrayAt(body, "data").flatMap((m) => {
        const id = str(m.id);
        return id && canChat(m) ? [{ id, label: str(m.name) ?? id, ...thinkingOf(provider, m) }] : [];
      });
      break;
    }
  }

  const chat = models.filter((m) => !NON_CHAT.test(m.id));
  // Anthropic lists newest first, which is the order people want; others get alphabetical.
  if (provider.listing !== "anthropic") chat.sort((a, b) => a.label.localeCompare(b.label));
  // The recommended model goes first so it's the preselected choice.
  const rec = chat.findIndex((m) => m.id === provider.suggested?.[0]?.id);
  if (rec > 0) chat.unshift(...chat.splice(rec, 1));
  if (rec >= 0) chat[0] = { ...chat[0]!, recommended: true };
  return chat;
}

/** Anthropic's Models API through the official SDK (it handles auth headers, versions and paging). */
async function listAnthropicModels(provider: ProviderInfo, apiKey: string | undefined, fetchImpl: Fetch): Promise<ModelOption[]> {
  const client = new Anthropic({
    apiKey: apiKey ?? "",
    baseURL: provider.baseUrl,
    fetch: fetchImpl,
    timeout: TIMEOUT_MS,
    maxRetries: 1,
  });
  const models: ModelOption[] = [];
  try {
    for await (const m of client.models.list({ limit: 100 })) {
      models.push({ id: m.id, label: m.display_name || m.id });
    }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new DiscoveryError("auth", rejectedKey(provider.label));
    }
    if (err instanceof Anthropic.APIConnectionError) {
      throw new DiscoveryError("unreachable", `Couldn't reach ${provider.label}. Check your internet connection, and try again.`);
    }
    if (err instanceof Anthropic.APIError) {
      throw new DiscoveryError("bad_response", `${provider.label} returned HTTP ${err.status ?? "error"}.`);
    }
    throw err;
  }
  return models;
}
