/** A model reference: `provider/model`, split on the first `/` (OpenClaw convention). */
export interface ModelRef {
  provider: string;
  model: string;
}

/** A provider's id: lower-case letters, digits, `_` and `-`, at most 64 characters (the desktop host's keychain takes no other, D153). */
export const PROVIDER_ID = /^[a-z0-9][a-z0-9_-]*$/;
export const MAX_PROVIDER_ID = 64;

export function isProviderId(id: string): boolean {
  return id.length <= MAX_PROVIDER_ID && PROVIDER_ID.test(id);
}

export function parseModelRef(ref: string): ModelRef | null {
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1) return null;
  const provider = ref.slice(0, slash);
  const model = ref.slice(slash + 1);
  if (!isProviderId(provider) || model.trim() !== model) return null;
  return { provider, model };
}

export function formatModelRef(ref: ModelRef): string {
  return `${ref.provider}/${ref.model}`;
}
