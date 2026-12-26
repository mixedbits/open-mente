import { createHash, sign, verify } from "node:crypto";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PLUGIN_CONTRACTS } from "@openmente/plugin-sdk";
import { egressFetch } from "../net/egress.ts";
import { OFFICIAL_KEYS } from "./official-keys.ts";
import { publicKey } from "./official.ts";

/**
 * The list of plugins there are to add: one file its publisher signs, with every version, what it runs on, and the hash of
 * its archive. The last one fetched is kept beside the plugins, so what is offered is known without the internet, a version
 * once withdrawn stays so, and an older list can't be passed off as the newest (its number only goes up).
 */

/** Where this build's plugins are published: the repository's releases (`docs/RELEASING.md`). */
export const RELEASES = "https://github.com/mixedbits/open-mente/releases/download/";
export const LIST_FILE = "catalogue";
/** The list has a release of its own, in which it is replaced each time. */
export const LIST_AT = `plugins/${LIST_FILE}`;
/** Each version of a plugin has one too, which stays as it is. */
export const archiveAt = (plugin: string, { version, file }: Pick<Release, "version" | "file">): string => `${plugin}-v${version}/${file}`;

/** What is signed starts with this, so that no other signature is ever one for a list. */
const SIGNED = "openmente-plugin-catalogue-v1\n";
const MOST_LIST = 1024 * 1024;
const MOST_ARCHIVE = 250 * 1024 * 1024;
const LIST_TIME = 20_000;
const ARCHIVE_TIME = 15 * 60_000;

const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const version = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
const releaseSchema = z.object({
  version,
  contract: z.int(),
  /** The systems it runs on, as `darwin-arm64`; none named: any. */
  platforms: z.array(z.string().max(40)).min(1).max(12).optional(),
  file: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,150}\.tar\.gz$/),
  size: z.int().min(1).max(MOST_ARCHIVE),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export const catalogueSchema = z.object({
  number: z.int().min(1),
  /** After this it is too old to be gone by: someone may be keeping a newer one from us. */
  until: z.iso.datetime(),
  plugins: z.array(z.object({
    id,
    title: z.string().min(1).max(80),
    about: z.string().max(240),
    subjects: z.array(z.string().min(1).max(60)).min(1).max(12),
    releases: z.array(releaseSchema).max(200),
  })).max(200),
  withdrawn: z.array(z.object({ id, version })).max(2000),
  /** The newest OpenMente itself, and what it brings in a sentence: one request tells of both. */
  app: z.object({ version, about: z.string().max(200) }).optional(),
});
export type Catalogue = z.infer<typeof catalogueSchema>;
export type Release = z.infer<typeof releaseSchema>;

/** A plugin there is to add, or a newer version of one that is here. */
export interface Offer {
  id: string;
  title: string;
  about: string;
  subjects: string[];
  version: string;
  size: number;
  release: Release;
}

export class CatalogueError extends Error {
  /** Nothing answered at all, as without the internet: worth trying again soon. */
  readonly isUnanswered: boolean;
  constructor(message: string, { isUnanswered = false }: { isUnanswered?: boolean } = {}) {
    super(message);
    this.isUnanswered = isUnanswered;
  }
}

export function signCatalogue(catalogue: Catalogue, privateKey: string, keyName: string): Buffer {
  const text = Buffer.from(JSON.stringify(catalogueSchema.parse(catalogue)));
  return Buffer.concat([Buffer.from(`${keyName} ${sign(null, Buffer.concat([Buffer.from(SIGNED), text]), privateKey).toString("base64")}\n`), text]);
}

/** The list in a file, when one of `keys` signed it. The signature is checked before anything else of it is read. */
export function readCatalogue(file: Buffer, keys: Readonly<Record<string, string>>): Catalogue {
  const end = file.indexOf(10);
  const signed = /^([a-z0-9-]{1,40}) ([A-Za-z0-9+/]{86}==)$/.exec(end < 0 ? "" : file.subarray(0, Math.min(end, 200)).toString("latin1"));
  const [, name = "", value = ""] = signed ?? [];
  const text = file.subarray(end + 1);
  if (!signed || !Object.hasOwn(keys, name) || !verify(null, Buffer.concat([Buffer.from(SIGNED), text]), publicKey(keys[name]!), Buffer.from(value, "base64"))) {
    throw new CatalogueError("The list of plugins that came isn't the official one, so it wasn't used.");
  }
  const read = catalogueSchema.safeParse(JSON.parse(text.toString("utf8")));
  if (!read.success) throw new CatalogueError("The list of plugins was made for a newer OpenMente. Update the app.");
  return read.data;
}

/** Newest first, number by number. */
export function byVersion(a: string, b: string): number {
  const [x, y] = [a, b].map((each) => each.split(".").map((part) => Number.parseInt(part, 10) || 0));
  for (let k = 0; k < 3; k++) if ((x![k] ?? 0) !== (y![k] ?? 0)) return (y![k] ?? 0) - (x![k] ?? 0);
  return 0;
}

