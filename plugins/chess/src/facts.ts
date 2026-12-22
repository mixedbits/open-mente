import { inCheck, type Position } from "figurefactory-chess/rules";
import { written } from "./check.ts";
import { readBoard } from "./figure.ts";
import { openingIn } from "./openings.ts";
import { gain, judge, passed, standing } from "./judge.ts";
import { seen } from "./sees.ts";
import { boardsIn, fensIn, legalMoves, type Line, linesIn, playLine, sanOf, startPosition, titleOf, unplayable, withoutBoards, writeFen } from "./lines.ts";

/**
 * What is true of the board a request is about, so that a model doesn't have to work it out: the last board, position or
 * line of moves in it, or the opening it names, and which that was (`of`). Nothing when there is none, or when what comes last can't be followed.
 */
export async function facts(text: string, until: number): Promise<Facts | null> {
  const last = lastShown(text);
  const position = last?.positions.at(-1);
  if (!last || !position || unplayable(position) !== undefined) return null;
  const legal = legalMoves(position);
  const check = inCheck(position);
  const state = legal.length === 0 ? (check ? "checkmate" : "stalemate") : check ? "check" : undefined;
  // The other side's best if it could move now is what it threatens.
  const [best, threat] = await judge([position, passed(position)], until - performance.now());
  return {
    of: last.of,
    position: writeFen(position),
    toMove: position.turn === "w" ? "White" : "Black",
    ...(state ? { state } : {}),
    ...(best ? { engine: `${standing(position, best)}. Best: ${best.line}` } : {}),
    ...(threat ? { threat: `${position.turn === "w" ? "Black" : "White"} to move here would play ${threat.line}${gain(threat)}` } : {}),
    ...seen(position),
    ...(legal.length ? { legalMoves: legal.map((move) => sanOf(position, move, legal)).join(" ") } : {}),
  };
}

export interface Facts {
  of: string;
  position: string;
  toMove: string;
  state?: string;
  /** What the chess engine says, where there is one for this computer. */
  engine?: string;
  threat?: string;
  attacked: string[];
  pinned: string;
  legalMoves?: string;
}

/** A game or a position, with every position on the way to where it stands. */
interface Shown {
  of: string;
  positions: Position[];
}

function lastShown(text: string): Shown | undefined {
  const prose = withoutBoards(text);
  const found: { at: number; next: (now: Shown | undefined) => Shown | undefined }[] = [
    ...boardsIn(text).map(({ at, is }) => ({ at, next: () => ofBoard(is) })),
    ...fensIn(prose).map(({ at, is }) => ({ at, next: () => ({ of: "the position given", positions: [is] }) })),
    ...linesIn(prose).map(({ at, is }) => ({ at, next: (now: Shown | undefined) => afterLine(now, is) })),
  ];
  const last = found.sort((a, b) => a.at - b.at).reduce<Shown | undefined>((now, { next }) => next(now), undefined);
  // Only where nothing longer than a move is written: a line that can't be followed is about something else.
  const opening = last || found.length > linesIn(prose).filter(({ is }) => is.moves.length < 2).length ? undefined : openingIn(prose);
  if (!opening) return last;
  return { of: `the ${opening.name}, after ${written(1, "w", opening.moves)}`, positions: playLine(startPosition(), opening.moves).positions };
}

function ofBoard(block: string): Shown | undefined {
  const board = readBoard(block);
  if (!("script" in board)) return undefined;
  const title = titleOf(block);
  return { of: `the board${title ? ` "${title.slice(0, 120)}"` : ""}, after its last move`, positions: playLine(board.positions[0]!, board.sans).positions };
}

function afterLine(now: Shown | undefined, line: Line): Shown | undefined {
  // One move alone is talk ("3. Bb5 is the main move"), and leaves what is shown as it is.
  if (line.moves.length < 2) return now;
  const known = now?.positions ?? [];
  const from = [
    ...known.filter(({ turn, fullmove }) => turn === line.turn && fullmove === line.number),
    // A puzzle's moves are often numbered from 1, whatever its position says.
    ...(line.number === 1 ? [...known.slice(0, 1), startPosition()].filter(({ turn }) => turn === line.turn) : []),
  ];
  // A line that fits nothing shown is taken from the start of a game, and that is said: it is a guess.
  for (const [k, position] of from.entries()) {
    const { positions, error } = playLine(position, line.moves);
    const guessed = line.number === 1 && line.turn === "w" && k === from.length - 1;
    if (error === undefined) return { of: `the text, after ${written(line.number, line.turn, line.moves)}${guessed ? ", if that is from the start of a game" : ""}`, positions: [...known.slice(0, Math.max(0, known.indexOf(position))), ...positions] };
  }
  // About a board that isn't known: the one before it is no longer what is asked about.
  return undefined;
}
