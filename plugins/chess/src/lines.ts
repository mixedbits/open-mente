import { legalMoves, type Position, play, readFen, sanOf, START, unplayable, writeFen } from "figurefactory-chess/rules";

/** Finding the chess in a text: its boards, its positions, and the lines of moves written with their numbers. */

const BLOCK = /^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
const FEN = /(?<![\w/])(?:[1-8pnbrqk]{1,8}\/){7}[1-8pnbrqk]{1,8} [wb] (?:-|[kq]{1,4}) (?:-|[a-h][36])(?: \d{1,3} \d{1,3})?/gi;
const SAN = "(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?[!?]{0,2}";
/** One word of a line: a move's number, or a move. */
const NUMBER = /(\d{1,3})(\.{1,3}|…)/y;
const MOVE = new RegExp(`${SAN}(?![\\w=/-])`, "y");
/** What may stand between two words of a line: no blank line, and a comma only before a number ("2. Nf3, e5 is weak" is prose). */
const BETWEEN = /(?:[^\S\n]|\n(?![^\S\n]*\n)|[,;](?=\s*\d))*/y;

const most = { boards: 24, fens: 24, lines: 60, plies: 200 };

export interface Found<T> {
  /** Where in the text it starts. */
  at: number;
  is: T;
}

/** The boards in a text, as their blocks. */
export function boardsIn(text: string): Found<string>[] {
  return [...text.matchAll(BLOCK)].map((found) => ({ at: found.index, is: found[1]! })).filter(({ is }) => /^[^\S\n]*kind[^\S\n]*:[^\S\n]*chess\.board[^\S\n]*$/im.test(is)).slice(0, most.boards);
}

export function titleOf(block: string): string {
  return /^[^\S\n]*title[^\S\n]*:(.*)$/im.exec(block)?.[1]!.trim() ?? "";
}

/** The same length in blanks, so that everything else stays where it is. */
function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

export function withoutBoards(text: string): string {
  return text.replace(BLOCK, blank);
}

export function fensIn(text: string): Found<Position>[] {
  return [...text.matchAll(FEN)].slice(0, most.fens).flatMap((found) => {
    const read = readFen(found[0]);
    return read.ok ? [{ at: found.index, is: read.position }] : [];
  });
}

export interface Line {
  /** The number it starts at, and who moves first. */
  number: number;
  turn: "w" | "b";
  moves: string[];
  /** Its last word may be a square that a sentence goes on about: "2. Nf3 e5 is attacked". */
  loose: boolean;
  /** Where in the text it ends. */
  to: number;
}

/**
 * The lines of moves in a text, each from its first number: "1. e4 e5 2. Nf3". Other lines and comments, in brackets,
 * are read past. A line ends where the numbers no longer follow, so a list of first moves ("1. e4", "2. d4") is not
 * taken for a game.
 */
export function linesIn(text: string): Found<Line>[] {
  const lines: Found<Line>[] = [];
  let plain = text.replace(/\{[^{}]*\}/g, blank);
  for (let deep = 0; deep < 3; deep++) plain = plain.replace(/\([^()]*\)/g, blank);
  // Marks of emphasis round a move are not part of it.
  plain = plain.replace(/[*_`]/g, " ");
  const read = (word: RegExp, at: number): RegExpExecArray | null => ((word.lastIndex = at), word.exec(plain));
  const starts = /(?<![\w.])\d{1,3}(?:\.{1,3}|…)(?=[^\S\n]*[KQRBNOa-h0])/g;
  let start: RegExpExecArray | null;
  while ((start = starts.exec(plain)) !== null && lines.length < most.lines) {
    let at = start.index;
    const first = read(NUMBER, at)!;
    const line: Line = { number: Number(first[1]), turn: first[2] === "." ? "w" : "b", moves: [], loose: false, to: 0 };
    let ply = 2 * line.number + (line.turn === "w" ? 0 : 1);
    at += first[0].length;
    while (line.moves.length < most.plies) {
      const word = at + read(BETWEEN, at)![0].length;
      const number = read(NUMBER, word);
      if (number) {
        if (2 * Number(number[1]) + (number[2] === "." ? 0 : 1) !== ply) break;
        at = word + number[0].length;
        continue;
      }
      const move = read(MOVE, word);
      if (!move) break;
      line.moves.push(move[0]);
      ply++;
      at = word + move[0].length;
    }
    if (line.moves.length > 0) {
      line.loose = /^[a-h][1-8]$/.test(line.moves.at(-1)!) && /^\s+[a-z]{2}/.test(plain.slice(at, at + 12));
      line.to = at;
      lines.push({ at: start.index, is: line });
    }
    starts.lastIndex = Math.max(at, start.index + start[0].length);
  }
  return lines;
}

/** Plays moves on from a position: every position on the way, and why it stopped if it did. */
export function playLine(from: Position, moves: readonly string[]): { positions: Position[]; sans: string[]; error?: string } {
  const positions = [from];
  const sans: string[] = [];
  for (const move of moves) {
    const played = play(positions.at(-1)!, move);
    if (!played.ok) return { positions, sans, error: played.error };
    positions.push(played.position);
    sans.push(played.san);
  }
  return { positions, sans };
}

export function startPosition(): Position {
  const read = readFen(START);
  if (!read.ok) throw new Error("the start of a game can't be read");
  return read.position;
}

export { legalMoves, sanOf, unplayable, writeFen };
