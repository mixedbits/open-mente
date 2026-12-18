import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GALLERY } from "../src/gallery.ts";
import { read } from "../src/index.ts";
import { GALLERY_DIR, galleryFiles } from "./gallery.ts";

/** The files in a folder, leaving out ones the system adds (`.DS_Store`). */
function visibleFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => !name.startsWith("."));
}

describe("the gallery", () => {
  it("draws each sketch with no notes", () => {
    for (const sketch of GALLERY) expect([sketch.name, read(sketch.text).problems]).toEqual([sketch.name, []]);
  });

  it("is committed as the script writes it (run `pnpm --filter @openmente/sketch gallery` after a change)", () => {
    const files = galleryFiles();
    expect(visibleFiles(GALLERY_DIR).sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of files) expect(readFileSync(join(GALLERY_DIR, name), "utf8"), name).toBe(content);
  });
});
