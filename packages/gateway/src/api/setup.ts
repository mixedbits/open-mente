import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { TEST_MESSAGE } from "../usage/estimate.ts";
import { ConfigError, ConfigSchema, KeyCommandSchema, loadConfig, openmenteHome, ROLES, saveConfig, type Config, type SecretRef } from "../config.ts";
import { forgetApiKey, LOCAL_KEY, readSecret, resolveApiKey, storeApiKey } from "../models/credentials.ts";
import { KeyCommandError } from "../models/key-command.ts";
import { detectExistingAccess } from "../models/detect.ts";
import { DiscoveryError, listModels } from "../models/discovery.ts";
import { BUILT_IN_PROVIDERS, isKeepAlive, resolveProvider, type ProviderInfo } from "../models/providers.ts";
import { MAX_PROVIDER_ID, parseModelRef, PROVIDER_ID } from "../models/refs.ts";
import { streamText, type Streamer } from "../models/runtime.ts";
import { withUsage } from "../usage/scope.ts";
import { readJsonBody, sendJson, HttpError } from "./http.ts";
import { withLearnerProviders } from "../net/egress.ts";

export interface SetupDeps {
  streamer: Streamer;
  fetch?: typeof fetch;
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** The models were changed: what was being created with the old ones is cancelled (D107). */
  onModelsChanged?: () => void;
}

/** Where a key comes from instead of a saved one (D154): an environment variable, or a command run without a shell. */
const KeySourceSchema = z.discriminatedUnion("source", [
  z.strictObject({ source: z.literal("env"), id: z.string().max(200).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "An environment variable's name: letters, digits and _.") }),
  z.strictObject({ source: z.literal("command"), command: KeyCommandSchema }),
]);
type KeySource = z.infer<typeof KeySourceSchema>;

const ConnectionSchema = z.strictObject({
  provider: z.string().max(MAX_PROVIDER_ID).regex(PROVIDER_ID),
  apiKey: z.string().trim().min(1).max(500).optional(),
  /** The key from an environment variable or a command, not one typed: never with `apiKey`. */
  keySource: KeySourceSchema.optional(),
  baseUrl: z.url({ protocol: /^https?$/ }).optional(),
  /** Ollama's keep_alive; empty: none is sent (Ollama's own setting). */
  keepAlive: z
    .string()
    .trim()
    .max(20)
    .refine((v) => v === "" || isKeepAlive(v), "Keep the model loaded: a length like 10m or 24h, seconds like 3600, -1 to keep it loaded, or 0.")
    .optional(),
  /** Ollama: false asks its models not to think before they answer. */
  thinking: z.boolean().optional(),
});
type Connection = z.infer<typeof ConnectionSchema>;

/** A key typed, or a source to read it from: not both. */
const oneKey = (conn: Connection) => !(conn.apiKey && conn.keySource);
const ONE_KEY = { message: "Give an API key or where to read it from, not both.", path: ["keySource"] };

const TestSchema = ConnectionSchema.extend({ model: z.string().min(1).max(200) });
const SaveSchema = TestSchema.extend({
  fallbacks: z.array(z.string().refine((s) => parseModelRef(s) !== null)).max(5).optional(),
});
const ListSchema = ConnectionSchema.refine(oneKey, ONE_KEY);
const CheckedTestSchema = TestSchema.refine(oneKey, ONE_KEY);
const CheckedSaveSchema = SaveSchema.refine(oneKey, ONE_KEY);

/** Turn raw provider errors into something a non-developer can act on. */
export function friendlyModelError(message: string, providerLabel: string): string {
  if (/\b401\b|authentication_error|invalid (x-)?api[- ]key|incorrect api key/i.test(message)) return `${providerLabel} rejected that API key.`;
  if (/\b403\b|permission_error/i.test(message)) return `That API key isn't allowed to use this model.`;
  if (/\b404\b|not_found_error|model.*not found/i.test(message)) return `${providerLabel} doesn't recognize that model.`;
  if (/credit balance|billing|insufficient_quota/i.test(message)) return `Your ${providerLabel} account is out of credits. Add credits in its billing settings.`;
  if (/\b429\b|rate_limit/i.test(message)) return `${providerLabel} is rate-limiting this key. Wait a minute and try again.`;
  if (/\b529\b|overloaded/i.test(message)) return `${providerLabel} is busy right now. Try again in a moment.`;
  return message;
}

