/**
 * How far apart the ratings under 1000 really are: `node scripts/ratings.ts <weaker> <stronger> [games]`. The engine plays
 * itself, from openings of a few chance moves, each twice with the sides changed. 200 points apart, the stronger should score about 76%.
 */
import { legalMoves, type Position, uciOf, writeFen } from "figurefactory-chess/rules";
import { moveAt } from "../src/engine.ts";
import { careless } from "../src/game.ts";
import { startPosition } from "../src/lines.ts";
import { replay } from "../src/played.ts";

const [weaker, stronger, games = 100] = process.argv.slice(2).map(Number) as [number, number, number?];
const AT_ONCE = 8;
/** Enough for how far a weak one looks. */
const MOVE_TIME = 15;
const start = writeFen(startPosition());

const anyMove = (position: Position): string => {
  const legal = legalMoves(position);
  return uciOf(legal[Math.floor(Math.random() * legal.length)]!);
};

async function score(opening: string[], strongerSide: "w" | "b"): Promise<number> {
  const moves = [...opening];
  for (;;) {
    const game = replay(start, moves)!;
    if (game.end) return game.end.won === undefined ? 0.5 : game.end.won === strongerSide ? 1 : 0;
    if (moves.length > 300) return 0.5;
    const position = game.positions.at(-1)!;
    const elo = position.turn === strongerSide ? stronger : weaker;
    moves.push(Math.random() < careless(elo) ? anyMove(position) : ((await moveAt(elo, start, moves, 5000, MOVE_TIME)) ?? anyMove(position)));
  }
}

const jobs = Array.from({ length: games / 2 }, () => {
  const opening: string[] = [];
  for (let k = 0; k < 4; k++) opening.push(anyMove(replay(start, opening)!.positions.at(-1)!));
  return opening;
}).flatMap((opening) => [[opening, "w"], [opening, "b"]] as const);
let total = 0;
let played = 0;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    // Not `total += await …`, which would lose the games that end meanwhile.
    const won = await score([...job[0]], job[1]);
    total += won;
    played++;
  }
}));
const share = total / played;
console.log(`${stronger} against ${weaker}: ${(100 * share).toFixed(0)}% of ${played} games, about ${Math.round(-400 * Math.log10(1 / share - 1))} points apart`);
