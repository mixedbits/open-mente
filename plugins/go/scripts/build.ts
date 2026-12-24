/** Builds the plugin's folder, `dist`: what OpenMente runs, and what is signed to publish it. */
import { cpSync, existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";
import { fetchHuman, HUMAN } from "./fetch.ts";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
const shared = { bundle: true, minify: true, legalComments: "none", target: "es2023", logLevel: "warning" } as const;
await build({ ...shared, entryPoints: ["src/worker.ts"], outfile: "dist/worker.mjs", platform: "node", format: "esm" });
await build({ ...shared, entryPoints: ["src/frame.ts"], outfile: "dist/frame.js", platform: "browser", format: "iife" });
for (const file of ["plugin.json", "problems.txt", "NOTICE", "../../LICENSE"]) cpSync(file, `dist/${basename(file)}`);
writeFileSync("dist/tsconfig.json", "{}\n");
const platform = process.platform + "-" + process.arch;
if (existsSync("engine/" + platform + "/katago")) {
  mkdirSync("dist/engine");
  await fetchHuman();
  cpSync(HUMAN, "dist/engine/human.bin");
  for (const name of [platform, "analysis.cfg", "play.cfg", "count.cfg", "network.bin.gz", "LICENSE", "SHA256SUMS"])
    cpSync("engine/" + name, "dist/engine/" + name, { recursive: true });
  const descriptor = JSON.parse(readFileSync("plugin.json", "utf8"));
  writeFileSync("dist/plugin.json", JSON.stringify({ ...descriptor, platforms: [platform] }, null, 2) + "\n");
}
