import { nameOf, type Piece, type Position } from "figurefactory-chess/rules";

/** What stands how on a board: what attacks what, what defends it, and what is pinned. Counted from the board, never judged. */

const NAMES: Readonly<Record<string, string>> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
/** What a piece is worth, only to say which of two is worth more. */
const WORTH: Readonly<Record<string, number>> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const JUMPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const;

type Board = Position["board"];
const isWhite = (piece: Piece): boolean => piece < "a";
const kindOf = (piece: Piece): string => piece.toLowerCase();

export function pieceName(board: Board, square: number): string {
  return `${NAMES[kindOf(board[square]!)]} ${nameOf(square)}`;
}

function step(square: number, files: number, ranks: number): number | undefined {
  const [file, rank] = [(square & 7) + files, (square >> 3) + ranks];
  return file < 0 || file > 7 || rank < 0 || rank > 7 ? undefined : 8 * rank + file;
}

/** The first piece from a square in one direction. */
function firstFrom(board: Board, square: number, files: number, ranks: number): number | undefined {
  let at = step(square, files, ranks);
  while (at !== undefined && board[at] === undefined) at = step(at, files, ranks);
  return at;
}

function slides(piece: Piece, files: number, ranks: number): boolean {
  return kindOf(piece) === "q" || kindOf(piece) === (files === 0 || ranks === 0 ? "r" : "b");
}

/** The pieces of one side that go to a square, their own standing there or not. */
export function reaching(board: Board, square: number, white: boolean): number[] {
  const found: number[] = [];
  const add = (at: number | undefined, kinds: string): void => {
    const piece = at === undefined ? undefined : board[at];
    if (piece !== undefined && isWhite(piece) === white && kinds.includes(kindOf(piece))) found.push(at!);
  };
  for (const files of [-1, 1]) add(step(square, files, white ? -1 : 1), "p");
  for (const [files, ranks] of JUMPS) add(step(square, files, ranks), "n");
  for (const [files, ranks] of [...STRAIGHT, ...DIAGONAL]) {
    add(step(square, files, ranks), "k");
    add(firstFrom(board, square, files, ranks), files === 0 || ranks === 0 ? "rq" : "bq");
  }
  return found;
}

export interface Pin {
  square: number;
  by: number;
  /** What stands behind it, worth more than it. */
  to: number;
}

/** Every piece that stands in line between a piece attacking it and one of its own side worth more. */
export function pinsIn(board: Board): Pin[] {
  const pins: Pin[] = [];
  board.forEach((piece, square) => {
    if (piece === undefined) return;
    for (const [files, ranks] of [...STRAIGHT, ...DIAGONAL]) {
      const by = firstFrom(board, square, files, ranks);
      const to = firstFrom(board, square, -files, -ranks);
      if (by === undefined || to === undefined) continue;
      const [attacker, behind] = [board[by]!, board[to]!];
      if (isWhite(attacker) === isWhite(piece) || isWhite(behind) !== isWhite(piece) || !slides(attacker, files, ranks)) continue;
      // To the king it can't leave the line; to another piece it would only cost more than the attacker is worth.
      const worth = WORTH[kindOf(behind)]!;
      if (worth > WORTH[kindOf(piece)]! && (kindOf(behind) === "k" || worth > WORTH[kindOf(attacker)]!)) pins.push({ square, by, to });
    }
  });
  return pins;
}

/** Whether a piece stands in line between an attacker and any piece of its own side but a pawn: a pin in the widest sense people use. */
export function mayBePinned(board: Board, square: number): boolean {
  const piece = board[square]!;
  return [...STRAIGHT, ...DIAGONAL].some(([files, ranks]) => {
    const [by, to] = [firstFrom(board, square, files, ranks), firstFrom(board, square, -files, -ranks)];
    return by !== undefined && to !== undefined && isWhite(board[by]!) !== isWhite(piece) && isWhite(board[to]!) === isWhite(piece) && kindOf(board[to]!) !== "p" && slides(board[by]!, files, ranks);
  });
}

export const NOT_PINNED = "nothing, to the king or to a piece worth more than its attacker";
const MOST_ATTACKED = 14;
const MOST_PINS = 6;
/** The first of a list, and how many more there are: a list cut short in silence would be taken for all of it. */
function firstOf(list: string[], most: number): string[] {
  return list.length > most ? [...list.slice(0, most), `and ${list.length - most} more`] : list;
}

/** What a writer would otherwise have to work out: what is attacked, by what, what defends it, and what is pinned. */
export function seen({ board }: Position): { attacked: string[]; pinned: string } {
  const attacked = board.flatMap((piece, square) => {
    if (piece === undefined || kindOf(piece) === "k") return [];
    const attackers = reaching(board, square, !isWhite(piece));
    if (attackers.length === 0) return [];
    const names = (squares: number[]): string => squares.map((at) => pieceName(board, at)).join(" and ");
    const defenders = reaching(board, square, isWhite(piece));
    return [`${isWhite(piece) ? "White" : "Black"} ${pieceName(board, square)}: by ${names(attackers)}; defended by ${defenders.length ? names(defenders) : "nothing"}`];
  });
  const pins = pinsIn(board).map(({ square, by, to }) => `${pieceName(board, square)} to ${pieceName(board, to)} by ${pieceName(board, by)}`);
  return { attacked: firstOf(attacked, MOST_ATTACKED), pinned: firstOf(pins, MOST_PINS).join("; ") || NOT_PINNED };
}

