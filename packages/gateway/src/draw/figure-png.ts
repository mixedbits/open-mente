import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";

/**
 * A figure's drawing as a PNG, for the tutor's model to look at (D166). The engine's own SVG is rasterised by resvg
 * (MPL-2.0) built as WebAssembly: no native module, so it runs the same under Node and in the Bun-compiled sidecar,
 * which carries the WebAssembly inside it. Only the engine's output is drawn: no SVG from the model.
 *
 * WebAssembly can't read the computer's fonts by itself, so they are given: the app's own serif (always there) and the
 * first plain sans-serif found on the computer, which the figures ask for. Text in a script neither has is drawn as
 * boxes; the look also reads the spec, so its labels are still known.
 */

/** The picture fits in this box, in pixels: small enough to stay cheap (about 1,070 tokens at most on Claude). */
export const LOOK_IMAGE_WIDTH = 800;
export const LOOK_IMAGE_HEIGHT = 1000;

/**
 * No picture for an SVG longer than this, or one that would be drawn smaller than half its size: rasterising runs on
 * the gateway's one thread (a heavy figure took about half a second), and a figure shrunk below half is unreadable.
 * The look is then made from the notes and the spec, as for a model that can't see pictures.
 */
export const PNG_SVG_CHARS = 500_000;
export const PNG_MIN_ZOOM = 0.5;

/** A plain sans-serif on the computer: its file and the family name in it. */
const SANS_FONTS: [file: string, family: string][] = [
  ["/System/Library/Fonts/Supplemental/Arial.ttf", "Arial"],
  ["/System/Library/Fonts/Helvetica.ttc", "Helvetica"],
  ["C:\\Windows\\Fonts\\arial.ttf", "Arial"],
  ["C:\\Windows\\Fonts\\segoeui.ttf", "Segoe UI"],
  ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "DejaVu Sans"],
  ["/usr/share/fonts/TTF/DejaVuSans.ttf", "DejaVu Sans"],
];
const SERIF = "Libertinus Serif";

/** Where the app's fonts are: beside the desktop app's other resources, or in this package (as the worksheet's). */
const fontsDir = (): string => process.env.OPENMENTE_FONTS_DIR ?? fileURLToPath(new URL("../../fonts/", import.meta.url));

interface Fonts {
  buffers: Uint8Array[];
  sans: string;
}

/** The renderer's WebAssembly file: inside the sidecar under Bun, else in node_modules. */
async function wasmFile(): Promise<string> {
  if (process.versions.bun) return (await import("./resvg-wasm-file.ts")).default;
  return fileURLToPath(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"));
}

async function loadFonts(): Promise<Fonts> {
  const buffers = [new Uint8Array(await readFile(join(fontsDir(), "LibertinusSerif-Regular.ttf")))];
  const found = SANS_FONTS.find(([file]) => existsSync(file));
  if (!found) return { buffers, sans: SERIF };
  buffers.push(new Uint8Array(await readFile(found[0])));
  return { buffers, sans: found[1] };
}

let ready: Promise<Fonts> | null = null;

/** The renderer and fonts, loaded once; a failure is tried again next time. */
function prepare(): Promise<Fonts> {
  ready ??= (async () => {
    await initWasm(await readFile(await wasmFile()));
    return loadFonts();
  })();
  ready.catch(() => {
    ready = null;
  });
  return ready;
}

/** The zoom that fits a drawing of this size in the picture's box (never above 2). */
export function lookZoom(width: number, height: number): number {
  return Math.min(LOOK_IMAGE_WIDTH / width, LOOK_IMAGE_HEIGHT / height, 2);
}

/** Whether a drawing is drawn as a picture at all: not too long to rasterise quickly, nor shrunk past reading. */
export function worthAPicture(svg: string, width: number, height: number): boolean {
  return svg.length <= PNG_SVG_CHARS && lookZoom(width, height) >= PNG_MIN_ZOOM;
}

/** The engine's SVG of a figure, `width` by `height`, as a PNG on white; null when it isn't drawn (too heavy, too large, or it failed). */
export async function figurePng(svg: string, width: number, height: number): Promise<Buffer | null> {
  if (!worthAPicture(svg, width, height)) return null;
  let resvg: InstanceType<typeof Resvg> | null = null;
  try {
    const fonts = await prepare();
    const options = {
      fitTo: { mode: "zoom" as const, value: lookZoom(width, height) },
      background: "white",
      font: { fontBuffers: fonts.buffers, defaultFontFamily: fonts.sans, sansSerifFamily: fonts.sans, serifFamily: SERIF },
    };
    resvg = new Resvg(svg, options);
    return Buffer.from(resvg.render().asPng());
  } catch (err) {
    console.debug(`figure png: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  } finally {
    resvg?.free();
  }
}
