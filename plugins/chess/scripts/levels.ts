/**
 * How the levels of `src/levels.ts` compare with the engine's own way of playing at each rating, which is what their numbers
 * mean: `node scripts/levels.ts [games] [rating…]`. Even is 50%. To put a level right, change its `haze`: more is weaker.
 */
import { levelAt } from "../src/levels.ts";
import { itself, match, ours } from "./match.ts";

const [games = 200, ...ratings] = process.argv.slice(2).map(Number);
for (const rating of ratings.length ? ratings : [700, 800, 1000, 1200, 1400, 1600, 1900, 2200, 2600, 3000]) {
  const { share, points, by: [own, its] } = await match(() => ours(levelAt(rating)), () => itself(rating), games, { judged: Math.ceil(games / 5) });
  const told = ({ loss, given }: typeof own): string => `${loss.toFixed(2)} pawns a move, ${given.toFixed(1)}% giveaways`;
  console.log(`${rating}: ${(100 * share).toFixed(0)}% (${points > 0 ? "+" : ""}${points}) | ours ${told(own)} | the engine's own ${told(its)}`);
}
