import { START } from "figurefactory-chess/rules";
import { type Ended, gameOf } from "./played.ts";

/**
 * The learner's rating, worked out from the games they finished against the engine, by Glicko: a rating, and how unsure it
 * is. Two of them. `helped` is what the results say, however they were come by. `alone` is what they would say of the
 * learner by themselves: help made them stronger than they are, so it is as if the engine had been weaker by as much.
 *
 * It is on the engine's own scale, which nobody has measured against people.
 */

export interface Rating {
  rating: number;
  /** Two times of three it is no further off than this. */
  give: number;
  games: number;
}

/** Where someone is taken to be who has played nothing: a beginner, but very unsure. */
const FIRST = { rating: 800, give: 350 };
/** It never gets surer than this, so that who gets better is followed. */
const SUREST = 60;
/** How unsure the engine's own rating is. */
const ENGINE = 60;
const Q = Math.LN10 / 400;

/**
 * What help is worth, in points for each hundredth of the learner's moves they had it for, by how strong they are. From the
 * engine playing its equal with some of its moves made for it (`scripts/help.ts`, 200 games each at 5 to 50% of them; give or take about 45 points). The first is from when there
 * was an 800, some of whose moves were made by chance.
 */
const WORTH: readonly (readonly [rating: number, points: number])[] = [[800, 12.5], [1100, 10.3], [1600, 7.2]];
/** Past this share of the moves nothing more is taken off: who asks about every move is hardly playing. */
const MOST_SHARE = 0.5;

function pointsAt(rating: number): number {
  const above = WORTH.findIndex(([at]) => rating <= at);
  if (above === 0) return WORTH[0]![1];
  if (above < 0) return WORTH.at(-1)![1];
  const [[from, more], [to, less]] = [WORTH[above - 1]!, WORTH[above]!];
  return more + ((less - more) * (rating - from)) / (to - from);
}

/** How many of the learner's moves they had help with: those they asked the tutor about, and those they took back. */
function shareHelped({ moves, side, start, help }: Ended): number {
  const first = start.split(" ")[1] === side ? 0 : 1;
  const mine = Math.max(1, Math.ceil((moves.length - first) / 2));
  return Math.min(MOST_SHARE, (new Set(help!.asked).size + help!.back) / mine);
}

/** One game more: Glicko, a game at a time. */
function after({ rating, give, games }: Rating, engine: number, score: number): Rating {
  const g = 1 / Math.sqrt(1 + (3 * (Q * ENGINE) ** 2) / Math.PI ** 2);
  const expected = 1 / (1 + 10 ** ((-g * (rating - engine)) / 400));
  const known = Q ** 2 * g ** 2 * expected * (1 - expected);
  const surer = 1 / (1 / give ** 2 + known);
  return { rating: rating + Q * surer * g * (score - expected), give: Math.max(SUREST, Math.sqrt(surer)), games: games + 1 };
}

/** Whether a game says how strong the learner is: finished, from the usual start, and not gone on with after it was over. */
export function counts(game: Ended): boolean {
  return game.start === START && !game.fork && gameOf(game)?.end !== undefined;
}

/** `games` in the order they were finished. One from before help was kept says nothing of the learner alone. */
export function ratingsOf(games: readonly Ended[]): { helped: Rating; alone: Rating } {
  let helped: Rating = { ...FIRST, games: 0 };
  let alone: Rating = { ...FIRST, games: 0 };
  for (const game of games.filter(counts)) {
    const { won } = gameOf(game)!.end!;
    const score = won === undefined ? 0.5 : won === game.side ? 1 : 0;
    helped = after(helped, game.elo, score);
    if (game.help) alone = after(alone, game.elo - 100 * shareHelped(game) * pointsAt(alone.rating), score);
  }
  // Unsurer than the other, it can swing past it; but nobody is better alone than with help.
  return { helped, alone: { ...alone, rating: Math.min(alone.rating, helped.rating) } };
}

/** Below this a rating says little more than that it is low. */
const LOWEST = 600;
/** A rating as it is told: to the ten, since it is no surer than that, and never lower than `LOWEST`. */
export const told = ({ rating }: Rating): string => rating < LOWEST ? `under ${LOWEST}` : (10 * Math.round(rating / 10)).toLocaleString("en");
