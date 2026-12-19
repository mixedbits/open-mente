import { open, readFile, unlink } from "node:fs/promises";
import { credentialsPath, writePrivateJson } from "../config.ts";

/**
 * Where the API keys are kept (D153). In the desktop app: the system's credential store, which the host owns and
 * the gateway asks over its own pipes (`HostKeyStore`). Without the host (`pnpm dev`, the tests), or when the system
 * has no store to use: `~/.openmente/credentials.json`, mode 0600 (`FileKeyStore`).
 */
export interface KeyStore {
  get(provider: string): Promise<string | undefined>;
  set(provider: string, key: string): Promise<void>;
  /** The desktop app wanted the system's store and couldn't use it: the setup page says the keys are in a file. */
  readonly instead?: boolean;
}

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

  constructor(send: (line: string) => void, token: string) {
    this.#send = send;
    this.#token = token;
  }

  async get(provider: string): Promise<string | undefined> {
    return (await this.#ask({ op: "get", provider })).key;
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
    if (reply.ok) waiting.resolve(reply);
    else waiting.reject(new KeyStoreError(reply.error ?? "failed"));
  }

  /** The host is gone (stdin closed): what is waiting fails, and so does anything asked after. */
  close(): void {
    this.#closed = true;
    for (const waiting of this.#waiting.values()) waiting.reject(new KeyStoreError("closed"));
    this.#waiting.clear();
  }

  #ask(request: { op: "get" | "set"; provider: string; key?: string }): Promise<HostReply> {
    if (this.#closed) return Promise.reject(new KeyStoreError("closed"));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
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

/**
 * Moves the keys in the credentials file into `store`: each one is stored and read back, and only once every one is,
 * the file is overwritten and removed. True when there is no file left (moved, or none to move); false when a key
 * couldn't be moved, and the file is left as it was.
 */
export async function moveKeysFromFile(home: string, store: KeyStore): Promise<boolean> {
  const apiKeys = await readKeyFile(home);
  const providers = Object.keys(apiKeys);
  if (providers.length === 0) {
    await removeKeyFile(home);
    return true;
  }
  for (const provider of providers) {
    try {
      await store.set(provider, apiKeys[provider]!);
      if ((await store.get(provider)) !== apiKeys[provider]) throw new KeyStoreError("not read back");
    } catch (err) {
      console.error(`[keys] the key for ${provider} couldn't be moved to the system keychain: ${(err as Error).message}`);
      return false;
    }
  }
  await removeKeyFile(home);
  console.error(`[keys] moved ${providers.length} API key(s) to the system keychain and removed the credentials file`);
  return true;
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
    if (await moveKeysFromFile(home, store)) return store;
  } catch (err) {
    console.error(`[keys] the credentials file couldn't be read or removed: ${(err as Error).message}`);
  }
  return new FileKeyStore(home, true);
}
