import { inCheck, type Position, unplayable } from "figurefactory-chess/rules";
import { written } from "./check.ts";
import { bestLines, type Line } from "./engine.ts";
import { legalMoves, playLine } from "./lines.ts";

/** What the engine says of a position, in moves and in what is won or lost by them: its own numbers mean nothing to a reader. */

const WORTH: Readonly<Record<string, number>> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
/** The most moves of a line that are told. What it wins is counted over these alone, so that a reader can see it. */
const TOLD = 6;
/** The engine's number for a small edge, and for about what a pawn is worth to it (about four times a person's count). */
const EDGE = 180;
const CLEAR = 400;
/** Having the move twice is worth something too; past this the side is winning something, though its line doesn't show it. */
const NOTHING_WON = 300;

/** What White's pieces are worth more than Black's, in pawns. */
export function material({ board }: Position): number {
  return board.reduce((sum, piece) => sum + (piece === undefined ? 0 : (WORTH[piece.toLowerCase()] ?? 0) * (piece < "a" ? 1 : -1)), 0);
}

export interface Judged {
  /** The best line, as people write it, up to where the taking has stopped. */
  line: string;
  sans: string[];
  /** What the side to move gains by that line (below 0: loses), in pawns. */
  wins: number;
  mate: number | undefined;
  score: number;
}

function judged(position: Position, line: Line): Judged | undefined {
  const { positions, sans } = playLine(position, line.moves.slice(0, TOLD + 1));
  if (sans.length === 0) return undefined;
  const takes = (k: number): boolean => sans[k]!.includes("x");
  // A line cut off in the middle of an exchange would seem to win what is taken back next.
  let end = Math.min(TOLD, sans.length);
  while (end > 1 && takes(end - 1) && (end === sans.length || takes(end))) end--;
  return {
    line: written(position.fullmove, position.turn, sans.slice(0, end)),
    sans: sans.slice(0, end),
    wins: (position.turn === "w" ? 1 : -1) * (material(positions[end]!) - material(position)),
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

/** The same board with the other side to move: what is threatened is what they would do. Nothing when the game is over or a king is in check. */
export function passed(position: Position): Position | undefined {
  if (inCheck(position) || !playable(position)) return undefined;
  return { ...position, turn: position.turn === "w" ? "b" : "w", enPassant: undefined, fullmove: position.fullmove + (position.turn === "b" ? 1 : 0) };
}

/** How the game stands, in words. It is a short look, and said to be one: a study can hide a win from it. */
export function standing({ turn }: Position, { score, mate }: Judged): string {
  const better = (score > 0) === (turn === "w") ? "White" : "Black";
  if (mate !== undefined) return `${better} mates in ${Math.abs(mate)}`;
  const size = Math.abs(score);
  return `at a short look, ${size < EDGE ? "about level" : `${better} is ${size < CLEAR ? "a little better" : size < 900 ? "clearly better" : "winning"}`}`;
}

/** What a side gains by its line, said only when the line and the engine's number agree; when they don't, nothing is said. */
export function gain({ wins, score, mate }: Judged): string {
  if (mate !== undefined) return mate > 0 ? ", which mates" : "";
  if (wins <= 0) return score < NOTHING_WON ? ", which wins no material" : "";
  if (score < CLEAR) return "";
  return wins === 1 ? ", which wins a pawn" : ", which wins material";
}

/** Whether the side to move takes back, in the moves told, what it is behind by, and isn't worse off for it. */
export function takesBack(behind: number, { wins, score }: Judged): boolean {
  return wins >= behind && score > -100;
}
