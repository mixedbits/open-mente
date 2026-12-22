/**
 * For who publishes plugins: makes a key, and signs a plugin's folder.
 *
 *   node packages/plugin-sdk/scripts/sign.ts new-key <file>
 *       writes a new private key to <file>, which only you can read, and prints its public key for `official-keys.ts`
 *   node packages/plugin-sdk/scripts/sign.ts sign <folder> <key file> <key name>
 *       lists every file of <folder> in its `plugin.json` with its hash, and writes `plugin.sig`
 *
 * Keep the private key out of every repository, and a copy of it somewhere safe: whoever has it can publish plugins
 * that the app runs. `plugin.json` is written by hand but for `files`: `manifest`, `version`, `worker`, `frame`, `platforms`.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { MOST_FRAME } from "../../gateway/src/plugins/host.ts";
import { checkOfficial, NAME, SETTINGS } from "../../gateway/src/plugins/official.ts";

/** As `packages/gateway/src/plugins/official.ts` reads it. */
const SIGNED = "openmente-plugin-v1\n";
const OWN = ["plugin.json", "plugin.sig"];
const LEFT_BY_SYSTEMS = [".DS_Store", "Thumbs.db", "desktop.ini"];

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name)).filter((file) => {
    const found = lstatSync(file);
    if (!found.isFile() && !found.isDirectory()) throw new Error(`${relative(folder, file)} is a link: a plugin has only files`);
    return found.isFile();
  });
}

export function signFolder(folder: string, privateKey: string, keyName: string): void {
  if (!/^[a-z0-9-]{1,40}$/.test(keyName)) throw new Error("a key's name is lower-case letters, digits and -");
  writeFileSync(join(folder, SETTINGS.name), SETTINGS.text);
  const description = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as Record<string, unknown>;
  const names = filesUnder(folder).map((file) => relative(folder, file).split(sep).join("/")).filter((name) => !OWN.includes(name) && !LEFT_BY_SYSTEMS.includes(name.split("/").at(-1)!)).sort();
  description["files"] = Object.fromEntries(names.map((name) => {
    const bytes = readFileSync(join(folder, name));
    if (!NAME.safeParse(name).success) throw new Error(`"${name}" can't be a file's name in a plugin: letters, digits, ".", "_" and "-" only, not starting with "." or "-"`);
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(bytes.toString("latin1"))) throw new Error(`"${name}" holds a private key, which must never be published`);
    return [name, { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length }];
  }));
  const text = Buffer.from(`${JSON.stringify(description, null, 2)}\n`);
  writeFileSync(join(folder, "plugin.json"), text);
  const signature = sign(null, Buffer.concat([Buffer.from(SIGNED), text]), createPrivateKey(privateKey)).toString("base64");
  writeFileSync(join(folder, "plugin.sig"), `${keyName} ${signature}\n`);
}

/** Signs a folder and asks the app's own check about it: what the app would refuse is not left signed. */
export async function signAndCheck(folder: string, keyFile: string, keyName: string): Promise<void> {
  const signature = join(folder, "plugin.sig");
  rmSync(signature, { force: true });
  const privateKey = readFileSync(keyFile, "utf8");
  signFolder(folder, privateKey, keyName);
  const { version, worker, frame, platforms, files } = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as { version?: string; worker?: string; frame?: string; platforms?: string[]; files: Record<string, unknown> };
  const checked = await checkOfficial(folder, { keys: { [keyName]: publicKeyOf(privateKey) }, ...(platforms?.[0] ? { platform: platforms[0] } : {}) });
  if (checked.ok) return;
  rmSync(signature, { force: true });
  if (!worker || !Object.hasOwn(files, worker)) throw new Error(`plugin.json names ${worker ?? "no file"} as its worker, which isn't in the folder`);
  if (frame !== undefined && !Object.hasOwn(files, frame)) throw new Error(`plugin.json names ${frame} as its frame, which isn't in the folder`);
  if (frame !== undefined && (files[frame] as { size: number }).size > MOST_FRAME) throw new Error(`"${frame}" is over the ${MOST_FRAME / 1024 / 1024} MB a frame's program may be`);
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version ?? "")) throw new Error(`plugin.json gives the version as "${version}": write three numbers, as 1.2.0`);
  const nested = Object.keys(files).find((name) => /\/[jt]sconfig\.json$|^jsconfig\.json$/i.test(name));
  if (nested) throw new Error(`"${nested}" would change what the plugin's program imports: leave it out`);
  throw new Error("the app can't read this plugin.json: check its manifest against PluginManifest in packages/plugin-sdk");
}

function publicKeyOf(privateKey: string): string {
  return Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x!, "base64url").toString("base64");
}

export function newKey(): { privateKey: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { privateKey: pem, publicKey: publicKeyOf(pem) };
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "new-key" && args.length === 1) {
    const made = newKey();
    // Never over a key that is there: what it signed could not be signed again.
    writeFileSync(args[0]!, made.privateKey, { mode: 0o600, flag: "wx" });
    console.log(`public key: ${made.publicKey}`);
  } else if (command === "sign" && args.length === 3) {
    await signAndCheck(args[0]!, args[1]!, args[2]!);
    console.log("signed, and checked as the app checks it");
  } else {
    console.error("sign.ts new-key <file> | sign.ts sign <folder> <key file> <key name>");
    process.exitCode = 2;
  }
}