/** Claude subscription tokens: subscription sign-in is deferred until provider terms are reviewed (D13). */
const SUBSCRIPTION_TOKEN = /^sk-ant-oat/;

const RolesSchema = z.strictObject(
  Object.fromEntries(
    ROLES.map((r) => [r, z.string().refine((v) => parseModelRef(v) !== null, 'expected "provider/model"').nullable().optional()]),
  ) as Record<(typeof ROLES)[number], z.ZodOptional<z.ZodNullable<z.ZodString>>>,
);

/** Every chat model the learner can use right now: providers with a key, and local servers that answer. */
async function availableModels(config: Config, home: string, fetchImpl: typeof fetch) {
  const ids = [...new Set([...BUILT_IN_PROVIDERS.map((p) => p.id), ...Object.keys(config.models.providers)])];
  const lists = await Promise.all(
    ids.map(async (id) => {
      const provider = resolveProvider(id, config.models.providers);
      if (!provider) return [];
      const key = await resolveApiKey(provider, config, home);
      if (provider.kind === "api-key" && !key) return [];
      try {
        const models = await listModels(provider, keyToList(provider, key), fetchImpl);
        return models.map((m) => ({ ref: `${provider.id}/${m.id}`, label: m.label, provider: provider.label, recommended: !!m.recommended }));
      } catch {
        return [];
      }
    }),
  );
  return lists.flat();
}

const TEST_PROMPT = {
  systemPrompt: "You are OpenMente, a patient personal tutor. Reply in one or two short sentences.",
  question: "Introduce yourself to a new learner and say you're ready to start.",
};

/** Config load that reports a broken file instead of crashing the setup screen. */
async function loadConfigSafe(home: string): Promise<{ config: Config; error?: string }> {
  try {
    return { config: await loadConfig(home) };
  } catch (err) {
    if (err instanceof ConfigError) return { config: ConfigSchema.parse({}), error: err.message };
    throw err;
  }
}

/** A provider for this request: built-in or custom, with a base URL override if given. */
function providerFor(conn: Connection, config: Config): ProviderInfo {
  const provider = resolveProvider(conn.provider, {
    ...config.models.providers,
    [conn.provider]: {
      ...config.models.providers[conn.provider],
      ...(conn.baseUrl ? { baseUrl: conn.baseUrl } : {}),
      ...(conn.keepAlive !== undefined ? { keepAlive: conn.keepAlive || undefined } : {}),
      ...(conn.thinking !== undefined ? { thinking: conn.thinking } : {}),
    },
  });
  if (!provider) throw new HttpError(400, "unknown_provider", `Unknown provider "${conn.provider}".`);
  return provider;
}

/**
 * The key a connection names: typed, read from the source given, or the one kept. `fresh`: a command given is run again
 * rather than its key from before used (Connect, so a key changed in a password manager is read again).
 */
async function keyFor(conn: Connection, provider: ProviderInfo, config: Config, home: string, fresh = false): Promise<string> {
  if (conn.keySource) return keyFromSource(conn.keySource, provider, home, fresh);
  if (conn.apiKey && SUBSCRIPTION_TOKEN.test(conn.apiKey)) {
    throw new HttpError(
      400,
      "subscription_token",
      "That's a Claude subscription token, not an API key. Create an API key in the Claude Console and paste that instead.",
    );
  }
  const key = conn.apiKey ?? (await resolveApiKey(provider, config, home));
  if (!key) throw new HttpError(400, "missing_key", `Enter an API key for ${provider.label}.`);
  return key;
}

