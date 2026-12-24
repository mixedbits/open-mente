import type { Position } from "figurefactory-chess/rules";
import { BLIND, type Skill } from "./pick.ts";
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
  [800, { sight: 1, haze: 3000, missed: 0.5, most: 40_000, careless: 0.15 }],
  [1000, { sight: 1, haze: 860, missed: 0.5, most: 8000, careless: 0 }],
  [1200, { sight: 1, haze: 1300, missed: 0.5, most: 2800, careless: 0 }],
  [1400, { sight: 2, haze: 1150, missed: 0.35, most: 1650, careless: 0 }],
  [1500, { sight: 3, haze: 915, missed: 0.3, most: 1275, careless: 0 }],
  [1600, { sight: 4, haze: 860, missed: 0.275, most: 925, careless: 0 }],
  [1900, { sight: 5, haze: 450, missed: 0.165, most: 545, careless: 0 }],
  [2050, { sight: 6, haze: 350, missed: 0.1, most: 450, careless: 0 }],
  [2200, { sight: 8, haze: 205, missed: 0.06, most: 350, careless: 0 }],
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

/** An ending with this few pieces beside the kings is simple: who can look ahead at all sees further in it, and judges it better. */
const FEW = 3;

export function inEnding(skill: Skill, { board }: Position): Skill {
  const pieces = board.filter((piece) => piece !== undefined).length - 2;
  return pieces > FEW || skill.sight < 2 ? skill : { ...skill, sight: skill.sight + 5, haze: skill.haze / 15, missed: skill.missed / 3 };
}

/** What the engine is asked for: as far as the player sees and a little more, and far enough to know what a move gives away. */
export function lookFor({ sight, most }: Skill): { depth: number; lines: number } {
  const depth = Math.round(sight) + (sight > 1 ? 1 : 0);
  return { depth: most < BLIND ? Math.max(depth, 6) : depth, lines: sight >= 30 ? 1 : sight >= 7 ? 5 : 10 };
}
