import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";

/**
 * The sketchbook is in the main bundle (D139, DESIGN §13l), so it has a budget: about 30–45 KB gzipped once all of it
 * is in (SK1–SK7). This holds it to the top of that, the whole package minified as the app's build does it.
 */
const BUDGET_GZIPPED = 45 * 1024;

const ENTRY = fileURLToPath(new URL("../../../packages/sketch/src/index.ts", import.meta.url));

/** The package, bundled and minified on its own, as one file. */
async function bundled(): Promise<string> {
  const out = (await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: true, lib: { entry: ENTRY, formats: ["es"], fileName: "sketch" } },
  })) as Rolldown.RolldownOutput[] | Rolldown.RolldownOutput;
  const outputs = Array.isArray(out) ? out : [out];
  const chunks = outputs.flatMap((o) => o.output).filter((f) => f.type === "chunk");
  return chunks.map((c) => c.code).join("\n");
}

describe("the sketchbook's size (SK2)", () => {
  it(`stays under ${BUDGET_GZIPPED / 1024} KB gzipped`, async () => {
    const code = await bundled();
    // It is the package's own code, minified (its help text is in it).
    expect(code).toContain("fenced block");
    const gzipped = gzipSync(code).length;
    expect(gzipped).toBeGreaterThan(5 * 1024);
    expect(gzipped).toBeLessThan(BUDGET_GZIPPED);
  }, 60_000);
});
