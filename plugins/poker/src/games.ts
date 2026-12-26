/** The six games as they are practiced, two players each. Nothing here needs the worker: the frame reads it too. */
export type Game = "holdem" | "omaha" | "omaha8" | "stud" | "stud8" | "27";
interface Kind {
  title: string;
  /** The streets, as FigureFactory writes them. */
  streets: readonly string[];
  /** Cards each player is dealt to begin with. */
  dealt: number;
  limit: "no" | "pot" | "fixed";
  stack: number;
  /** Small and big blind, or ante and bring-in. */
  forced: readonly [number, number];
  /** What a bet and a raise add on each street, in a fixed-limit game. */
  bets?: readonly number[];
}
const BOARD = ["pre", "flop", "turn", "river"] as const;
const STUD = ["third", "fourth", "fifth", "sixth", "seventh"] as const;
/** Sizes are such that no fixed-limit hand is ever all in, and a pot in quarters comes out even. */
export const GAMES: Record<Game, Kind> = {
  holdem: { title: "Texas Hold’em", streets: BOARD, dealt: 2, limit: "no", stack: 200, forced: [1, 2] },
  omaha: { title: "Omaha", streets: BOARD, dealt: 4, limit: "pot", stack: 200, forced: [1, 2] },
  omaha8: { title: "Omaha Hi/Lo", streets: BOARD, dealt: 4, limit: "fixed", stack: 500, forced: [5, 10], bets: [10, 10, 20, 20] },
  stud: { title: "Seven-Card Stud", streets: STUD, dealt: 3, limit: "fixed", stack: 500, forced: [2, 4], bets: [10, 10, 20, 20, 20] },
  stud8: { title: "Seven-Card Stud Hi/Lo", streets: STUD, dealt: 3, limit: "fixed", stack: 500, forced: [2, 4], bets: [10, 10, 20, 20, 20] },
  "27": { title: "2–7 Triple Draw", streets: ["deal", "draw1", "draw2", "draw3"], dealt: 5, limit: "fixed", stack: 500, forced: [5, 10], bets: [10, 10, 20, 20] },
};
/** How large a game is played: `times` its usual blinds, antes and bets, and `depth` times its usual chips for those. */
export interface Stakes {
  times: number;
  depth: number;
}
export const PLAIN: Stakes = { times: 1, depth: 1 };
export const TIMES = [1, 2, 5, 10, 25, 50] as const;
export const DEPTHS = [0.2, 0.5, 1, 2, 5] as const;
/** Whole multiples keep a pot in quarters even; fewer chips than usual would leave a fixed-limit hand all in. */
export function sizesOf(game: Game, { times, depth }: Stakes = PLAIN) {
  const { limit, stack, forced, bets } = GAMES[game];
  return {
    stack: Math.round(stack * times * (limit === "fixed" ? Math.max(1, depth) : depth)),
    forced: [forced[0] * times, forced[1] * times] as const,
    ...(bets ? { bets: bets.map((bet) => bet * times) } : {}),
  };
}
export const isStud = (game: Game) => game === "stud" || game === "stud8";
/** Cards on the board at each street, in the games that have one. */
export const boardAt = (street: number) => [0, 3, 4, 5][street]!;
export const hasBoard = (game: Game) => !isStud(game) && game !== "27";
export const lastStreet = (game: Game) => GAMES[game].streets.length - 1;
