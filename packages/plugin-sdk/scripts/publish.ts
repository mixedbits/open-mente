/**
 * For who publishes plugins: signs each, packs it, and writes the signed list of what there is to add.
 *
 *   node packages/plugin-sdk/scripts/publish.ts <out folder> <key file> <key name> <plugin folder>... [--withdraw <id>@<version>]... [--first]
 *     [--app <version> "<what it brings, in a sentence>"]
 *
 * <out folder> has the `catalogue` that is published now, taken from the release
 * `plugins`; with none, `--first` says that there never was one. A plugin folder is what
 * its build makes. Each archive written there then goes in a release of its own (`chess-v0.1.0`), and `catalogue` last, in
 * `plugins`, since it names them (`docs/RELEASING.md`). Nothing is sent anywhere from here.
 */
import { createHash, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_CONTRACT, type PluginManifest } from "../src/index.ts";
import { packFolder } from "../../gateway/src/plugins/archive.ts";
import { byVersion, type Catalogue, LIST_FILE, readCatalogue, signCatalogue } from "../../gateway/src/plugins/catalogue.ts";
import { OFFICIAL_KEYS } from "../../gateway/src/plugins/official-keys.ts";
import { signAndCheck } from "./sign.ts";

/** How long a list is gone by. Publish again before then, or nobody can add a plugin. */
const LASTS = 365 * 24 * 60 * 60_000;

export interface PublishOptions {
  /** Versions to withdraw, as `chess@1.0.0`. */
  withdraw?: readonly string[];
  /** The newest OpenMente, which apps older than it are told of: only once its release is out. */
  app?: { version: string; about: string };
  /** There never was a list. Without one and unsaid, it is most likely forgotten: a list numbered from 1 again is refused by every app that has seen another. */
  isFirst?: boolean;
  now?: number;
  /** The build's keys: the list there is may be signed with the other one. */
  keys?: Readonly<Record<string, string>>;
}

const overlap = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => !a || !b || a.some((each) => b.includes(each));

export function publicKeyOf(privateKey: string): string {
  return Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x!, "base64url").toString("base64");
}

export async function publish(out: string, keyFile: string, keyName: string, folders: readonly string[], { withdraw = [], app, isFirst = false, now = Date.now(), keys = OFFICIAL_KEYS }: PublishOptions = {}): Promise<Catalogue> {
  const privateKey = readFileSync(keyFile, "utf8");
  mkdirSync(out, { recursive: true });
  const at = join(out, LIST_FILE);
  if (!existsSync(at) && !isFirst) throw new Error(`${out} has no ${LIST_FILE}: put the published one there, or say --first if there never was one`);
  const before: Omit<Catalogue, "until"> = existsSync(at) ? readCatalogue(readFileSync(at), { ...keys, [keyName]: publicKeyOf(privateKey) }) : { number: 0, plugins: [], withdrawn: [] };
  const list: Catalogue = { ...before, number: before.number + 1, until: new Date(now + LASTS).toISOString(), ...(app ? { app } : {}) };
  for (const folder of folders) {
    await signAndCheck(folder, keyFile, keyName);
    const { manifest, version, platforms } = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as { manifest: PluginManifest; version: string; platforms?: string[] };
    const { id, title, about = "", subjects } = manifest;
    const file = `${[id, version, ...(platforms ?? [])].join("-")}.tar.gz`;
    const archive = await packFolder(folder);
    const plugin = list.plugins.find((each) => each.id === id) ?? { id, title, about, subjects, releases: [] };
    const same = plugin.releases.find((each) => each.file === file);
    const sha256 = createHash("sha256").update(archive).digest("hex");
    // Who has that version has other files than these: it needs a number of its own.
    if (same && same.sha256 !== sha256) throw new Error(`${id} ${version} is published already, with other files: give this one a new version`);
    if (plugin.releases.some((each) => each !== same && each.version === version && overlap(each.platforms, platforms))) throw new Error(`${id} ${version} is published already for a system this one is for too`);
    if (list.withdrawn.some((each) => each.id === id && each.version === version)) throw new Error(`${id} ${version} was withdrawn, and is never offered again: give this one a new version`);
    const newest = plugin.releases.every((each) => byVersion(version, each.version) <= 0);
    writeFileSync(join(out, file), archive);
    list.plugins = [...list.plugins.filter((each) => each.id !== id), {
      ...plugin, ...(newest ? { title, about, subjects } : {}),
      releases: [...plugin.releases.filter((each) => each.file !== file), { version, contract: PLUGIN_CONTRACT, ...(platforms ? { platforms } : {}), file, size: archive.length, sha256 }],
    }];
  }
  for (const each of withdraw) {
    const [, id, version] = /^([a-z][a-z0-9-]*)@(\d+\.\d+\.\d+)$/.exec(each) ?? [];
    if (!list.plugins.some((plugin) => plugin.id === id && plugin.releases.some((release) => release.version === version))) throw new Error(`${each} isn't published: write it as chess@1.0.0`);
    list.withdrawn = [...list.withdrawn, { id: id!, version: version! }];
  }
  writeFileSync(at, signCatalogue(list, privateKey, keyName));
  return list;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const withdraw: string[] = [];
  for (let at = args.indexOf("--withdraw"); at >= 0; at = args.indexOf("--withdraw")) withdraw.push(args.splice(at, 2)[1] ?? "");
  const appAt = args.indexOf("--app");
  const [, version, about] = appAt < 0 ? [] : args.splice(appAt, 3);
  const isFirst = args.includes("--first");
  if (isFirst) args.splice(args.indexOf("--first"), 1);
  const [out, keyFile, keyName, ...folders] = args;
  if (!out || !keyFile || !keyName || (folders.length + withdraw.length === 0 && !version) || (appAt >= 0 && !about)) {
    console.error("publish.ts <out folder> <key file> <key name> <plugin folder>... [--withdraw <id>@<version>]... [--first] [--app <version> <what it brings>]");
    process.exitCode = 2;
  } else if (version && version !== (JSON.parse(readFileSync(new URL("../../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { version: string }).version) {
    console.error(`--app ${version} isn't the version of this checkout: publish from the commit that was released`);
    process.exitCode = 1;
  } else if (about !== undefined && (!/[a-z]{2}.* /i.test(about) || about.startsWith("--") || existsSync(about))) {
    console.error(`--app needs a sentence for the learner after the version, and "${about}" doesn't look like one`);
    process.exitCode = 1;
  } else if (!Object.hasOwn(OFFICIAL_KEYS, keyName) || OFFICIAL_KEYS[keyName] !== publicKeyOf(readFileSync(keyFile, "utf8"))) {
    console.error(`official-keys.ts doesn't have this key as "${keyName}": the app would refuse what it signs`);
    process.exitCode = 1;
  } else {
    const list = await publish(out, keyFile, keyName, folders, { withdraw, isFirst, ...(version && about ? { app: { version, about } } : {}) });
    console.log(`List ${list.number}, good until ${list.until.slice(0, 10)}: ${list.plugins.map(({ id, releases }) => `${id} ${releases.map(({ version }) => version).join(", ")}`).join("; ")}${list.app ? `. Tells of OpenMente ${list.app.version}: "${list.app.about}"` : ""}`);
  }
}
