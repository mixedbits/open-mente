/** Builds the plugin's folder, `dist`: what OpenMente runs, and what is signed to publish it. */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
const shared = { bundle: true, minify: true, legalComments: "none", target: "es2023", logLevel: "warning" } as const;
await build({ ...shared, entryPoints: ["src/worker.ts"], outfile: "dist/worker.mjs", platform: "node", format: "esm" });
await build({ ...shared, entryPoints: ["src/frame.ts"], outfile: "dist/frame.js", platform: "browser", format: "iife" });
for (const file of ["plugin.json", "NOTICE", "../../LICENSE"]) cpSync(file, `dist/${basename(file)}`);
// The solver, for every system there is one for. On any other the plugin goes on without it.
for (const file of ["darwin-arm64", "linux-arm64", "linux-x64", "win32-x64", "cache", "LICENSE", "NOTICE"]) cpSync(`engine/${file}`, `dist/engine/${file}`, { recursive: true });
writeFileSync("dist/tsconfig.json", "{}\n");
