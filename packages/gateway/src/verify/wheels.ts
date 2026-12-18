/**
 * SymPy's wheels, in the cache the Python runner reads them from. The runner has no network, so they are
 * fetched here, by the gateway, before it starts: the desktop app ships them (stage-pyodide.mjs); in development
 * they are downloaded once and checked against Pyodide's lock file.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WHEELS = ["sympy", "mpmath"];

interface LockedPackage {
  file_name: string;
  sha256: string;
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function isCached(path: string, pkg: LockedPackage): boolean {
  return existsSync(path) && sha256(readFileSync(path)) === pkg.sha256;
}

/** The Pyodide version the wheels are downloaded for: the npm package's (the app's copy has no package.json). */
function pyodideVersion(pyodideDir: string): string {
  const manifest = join(pyodideDir, "package.json");
  if (!existsSync(manifest)) throw new Error("SymPy isn't in the app's Pyodide folder");
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}

async function download(pyodideDir: string, pkg: LockedPackage, dest: string): Promise<void> {
  const url = `https://cdn.jsdelivr.net/pyodide/v${pyodideVersion(pyodideDir)}/full/${pkg.file_name}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha256(data) !== pkg.sha256) throw new Error(`Checksum mismatch for ${pkg.file_name}`);
  const partial = `${dest}.partial`;
  writeFileSync(partial, data);
  renameSync(partial, dest);
}

/** Make sure SymPy and mpmath are in packageCacheDir, downloading what's missing. */
export async function ensureWheels(pyodideDir: string, packageCacheDir: string): Promise<void> {
  const lock = JSON.parse(readFileSync(join(pyodideDir, "pyodide-lock.json"), "utf8")) as { packages: Record<string, LockedPackage> };
  for (const name of WHEELS) {
    const pkg = lock.packages[name]!;
    const dest = join(packageCacheDir, pkg.file_name);
    if (isCached(dest, pkg)) continue;
    mkdirSync(packageCacheDir, { recursive: true });
    await download(pyodideDir, pkg, dest);
  }
}
