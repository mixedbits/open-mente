import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pluginName, type PluginManifest } from "@openmente/plugin-sdk";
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
}

/** Newest first, number by number. */
function byVersion(a: string, b: string): number {
  const [x, y] = [a, b].map((version) => version.split(".").map((part) => Number.parseInt(part, 10) || 0));
  for (let k = 0; k < 3; k++) if ((x![k] ?? 0) !== (y![k] ?? 0)) return (y![k] ?? 0) - (x![k] ?? 0);
  return 0;
}

export class PluginShelf {
  readonly #folder: string;
  readonly #host: PluginHost;
  readonly #options: ShelfOptions;
  #refused: RefusedPlugin[] = [];
  readonly #writing = new Set<string>();
  #loading: Promise<void> = Promise.resolve();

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

  /** Until what is on the shelf is known: before that, "no plugins" would be a wrong answer. */
  get ready(): Promise<void> {
    return this.#loading;
  }

  /** Puts what is on the shelf into the host. It never throws: a plugin that can't be read is refused, and the app starts. */
  load(): Promise<void> {
    this.#loading = this.#load().catch((error: unknown) => console.error(`[plugins] they couldn't be read: ${(error as Error).message}`));
    return this.#loading;
  }

  /** The plugins' folder, if it is one: a link to another place is nothing of the app's, to run from or to delete in. */
  async #here(): Promise<boolean> {
    return (await lstat(this.#folder).catch(() => undefined))?.isDirectory() === true;
  }

  async #load(): Promise<void> {
    this.#refused = [];
    for (const id of (await this.#here()) ? await foldersIn(this.#folder) : []) {
      const refusal = await this.#take(id);
      if (refusal) this.#refused.push({ id, name: pluginName(id), ...refusal });
    }
    for (const folder of this.#options.writing ?? []) await this.#takeWritten(folder);
  }

  async #take(id: string): Promise<{ reason: Refusal; message: string } | null> {
    const versions = (await foldersIn(join(this.#folder, id))).sort(byVersion);
    let first: Refusal | null = null;
    for (const version of versions) {
      const checked = await officialPlugin(join(this.#folder, id, version), this.#options);
      if (checked.ok && checked.plugin.manifest.id === id && checked.version === version) {
        this.#host.install(checked.plugin);
        return null;
      }
      // Whole, but put where another belongs: as good as changed.
      first ??= checked.ok ? "changed" : checked.reason;
    }
    const reason = first ?? "unofficial";
    return { reason, message: REFUSED[reason] };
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
  async remove(id: string): Promise<boolean> {
    await this.ready;
    // Only what was found here by this name: a name is never made into a path otherwise.
    const was = this.#host.list().find((plugin) => plugin.id === id)?.title ?? this.#refused.find((plugin) => plugin.id === id)?.name;
    if (was === undefined) return false;
    this.#host.remove(id);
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