/** The key from an environment variable or a command; what went wrong, without the command's output, as a 400. */
async function keyFromSource(source: KeySource, provider: ProviderInfo, home: string, fresh: boolean): Promise<string> {
  let key: string | undefined;
  try {
    key = await readSecret(source, provider.id, home, { fresh });
  } catch (err) {
    if (err instanceof KeyCommandError) throw new HttpError(400, "key_command", err.message);
    throw err;
  }
  // Only a variable can be empty: a command that prints nothing has failed.
  if (!key && source.source === "env") throw new HttpError(400, "missing_key", `The environment variable ${source.id} isn't set for OpenMente.`);
  return key!;
}

/** The key to list a provider's models with: none for a local server, unless it takes one and one is saved. */
function keyToList(provider: ProviderInfo, key: string | undefined): string | undefined {
  if (provider.kind !== "local") return key;
  return provider.keyOptional && key !== LOCAL_KEY ? key : undefined;
}

/**
 * The models, as far as what is being made with them goes (D107): how long Ollama keeps one loaded, and whether
 * it thinks first, change how it's run, not which, so changing them cancels nothing.
 */
function whichModels(models: Config["models"]): string {
  const providers = Object.fromEntries(
    Object.entries(models.providers)
      .map(([id, { keepAlive: _, thinking: __, ...rest }]) => [id, rest] as const)
      .filter(([, rest]) => Object.keys(rest).length),
  );
  return JSON.stringify({ ...models, providers });
}

async function state(home: string) {
  const { config, error } = await loadConfigSafe(home);
  const providers = await Promise.all(
    BUILT_IN_PROVIDERS.map(async (p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      blurb: p.blurb,
      keyUrl: p.keyUrl,
      // The address saved for it (oMLX's port is the person's choice), else its default.
      baseUrl: resolveProvider(p.id, config.models.providers)?.baseUrl ?? p.baseUrl,
      keyOptional: !!p.keyOptional,
      // Offered for Ollama: what's saved, or empty for its own setting.
      ...(p.listing === "ollama" ? { keepAlive: resolveProvider(p.id, config.models.providers)?.keepAlive ?? "" } : {}),
      // Offered for Ollama: false once turned off.
      ...(p.listing === "ollama" ? { thinking: resolveProvider(p.id, config.models.providers)?.thinking !== false } : {}),
      hasKey: await hasKey(p, config, home),
      // Where its key comes from, when the config says (D154): a saved key, a variable or a command.
      ...(config.auth[p.id] ? { keySource: config.auth[p.id]!.apiKey } : {}),
    })),
  );
  return {
    configured: !!config.models.primary,
    primary: config.models.primary ?? null,
    fallbacks: config.models.fallbacks,
    roles: config.models.roles,
    providers,
    ...(error ? { configError: error } : {}),
  };
}

/**
 * Whether a provider has a key to use. A key command counts without being run: showing the setup page shouldn't
 * start a password manager; Connect runs it.
 */
async function hasKey(provider: ProviderInfo, config: Config, home: string): Promise<boolean> {
  if (!takesKey(provider)) return true;
  if (config.auth[provider.id]?.apiKey.source === "command") return true;
  return !!keyToList(provider, await resolveApiKey(provider, config, home));
}

function discoveryToHttp(err: unknown): never {
  if (err instanceof DiscoveryError) {
    throw new HttpError(err.kind === "auth" ? 401 : 502, err.kind, err.message);
  }
  throw err;
}

/** What the setup routes work with: resolved once by `handleSetup`. */
interface SetupContext {
  deps: SetupDeps;
  home: string;
  fetchImpl: typeof fetch;
  req: IncomingMessage;
  res: ServerResponse;
}

/** Handles `/api/setup/*`. Returns false if the route isn't ours. */
export async function handleSetup(
  deps: SetupDeps,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): Promise<boolean> {
  const ctx: SetupContext = { deps, home: deps.home ?? openmenteHome(), fetchImpl: deps.fetch ?? fetch, req, res };
  const routes: Record<string, (ctx: SetupContext) => Promise<void>> = {
    "GET /api/setup/state": sendState,
    "GET /api/setup/detect": detectAccess,
    "POST /api/setup/models": listProviderModels,
    "POST /api/setup/test": testModel,
    "GET /api/setup/roles": sendRoles,
    "PUT /api/setup/roles": saveRoles,
    "POST /api/setup/save": saveConnection,
  };
  const route = `${req.method} ${path}`;
  if (!Object.hasOwn(routes, route)) return false;
  // Setup looks for the local servers and lists every provider's models, before any is set up (D151).
  const { config } = await loadConfigSafe(ctx.home);
  const builtIns = BUILT_IN_PROVIDERS.map((p) => (resolveProvider(p.id, config.models.providers) ?? p).baseUrl);
  await withLearnerProviders(req, builtIns, () => routes[route]!(ctx));
  return true;
}

