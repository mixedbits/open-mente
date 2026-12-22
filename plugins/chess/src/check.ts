import type { Position } from "figurefactory-chess/rules";
import { wrongPins } from "./claims.ts";
import { readBoard } from "./figure.ts";
import { boardsIn, fensIn, linesIn, playLine, startPosition, titleOf, withoutBoards, writeFen } from "./lines.ts";

/**
 * What the rules of chess say is wrong in a text a model wrote. Every board is played out. In the text itself only a
 * line from move 1 is played, from a position the text shows or the start of a game, and only once enough of its moves
 * have fitted is it blamed for the next: a line from the middle of a game, or about a board that is nowhere in the text,
 * could be about anything. A note that is itself wrong has a right text written again, so it is worse than none.
 */

const MOST_NOTES = 5;
/** How many moves must have fitted: more from the start of a game, which is only a guess at what the line starts from. */
const FITTED = { shown: 2, guessed: 4 };
/** The most moves played over the lines of a text, and past it nothing more is said: an answer in time comes first. */
const MOST_PLAYED = 2000;
/** A paragraph about a position it may only describe, not the start of a game. */
const ABOUT_POSITIONS = /\b(?:end(?:ing|game)s?|middle ?games?|puzzles?|positions?|diagrams?|structures?|races?|odds|960|kings? (?:and|on|against)|(?:pawns?|rooks?|queens?|knights?|bishops?) (?:on|against|endings?)|exchange on|to (?:move|play))\b/i;
/** A paragraph that may be about a move that can't be played, which is then no mistake of its writer's. */
const ABOUT_MISTAKES = /\b(?:illegal|impossible|cannot|can not|can['’]?t|(?:not|isn['’]t|never) (?:\w+ )?(?:allowed|legal|possible)|mistakes?|slips?|errors?|wrong|invalid|against the rules)\b/i;

export function check(text: string): { ok: true } | { ok: false; notes: string[] } {
  const notes: string[] = [];
  const prose = withoutBoards(text);
  /** Every position the text shows, on the way through its boards and lines too. */
  const passed: Position[] = fensIn(prose).map(({ is }) => is);
  const shown = new Map(fensIn(prose).map(({ is }) => [writeFen(is), is]));
  boardsIn(text).forEach(({ is: block }, k) => {
    const board = readBoard(block);
    const title = titleOf(block) || `number ${k + 1}`;
    notes.push(...board.wrong.map((wrong) => `The board "${title}": ${wrong}.`));
    if (!("script" in board)) return;
    shown.set(writeFen(board.positions[0]!), board.positions[0]!);
    passed.push(...playLine(board.positions[0]!, board.sans).positions);
    notes.push(...wrongPins([title, ...board.captions].join("\n"), board.positions, true));
  });
  const start = startPosition();
  shown.delete(writeFen(start));
  let room = MOST_PLAYED;
  for (const paragraph of prose.split(/\n[^\S\n]*\n/)) {
    if (ABOUT_MISTAKES.test(paragraph)) continue;
    for (const { is: line } of linesIn(paragraph)) {
      if (line.number !== 1) continue;
      const played: (ReturnType<typeof playLine> & { fitted: number })[] = [];
      for (const position of [start, ...shown.values()].filter(({ turn }) => turn === line.turn)) {
        played.push({ ...playLine(position, line.moves), fitted: position === start ? FITTED.guessed : FITTED.shown });
        room -= played.at(-1)!.sans.length + 1;
      }
      if (room < 0) break;
      const whole = played.filter(({ error }) => error === undefined);
      passed.push(...whole.flatMap(({ positions }) => positions));
      if (played.length === 0 || whole.length > 0) continue;
      const best = played.reduce((a, b) => (b.sans.length > a.sans.length ? b : a));
      if (best.sans.length < best.fitted || (best.fitted === FITTED.guessed && ABOUT_POSITIONS.test(paragraph)) || (line.loose && best.sans.length === line.moves.length - 1)) continue;
      // A numbered list of openings, not a game: "1. e4 e5", "2. e4 c5".
      if (line.moves.some((move, k) => k < best.sans.length && k % 2 === best.sans.length % 2 && move === line.moves[best.sans.length])) continue;
      notes.push(`In the line "${written(line.number, line.turn, line.moves)}": ${best.error}.`);
    }
  }
  notes.push(...wrongPins(prose, passed));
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
