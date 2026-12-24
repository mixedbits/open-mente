/** Builds the plugin's folder, `dist`: what OpenMente runs, and what is signed to publish it. */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
const shared = { bundle: true, minify: true, legalComments: "none", target: "es2023", logLevel: "warning" } as const;
await build({ ...shared, entryPoints: ["src/worker.ts"], outfile: "dist/worker.mjs", platform: "node", format: "esm" });
await build({ ...shared, entryPoints: ["src/frame.ts"], outfile: "dist/frame.js", platform: "browser", format: "iife" });
for (const file of ["plugin.json", "puzzles.csv", "NOTICE", "../../LICENSE"]) cpSync(file, `dist/${basename(file)}`);
// The engine is for one kind of computer, so a build is too; with none for this one, the plugin goes by the rules alone.
const platform = `${process.platform}-${process.arch}`;
if (existsSync(`engine/${platform}`)) {
  mkdirSync("dist/engine");
  for (const file of [platform, "arasan.nnue", "book.bin", "LICENSE"]) cpSync(`engine/${file}`, `dist/engine/${file}`, { recursive: true });
  const description = JSON.parse(readFileSync("dist/plugin.json", "utf8")) as object;
  writeFileSync("dist/plugin.json", `${JSON.stringify({ ...description, platforms: [platform] }, null, 2)}\n`);
}
writeFileSync("dist/tsconfig.json", "{}\n");