export interface CatalogueOptions {
  keys?: Readonly<Record<string, string>>;
  platform?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export class PluginCatalogue {
  readonly #folder: string;
  readonly #keys: Readonly<Record<string, string>>;
  readonly #platform: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #list: Catalogue | undefined;
  #reading: Promise<void> | undefined;
  #fetching: Promise<boolean> | undefined;

  constructor(folder: string, { keys = OFFICIAL_KEYS, platform = `${process.platform}-${process.arch}`, fetch = egressFetch("plugins"), now = Date.now }: CatalogueOptions = {}) {
    this.#folder = folder;
    this.#keys = keys;
    this.#platform = platform;
    this.#fetch = fetch;
    this.#now = now;
  }

  /** Whether this build has a publisher at all: with no key there is no list it could believe, and none is asked for. */
  get published(): boolean {
    return Object.keys(this.#keys).length > 0;
  }

  /** The list kept from last time, read once. One that was changed on this computer is as none. */
  read(): Promise<void> {
    return (this.#reading ??= (async () => {
      try {
        this.#list ??= readCatalogue(await readFile(join(this.#folder, LIST_FILE)), this.#keys);
      } catch {
        // None yet, or none to go by.
      }
    })());
  }

  /** Fetches the list. Whether it is another than the one there was; throws, in words for the learner, when it can't be had. */
  refresh(): Promise<boolean> {
    // One at a time: of two answers the older could be the last to be kept.
    return (this.#fetching ??= this.#refresh().finally(() => (this.#fetching = undefined)));
  }

  async #refresh(): Promise<boolean> {
    if (!this.published) return false;
    await this.read();
    const file = await this.#download(LIST_AT, MOST_LIST, LIST_TIME, "The list of plugins couldn't be fetched. Check that this computer is online, and try again.");
    const list = readCatalogue(file, this.#keys);
    if (this.#list && list.number < this.#list.number) throw new CatalogueError("The list of plugins that came is older than the one here, so it wasn't used.");
    if (this.#list?.number === list.number) return false;
    // Gone by from now on, though it can't be kept: what it withdraws must stop, also on a full disk.
    this.#list = list;
    await keep(this.#folder, file).catch((error: unknown) => console.error(`[plugins] the list couldn't be kept: ${(error as Error).message}`));
    return true;
  }

  /** The newest OpenMente, when that is newer than `current`; to a trial version (`0.2.0-beta.1`), the one it was a trial of is. */
  newerApp(current: string): { version: string; about: string } | null {
    const app = this.#list?.app;
    const order = app ? byVersion(app.version, current) : 0;
    return app && (order < 0 || (order === 0 && current.includes("-"))) ? app : null;
  }

  get outOfDate(): boolean {
    return this.#list !== undefined && Date.parse(this.#list.until) < this.#now();
  }

  isWithdrawn(plugin: string, at: string): boolean {
    return this.#list?.withdrawn.some((each) => each.id === plugin && each.version === at) ?? false;
  }

  /** The newest version of each plugin that runs with this app on this computer. */
  offers(): Offer[] {
    if (this.outOfDate) return [];
    return (this.#list?.plugins ?? []).flatMap(({ releases, ...plugin }) => {
      const release = releases.filter((each) => PLUGIN_CONTRACTS.some((contract) => contract === each.contract) && (!each.platforms || each.platforms.includes(this.#platform)) && !this.isWithdrawn(plugin.id, each.version))
        .sort((a, b) => byVersion(a.version, b.version))[0];
      return release ? [{ ...plugin, version: release.version, size: release.size, release }] : [];
    });
  }

  /** A version's archive, only when it is the very file the list names. `onBytes` is told how much has come so far. */
  async archive({ id: plugin, release }: Pick<Offer, "id" | "release">, onBytes?: (bytes: number) => void): Promise<Buffer> {
    const { size, sha256 } = release;
    const bytes = await this.#download(archiveAt(plugin, release), size, ARCHIVE_TIME, "The plugin couldn't be downloaded. Check that this computer is online, and try again.", onBytes);
    if (bytes.length !== size || createHash("sha256").update(bytes).digest("hex") !== sha256) throw new CatalogueError("What was downloaded isn't the plugin that was published, so it wasn't added. Try again in a while.");
    return bytes;
  }

  /** A published file; given up as soon as it is larger than it should be. */
  async #download(at: string, most: number, time: number, failed: string, onBytes?: (bytes: number) => void): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    let length = 0;
    let isUnanswered = true;
    try {
      const response = await this.#fetch(RELEASES + at, { signal: AbortSignal.timeout(time), headers: { accept: "application/octet-stream" } });
      isUnanswered = false;
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > most) throw new Error("larger than it should be");
        chunks.push(chunk);
        onBytes?.(length);
      }
    } catch (error) {
      console.error(`[plugins] ${at}: ${(error as Error).message}`);
      throw new CatalogueError(failed, { isUnanswered });
    }
    return Buffer.concat(chunks);
  }
}

/** Kept whole or not at all: another is written beside it and takes its place. */
async function keep(folder: string, file: Buffer): Promise<void> {
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) return;
  const next = join(folder, `.${LIST_FILE}-new`);
  await writeFile(next, file);
  await rename(next, join(folder, LIST_FILE));
}
