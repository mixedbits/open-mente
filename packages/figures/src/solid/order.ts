/**
 * The order solids are painted in, far to near. Two solids that do not overlap can always be told apart by a plane
 * between them, and the one on the camera's side of it is the nearer; the planes worth trying are the flat faces
 * of either. Solids that do overlap are nested: what is inside something seen through is painted between its far
 * side and its near side.
 */
import { boundsOf, centreOf, support, tellingDirections } from "./build.ts";
import type { Solid } from "./types.ts";
import { dot, norm, scale, sub, unit, type Vec3, X_AXIS, Y_AXIS, Z_AXIS } from "./vec.ts";

export type Pass = "back" | "front" | "whole";
export type Item = { solid: number; pass: Pass };

const TOUCHING = 1e-6;

/**
 * Which of two solids is behind: -1 when `a` is, 1 when `b` is, 0 when a plane parts them but is seen edge-on (so
 * neither covers the other), and nothing when no plane parts them: they overlap.
 */
function parted(a: Solid, b: Solid, toward: Vec3, size: number): number | undefined {
  const between = sub(centreOf(boundsOf(b.body)), centreOf(boundsOf(a.body)));
  const directions = [...tellingDirections(a.body), ...tellingDirections(b.body), X_AXIS, Y_AXIS, Z_AXIS];
  if (norm(between) > 1e-9) directions.push(unit(between));
  const slack = TOUCHING * size;
  let edgeOn = false;
  for (const direction of directions) {
    for (const sign of [1, -1]) {
      const d = scale(direction, sign);
      // `a` wholly on the low side of a plane across `d`, `b` wholly on the high side.
      const gap = -support(b.body, scale(d, -1)) - support(a.body, d);
      if (gap < -slack) continue;
      const facing = dot(d, toward);
      if (facing > 1e-6) return -1;
      if (facing < -1e-6) return 1;
      edgeOn = true;
    }
  }
  if (edgeOn) return 0;
  return undefined;
}

/**
 * How far two solids run into each other: the least distance one would have to move for a plane to part them, by
 * the planes that are tried; 0 when one parts them as they stand. A solid with a hollow (an L, a cut ball) counts
 * as filling it, so something that sits in the hollow counts as inside.
 */
export function penetration(a: Solid, b: Solid): number {
  const between = sub(centreOf(boundsOf(b.body)), centreOf(boundsOf(a.body)));
  const directions = [...tellingDirections(a.body), ...tellingDirections(b.body), X_AXIS, Y_AXIS, Z_AXIS];
  if (norm(between) > 1e-9) directions.push(unit(between));
  let least = Infinity;
  for (const direction of directions) {
    for (const sign of [1, -1]) {
      const d = scale(direction, sign);
      const gap = -support(b.body, scale(d, -1)) - support(a.body, d);
      if (gap >= 0) return 0;
      least = Math.min(least, -gap);
    }
  }
  return least;
}

function seenThrough(solid: Solid): boolean {
  return solid.look !== "solid" && solid.body.kind !== "sheet";
}

/** The painting order of every solid, with what is seen through split into the part behind and the part in front. */
export function paintOrder(solids: readonly Solid[], toward: Vec3, size: number): Item[] {
  const items: Item[] = [];
  const itemsOf: number[][] = [];
  solids.forEach((solid, index) => {
    if (seenThrough(solid)) {
      itemsOf.push([items.length, items.length + 1]);
      items.push({ solid: index, pass: "back" }, { solid: index, pass: "front" });
    } else {
      itemsOf.push([items.length]);
      items.push({ solid: index, pass: "whole" });
    }
  });
  const depth = solids.map((solid) => dot(centreOf(boundsOf(solid.body)), toward));
  const after: number[][] = items.map(() => []);
  const waiting = items.map(() => 0);
  const before = (first: number, second: number): void => {
    after[first]!.push(second);
    waiting[second]!++;
  };
  const allBefore = (first: number, second: number): void => {
    for (const a of itemsOf[first]!) for (const b of itemsOf[second]!) before(a, b);
  };

  for (let i = 0; i < solids.length; i++) {
    const own = itemsOf[i]!;
    if (own.length === 2) before(own[0]!, own[1]!);
    for (let j = i + 1; j < solids.length; j++) {
      const side = parted(solids[i]!, solids[j]!, toward, size);
      if (side === 0) continue;
      if (side === -1) allBefore(i, j);
      else if (side === 1) allBefore(j, i);
      else nest(i, j);
    }
  }

  /** Two solids that overlap: the opaque one goes inside the one seen through, or the farther goes first. */
  function nest(i: number, j: number): void {
    const first = itemsOf[i]!;
    const second = itemsOf[j]!;
    if (first.length === 2 && second.length === 1) {
      before(first[0]!, second[0]!);
      before(second[0]!, first[1]!);
    } else if (second.length === 2 && first.length === 1) {
      before(second[0]!, first[0]!);
      before(first[0]!, second[1]!);
    } else if (first.length === 2 && second.length === 2) {
      // Two see-through solids, one in the other: the smaller is the one inside.
      const inner = sizeOf(solids[i]!) <= sizeOf(solids[j]!) ? first : second;
      const outer = inner === first ? second : first;
      before(outer[0]!, inner[0]!);
      before(inner[1]!, outer[1]!);
    } else if (depth[i]! <= depth[j]!) {
      allBefore(i, j);
    } else {
      allBefore(j, i);
    }
  }

  // Far to near among what is free to go next; a ring of solids that each cover the next is broken at its farthest.
  const done = items.map(() => false);
  const ordered: Item[] = [];
  for (let step = 0; step < items.length; step++) {
    let pick = -1;
    let stuck = -1;
    for (let k = 0; k < items.length; k++) {
      if (done[k]) continue;
      const nearer = (other: number): boolean => other < 0 || depth[items[k]!.solid]! < depth[items[other]!.solid]!;
      if (waiting[k] === 0 && nearer(pick)) pick = k;
      if (nearer(stuck)) stuck = k;
    }
    const next = pick >= 0 ? pick : stuck;
    done[next] = true;
    ordered.push(items[next]!);
    for (const later of after[next]!) waiting[later]!--;
  }
  return ordered;
}

function sizeOf(solid: Solid): number {
  return norm(sub(solid.high, solid.low));
}
