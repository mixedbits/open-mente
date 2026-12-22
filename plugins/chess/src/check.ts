import type { Position } from "figurefactory-chess/rules";
import { readBoard } from "./figure.ts";
import { boardsIn, fensIn, linesIn, playLine, startPosition, withoutBoards } from "./lines.ts";

/**
 * What the rules of chess say is wrong in a text a model wrote. Every board is played out. In the text itself only a
 * line from move 1 is played, from the start of a game or a position the text shows, and only once two of its moves
 * have fitted is it blamed for the next: a line from the middle of a game, or about a board that is nowhere in the text,
 * could be about anything. A note that is itself wrong has a right text written again, so it is worse than none.
 */

const MOST_NOTES = 5;
const FITTED = 2;
/** A paragraph that may be about a move that can't be played, which is then no mistake of its writer's. */
const ABOUT_MISTAKES = /\b(?:illegal|impossible|cannot|can not|can['’]?t|(?:not|isn['’]t|never) (?:\w+ )?(?:allowed|legal|possible)|mistakes?|slips?|errors?|wrong|invalid|against the rules)\b/i;

export function check(text: string): { ok: true } | { ok: false; notes: string[] } {
  const notes: string[] = [];
  const prose = withoutBoards(text);
  const starts: Position[] = [startPosition(), ...fensIn(prose).map(({ is }) => is)];
  boardsIn(text).forEach(({ is: block }, k) => {
    const board = readBoard(block);
    const title = /^\s*title\s*:\s*(.+?)\s*$/im.exec(block)?.[1] ?? `number ${k + 1}`;
    notes.push(...board.wrong.map((wrong) => `The board "${title}": ${wrong}.`));
    if ("script" in board) starts.push(board.positions[0]!);
  });
  for (const paragraph of prose.split(/\n[^\S\n]*\n/)) {
    if (ABOUT_MISTAKES.test(paragraph)) continue;
    for (const { is: line } of linesIn(paragraph)) {
      if (line.number !== 1) continue;
      const played = starts.filter(({ turn }) => turn === line.turn).map((position) => playLine(position, line.moves));
      if (played.length === 0 || played.some(({ error }) => error === undefined)) continue;
      const best = played.reduce((a, b) => (b.sans.length > a.sans.length ? b : a));
      if (best.sans.length < FITTED || (line.loose && best.sans.length === line.moves.length - 1)) continue;
      notes.push(`In the line "${written(line.number, line.turn, line.moves)}": ${best.error}.`);
    }
  }
  const found = [...new Set(notes)].slice(0, MOST_NOTES);
  return found.length ? { ok: false, notes: found } : { ok: true };
}

export function written(number: number, turn: "w" | "b", moves: readonly string[]): string {
  const late = turn === "b" ? 1 : 0;
  const words = moves.slice(0, 16).map((move, k) => {
    const ply = k + late;
    if (ply % 2 === 0) return `${number + ply / 2}. ${move}`;
    return k === 0 ? `${number}… ${move}` : move;
  });
  return words.join(" ") + (moves.length > 16 ? " …" : "");
}
