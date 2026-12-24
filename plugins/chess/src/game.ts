import { play, writeFen } from "figurefactory-chess/rules";
import { hasEngine, moveAt } from "./engine.ts";
import { LEAST, MOST, type Reply, replay } from "./played.ts";

/**
 * A move of the engine's, in a game the learner plays against it on the page. How well it plays at a rating, and how it
 * opens, are the engine's own: it is told the game and the rating, and what it answers is played.
 */

/** What the page asks: the game so far and the rating to play at. An answer in words is for the learner. */
export async function reply(asked: unknown, until: number): Promise<Reply> {
  const { start, moves, elo } = (asked ?? {}) as { start?: unknown; moves?: unknown; elo?: unknown };
  if (typeof start !== "string" || !Array.isArray(moves) || typeof elo !== "number" || !(elo >= LEAST && elo <= MOST)) throw new Error("not a game");
  const game = replay(start, moves);
  if (!game || game.end) throw new Error("no move to make");
  if (!hasEngine()) return { move: null, why: "There is no chess engine for this kind of computer yet." };
  const position = game.positions.at(-1)!;
  const move = await moveAt(elo, writeFen(game.positions[0]!), game.moves, until - performance.now());
  if (move === undefined || !play(position, move).ok) throw new Error("the engine gave no move");
  return { move };
}
