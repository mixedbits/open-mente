import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { PLUGIN_CONTRACTS, type PluginManifest } from "@openmente/plugin-sdk";
import { manifestSchema, MOST_FRAME, type ReviewedPlugin } from "./host.ts";
import { OFFICIAL_KEYS } from "./official-keys.ts";

/**
 * Whether a plugin's folder is an official plugin, whole and unchanged. A plugin is code that runs on the learner's
 * computer, so the app runs only what its own publisher signed: a folder downloaded from the wrong place, changed on
 * the way, half unpacked or meant for another computer is refused, with a reason a person can act on.
 *
 * `plugin.json` lists every file with its hash and size, and `plugin.sig` signs `plugin.json`. The signature is checked
 * before anything in `plugin.json` is read. A folder with a file more, a file less or a link in it is refused.
 *
 * What this protects from is a wrong or changed download. It is no protection from another program already running as
 * the learner, which could change the app itself.
 */

/** What is signed starts with this, so a signature made for anything else is never one for a plugin. */
const SIGNED = "openmente-plugin-v1\n";
export const DESCRIPTION = "plugin.json";
export const SIGNATURE = "plugin.sig";

/** What a system leaves in a folder somebody has looked into. Nothing of a plugin reads them, so they change nothing. */
export const LEFT_BY_SYSTEMS = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/**
 * A file every plugin has, saying nothing. Bun reads the nearest `tsconfig.json` at or above a program to find what it
 * imports: without one of the plugin's own, one lying in a folder above it could have unsigned code run in its place.
 */
export const SETTINGS = { name: "tsconfig.json", text: "{}\n" };
const SETTINGS_HASH = createHash("sha256").update(SETTINGS.text).digest("hex");

const MOST_DESCRIPTION = 512 * 1024;
const MOST_FILES = 2000;
const MOST_BYTES = 400 * 1024 * 1024;

/** A file's place in the folder: plain names only, the same on every system, none that Windows keeps for itself. */
const PLAIN = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/i;
export const NAME = z.string().max(300).refine((name) => name.split("/").length <= 8 && name.split("/").every((part) => PLAIN.test(part) && !part.endsWith(".")));

const descriptionSchema = z.strictObject({
  manifest: z.unknown(),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  /** Systems it runs on, as `darwin-arm64`; none named: any. */
  platforms: z.array(z.string().regex(/^[a-z0-9]+-[a-z0-9]+$/)).min(1).max(12).optional(),
  worker: NAME,
  /** The program its figures run on the page. */
  frame: NAME.optional(),
  files: z.record(NAME, z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.int().min(0).max(MOST_BYTES) })),
});

export type Refusal = "unofficial" | "changed" | "newer_app" | "other_computer" | "withdrawn";

export const REFUSED: Readonly<Record<Refusal, string>> = {
  unofficial: "This isn't an official OpenMente plugin, so it wasn't turned on. Remove it, and add plugins from Settings.",
  changed: "This plugin's files aren't the ones that were published, so it wasn't turned on. Remove it and add it again.",
  newer_app: "This plugin was made for another version of OpenMente. Update the app, or the plugin.",
  other_computer: "This plugin was made for another kind of computer. Remove it and add it again.",
  withdrawn: "The version of this plugin that was here was withdrawn by its publisher, so it was turned off. If there is another version, you can add it below.",
};

export type Checked =
  | { ok: true; manifest: PluginManifest; version: string; worker: string; frame?: { file: string; sha256: string } }
  | { ok: false; reason: Refusal; message: string };

function refuse(reason: Refusal): Checked {
  return { ok: false, reason, message: REFUSED[reason] };
}

export interface CheckOptions {
  /** Public keys by their name, as base64 of the 32 bytes of an Ed25519 key. The app's own by default. */
  keys?: Readonly<Record<string, string>>;
  platform?: string;
}

export function publicKey(raw: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(raw, "base64").toString("base64url") }, format: "jwk" });
}

/** The bytes a signature is over. */
export function signedBytes(description: Buffer): Buffer {
  return Buffer.concat([Buffer.from(SIGNED), description]);
}

async function smallFile(file: string, most: number): Promise<Buffer | undefined> {
  const found = await lstat(file).catch(() => undefined);
  return found?.isFile() && found.size <= most ? readFile(file) : undefined;
}