/** GET /api/setup/state — what is connected, and which model does what. */
async function sendState({ home, res }: SetupContext): Promise<void> {
  sendJson(res, 200, await state(home));
}

/** GET /api/setup/detect — access to models this computer already has: keys in the environment, local servers that answer. */
async function detectAccess({ deps, home, fetchImpl, res }: SetupContext): Promise<void> {
  // Local servers are looked for at the addresses saved for them, not only their defaults.
  const { config } = await loadConfigSafe(home);
  const providers = BUILT_IN_PROVIDERS.map((p) => resolveProvider(p.id, config.models.providers) ?? p);
  sendJson(res, 200, { detected: await detectExistingAccess(deps.env ?? process.env, fetchImpl, providers) });
}

/**
 * POST /api/setup/models — the models a provider offers, with the key and address given. A provider that isn't in use
 * keeps what was typed once its models are listed, so it can be given a job whichever model is the primary one.
 */
async function listProviderModels({ home, fetchImpl, req, res }: SetupContext): Promise<void> {
  const conn = ListSchema.parse(await readJsonBody(req));
  const { config } = await loadConfigSafe(home);
  const provider = providerFor(conn, config);
  let key: string | undefined;
  const takesNoKey = provider.kind === "local" && !provider.keyOptional;
  if (!takesNoKey) key = keyToList(provider, await keyFor(conn, provider, config, home, true));
  // The address typed may not be saved yet: model calls may reach it for this request (D151).
  const models = await withLearnerProviders(req, [provider.baseUrl], () => listModels(provider, key, fetchImpl)).catch(discoveryToHttp);
  let kept = false;
  if (models.length > 0) kept = await keepListedConnection(home, provider, conn);
  sendJson(res, 200, { models, kept });
}

/**
 * After a listing: keep the key, address and Ollama settings typed, when the listing shows they work. Not for a provider
 * in use (a listing is weak proof: changing what the models in use run on is Save's job, after a test message), nor one
 * whose listing doesn't check the key. Read afresh: the listing may have taken a while. True when something was saved.
 */
async function keepListedConnection(home: string, provider: ProviderInfo, conn: Connection): Promise<boolean> {
  const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === conn.provider);
  if (!builtIn || builtIn.listingIgnoresKey) return false;
  const { config, error } = await loadConfigSafe(home);
  // A config file that can't be read would be overwritten.
  if (error || isInUse(config, provider.id)) return false;

  const keyIsNew = !!conn.apiKey && takesKey(provider) && (await resolveApiKey(provider, config, home)) !== conn.apiKey;
  const sourceIsNew = !!conn.keySource && takesKey(provider) && !sameSource(config.auth[provider.id]?.apiKey, conn.keySource);
  const settingsBefore = JSON.stringify(config.models.providers[provider.id] ?? {});
  keepSettings(config, provider.id, conn);
  const settingsChanged = JSON.stringify(config.models.providers[provider.id] ?? {}) !== settingsBefore;
  if (!keyIsNew && !sourceIsNew && !settingsChanged) return false;

  if (keyIsNew) await keepKey(config, provider.id, conn.apiKey!, home);
  if (sourceIsNew) useKeySource(config, provider.id, conn.keySource!);
  // Nothing in use changed, so nothing being made is cancelled.
  await saveConfig(config, home);
  if (sourceIsNew) await forgetApiKey(provider.id, home);
  return true;
}

