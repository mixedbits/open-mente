/**
 * The runtime (`runtime/player.ts`, and `runtime/mount.ts` which adds the engine) as minified scripts for a page,
 * and their sizes. Not part of the package: it uses
 * the repository's bundler.
 *
 *   node scripts/motion-runtime.ts        prints the sizes
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

/** The bundler is a dependency of the web app, not of this package: it is loaded from there. */
async function loadBundler(): Promise<Bundler> {
  const fromWebApp = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
  return (await import(pathToFileURL(fromWebApp.resolve("vite")).href)) as Bundler;
}

/** As much of the bundler as is used here. */
interface Bundler {
  build(config: object): Promise<unknown>;
}

/** One of the runtime's files as a script for a page that defines `FiguresMount.mount`. */
async function bundled(entry: string): Promise<string> {
  const { build } = await loadBundler();
  const output = await build({
    logLevel: "silent",
    configFile: false,
    build: {
      write: false,
      minify: true,
      lib: { entry: new URL(entry, import.meta.url).pathname, formats: ["iife"], name: "FiguresMount" },
    },
  });
  const first = (Array.isArray(output) ? output[0] : output) as { output?: { code?: string }[] } | undefined;
  const code = first?.output?.[0]?.code;
  if (code === undefined) throw new Error("the bundler returned nothing");
  return code;
}

/** The player alone: what a page needs to play results it was given. */
export function runtimeScript(): Promise<string> {
  return bundled("../runtime/player.ts");
}

/** The player with the engine: `mount` that also takes a spec. */
export function mountScript(): Promise<string> {
  return bundled("../runtime/mount.ts");
}

function sizes(code: string): string {
  return `${code.length} bytes minified, ${gzipSync(code).length} gzipped`;
}

if (import.meta.main) {
  console.log(`player (runtime/player.ts): ${sizes(await runtimeScript())}`);
  console.log(`player with the engine (runtime/mount.ts): ${sizes(await mountScript())}`);
}
