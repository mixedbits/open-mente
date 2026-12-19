import { open, readFile, unlink } from "node:fs/promises";
import { credentialsPath, writePrivateJson } from "../config.ts";
import { isProviderId } from "./refs.ts";

/**
 * Where the API keys are kept (D153). In the desktop app: the system's credential store, which the host owns and
 * the gateway asks over its own pipes (`HostKeyStore`). Without the host (`pnpm dev`, the tests), or when the system
 * has no store to use: `~/.openmente/credentials.json`, mode 0600 (`FileKeyStore`).
 */
export interface KeyStore {
  /** `fresh`: read the store itself, not a key the host read before this launch (the move's read-back). */
  get(provider: string, options?: { fresh?: boolean }): Promise<string | undefined>;
  set(provider: string, key: string): Promise<void>;
  /** The desktop app wanted the system's store and couldn't use it (for every key, or some): the setup page says keys are in a file. */
  readonly instead?: boolean;
}

/** How long a request waits for the host: a Keychain prompt waits on the person. */
const HOST_TIMEOUT_MS = 2 * 60_000;

/** The system's store couldn't be used. Its code only: never the key. */
export class KeyStoreError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`The system keychain couldn't be used (${code}).`);
    this.name = "KeyStoreError";
    this.code = code;
  }
}

interface CredentialFile {
  version: 1;
  apiKeys: Record<string, string>;
}

