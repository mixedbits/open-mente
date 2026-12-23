import { legalMoves, play, uciOf, writeFen } from "figurefactory-chess/rules";
import { hasEngine, lookAt } from "./engine.ts";
import { levelAt, lookFor } from "./levels.ts";
import { pick } from "./pick.ts";
import { LEAST, MOST, type Reply, replay } from "./played.ts";

/** A move of the engine's, in a game the learner plays against it on the page. */

/** What the page asks: the game so far and the rating to play at. An answer in words is for the learner. */
export async function reply(asked: unknown, until: number, chance: () => number = Math.random): Promise<Reply> {
  const { start, moves, elo } = (asked ?? {}) as { start?: unknown; moves?: unknown; elo?: unknown };
  if (typeof start !== "string" || !Array.isArray(moves) || typeof elo !== "number" || !(elo >= LEAST && elo <= MOST)) throw new Error("not a game");
  const game = replay(start, moves);
  if (!game || game.end) throw new Error("no move to make");
  if (!hasEngine()) return { move: null, why: "There is no chess engine for this kind of computer yet." };
  const position = game.positions.at(-1)!;
  const skill = levelAt(elo);
  const legal = legalMoves(position).map(uciOf);
  // Who makes any move at all needs nothing looked at.
  const seen = skill.careless >= 1 ? new Map() : await lookAt(writeFen(game.positions[0]!), game.moves, lookFor(skill), until - performance.now());
  if (!seen) throw new Error("the engine gave no move");
  const move = pick(seen, legal, skill, chance);
  if (!play(position, move).ok) throw new Error("the engine gave no move");
  return { move };
}
