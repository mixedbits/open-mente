import { inCheck, type Position, unplayable } from "figurefactory-chess/rules";
import { written } from "./check.ts";
import { bestLines, type Line } from "./engine.ts";
import { legalMoves, playLine } from "./lines.ts";

/** What the engine says of a position, in moves and in what is won or lost by them: its own numbers mean nothing to a reader. */

const WORTH: Readonly<Record<string, number>> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
/** The moves of a line that are told, and those that are played to see how it comes out. */
const TOLD = 6;
const PLAYED = 10;

/** What White's pieces are worth more than Black's, in pawns. */
export function material({ board }: Position): number {
  return board.reduce((sum, piece) => sum + (piece === undefined ? 0 : (WORTH[piece.toLowerCase()] ?? 0) * (piece < "a" ? 1 : -1)), 0);
}

export interface Judged {
  /** The best line, as people write it. */
  line: string;
  sans: string[];
  /** What the side to move is up by when the line has settled (below 0: down), less what it was up by before. */
  wins: number;
  mate: number | undefined;
  score: number;
}

function judged(position: Position, line: Line): Judged | undefined {
  const { positions, sans } = playLine(position, line.moves.slice(0, PLAYED));
  if (sans.length === 0) return undefined;
  // Where the taking has stopped: a line cut off in the middle of an exchange would seem to win what is taken back next.
  let end = sans.length;
  while (end > 0 && sans[end - 1]!.includes("x") && line.moves.length > sans.length) end--;
  const side = position.turn === "w" ? 1 : -1;
  return {
    line: written(position.fullmove, position.turn, sans.slice(0, TOLD)),
    sans,
    wins: side * (material(positions[end]!) - material(position)),
    mate: "mate" in line.score ? line.score.mate : undefined,
    score: "cp" in line.score ? line.score.cp : Math.sign(line.score.mate) * 100_000,
  };
}

const playable = (position: Position): boolean => unplayable(position) === undefined && legalMoves(position).length > 0;

/** Each position as the engine judges it; nothing for one that is over, can't be played, or wasn't got to in time. */
export async function judge(positions: readonly (Position | undefined)[], time: number): Promise<(Judged | undefined)[]> {
  const asked = positions.filter((position): position is Position => position !== undefined && playable(position));
  const lines = await bestLines(asked, time);
  return positions.map((position) => {
    const line = position && lines[asked.indexOf(position)];
    return line && judged(position, line);
  });
}

/** The same board with the other side to move: what is threatened is what they would do. Nothing when a king is in check. */
export function passed(position: Position): Position | undefined {
  if (inCheck(position)) return undefined;
  return { ...position, turn: position.turn === "w" ? "b" : "w", enPassant: undefined, fullmove: position.fullmove + (position.turn === "b" ? 1 : 0) };
}

/** How the game stands, in words: the engine's number is about four times what a person would call it in pawns. */
export function standing({ turn }: Position, { score, mate }: Judged): string {
  const better = (score > 0) === (turn === "w") ? "White" : "Black";
  if (mate !== undefined) return `${better} mates in ${Math.abs(mate)}`;
  const size = Math.abs(score);
  return size < 180 ? "about level" : `${better} is ${size < CLEAR ? "a little better" : size < 900 ? "clearly better" : "winning"}`;
}

/** From here on the engine's number says that one side has more than a small edge: about what a pawn is worth to it. */
const CLEAR = 400;

/**
 * What a side gains by its best line, in the words people use for it. A line that ends with something taken may be about to
 * give it back, so it is said only when the engine's number agrees; when the two don't, nothing is said.
 */
export function gain({ wins, score, mate }: Judged): string {
  if (mate !== undefined) return mate > 0 ? ", which mates" : "";
  if (wins <= 0) return ", which wins no material";
  if (score < CLEAR) return "";
  return wins === 1 ? ", which wins a pawn" : `, which wins material worth ${wins} pawns`;
}

/** Whether the side to move takes back what it is behind by: its line does so, and the engine doesn't think it worse off. */
export function takesBack(behind: number, { wins, score }: Judged): boolean {
  return wins >= behind && score > -100;
}