/** The credentials file's keys; none when there's no file. */
async function readKeyFile(home: string): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await readFile(credentialsPath(home), "utf8")) as Partial<CredentialFile>;
    return parsed.apiKeys ?? {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

export class FileKeyStore implements KeyStore {
  readonly #home: string;
  readonly instead: boolean;

  constructor(home: string, instead = false) {
    this.#home = home;
    this.instead = instead;
  }

  async get(provider: string): Promise<string | undefined> {
    return (await readKeyFile(this.#home))[provider];
  }

  async set(provider: string, key: string): Promise<void> {
    const apiKeys = await readKeyFile(this.#home);
    apiKeys[provider] = key;
    await writePrivateJson(credentialsPath(this.#home), { version: 1, apiKeys } satisfies CredentialFile);
  }
}

const KEY_PREFIX = "OPENMENTE_KEY ";

interface HostReply {
  id: number;
  ok: boolean;
  key?: string;
  error?: string;
}

interface Waiting {
  resolve: (reply: HostReply) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Keys kept by the desktop host. A request is a line on the gateway's stdout, which only the host reads, with the
 * launch's token (D152); its answer a line on stdin, which only the host writes. A key is held only for the call
 * that needs it: nothing here keeps one.
 */
export class HostKeyStore implements KeyStore {
  #next = 1;
  readonly #waiting = new Map<number, Waiting>();
  #closed = false;
  readonly #send: (line: string) => void;
  readonly #token: string;
  readonly #timeoutMs: number;

  constructor(send: (line: string) => void, token: string, timeoutMs = HOST_TIMEOUT_MS) {
    this.#send = send;
    this.#token = token;
    this.#timeoutMs = timeoutMs;
  }

  async get(provider: string, options: { fresh?: boolean } = {}): Promise<string | undefined> {
    const request = options.fresh ? { op: "get" as const, provider, fresh: true } : { op: "get" as const, provider };
    return (await this.#ask(request)).key;
  }

  async set(provider: string, key: string): Promise<void> {
    await this.#ask({ op: "set", provider, key });
  }

  /** A line the host wrote on stdin. Anything that isn't an answer to a request waiting is ignored. */
  receive(line: string): void {
    const reply = parseReply(line);
    const waiting = reply && this.#waiting.get(reply.id);
    if (!reply || !waiting) return;
    this.#waiting.delete(reply.id);
    clearTimeout(waiting.timer);
    if (reply.ok) waiting.resolve(reply);
    else waiting.reject(new KeyStoreError(reply.error ?? "failed"));
  }

  /** The host is gone (stdin closed): what is waiting fails, and so does anything asked after. */
  close(): void {
    this.#closed = true;
    for (const waiting of this.#waiting.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new KeyStoreError("closed"));
    }
    this.#waiting.clear();
  }

  /** Asks the host; a request it doesn't answer in time fails ("timeout"), so nothing waits on it for ever. */
  #ask(request: { op: "get" | "set"; provider: string; key?: string; fresh?: boolean }): Promise<HostReply> {
    if (this.#closed) return Promise.reject(new KeyStoreError("closed"));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new KeyStoreError("timeout"));
      }, this.#timeoutMs);
      this.#waiting.set(id, { resolve, reject, timer });
      this.#send(`${KEY_PREFIX}${JSON.stringify({ id, token: this.#token, ...request })}\n`);
    });
  }
}

function parseReply(line: string): HostReply | null {
  try {
    const value = JSON.parse(line) as Partial<HostReply>;
    if (typeof value.id !== "number" || typeof value.ok !== "boolean") return null;
    if (value.key !== undefined && typeof value.key !== "string") return null;
    return value as HostReply;
  } catch {
    return null;
  }
}

/** How a move went: every key moved; the ones the keychain takes moved, others left in the file; or nothing changed. */
export type MoveResult = "moved" | "partly" | "failed";

/**
 * Moves the keys in the credentials file into `store`: each one is stored and read back from the store itself, and
 * only once every one is, the file is overwritten and removed. A key whose provider id the host's store won't take
 * (hand-edited, too long) is left in the file ("partly"). When a key can't be moved, the file is left as it was ("failed").
 */
export async function moveKeysFromFile(home: string, store: KeyStore): Promise<MoveResult> {
  const apiKeys = await readKeyFile(home);
  const providers = Object.keys(apiKeys).filter(isProviderId);
  const leftovers = Object.fromEntries(Object.entries(apiKeys).filter(([provider]) => !isProviderId(provider)));
  for (const provider of providers) {
    try {
      await store.set(provider, apiKeys[provider]!);
      if ((await store.get(provider, { fresh: true })) !== apiKeys[provider]) throw new KeyStoreError("not read back");
    } catch (err) {
      console.error(`[keys] the key for ${provider} couldn't be moved to the system keychain: ${(err as Error).message}`);
      return "failed";
    }
  }
  await removeKeyFile(home);
  if (providers.length > 0) console.error(`[keys] moved ${providers.length} API key(s) to the system keychain`);
  if (Object.keys(leftovers).length === 0) return "moved";
  await writePrivateJson(credentialsPath(home), { version: 1, apiKeys: leftovers } satisfies CredentialFile);
  console.error(`[keys] ${Object.keys(leftovers).length} key(s) with a provider id the keychain doesn't take are left in the credentials file`);
  return "partly";
}

/** Overwrites the credentials file with zeros, then removes it. (On an SSD or a copy-on-write disk the old blocks may survive.) */
async function removeKeyFile(home: string): Promise<void> {
  let file;
  try {
    file = await open(credentialsPath(home), "r+");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  try {
    const { size } = await file.stat();
    await file.write(Buffer.alloc(size), 0, size, 0);
    await file.sync();
  } finally {
    await file.close();
  }
  await unlink(credentialsPath(home));
}

/**
 * The store the gateway uses, from what the desktop host said (`OPENMENTE_KEYS`): "keychain", the host's, once the
 * file's keys are moved there (the file, should that fail); "file", the file, and the setup page says so; not set
 * (no host), the file.
 */
export async function chooseKeyStore(where: string | undefined, home: string, host: () => HostKeyStore): Promise<KeyStore> {
  if (where === "file") return new FileKeyStore(home, true);
  if (where !== "keychain") return new FileKeyStore(home);
  const store = host();
  try {
    const moved = await moveKeysFromFile(home, store);
    if (moved === "moved") return store;
    if (moved === "partly") return sayingSomeKeysAreInFile(store);
  } catch (err) {
    console.error(`[keys] the credentials file couldn't be read or removed: ${(err as Error).message}`);
  }
  return new FileKeyStore(home, true);
}

/** The host's store, with the setup page's notice: some keys stayed in the file. */
function sayingSomeKeysAreInFile(store: KeyStore): KeyStore {
  return { get: (provider, options) => store.get(provider, options), set: (provider, key) => store.set(provider, key), instead: true };
}
