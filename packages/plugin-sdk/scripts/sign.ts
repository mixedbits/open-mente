/**
 * For who publishes plugins: makes a key, and signs a plugin's folder.
 *
 *   node packages/plugin-sdk/scripts/sign.ts new-key <file>
 *       writes a new private key to <file>, which only you can read, and prints its public key for `official-keys.ts`
 *   node packages/plugin-sdk/scripts/sign.ts sign <folder> <key file> <key name>
 *       lists every file of <folder> in its `plugin.json` with its hash, and writes `plugin.sig`
 *
 * Keep the private key out of every repository, and a copy of it somewhere safe: whoever has it can publish plugins
 * that the app runs. `plugin.json` is written by hand but for `files`: `manifest`, `version`, `worker`, `platforms`.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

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
  const description = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as Record<string, unknown>;
  const names = filesUnder(folder).map((file) => relative(folder, file).split(sep).join("/")).filter((name) => !OWN.includes(name) && !LEFT_BY_SYSTEMS.includes(name.split("/").at(-1)!)).sort();
  description["files"] = Object.fromEntries(names.map((name) => {
    const bytes = readFileSync(join(folder, name));
    return [name, { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length }];
  }));
  const text = Buffer.from(`${JSON.stringify(description, null, 2)}\n`);
  writeFileSync(join(folder, "plugin.json"), text);
  const signature = sign(null, Buffer.concat([Buffer.from(SIGNED), text]), createPrivateKey(privateKey)).toString("base64");
  writeFileSync(join(folder, "plugin.sig"), `${keyName} ${signature}\n`);
}

export function newKey(): { privateKey: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const { x } = createPublicKey(pem).export({ format: "jwk" });
  return { privateKey: pem, publicKey: Buffer.from(x!, "base64url").toString("base64") };
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "new-key" && args.length === 1) {
    const made = newKey();
    // Never over a key that is there: what it signed could not be signed again.
    writeFileSync(args[0]!, made.privateKey, { mode: 0o600, flag: "wx" });
    console.log(`public key: ${made.publicKey}`);
  } else if (command === "sign" && args.length === 3) {
    signFolder(args[0]!, readFileSync(args[1]!, "utf8"), args[2]!);
    console.log("signed");
  } else {
    console.error("sign.ts new-key <file> | sign.ts sign <folder> <key file> <key name>");
    process.exitCode = 2;
  }
}
