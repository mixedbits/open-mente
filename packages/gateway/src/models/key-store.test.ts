import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema } from "../config.ts";
import { resolveApiKey, storeApiKey, useKeyStore } from "./credentials.ts";
import { chooseKeyStore, FileKeyStore, HostKeyStore, KeyStoreError, moveKeysFromFile } from "./key-store.ts";
import { resolveProvider } from "./providers.ts";
import { isProviderId } from "./refs.ts";

const TOKEN = "t".repeat(64);
const PREFIX = "OPENMENTE_KEY ";

interface Request {
  id: number;
  token: string;
  op: "get" | "set";
  provider: string;
  key?: string;
  fresh?: boolean;
}

/**
 * A stand-in for the desktop host: answers the gateway's requests from a map, as the host does from the system's
 * store, and refuses a provider id the host's store won't take ("invalid"). `failing` makes requests for a provider
 * fail with that error code.
 */
function fakeHost(failing: Record<string, string> = {}) {
  const kept = new Map<string, string>();
  const sent: string[] = [];
  const store = new HostKeyStore((line) => {
    sent.push(line);
    queueMicrotask(() => store.receive(JSON.stringify(reply(JSON.parse(line.slice(PREFIX.length)) as Request))));
  }, TOKEN);
  function reply(request: Request) {
    const error = failing[request.provider];
    if (!isProviderId(request.provider)) return { id: request.id, ok: false, error: "invalid" };
    if (request.token !== TOKEN || error) return { id: request.id, ok: false, error: error ?? "token" };
    if (request.op === "set") {
      kept.set(request.provider, request.key!);
      return { id: request.id, ok: true };
    }
    const key = kept.get(request.provider);
    return key === undefined ? { id: request.id, ok: true } : { id: request.id, ok: true, key };
  }
  return { store, kept, sent };
}

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-keys-"));
});
afterEach(async () => {
  useKeyStore(null);
  await rm(home, { recursive: true, force: true });
});

const keyFile = () => join(home, "credentials.json");
const writeKeyFile = (apiKeys: Record<string, string>) => writeFile(keyFile(), JSON.stringify({ version: 1, apiKeys }), { mode: 0o600 });
const exists = (path: string) => stat(path).then(() => true, () => false);

describe("the host's key store", () => {
  it("asks the host on its own lines, with the launch's token, and reads the answers", async () => {
    const { store, kept, sent } = fakeHost();
    expect(await store.get("anthropic")).toBeUndefined();
    await store.set("anthropic", "sk-secret");
    expect(kept.get("anthropic")).toBe("sk-secret");
    expect(await store.get("anthropic")).toBe("sk-secret");
    expect(sent.every((line) => line.startsWith(PREFIX) && line.endsWith("\n") && line.split("\n").length === 2)).toBe(true);
    expect(JSON.parse(sent[0]!.slice(PREFIX.length))).toEqual({ id: 1, token: TOKEN, op: "get", provider: "anthropic" });
  });

  it("matches answers to requests by id, and ignores anything else on stdin", async () => {
    const sent: string[] = [];
    const store = new HostKeyStore((line) => sent.push(line), TOKEN);
    const first = store.get("anthropic");
    const second = store.get("openai");
    for (const junk of ["", "not json", '{"id":99,"ok":true,"key":"x"}', '{"id":1}', '{"id":1,"ok":true,"key":7}']) store.receive(junk);
    store.receive('{"id":2,"ok":true,"key":"sk-openai"}');
    store.receive('{"id":1,"ok":true,"key":"sk-anthropic"}');
    // A second answer to the same id changes nothing.
    store.receive('{"id":1,"ok":true,"key":"sk-other"}');
    expect(await first).toBe("sk-anthropic");
    expect(await second).toBe("sk-openai");
  });

  it("fails with the host's error code, never the key", async () => {
    const { store } = fakeHost({ anthropic: "unavailable" });
    const err = await store.set("anthropic", "sk-secret").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KeyStoreError);
    expect((err as Error).message).toContain("unavailable");
    expect((err as Error).message).not.toContain("sk-secret");
  });

  it("fails a request the host refuses, so nothing waits on it", async () => {
    const { store } = fakeHost();
    await expect(store.get("Anthropic")).rejects.toMatchObject({ code: "invalid" });
    await expect(store.set("a".repeat(65), "sk-x")).rejects.toMatchObject({ code: "invalid" });
  });

  it("fails a request the host doesn't answer in time", async () => {
    const store = new HostKeyStore(() => {}, TOKEN, 20);
    await expect(store.get("anthropic")).rejects.toMatchObject({ code: "timeout" });
    // A late answer changes nothing.
    store.receive('{"id":1,"ok":true,"key":"sk-late"}');
  });

  it("asks for a fresh read only when told to", async () => {
    const { store, sent } = fakeHost();
    await store.get("anthropic");
    await store.get("anthropic", { fresh: true });
    expect(sent.map((line) => JSON.parse(line.slice(PREFIX.length)).fresh)).toEqual([undefined, true]);
  });

  it("fails what is waiting, and what is asked after, once the host is gone", async () => {
    const store = new HostKeyStore(() => {}, TOKEN);
    const waiting = store.get("anthropic");
    store.close();
    await expect(waiting).rejects.toBeInstanceOf(KeyStoreError);
    await expect(store.get("openai")).rejects.toBeInstanceOf(KeyStoreError);
  });
});

