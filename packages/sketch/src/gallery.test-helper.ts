import { expect } from "vitest";
import { boxOf, centre } from "./geometry.ts";
import { read, still } from "./index.ts";
import type { Item, Pt, Scene } from "./types.ts";

/**
 * For the libraries' galleries (SK6): a sketch read and drawn as it ends, checked to have no problems and no NaN,
 * and drawn in well under the time a turn can spare.
 */
export function drawn(text: string): { scene: Scene; svg: string } {
  const t0 = performance.now();
  const scene = read(text);
  const { svg } = still(scene);
  const ms = performance.now() - t0;
  expect(scene.problems).toEqual([]);
  expect(svg).not.toMatch(/NaN|Infinity/);
  expect(ms).toBeLessThan(100);
  return { scene, svg };
}

export function itemOf(scene: Scene, name: string): Item {
  const found = scene.items.find((it) => it.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
}

/** The center of an item's box on the page (a def's: its parts'). */
export function centreOf(scene: Scene, name: string): Pt {
  const byName = new Map(scene.items.map((it) => [it.name, it]));
  return centre(boxOf(itemOf(scene, name), byName)!);
}

/** The parts of an instance, at any depth. */
export function partsOf(scene: Scene, instance: string): Item[] {
  return scene.items.filter((it) => it.name.startsWith(`${instance}.`));
}

/** The links (wires, arrows) of a scene. */
export function linksOf(scene: Scene): Item[] {
  return scene.items.filter((it) => it.shape.kind === "link" && !it.hidden);
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