/** Every file under `folder`, by its place in it; nothing when there is a link, a device, or too many. */
async function filesIn(folder: string): Promise<Map<string, number> | undefined> {
  const files = new Map<string, number>();
  const waiting = [""];
  while (waiting.length > 0) {
    const at = waiting.pop()!;
    for (const entry of await readdir(join(folder, at), { withFileTypes: true })) {
      const name = at === "" ? entry.name : `${at}/${entry.name}`;
      if (files.size + waiting.length > MOST_FILES) return undefined;
      if (entry.isDirectory()) waiting.push(name);
      else if (entry.isFile() && LEFT_BY_SYSTEMS.has(entry.name)) continue;
      else if (entry.isFile()) files.set(name, (await lstat(join(folder, name))).size);
      else return undefined;
    }
  }
  return files;
}

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export async function checkOfficial(given: string, options: CheckOptions = {}): Promise<Checked> {
  // Without a slash at its end, which would have a link to a folder taken for the folder.
  const folder = resolve(given);
  const { keys = OFFICIAL_KEYS, platform = `${process.platform}-${process.arch}` } = options;
  try {
    // A link to a folder could be pointed elsewhere after it was checked.
    if (!(await lstat(folder).catch(() => undefined))?.isDirectory()) return refuse("unofficial");
    const description = await smallFile(join(folder, DESCRIPTION), MOST_DESCRIPTION);
    const signature = await smallFile(join(folder, SIGNATURE), 400);
    const signed = /^([a-z0-9-]{1,40}) ([A-Za-z0-9+/]{86}==)\s*$/.exec(signature?.toString("latin1") ?? "");
    if (description === undefined || signed === null) return refuse("unofficial");
    const [, name, value] = signed as unknown as [string, string, string];
    if (!Object.hasOwn(keys, name)) return refuse("unofficial");
    if (!verify(null, signedBytes(description), publicKey(keys[name]!), Buffer.from(value, "base64"))) return refuse("changed");

    // From here on the text is the publisher's. One it can't read was made for another version of the app.
    const written = descriptionSchema.safeParse(JSON.parse(description.toString("utf8")));
    if (!written.success) return refuse("newer_app");
    const { version, platforms, worker, frame, files } = written.data;
    if (!PLUGIN_CONTRACTS.some((contract) => contract === (written.data.manifest as { contract?: unknown } | null)?.contract)) return refuse("newer_app");
    const manifest = manifestSchema.safeParse(written.data.manifest);
    if (!manifest.success) return refuse("newer_app");
    if (platforms !== undefined && !platforms.includes(platform)) return refuse("other_computer");

    const there = await filesIn(folder);
    const listed = Object.entries(files);
    if (there === undefined || there.size !== listed.length + 2 || !Object.hasOwn(files, worker) || (frame !== undefined && !Object.hasOwn(files, frame))) return refuse("changed");
    if (files[SETTINGS.name]?.sha256 !== SETTINGS_HASH || listed.some(([file]) => /(?:^|\/)[jt]sconfig\.json$/i.test(file) && file !== SETTINGS.name)) return refuse("changed");
    if (frame !== undefined && files[frame]!.size > MOST_FRAME) return refuse("changed");
    if (listed.reduce((sum, [, { size }]) => sum + size, 0) > MOST_BYTES) return refuse("changed");
    if (listed.some(([file, { size }]) => file === DESCRIPTION || file === SIGNATURE || there.get(file) !== size)) return refuse("changed");
    for (const [file, { sha256: expected }] of listed) if ((await sha256(join(folder, file))) !== expected) return refuse("changed");
    return { ok: true, manifest: manifest.data as PluginManifest, version, worker: join(folder, worker), ...(frame === undefined ? {} : { frame: { file: join(folder, frame), sha256: files[frame]!.sha256 } }) };
  } catch {
    // Gone or unreadable half way: whatever it is, it is not a plugin that can be vouched for.
    return refuse("changed");
  }
}

/** An official plugin as the host takes it: its files are checked again each time it is about to run. */
export async function officialPlugin(folder: string, options: CheckOptions = {}): Promise<{ ok: true; plugin: ReviewedPlugin; version: string } | Extract<Checked, { ok: false }>> {
  const checked = await checkOfficial(folder, options);
  if (!checked.ok) return checked;
  const verifyAgain = async (): Promise<void> => {
    const again = await checkOfficial(folder, options);
    if (!again.ok) throw new Error(again.message);
    if (again.version !== checked.version || again.manifest.id !== checked.manifest.id) throw new Error(REFUSED.changed);
  };
  return { ok: true, plugin: { manifest: checked.manifest, worker: checked.worker, ...(checked.frame ? { frame: checked.frame } : {}), verify: verifyAgain, version: checked.version }, version: checked.version };
}