describe("moving the file's keys to the keychain", () => {
  it("stores and reads back every key, then overwrites and removes the file", async () => {
    await writeKeyFile({ anthropic: "sk-a", openai: "sk-o" });
    const { store, kept } = fakeHost();
    expect(await moveKeysFromFile(home, store)).toBe("moved");
    expect(Object.fromEntries(kept)).toEqual({ anthropic: "sk-a", openai: "sk-o" });
    expect(await exists(keyFile())).toBe(false);
  });

  it("reads each key back fresh from the store, not from what the host read before", async () => {
    await writeKeyFile({ anthropic: "sk-a" });
    const { store, sent } = fakeHost();
    await moveKeysFromFile(home, store);
    expect(sent.map((line) => JSON.parse(line.slice(PREFIX.length)))).toMatchObject([{ op: "set" }, { op: "get", fresh: true }]);
  });

  it("moves what the keychain takes and leaves a key with a provider id it won't take in the file, said so", async () => {
    await writeKeyFile({ anthropic: "sk-a", Anthropic: "sk-typo", ["a".repeat(65)]: "sk-long" });
    const host = fakeHost();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = await chooseKeyStore("keychain", home, () => host.store);
    vi.restoreAllMocks();
    expect(Object.fromEntries(host.kept)).toEqual({ anthropic: "sk-a" });
    expect(JSON.parse(await readFile(keyFile(), "utf8")).apiKeys).toEqual({ Anthropic: "sk-typo", ["a".repeat(65)]: "sk-long" });
    expect((await stat(keyFile())).mode & 0o777).toBe(0o600);
    expect(store.instead).toBe(true);
    expect(await store.get("anthropic")).toBe("sk-a");
  });

  it("leaves the file as it was when a key can't be stored, and the gateway keeps using it", async () => {
    await writeKeyFile({ anthropic: "sk-a", openai: "sk-o" });
    const before = await readFile(keyFile(), "utf8");
    const host = fakeHost({ openai: "unavailable" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = await chooseKeyStore("keychain", home, () => host.store);
    expect(errors.mock.calls.flat().join(" ")).not.toContain("sk-");
    errors.mockRestore();
    expect(store).toBeInstanceOf(FileKeyStore);
    expect(store.instead).toBe(true);
    expect(await readFile(keyFile(), "utf8")).toBe(before);
    expect(await store.get("openai")).toBe("sk-o");
  });

  it("leaves the file when a key reads back different", async () => {
    await writeKeyFile({ anthropic: "sk-a" });
    const { store } = fakeHost();
    const changing = { get: async () => "sk-else", set: (p: string, k: string) => store.set(p, k) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await moveKeysFromFile(home, changing)).toBe("failed");
    vi.restoreAllMocks();
    expect(await exists(keyFile())).toBe(true);
  });

  it("has nothing to do without a file", async () => {
    const { store, sent } = fakeHost();
    expect(await moveKeysFromFile(home, store)).toBe("moved");
    expect(sent).toEqual([]);
  });
});

describe("where keys are kept", () => {
  const anthropic = resolveProvider("anthropic")!;
  const config = ConfigSchema.parse({ auth: { anthropic: { apiKey: { source: "store" } } } });

  it("in the desktop app's keychain: never in the file", async () => {
    await writeKeyFile({ anthropic: "sk-old" });
    const host = fakeHost();
    vi.spyOn(console, "error").mockImplementation(() => {});
    useKeyStore(chooseKeyStore("keychain", home, () => host.store));
    expect(await resolveApiKey(anthropic, config, home)).toBe("sk-old");
    await storeApiKey("anthropic", "sk-new", home);
    vi.restoreAllMocks();
    expect(await resolveApiKey(anthropic, config, home)).toBe("sk-new");
    expect(host.kept.get("anthropic")).toBe("sk-new");
    expect(await exists(keyFile())).toBe(false);
  });

  it("a key the keychain can't give is none, and says why without it", async () => {
    const host = fakeHost({ anthropic: "unavailable" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    useKeyStore(Promise.resolve(host.store));
    expect(await resolveApiKey(anthropic, config, home)).toBeUndefined();
    expect(errors.mock.calls.flat().join(" ")).toMatch(/anthropic.*unavailable/);
    errors.mockRestore();
  });

  it("in the file without the host, and in the file, said so, when the host has no keychain", async () => {
    expect((await chooseKeyStore(undefined, home, () => fakeHost().store)).instead).toBe(false);
    const fallback = await chooseKeyStore("file", home, () => fakeHost().store);
    expect(fallback.instead).toBe(true);
    await fallback.set("anthropic", "sk-file");
    expect((await stat(keyFile())).mode & 0o777).toBe(0o600);
  });
});
