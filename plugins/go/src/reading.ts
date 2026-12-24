import { adjacent, current, group, play, turn, type Game } from "./rules.ts";

/** What can be read out by the rules alone: ladders and snapbacks. And what a problem can be about. */

export const THEMES = {
  capture: "the stones can be caught",
  save: "the stones can be saved",
  atari: "a group with one liberty left",
  ladder: "a ladder: atari after atari, until the edge or a stone in the way",
  net: "a net: a loose move, and every way out runs into it",
  snapback: "a snapback: a stone is given, and taking it leaves more to be taken back",
  doubleAtari: "a double atari: two groups at once have one liberty left, and only one can be saved",
  life: "life and death: whether the group can get two eyes",
  race: "a capturing race: whose liberties run out first",
} as const;
export type Theme = keyof typeof THEMES;

/** How far a ladder is followed. */
const FAR = 60;

/**
 * With a group in atari and its owner to play, whether it is caught by atari after atari alone, and in how many more: nothing
 * when it gets away. Everything its owner can do about it is tried: to run, and to take a stone that holds it.
 */
export function captures(g: Game, target: string, far = FAR): number | undefined {
  const stones = current(g);
  if (!stones.has(target)) return 0;
  const { chain, liberties } = group(g.size, stones, target);
  if (liberties.size !== 1 || far === 0 || turn(g) !== stones.get(target)) return undefined;
  const answers = new Set(liberties);
  for (const p of chain)
    for (const q of adjacent(g.size, p)) {
      if (!stones.has(q) || chain.has(q)) continue;
      const holding = group(g.size, stones, q);
      if (holding.liberties.size === 1) for (const last of holding.liberties) answers.add(last);
    }
  let most = 1;
  for (const answer of answers) {
    let next: Game;
    try {
      next = play(g, answer);
    } catch {
      continue;
    }
    const after = group(next.size, current(next), target);
    if (after.liberties.size > 2) return undefined;
    if (after.liberties.size === 1) continue;
    const goesOn = [...after.liberties].map((p) => {
      try {
        const chased = play(next, p);
        const more = captures(chased, target, far - 1);
        return more === undefined ? undefined : more + 1;
      } catch {
        return undefined;
      }
    }).filter((each) => each !== undefined);
    if (goesOn.length === 0) return undefined;
    most = Math.max(most, Math.min(...goesOn));
  }
  return most;
}

/** Whether the stone just put at `key` can be taken, and taking it leaves the group in one liberty, to be taken in turn. */
export function isSnapback(g: Game, key: string, target: string): boolean {
  const given = group(g.size, current(g), key);
  if (given.chain.size !== 1 || given.liberties.size !== 1) return false;
  try {
    const taken = play(g, [...given.liberties][0]!);
    if (current(taken).has(key) || !current(taken).has(target)) return false;
    return group(taken.size, current(taken), target).liberties.size === 1 && !current(play(taken, key)).has(target);
  } catch {
    return false;
  }
}