/** Whether a provider's models are in use: the primary one, a fallback, or a role's. */
function isInUse(config: Config, providerId: string): boolean {
  const refs = [config.models.primary, ...config.models.fallbacks, ...Object.values(config.models.roles)];
  return refs.some((ref) => ref !== undefined && parseModelRef(ref)?.provider === providerId);
}

/** Whether a provider uses an API key: not a local server, unless it may ask for one. */
function takesKey(provider: ProviderInfo): boolean {
  return provider.kind === "api-key" || !!provider.keyOptional;
}

/** Keep a provider's key: in the credentials file, referred to from the config. */
async function keepKey(config: Config, providerId: string, apiKey: string, home: string): Promise<void> {
  await storeApiKey(providerId, apiKey, home);
  config.auth[providerId] = { apiKey: { source: "store" } };
}

/**
 * Read a provider's key from a variable or a command from now on. The key saved for it before is taken out of the
 * file by the caller, once the config is saved: a save that fails loses nothing.
 */
function useKeySource(config: Config, providerId: string, source: KeySource): void {
  config.auth[providerId] = { apiKey: source };
}

/** Whether the config already reads a key from this source. */
function sameSource(current: SecretRef | undefined, source: KeySource): boolean {
  return JSON.stringify(current) === JSON.stringify(source);
}

/** Keep a provider's address and Ollama settings in `config`. */
function keepSettings(config: Config, providerId: string, conn: Connection): void {
  const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === conn.provider);
  if (conn.baseUrl) setBaseUrl(config, providerId, conn.baseUrl, builtIn?.baseUrl);
  if (conn.keepAlive !== undefined && builtIn?.listing === "ollama") setKeepAlive(config, providerId, conn.keepAlive);
  if (conn.thinking !== undefined && builtIn?.listing === "ollama") setThinking(config, providerId, conn.thinking);
}

/** POST /api/setup/test — onboarding step 3: verify with a real completion. Streams Server-Sent Events. */
async function testModel({ deps, home, req, res }: SetupContext): Promise<void> {
  const body = CheckedTestSchema.parse(await readJsonBody(req));
  const { config } = await loadConfigSafe(home);
  const provider = providerFor(body, config);
  const apiKey = await keyFor(body, provider, config, home);

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
  });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const started = Date.now();
  try {
    const result = await withLearnerProviders(req, [provider.baseUrl], () => withUsage({ purpose: "test" }, () => streamText(
      deps.streamer,
      { provider, modelId: body.model, apiKey },
      { systemPrompt: TEST_PROMPT.systemPrompt, messages: [{ role: "user", content: TEST_PROMPT.question, timestamp: Date.now() }] },
      (delta) => send("delta", { text: delta }),
      // Room for thinking: current Claude models always reason before the visible reply.
      { maxTokens: TEST_MESSAGE.maxOutput, signal: abort.signal, onThinking: () => send("thinking", {}) },
    )));
    if (!result.text.trim()) {
      send("error", { message: emptyReplyMessage(result.stopReason) });
    } else {
      send("done", { ms: Date.now() - started, usage: result.usage ?? null });
    }
  } catch (err) {
    send("error", { message: friendlyModelError(err instanceof Error ? err.message : String(err), provider.label) });
  }
  res.end();
}

/** Why a test reply came back with no text. */
function emptyReplyMessage(stopReason: unknown): string {
  if (stopReason === "length") return "The model used its whole budget thinking and never answered. Try again, or pick a different model.";
  return "The model answered with no text. Try a different model.";
}

/** GET /api/setup/roles — which model does which job, and the models there are to choose from. */
async function sendRoles({ home, fetchImpl, res }: SetupContext): Promise<void> {
  const { config } = await loadConfigSafe(home);
  sendJson(res, 200, { primary: config.models.primary ?? null, roles: config.models.roles, available: await availableModels(config, home, fetchImpl) });
}

