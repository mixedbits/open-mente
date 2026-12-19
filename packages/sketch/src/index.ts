/**
 * The sketchbook: a small drawing language a model writes and code draws, as SVG with simple motion. No
 * dependencies and no framework, so any app or agent can use it.
 *
 *     const scene = read(text);          // the block's text → a checked scene (problems listed, never thrown)
 *     const { svg, words } = still(scene); // the picture as it ends, and in words
 *     mount(element, scene);             // in a page: drawn, then set moving
 */
import { layout } from "./layout.ts";
import { parse } from "./parse.ts";
import type { Scene } from "./types.ts";

export { CARD_HEIGHT, fitScale, GROW_AT_MOST, INK_AT_MOST, inkFor, LEAST_TEXT, leastScale, type PictureSize, sizeOfStill } from "./fit.ts";
export { SKETCH_BRIEF, SKETCH_HELP } from "./help.ts";
export { type Mounted, mount, type MountOptions } from "./mount.ts";
export { LIMITS } from "./parse.ts";
export { DARK, describe, LIGHT, type Palette, type RenderOptions, renderSvg, still } from "./render.ts";
export { plan, type StepPlan } from "./timeline.ts";
export type { Problem, Scene } from "./types.ts";

/** A sketch's text read and laid out. Something drawable is a scene with items; what couldn't be read is in `problems`. */
export function read(text: string): Scene {
  return layout(parse(text));
}

/** Whether a scene has anything to draw: flat shapes, or solids (a 3D sketch has no flat items). */
export function hasDrawing(scene: Scene): boolean {
  const solids = scene.three?.solids.length ?? 0;
  return scene.items.length > 0 || solids > 0;
}
