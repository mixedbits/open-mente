import { inCheck, legalMoves, play, type Position, readFen, type Side, unplayable, writeFen } from "figurefactory-chess/rules";

/** A game against the engine, as the page keeps it and both sides of the plugin read it: where it began, and its moves. */

/** The ratings the learner can choose from: moves by chance alone are about 600 on the engine's scale, so nothing is below it. */
export const LEAST = 600;
export const MOST = 3400;
export const STEP = 50;
const MOST_MOVES = 800;

/** How a game ended that the learner gave up. */
export const GIVEN_UP = "resignation";

export type Reply = { move: string } | { move: null; why: string };

export interface Game {
  positions: Position[];
  /** From and to, as engines write them, and as people do. */
  moves: string[];
  sans: string[];
  end: End | undefined;
}

export interface End {
  /** Who won, or nobody. */
  won: Side | undefined;
  how: string;
}

/** The game played again from its start; nothing when it isn't one, or a move in it can't be played. */
export function replay(start: string, moves: readonly unknown[]): Game | undefined {
  const read = readFen(start);
  if (!read.ok || unplayable(read.position) !== undefined || moves.length > MOST_MOVES) return undefined;
  const game: Game = { positions: [read.position], moves: [], sans: [], end: undefined };
  for (const move of moves) {
    const played = typeof move === "string" ? play(game.positions.at(-1)!, move) : undefined;
    if (!played?.ok) return undefined;
    game.positions.push(played.position);
    game.moves.push(played.uci);
    game.sans.push(played.san);
  }
  return { ...game, end: endOf(game.positions) };
}

/** A game as it is kept, as far as its end and what it says of the learner go. */
export interface Ended {
  start: string;
  moves: string[];
  /** The learner's. */
  side: Side;
  elo: number;
  /** They gave it up. */
  resigned?: true;
  /** It was gone on with from a game that was over: a second try, which says nothing of how strong they are. */
  fork?: true;
  /** For which of their moves they asked the tutor, from 0, and how often they took one back; not there when nobody counted. */
  help?: { asked: number[]; back: number };
}

/** A kept game played again, over also when it was given up. */
export function gameOf({ start, moves, side, resigned }: Ended): Game | undefined {
  const game = replay(start, moves);
  return game && !game.end && resigned ? { ...game, end: { won: side === "w" ? "b" : "w", how: GIVEN_UP } } : game;
}

/** Which of their own moves a side is to make next, from 0. */
export function nextOwn(start: string, moves: readonly string[], side: Side): number {
  const isFirst = start.split(" ")[1] === side;
  return isFirst ? Math.ceil(moves.length / 2) : Math.floor(moves.length / 2);
}

/** Where a side can't mate whatever is played: bare kings, or one knight or bishop beside them. */
function tooFew({ board }: Position): boolean {
  const others = board.filter((piece) => piece !== undefined && piece !== "K" && piece !== "k");
  return others.length === 0 || (others.length === 1 && /[nb]/i.test(others[0]!));
}

/** The same board, with the same side to move and the same rights: what counts as a repetition. */
const sameness = (position: Position): string => writeFen(position).split(" ").slice(0, 4).join(" ");

/** How a game is over, if it is. A draw that a player could claim is taken as claimed. */
export function endOf(positions: readonly Position[]): End | undefined {
  const last = positions.at(-1)!;
  if (legalMoves(last).length === 0) return inCheck(last) ? { won: last.turn === "w" ? "b" : "w", how: "checkmate" } : { won: undefined, how: "stalemate" };
  if (tooFew(last)) return { won: undefined, how: "too few pieces are left to give mate" };
  if (last.halfmoves >= 100) return { won: undefined, how: "50 moves with no capture and no pawn moved" };
  const now = sameness(last);
  if (positions.filter((each) => sameness(each) === now).length >= 3) return { won: undefined, how: "the same position came up three times" };
  return undefined;
}