/** PUT /api/setup/roles — which model does which job (DESIGN §6). Unset roles use the primary model. */
async function saveRoles({ deps, home, req, res }: SetupContext): Promise<void> {
  const body = RolesSchema.parse(await readJsonBody(req));
  const { config, error } = await loadConfigSafe(home);
  if (error) throw new HttpError(409, "config_invalid", error);
  for (const role of ROLES) {
    const ref = body[role];
    if (ref === undefined) continue;
    await setRole(config, home, role, ref);
  }
  const before = JSON.stringify((await loadConfigSafe(home)).config.models);
  await saveConfig(config, home);
  if (JSON.stringify(config.models) !== before) deps.onModelsChanged?.();
  sendJson(res, 200, await state(home));
}

/** Give a role its model in `config`; null, or the primary model, clears it. The model's provider must be connected. */
async function setRole(config: Config, home: string, role: (typeof ROLES)[number], ref: string | null): Promise<void> {
  if (ref === null || ref === config.models.primary) {
    delete config.models.roles[role];
    return;
  }
  const parsed = parseModelRef(ref)!;
  const provider = resolveProvider(parsed.provider, config.models.providers);
  if (!provider) throw new HttpError(400, "unknown_provider", `Unknown provider "${parsed.provider}".`);
  if (provider.kind === "api-key" && !(await resolveApiKey(provider, config, home))) {
    throw new HttpError(400, "missing_key", `Connect ${provider.label} before using it for a role.`);
  }
  config.models.roles[role] = ref;
}

/** POST /api/setup/save — keep a connection (its key, address and Ollama settings) and make its model the primary one. */
async function saveConnection({ deps, home, req, res }: SetupContext): Promise<void> {
  const body = CheckedSaveSchema.parse(await readJsonBody(req));
  const { config, error } = await loadConfigSafe(home);
  if (error) throw new HttpError(409, "config_invalid", error);
  const provider = providerFor(body, config);

  if (body.apiKey) await keyFor(body, provider, config, home); // rejects subscription tokens
  if (body.keySource) await keyFor(body, provider, config, home); // the source gives a key
  if (body.apiKey && takesKey(provider)) await keepKey(config, provider.id, body.apiKey, home);
  const sourceSaved = !!body.keySource && takesKey(provider);
  if (sourceSaved) useKeySource(config, provider.id, body.keySource!);
  keepSettings(config, provider.id, body);
  config.models.primary = `${provider.id}/${body.model}`;
  if (body.fallbacks) config.models.fallbacks = body.fallbacks.filter((f) => f !== config.models.primary);

  const before = whichModels((await loadConfigSafe(home)).config.models);
  await saveConfig(config, home);
  if (sourceSaved) await forgetApiKey(provider.id, home);
  if (whichModels(config.models) !== before) deps.onModelsChanged?.();
  sendJson(res, 200, await state(home));
}

/** Keep the address a provider is reached at, when it isn't its default one. */
function setBaseUrl(config: Config, providerId: string, baseUrl: string, defaultUrl: string | undefined): void {
  if (baseUrl !== defaultUrl) {
    config.models.providers[providerId] = { ...config.models.providers[providerId], baseUrl };
  } else if (config.models.providers[providerId]?.baseUrl) {
    // Back to its default address: forget the one saved before.
    const { baseUrl: _, ...rest } = config.models.providers[providerId]!;
    config.models.providers[providerId] = rest;
  }
}

/** Keep how long Ollama keeps a model loaded; empty forgets it (Ollama's own setting). */
function setKeepAlive(config: Config, providerId: string, keepAlive: string): void {
  const { keepAlive: _, ...rest } = config.models.providers[providerId] ?? {};
  if (keepAlive) config.models.providers[providerId] = { ...rest, keepAlive };
  else if (Object.keys(rest).length) config.models.providers[providerId] = rest;
  else delete config.models.providers[providerId];
}

/** Keep that Ollama's models shouldn't think first; thinking is what they do when nothing is saved. */
function setThinking(config: Config, providerId: string, thinking: boolean): void {
  const { thinking: _, ...rest } = config.models.providers[providerId] ?? {};
  if (!thinking) config.models.providers[providerId] = { ...rest, thinking: false };
  else if (Object.keys(rest).length) config.models.providers[providerId] = rest;
  else delete config.models.providers[providerId];
}
