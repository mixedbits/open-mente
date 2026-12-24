/**
 * Which move a player of some strength makes, from what the engine sees at every depth on its way down. The engine's own
 * way of playing worse is to throw in a bad move now and then, whatever it costs: strong moves, and then a piece given away.
 * Here a player looks only so far ahead, takes some moves for better or worse than they are, and doesn't think of some at
 * all. So a mistake is one that looks right to who makes it, and the stronger they are the less it costs.
 */

/** The moves from a position as they look at a depth, best first, for the side to move, in the engine's own numbers. */
export type Seen = ReadonlyMap<number, readonly { move: string; score: number }[]>;

export interface Skill {
  /** How many half-moves they look ahead, give or take one. */
  sight: number;
  /** How far off they judge a move, in the engine's numbers (about 400 to a pawn). */
  haze: number;
  /** How often a move that is there isn't thought of. */
  missed: number;
  /** The most a move they make may give away, in the same numbers, by the furthest that was looked: they would see that. */
  most: number;
  /** How often any move at all is made. */
  careless: number;
}

/** How much worse than the last listed the others are taken to be, in the engine's numbers: about a pawn. */
const UNLISTED = 400;

/** A chance number about 0, two times of three within 1 of it. */
function bell(chance: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance());
}

/** How a move stands that the engine didn't list: asked for by itself, at a fair depth. Nothing when there is no answer. */
export type AskOne = (move: string) => Promise<number | undefined>;

/**
 * The move a player makes. One the engine doesn't list may cost anything, so for who would see that it is asked about
 * first, and when it gives too much away they think again.
 */
export async function choose(seen: Seen, legal: readonly string[], skill: Skill, askOne: AskOne, chance: () => number = Math.random): Promise<string> {
  const move = pick(seen, legal, skill, chance);
  const furthest = seen.get(Math.max(...seen.keys())) ?? [];
  if (furthest.length === 0 || skill.most >= BLIND || furthest.some((each) => each.move === move)) return move;
  const score = await askOne(move);
  if (score !== undefined && furthest[0]!.score - score <= skill.most) return move;
  return pick(new Map([...seen].map(([depth, moves]) => [depth, moves.filter((each) => furthest.some((one) => one.move === each.move))])), furthest.map((each) => each.move), { ...skill, careless: 0 }, chance);
}

/** Who may give this much away sees nothing of it: no more is asked for them. */
export const BLIND = 5000;

export function pick(seen: Seen, legal: readonly string[], { sight, haze, missed, most, careless }: Skill, chance: () => number = Math.random): string {
  const any = (): string => legal[Math.floor(chance() * legal.length)]!;
  if (chance() < careless) return any();
  const depths = [...seen.keys()].sort((a, b) => a - b);
  // Some moves are thought about longer than others.
  const wanted = Math.max(1, Math.round(sight + (sight > 1 ? 0.7 * bell(chance) : 0)));
  const at = depths.filter((depth) => depth <= wanted).at(-1) ?? depths[0];
  const listed = at === undefined ? [] : seen.get(at)!;
  if (listed.length === 0) return any();
  // The engine lists its ten best. The others are there too, for who doesn't see how bad they are.
  const names = new Set(listed.map(({ move }) => move));
  const moves = [...listed, ...legal.filter((move) => !names.has(move)).map((move) => ({ move, score: listed.at(-1)!.score - UNLISTED }))];
  // A move that isn't among the best at the furthest look costs at least what the last of those does.
  const furthest = seen.get(depths.at(-1)!)!;
  const costs = new Map(furthest.map(({ move, score }) => [move, furthest[0]!.score - score]));
  const fair = moves.filter(({ move }) => (costs.get(move) ?? Math.max(...costs.values()) + 1) <= most);
  if (fair.length === 0) return furthest[0]!.move;
  const thought = fair.filter(() => chance() >= missed);
  let best = { move: fair[0]!.move, looks: -Infinity };
  for (const { move, score } of thought.length ? thought : fair) {
    const looks = score + haze * bell(chance);
    if (looks > best.looks) best = { move, looks };
  }
  return best.move;
}

/** What the furthest look says of the best move in it. */
export function scoreIn(seen: Seen | undefined): number | undefined {
  return seen?.get(Math.max(...seen.keys()))?.[0]?.score;
}
