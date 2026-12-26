import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pluginName, type PluginManifest } from "@openmente/plugin-sdk";
import { unpackInto } from "./archive.ts";
import { byVersion, CatalogueError, type Offer, type PluginCatalogue } from "./catalogue.ts";
import { manifestSchema, type PluginHost } from "./host.ts";
import { DESCRIPTION, officialPlugin, REFUSED, type CheckOptions, type Refusal } from "./official.ts";

/**
 * The plugins on this computer: a folder for each, by its id, and in it one for each version. What is there when the app
 * starts is checked, and only an official plugin goes to the host, in its newest version that is whole. One that isn't is
 * named, with why, for the learner to remove.
 */

export interface RefusedPlugin {
  /** Its folder's name, which is what is known of it. */
  id: string;
  name: string;
  reason: Refusal;
  message: string;
}

export interface ShelfOptions extends CheckOptions {
  /** Folders of plugins being written, run without a signature: only when the app is run from its source. */
  writing?: readonly string[];
  /** The published list: a version it withdraws isn't run. */
  catalogue?: PluginCatalogue;
}

/** How the folder of one being added is called, which is never looked in. */
const ADDING = ".adding-";

export class PluginShelf {
  readonly #folder: string;
  readonly #host: PluginHost;
  readonly #options: ShelfOptions;
  #refused: RefusedPlugin[] = [];
  readonly #writing = new Set<string>();
  #loading: Promise<void> = Promise.resolve();
  /** What is done with the plugins' files, one thing after another: each finds them as the last one left them. */
  #turn: Promise<unknown> = Promise.resolve();
  /** The plugins being added, so that one asked for twice is added once; how much of each has come, and whether it was removed meanwhile. */
  readonly #adding = new Map<string, { done: Promise<void>; removed: boolean; bytes: number }>();
  /** Where each plugin that runs is, so that one that hasn't changed is left running. */
  readonly #at = new Map<string, string>();
  #refreshing: Promise<void> | undefined;

  constructor(folder: string, host: PluginHost, options: ShelfOptions = {}) {
    this.#folder = resolve(folder);
    this.#host = host;
    this.#options = options;
  }

  refused(): readonly RefusedPlugin[] {
    return this.#refused;
  }

  /** Whether a plugin is one being written, from a folder of its writer's. */
  isBeingWritten(id: string): boolean {
    return this.#writing.has(id);
  }

  isAdding(id: string): boolean {
    return this.#adding.has(id);
  }

