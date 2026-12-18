import { stat } from "node:fs/promises";
import { configPath, loadConfig, openmenteHome } from "../config.ts";
import { providerOrigins } from "../models/providers.ts";
import { installEgressGate } from "./egress.ts";

/**
 * The gate, put in place before anything else in the gateway is loaded (D151): `main.ts` imports this first, so no
 * module can keep the platform's fetch from before. Model calls reach the origins of the providers the config sets up;
 * a config that can't be read leaves the hosted built-in providers'.
 */

/** The origins as of the config file's last change: read again only when the file has changed. */
let known: { version: string; origins: string[] } | null = null;

async function configVersion(path: string): Promise<string> {
  const info = await stat(path).catch(() => null);
  return info ? `${info.mtimeMs}:${info.size}:${info.ino}` : "none";
}

async function configuredProviderOrigins(): Promise<string[]> {
  const home = openmenteHome();
  const version = await configVersion(configPath(home));
  if (known?.version === version) return known.origins;
  let origins: string[];
  try {
    origins = providerOrigins((await loadConfig(home)).models);
  } catch {
    origins = providerOrigins();
  }
  known = { version, origins };
  return origins;
}

installEgressGate(configuredProviderOrigins);
