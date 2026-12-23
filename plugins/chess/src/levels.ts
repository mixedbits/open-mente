import type { Skill } from "./pick.ts";
import { LEAST, MOST } from "./played.ts";

/**
 * How a player of each rating plays. The ratings are the engine's own scale, which its author gave it: each level here was
 * made as strong as the engine's own way of playing at that rating, by playing it until they were even (`scripts/levels.ts`).
 * At the same strength it gives fewer pieces away for nothing, as people of that strength do.
 */
const LEVELS: readonly (readonly [elo: number, skill: Skill])[] = [
  // Any move at all.
  [LEAST, { sight: 1, haze: 0, missed: 0, most: 40_000, careless: 1 }],
  [700, { sight: 1, haze: 6000, missed: 0.5, most: 40_000, careless: 0.4 }],
  [800, { sight: 1, haze: 3000, missed: 0.45, most: 40_000, careless: 0.15 }],
  [1000, { sight: 1, haze: 860, missed: 0.4, most: 8000, careless: 0 }],
  [1200, { sight: 1, haze: 940, missed: 0.35, most: 2800, careless: 0 }],
  [1400, { sight: 2, haze: 770, missed: 0.28, most: 1500, careless: 0 }],
  [1500, { sight: 3, haze: 530, missed: 0.23, most: 1150, careless: 0 }],
  [1600, { sight: 4, haze: 500, missed: 0.18, most: 800, careless: 0 }],
  [1900, { sight: 5, haze: 325, missed: 0.12, most: 500, careless: 0 }],
  [2050, { sight: 6, haze: 245, missed: 0.09, most: 430, careless: 0 }],
  [2200, { sight: 8, haze: 155, missed: 0.06, most: 350, careless: 0 }],
  [2600, { sight: 11, haze: 88, missed: 0.02, most: 250, careless: 0 }],
  [3000, { sight: 12, haze: 40, missed: 0, most: 150, careless: 0 }],
  // All it has.
  [MOST, { sight: 40, haze: 0, missed: 0, most: 0, careless: 0 }],
];

/** Between two levels, in between. */
export function levelAt(elo: number): Skill {
  const above = Math.max(1, LEVELS.findIndex(([at]) => elo <= at));
  const [[from, low], [to, high]] = [LEVELS[above - 1]!, LEVELS[above]!];
  const part = Math.min(1, Math.max(0, (elo - from) / (to - from)));
  const between = (name: keyof Skill): number => low[name] + part * (high[name] - low[name]);
  return { sight: between("sight"), haze: between("haze"), missed: between("missed"), most: between("most"), careless: between("careless") };
}

/** What the engine is asked for: as far as the player sees and a little more, and far enough to know what a move gives away. */
export function lookFor({ sight, most }: Skill): { depth: number; lines: number } {
  const depth = Math.round(sight) + (sight > 1 ? 1 : 0);
  return { depth: most < 5000 ? Math.max(depth, 6) : depth, lines: sight >= 30 ? 1 : sight >= 7 ? 5 : 10 };
}
