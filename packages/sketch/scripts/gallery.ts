/**
 * Writes the gallery (`pnpm --filter @openmente/sketch gallery`): each sketch's text and still SVG into
 * `packages/sketch/gallery/`, and an `index.html` showing each picture beside its text. A test checks the committed
 * files are what this writes.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GALLERY, type GallerySketch } from "../src/gallery.ts";
import { read, still } from "../src/index.ts";

export const GALLERY_DIR = fileURLToPath(new URL("../gallery/", import.meta.url));

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function figureHtml(sketch: GallerySketch, words: string): string {
  return `<figure>
  <img src="${sketch.name}.svg" alt="${escapeHtml(words)}">
  <figcaption><a href="${sketch.name}.sketch">${sketch.name}.sketch</a><pre>${escapeHtml(sketch.text)}</pre></figcaption>
</figure>`;
}

function indexHtml(figures: string[]): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Sketch gallery</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 2rem; color: #1f2937; }
  figure { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.5rem; margin: 0 0 2rem; align-items: start; }
  img { max-width: 100%; border: 1px solid #e5e7eb; }
  pre { background: #f9fafb; padding: 0.75rem; overflow-x: auto; }
</style>
<h1>Sketch gallery</h1>
<p>Each picture is the still of the sketch beside it, drawn by <code>@openmente/sketch</code>.</p>
${figures.join("\n")}
</html>
`;
}

/** Every file of the gallery, by file name. */
export function galleryFiles(): Map<string, string> {
  const files = new Map<string, string>();
  const figures: string[] = [];
  for (const sketch of GALLERY) {
    const { svg, words } = still(read(sketch.text));
    files.set(`${sketch.name}.sketch`, `${sketch.text}\n`);
    files.set(`${sketch.name}.svg`, `${svg}\n`);
    figures.push(figureHtml(sketch, words));
  }
  files.set("index.html", indexHtml(figures));
  return files;
}

function writeGallery(): void {
  mkdirSync(GALLERY_DIR, { recursive: true });
  for (const old of readdirSync(GALLERY_DIR)) rmSync(join(GALLERY_DIR, old), { recursive: true });
  for (const [name, content] of galleryFiles()) writeFileSync(join(GALLERY_DIR, name), content);
}

if (import.meta.main) writeGallery();