  /** The plugins being added, each with how many bytes of it have come. */
  adding(): Record<string, number> {
    return Object.fromEntries([...this.#adding].map(([id, { bytes }]) => [id, bytes]));
  }

  /** Until what is on the shelf is known: before that, "no plugins" would be a wrong answer. */
  get ready(): Promise<void> {
    return this.#loading;
  }

  /** Puts what is on the shelf into the host. It never throws: a plugin that can't be read is refused, and the app starts. */
  load(): Promise<void> {
    this.#loading = this.#inTurn(() => this.#load()).catch((error: unknown) => console.error(`[plugins] they couldn't be read: ${(error as Error).message}`));
    return this.#loading;
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#turn.then(work);
    this.#turn = done.catch(() => undefined);
    return done;
  }

  /** Fetches the published list, and goes by it: a version it withdraws stops. Throws, in words for the learner, when it can't be had. */
  refresh(): Promise<void> {
    return (this.#refreshing ??= (async () => {
      if (await this.#options.catalogue?.refresh()) await this.load();
    })().finally(() => (this.#refreshing = undefined)));
  }

  /** The plugins' folder, if it is one: a link to another place is nothing of the app's, to run from or to delete in. */
  async #here(): Promise<boolean> {
    return (await lstat(this.#folder).catch(() => undefined))?.isDirectory() === true;
  }

  async #load(): Promise<void> {
    await this.#options.catalogue?.read();
    const isHere = await this.#here();
    // Left by an app that was closed while it added one.
    for (const name of isHere ? await readdir(this.#folder) : []) if (name.startsWith(ADDING)) await rm(join(this.#folder, name), { recursive: true, force: true }).catch(() => undefined);
    const refused: RefusedPlugin[] = [];
    for (const id of isHere ? await foldersIn(this.#folder) : []) {
      const refusal = await this.#take(id);
      if (!refusal) continue;
      refused.push({ id, name: pluginName(id), ...refusal });
      // It ran until now, when its version was withdrawn meanwhile.
      if (this.#at.delete(id)) this.#host.remove(id);
    }
    this.#refused = refused;
    for (const folder of this.#options.writing ?? []) await this.#takeWritten(folder);
  }

  async #take(id: string): Promise<{ reason: Refusal; message: string } | null> {
    const versions = (await foldersIn(join(this.#folder, id))).sort(byVersion);
    let first: Refusal | null = null;
    for (const version of versions) {
      if (this.#options.catalogue?.isWithdrawn(id, version)) {
        first ??= "withdrawn";
        continue;
      }
      const checked = await officialPlugin(join(this.#folder, id, version), this.#options);
      if (checked.ok && checked.plugin.manifest.id === id && checked.version === version) {
        // Put in again, one that hasn't changed would break off what it is being asked.
        if (this.#at.get(id) !== checked.plugin.worker || this.#host.versionOf(id) !== version) this.#host.install(checked.plugin);
        this.#at.set(id, checked.plugin.worker);
        return null;
      }
      // Whole, but put where another belongs: as good as changed.
      first ??= checked.ok ? "changed" : checked.reason;
    }
    const reason = first ?? "unofficial";
    return { reason, message: REFUSED[reason] };
  }

  /** Downloads a plugin, or a newer version of one, and runs it from then on. Throws, in words for the learner, when it can't. */
  add(offer: Offer): Promise<void> {
    const under = this.#adding.get(offer.id);
    if (under) return under.done;
    const adding = { done: Promise.resolve(), removed: false, bytes: 0 };
    adding.done = this.#add(offer, () => adding.removed, (bytes) => (adding.bytes = bytes)).finally(() => this.#adding.delete(offer.id));
    this.#adding.set(offer.id, adding);
    return adding.done;
  }

  async #add(offer: Offer, isRemoved: () => boolean, onBytes: (bytes: number) => void): Promise<void> {
    const { catalogue } = this.#options;
    if (!catalogue) throw new CatalogueError("Plugins can't be added here.");
    const archive = await catalogue.archive(offer, onBytes);
    await this.#inTurn(async () => {
      if (isRemoved()) throw new CatalogueError("The plugin was removed while it was being added, so it wasn't.");
      const before = this.#host.versionOf(offer.id);
      await this.#put(offer, archive);
      await this.#load();
      if (this.#host.versionOf(offer.id) !== offer.version && !this.#writing.has(offer.id)) throw new CatalogueError("The plugin was added, but can't be used.");
      await this.#forgetOld(offer, before);
    });
  }

  async #put({ id, version }: Offer, archive: Buffer): Promise<void> {
    const isLinked = (): CatalogueError => new CatalogueError("The folder plugins are kept in is a link to another place, so nothing was added to it.");
    // Made whole and checked under a name that is never looked at, and only then put in its place.
    const made = join(this.#folder, ADDING + randomUUID());
    const versions = join(this.#folder, id);
    try {
      await mkdir(this.#folder, { recursive: true });
      if (!(await this.#here())) throw isLinked();
      await unpackInto(archive, made);
      const checked = await officialPlugin(made, this.#options);
      if (!checked.ok) throw new CatalogueError(checked.message);
      if (checked.plugin.manifest.id !== id || checked.version !== version) throw new CatalogueError(REFUSED.changed);
      await mkdir(versions, { recursive: true });
      if (!(await lstat(versions)).isDirectory()) throw isLinked();
      await rm(join(versions, version), { recursive: true, force: true });
      await rename(made, join(versions, version));
    } catch (error) {
      if (error instanceof CatalogueError) throw error;
      console.error(`[plugins] ${id} ${version} couldn't be added: ${(error as Error).message}`);
      throw new CatalogueError("The plugin couldn't be put on this computer, so nothing was changed. Check that there is room on its disk.");
    } finally {
      await rm(made, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Deletes the versions there is no going back to: all but the new one, and the one that ran before it or else the newest that may run. */
  async #forgetOld({ id, version }: Offer, before: string): Promise<void> {
    const others = (await foldersIn(join(this.#folder, id))).filter((each) => each !== version).sort(byVersion);
    const back = others.includes(before) ? before : others.find((each) => !this.#options.catalogue?.isWithdrawn(id, each));
    for (const old of others) {
      if (old === back) continue;
      await rm(join(this.#folder, id, old), { recursive: true, force: true }).catch((error: unknown) => console.error(`[plugins] ${id} ${old} couldn't be deleted: ${(error as Error).message}`));
    }
  }

  async #takeWritten(folder: string): Promise<void> {
    try {
      const { manifest, worker, frame } = JSON.parse(await readFile(join(folder, DESCRIPTION), "utf8")) as { manifest: unknown; worker: string; frame?: string };
      const read = manifestSchema.parse(manifest) as PluginManifest;
      // Its version is new each time the app starts, so that what it drew before is drawn again.
      this.#host.install({ manifest: read, worker: resolve(folder, worker), ...(frame ? { frame: { file: resolve(folder, frame) } } : {}), version: `writing-${Date.now()}` });
      this.#writing.add(read.id);
    } catch (error) {
      console.error(`[plugins] ${basename(folder)} couldn't be read: ${(error as Error).message}`);
    }
  }

  /** Takes a plugin, or what was refused, off this computer. What it drew stays; a folder of its writer's is only let go of. */
  remove(id: string): Promise<boolean> {
    const adding = this.#adding.get(id);
    if (adding) adding.removed = true;
    return this.#inTurn(async () => (await this.#remove(id)) || adding !== undefined);
  }

  async #remove(id: string): Promise<boolean> {
    // Only what was found here by this name: a name is never made into a path otherwise.
    const was = this.#host.list().find((plugin) => plugin.id === id)?.title ?? this.#refused.find((plugin) => plugin.id === id)?.name;
    if (was === undefined) return false;
    this.#host.remove(id);
    this.#at.delete(id);
    this.#refused = this.#refused.filter((plugin) => plugin.id !== id);
    if (this.#writing.delete(id)) return true;
    try {
      if ((await this.#here()) && (await foldersIn(this.#folder)).includes(id)) await rm(join(this.#folder, id), { recursive: true, force: true });
    } catch (error) {
      console.error(`[plugins] ${id} couldn't be deleted: ${(error as Error).message}`);
      this.#refused = [...this.#refused, { id, name: was, reason: "changed", message: `It is turned off, but its files couldn't be deleted. Delete the folder "${id}" in ${this.#folder} yourself.` }];
    }
    return true;
  }
}

/** The names of the folders in one, but the hidden; links and files are nobody's. */
async function foldersIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort();
}
