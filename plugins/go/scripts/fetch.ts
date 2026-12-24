/**
 * Gets the network the opponent plays with, once: it is 94 MB, so it isn't kept in this repository. From KataGo's own release,
 * and only that very file. `scripts/build.ts` runs this.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const FROM = "https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz";
const SHA256 = "637746e44f0efe00ad1245a50aa9bbf0716efe364c43965ead97bd6835d84ab5";
const UNPACKED = "c0b100bab7afd20afdf6d73f483464e0e9188be5479ee1c2ffc6b1c0a528509c";
const hashOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
/** Unpacked, as it is shipped: the opponent is a quarter of a second sooner. */
export const HUMAN = "engine/fetched/human.bin";

export async function fetchHuman(): Promise<void> {
  if (existsSync(HUMAN) && hashOf(readFileSync(HUMAN)) === UNPACKED) return;
  console.log(`Getting ${FROM}`);
  const response = await fetch(FROM);
  if (!response.ok) throw new Error(`The opponent's network couldn't be had (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hashOf(bytes) !== SHA256) throw new Error("What was downloaded isn't the opponent's network.");
  mkdirSync("engine/fetched", { recursive: true });
  // Whole or not at all.
  writeFileSync(`${HUMAN}.part`, gunzipSync(bytes));
  renameSync(`${HUMAN}.part`, HUMAN);
}

if (import.meta.main) await fetchHuman();
