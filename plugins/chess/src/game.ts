import { legalMoves, play, uciOf, writeFen } from "figurefactory-chess/rules";
import { hasEngine, LEAST_ELO, moveAt } from "./engine.ts";
import { LEAST, MOST, type Reply, replay } from "./played.ts";

/** A move of the engine's, in a game the learner plays against it on the page. */

/**
 * How often, below the engine's own scale, a move is any legal move at all rather than the engine's. By rating, from
 * 960 games it played against itself (`scripts/ratings.ts` plays more): all moves by chance are about 400 points below 1000.
 */
const CARELESS: readonly (readonly [elo: number, chance: number])[] = [[LEAST, 1], [700, 0.87], [800, 0.65], [900, 0.35], [LEAST_ELO, 0]];

export function careless(elo: number): number {
  const above = CARELESS.findIndex(([at]) => elo <= at);
  if (above < 0) return 0;
  const [to, less] = CARELESS[above]!;
  const [from, more] = CARELESS[above - 1] ?? [to, less];
  return to === from ? less : more + ((less - more) * (elo - from)) / (to - from);
}

/** What the page asks: the game so far and the rating to play at. An answer in words is for the learner. */
export async function reply(asked: unknown, until: number, chance: () => number = Math.random): Promise<Reply> {
  const { start, moves, elo } = (asked ?? {}) as { start?: unknown; moves?: unknown; elo?: unknown };
  if (typeof start !== "string" || !Array.isArray(moves) || typeof elo !== "number" || !(elo >= LEAST && elo <= MOST)) throw new Error("not a game");
  const game = replay(start, moves);
  if (!game || game.end) throw new Error("no move to make");
  if (!hasEngine()) return { move: null, why: "There is no chess engine for this kind of computer yet." };
  const position = game.positions.at(-1)!;
  if (chance() < careless(elo)) {
    const legal = legalMoves(position);
    return { move: uciOf(legal[Math.floor(chance() * legal.length)]!) };
  }
  const move = await moveAt(elo, writeFen(game.positions[0]!), game.moves, until - performance.now());
  if (move === undefined || !play(position, move).ok) throw new Error("the engine gave no move");
  return { move };
}
