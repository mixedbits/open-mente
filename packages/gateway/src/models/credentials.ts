import { openmenteHome, type Config, type SecretRef } from "../config.ts";
import { FileKeyStore, type KeyStore } from "./key-store.ts";
import type { ProviderInfo } from "./providers.ts";

/** The store the desktop app chose (D153); none: the credentials file in the home given. */
let chosen: Promise<KeyStore> | null = null;

/** Use `store` for every key from now on (the gateway's entry point, once it knows where keys are kept). */
export function useKeyStore(store: Promise<KeyStore> | null): void {
  chosen = store;
}

/** Where keys are kept now. */
export function keyStore(home = openmenteHome()): Promise<KeyStore> {
  return chosen ?? Promise.resolve(new FileKeyStore(home));
}

export async function storeApiKey(provider: string, apiKey: string, home = openmenteHome()): Promise<void> {
  await (await keyStore(home)).set(provider, apiKey);
}

async function resolveSecret(ref: SecretRef, provider: string, home: string): Promise<string | undefined> {
  if (ref.source === "env") return process.env[ref.id] || undefined;
  try {
    return await (await keyStore(home)).get(provider);
  } catch (err) {
    // As if there were none: the person is asked for it again, and nothing waits on a store that can't answer.
    console.error(`[keys] the key for ${provider} couldn't be read: ${(err as Error).message}`);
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
