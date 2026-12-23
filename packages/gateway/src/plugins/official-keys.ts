/**
 * The public keys of who may publish plugins for this build, by name: base64 of an Ed25519 key's 32 bytes. A plugin
 * signed with none of them is not official, and the app doesn't run it. The private keys are never in a repository.
 *
 * Two are kept: the one in use, and one to move to if the first is lost or known to someone else. With none here, no
 * downloaded plugin runs.
 *
 * A fork that publishes plugins of its own puts its own keys here, and its build then trusts those instead
 * (`node packages/plugin-sdk/scripts/sign.ts new-key <file>` makes one).
 */
export const OFFICIAL_KEYS: Readonly<Record<string, string>> = {
  "openmente-1": "2OAehM2XuCL31ALE4MhYl1pd6+CGertFDjRU5jDlL4o=",
  // To move to when the first is lost: nothing is signed with it until then.
  "openmente-2": "vhHOAPQkndltuGUX+e8gSxq5Y+hiRAlbzutv2WSG5Mw=",
};
