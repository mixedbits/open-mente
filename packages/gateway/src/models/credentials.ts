import { readFile } from "node:fs/promises";
import { credentialsPath, openmenteHome, writePrivateJson, type Config, type SecretRef } from "../config.ts";
import { KeyCommandError, runKeyCommand } from "./key-command.ts";
import type { ProviderInfo } from "./providers.ts";

/**
 * API keys (D154): saved ones in `~/.openmente/credentials.json` (0600, its folder 0700), referred to from the config
 * as `{source:"store"}`; or read from an environment variable (`{source:"env", id}`) or a command's output
 * (`{source:"command", command: [argv…]}`), which are never written to disk.
 */
interface CredentialFile {
  version: 1;
  apiKeys: Record<string, string>;
}

async function readStore(home: string): Promise<CredentialFile> {
  try {
    const parsed = JSON.parse(await readFile(credentialsPath(home), "utf8")) as Partial<CredentialFile>;
    return { version: 1, apiKeys: parsed.apiKeys ?? {} };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, apiKeys: {} };
    throw err;
  }
}

/** The changes to the file being made, one after another: each reads what the one before it wrote. */
let changing: Promise<unknown> = Promise.resolve();

/** Runs `change` after any change to the file already under way, so two at once both keep what the other wrote. */
function changeStore(change: () => Promise<void>): Promise<void> {
  const run = changing.then(change);
  changing = run.catch(() => {});
  return run;
}

export function storeApiKey(provider: string, apiKey: string, home = openmenteHome()): Promise<void> {
  return changeStore(async () => {
    const store = await readStore(home);
    store.apiKeys[provider] = apiKey;
    await writePrivateJson(credentialsPath(home), store);
  });
}

/** Takes a provider's saved key out of the file (its key now comes from elsewhere). */
export function forgetApiKey(provider: string, home = openmenteHome()): Promise<void> {
  return changeStore(async () => {
    const store = await readStore(home);
    if (!Object.hasOwn(store.apiKeys, provider)) return;
    delete store.apiKeys[provider];
    await writePrivateJson(credentialsPath(home), store);
  });
}

/**
 * Keys read from commands, by the command, for the gateway's lifetime (D154): a password manager may ask for a
 * fingerprint each run. Only in memory; a failure isn't kept, so the next use runs the command again.
 */
const commandKeys = new Map<string, Promise<string>>();

/** A command's key: the one read before, or a fresh run (`fresh`, or none read yet). */
function keyFromCommand(command: readonly string[], fresh: boolean): Promise<string> {
  const id = JSON.stringify(command);
  const kept = commandKeys.get(id);
  if (kept && !fresh) return kept;
  const run = runKeyCommand(command);
  commandKeys.set(id, run);
  run.catch(() => {
    if (commandKeys.get(id) === run) commandKeys.delete(id);
  });
  return run;
}

/** Forgets every key read from a command (tests). */
export function forgetCommandKeys(): void {
  commandKeys.clear();
}

/**
 * The key a reference points to; undefined when there is none (an unset variable, nothing saved). A command that
 * fails throws a `KeyCommandError`. `fresh`: run a command again rather than use the key it gave before.
 */
export async function readSecret(ref: SecretRef, provider: string, home = openmenteHome(), options: { fresh?: boolean } = {}): Promise<string | undefined> {
  if (ref.source === "env") return process.env[ref.id] || undefined;
  if (ref.source === "command") return keyFromCommand(ref.command, options.fresh ?? false);
  return (await readStore(home)).apiKeys[provider];
}

/** As `readSecret`, a failed command as no key, logged with its reason only. */
async function resolveSecret(ref: SecretRef, provider: string, home: string): Promise<string | undefined> {
  try {
    return await readSecret(ref, provider, home);
  } catch (err) {
    if (!(err instanceof KeyCommandError)) throw err;
    console.error(`[keys] the key command for ${provider} failed (${err.reason})`);
    return undefined;
  }
}

/** The placeholder key a local server gets when it has none of its own. */
export const LOCAL_KEY = "local";

/**
 * The API key for a provider: explicit `auth.<provider>.apiKey` ref first, then the provider's
 * conventional env var. Local providers need none (adapters still want a non-empty string).
 */
export async function resolveApiKey(
  provider: ProviderInfo,
  config: Config,
  home = openmenteHome(),
): Promise<string | undefined> {
  const ref = config.auth[provider.id]?.apiKey;
  if (ref) {
    const value = await resolveSecret(ref, provider.id, home);
    if (value) return value;
  }
  if (provider.envKey && process.env[provider.envKey]) return process.env[provider.envKey];
  if (provider.kind === "local") return LOCAL_KEY;
  return undefined;
}
