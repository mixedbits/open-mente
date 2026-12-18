import { loadConfig, openmenteHome } from "../config.ts";
import { providerHosts } from "../models/providers.ts";
import { installEgressGate } from "./egress.ts";

/**
 * The gate, put in place before anything else in the gateway is loaded (D151): `main.ts` imports this first, so no
 * module can keep the platform's fetch from before. Model calls reach the hosts of the providers in the config, read
 * again for each call; a config that can't be read leaves the built-in providers'.
 */
async function configuredProviderHosts(): Promise<string[]> {
  try {
    return providerHosts((await loadConfig(openmenteHome())).models.providers);
  } catch {
    return providerHosts();
  }
}

installEgressGate(configuredProviderHosts);
