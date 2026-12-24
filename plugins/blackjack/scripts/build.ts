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
writeFileSync("dist/tsconfig.json", "{}\n");
cpSync("licenses", "dist/licenses", { recursive: true });
