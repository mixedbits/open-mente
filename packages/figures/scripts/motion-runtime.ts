/**
 * The runtime (`runtime/mount.ts`) as one minified script for a page, and its size. Not part of the package: it uses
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

/** The runtime as a script that defines `FiguresMount.mount`. */
export async function runtimeScript(): Promise<string> {
  const { build } = await loadBundler();
  const output = await build({
    logLevel: "silent",
    configFile: false,
    build: {
      write: false,
      minify: true,
      lib: { entry: new URL("../runtime/mount.ts", import.meta.url).pathname, formats: ["iife"], name: "FiguresMount" },
    },
  });
  const first = (Array.isArray(output) ? output[0] : output) as { output?: { code?: string }[] } | undefined;
  const code = first?.output?.[0]?.code;
  if (code === undefined) throw new Error("the bundler returned nothing");
  return code;
}

if (import.meta.main) {
  const code = await runtimeScript();
  console.log(`runtime: ${code.length} bytes minified, ${gzipSync(code).length} gzipped`);
}
