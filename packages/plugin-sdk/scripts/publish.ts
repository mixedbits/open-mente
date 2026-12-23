/**
 * For who publishes plugins: signs each, packs it, and writes the signed list of what there is to add.
 *
 *   node packages/plugin-sdk/scripts/publish.ts <out folder> <key file> <key name> <plugin folder>... [--withdraw <id>@<version>]...
 *
 * <out folder> holds what is published, the list from last time among it: start from the files of the release, or from an
 * empty folder the first time. Everything in it is then put in the release (`PUBLISHED_AT` in
 * `packages/gateway/src/plugins/catalogue.ts`). A plugin folder is what its build makes. Nothing is sent anywhere from here.
 */
import { createHash, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_CONTRACT, type PluginManifest } from "../src/index.ts";
import { packFolder } from "../../gateway/src/plugins/archive.ts";
import { byVersion, type Catalogue, LIST_FILE, readCatalogue, signCatalogue } from "../../gateway/src/plugins/catalogue.ts";
import { signAndCheck } from "./sign.ts";

/** How long a list is gone by. Publish again before then, or nobody can add a plugin. */
const LASTS = 365 * 24 * 60 * 60_000;

export async function publish(out: string, keyFile: string, keyName: string, folders: readonly string[], withdraw: readonly string[] = [], now: number = Date.now()): Promise<Catalogue> {
  const privateKey = readFileSync(keyFile, "utf8");
  mkdirSync(out, { recursive: true });
  const at = join(out, LIST_FILE);
  const mine = Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x!, "base64url").toString("base64");
  const before = existsSync(at) ? readCatalogue(readFileSync(at), { [keyName]: mine }) : { number: 0, plugins: [], withdrawn: [] };
  const list: Catalogue = { ...before, number: before.number + 1, until: new Date(now + LASTS).toISOString() };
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
  const [out, keyFile, keyName, ...folders] = args;
  if (!out || !keyFile || !keyName || folders.length + withdraw.length === 0) {
    console.error("publish.ts <out folder> <key file> <key name> <plugin folder>... [--withdraw <id>@<version>]...");
    process.exitCode = 2;
  } else {
    const list = await publish(out, keyFile, keyName, folders, withdraw);
    console.log(`List ${list.number}, good until ${list.until.slice(0, 10)}: ${list.plugins.map(({ id, releases }) => `${id} ${releases.map(({ version }) => version).join(", ")}`).join("; ")}`);
  }
}
