/**
 * Built-in provider catalog. `@openclaw/ai` supplies the wire adapters (keyed by `api`);
 * provider ids, endpoints, credentials and model discovery are ours.
 *
 * Provider ids match `@openclaw/ai`'s own ids where it has them, so its env-key fallback
 * (e.g. ANTHROPIC_API_KEY for "anthropic") lines up with ours.
 */

/** How long a model may think before it answers, as OpenRouter names it; the longer ones it has cost too much for a lesson. */
export const THINKING_LEVELS = ["none", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export type ModelListing = "anthropic" | "openai" | "google" | "ollama";

export interface ProviderInfo {
  id: string;
  label: string;
  /** `@openclaw/ai` API adapter id. */
  api: string;
  baseUrl: string;
  /** api-key: needs a key. local: runs on this computer, no key. */
  kind: "api-key" | "local";
  envKey?: string;
  /** Where a non-developer gets a key. */
  keyUrl?: string;
  /** A local server that may ask for a key of its own (sent as a Bearer token when one is saved). */
  keyOptional?: boolean;
  /** Ollama: how long it keeps a model loaded after each request, sent as `keep_alive` with every one. */
  keepAlive?: string;
  /** Ollama: false asks the model not to think before it answers. Absent: the model's own way. */
  thinking?: false;
  listing: ModelListing;
  /** Its models are listed for anyone, whatever the key: a listing doesn't show that the key works. */
  listingIgnoresKey?: true;
  /** Where the app that runs its models is, for who doesn't have it. */
  appUrl?: string;
  /** Models to choose from without knowing them, the one we suggest first: it is preselected when the provider lists it. */
  suggested?: readonly { id: string; label: string; note: string }[];
  /** Shown in onboarding under the provider name. */
  blurb: string;
}

export const BUILT_IN_PROVIDERS: readonly ProviderInfo[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    kind: "api-key",
    envKey: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/settings/keys",
    listing: "anthropic",
    suggested: [
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "A balance of quality and price" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "The strongest of these, at about twice the price" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Costs next to nothing, and gets more wrong" },
    ],
    blurb: "Claude models. Strong at planning, tutoring and grading.",
  },
  {
    id: "openai",
    label: "OpenAI",
    api: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    kind: "api-key",
    envKey: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    listing: "openai",
    blurb: "GPT models via the OpenAI API.",
  },
  {
    id: "google",
    label: "Google (Gemini)",
    api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    kind: "api-key",
    envKey: "GEMINI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    listing: "google",
    blurb: "Gemini models via Google AI Studio.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    kind: "api-key",
    envKey: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    listing: "openai",
    listingIgnoresKey: true,
    blurb: "One key for models from many vendors.",
  },
  {
    id: "ollama",
    label: "Ollama",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:11434/v1",
    kind: "local",
    appUrl: "https://ollama.com/download",
    listing: "ollama",
    blurb: "Models running on this computer. Free and private; quality depends on the model.",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1234/v1",
    kind: "local",
    appUrl: "https://lmstudio.ai/download",
    listing: "openai",
    blurb: "Models running on this computer through LM Studio.",
  },
  {
    id: "omlx",
    label: "oMLX",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:8000/v1",
    kind: "local",
    listing: "openai",
    keyOptional: true,
    blurb: "Models running on this computer through oMLX, for Apple silicon Macs.",
  },
];

export interface ProviderOverride {
  label?: string | undefined;
  api?: string | undefined;
  baseUrl?: string | undefined;
  keepAlive?: string | undefined;
  thinking?: boolean | undefined;
}

/**
 * Ollama's keep_alive (its docs: "10m" or "24h", seconds as a number, a negative number to keep the model loaded,
 * 0 to unload it right away). A string is read as a Go duration, which needs its unit, so bare seconds go as a number.
 */
const KEEP_ALIVE = /^-?(\d+|(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+)$/;
const SECONDS: Record<string, number> = { ns: 1e-9, us: 1e-6, µs: 1e-6, ms: 1e-3, s: 1, m: 60, h: 3600 };
/** Written as Ollama reads it, and short of what overflows its clock (about 290 years): a billion seconds at most. */
export function isKeepAlive(v: string): boolean {
  if (!KEEP_ALIVE.test(v)) return false;
  const seconds = /^-?\d+$/.test(v) ? Math.abs(Number(v)) : [...v.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)].reduce((t, m) => t + Number(m[1]) * SECONDS[m[2]!]!, 0);
  return seconds <= 1e9;
}
export const keepAliveValue = (v: string): string | number => (/^-?\d+$/.test(v) ? Number(v) : v);

/**
 * Resolve a provider by id: built-ins, optionally overridden, plus custom OpenAI-compatible
 * providers declared in config (`models.providers.<id>` with a baseUrl).
 */
export function resolveProvider(
  id: string,
  overrides: Record<string, ProviderOverride> = {},
): ProviderInfo | undefined {
  const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === id);
  const override = overrides[id];
  if (builtIn) {
    return {
      ...builtIn,
      ...(override?.label ? { label: override.label } : {}),
      ...(override?.api ? { api: override.api } : {}),
      ...(override?.baseUrl ? { baseUrl: override.baseUrl } : {}),
      ...(override?.keepAlive && builtIn.listing === "ollama" ? { keepAlive: override.keepAlive } : {}),
      ...(override?.thinking === false && builtIn.listing === "ollama" ? { thinking: false as const } : {}),
    };
  }
  if (override?.baseUrl) {
    return {
      id,
      label: override.label ?? id,
      api: override.api ?? "openai-completions",
      baseUrl: override.baseUrl,
      kind: "api-key",
      listing: "openai",
      blurb: "Custom OpenAI-compatible endpoint.",
    };
  }
  return undefined;
}

/** What says which providers are set up: the config's `models`. */
export interface ModelsSetUp {
  primary?: string | undefined;
  fallbacks?: string[] | undefined;
  roles?: Partial<Record<string, string | undefined>> | undefined;
  providers?: Record<string, ProviderOverride> | undefined;
}

/** The providers a config uses or describes: those its models name, and those it has settings for. */
function providersSetUp(models: ModelsSetUp): Set<string> {
  const refs = [models.primary, ...(models.fallbacks ?? []), ...Object.values(models.roles ?? {})];
  const named = refs.flatMap((ref) => (ref ? [ref.split("/")[0]!] : []));
  return new Set([...named, ...Object.keys(models.providers ?? {})]);
}

/**
 * The origins model calls may reach (D151): the hosted built-in providers', over https as their addresses say; a
 * local server's (Ollama, LM Studio, oMLX) only once it is set up; each custom provider's, as the learner gave it.
 */
export function providerOrigins(models: ModelsSetUp = {}): string[] {
  const overrides = models.providers ?? {};
  const setUp = providersSetUp(models);
  const hosted = BUILT_IN_PROVIDERS.filter((p) => p.kind !== "local").map((p) => p.id);
  const ids = new Set([...hosted, ...setUp]);
  return [...ids].flatMap((id) => {
    const provider = resolveProvider(id, overrides);
    if (!provider || !URL.canParse(provider.baseUrl)) return [];
    return [new URL(provider.baseUrl).origin];
  });
}
