/**
 * How much help is worth: `node scripts/help.ts <rating> <share> [games]`. A level plays its equal, but a share of its
 * moves are the ones a tutor would point to: the engine's best at a fair depth. What it then scores is how many points the
 * help is worth. `src/rating.ts` goes by it.
 */
import { levelAt } from "../src/levels.ts";
import { Engine, match, ours } from "./match.ts";

const [rating, share, games = 200] = process.argv.slice(2).map(Number) as [number, number, number?];
/** As deep as the tutor is told of (`src/engine.ts`). */
const TOLD = "go depth 12";

const helped = async () => {
  const [alone, tutor] = await Promise.all([ours(levelAt(rating)), new Engine().ready()]);
  return {
    move: async (...asked: Parameters<typeof alone.move>) => (Math.random() < share ? (await tutor.look(asked[0], TOLD)).best : alone.move(...asked)),
    stop: () => (alone.stop(), tutor.stop()),
  };
};
const { share: scored, points } = await match(helped, () => ours(levelAt(rating)), games);
console.log(`${rating} with help in ${Math.round(100 * share)}% of its moves: ${(100 * scored).toFixed(0)}% of ${games} games against its equal, worth about ${points} points`);
