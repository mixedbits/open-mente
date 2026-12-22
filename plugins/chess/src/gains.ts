import type { Position } from "figurefactory-chess/rules";
import type { check } from "./check.ts";
import { written } from "./check.ts";
import { readBoard } from "./figure.ts";
import { judge, material, takesBack } from "./judge.ts";
import { boardsIn, fensIn, linesIn, playLine, startPosition, withoutBoards, writeFen } from "./lines.ts";

/**
 * A line a text says wins something, looked at one move further by the engine: 5. Nxe5 takes a pawn, and 5… Qd4 takes it
 * back. Only where the sentence that ends the line says so, of the side that played its last move, and only when it is
 * plain which position the line starts from.
 */

type Checked = ReturnType<typeof check>;

const THING = "(?:pawn(?! (?:end|maj|cent|struc|chain|storm|break|move))|knight|bishop|rook|queen|piece|exchange(?! var)|material)";
/** "wins a pawn", "has won the e5 pawn", "the pawn is won". */
const WINS = new RegExp(`\\b(?:wins|winning|won|win|picks up|nets) (?:(?:a|an|the|one|whole|clear|clean|full|extra|free|black['’]s|white['’]s|[a-h][1-8]|[a-h]-?) ?){0,4}${THING}\\b|\\b${THING} (?:on [a-h][1-8] )?(?:is|was|has been) (?:now |really |simply )?won\\b`, "i");
/** Not a claim, or one that goes on to say itself that it doesn't last. */
const NO_CLAIM = /\b(?:back|regains?|recovers?|recaptur\w*|temporar\w*|moment|trap|compensation|seems?|looks?|appears?|each|both|nobody|no one|hopes?|wants?|tries|later|not|never|cannot|no|nothing|if|would|could|might|unless)\b|n['’]t\b/i;
/** Lines looked at in one text, for the time it takes. */
const MOST_LINES = 4;

export async function checkGains(text: string, checked: Checked, until: number): Promise<Checked> {
  const prose = withoutBoards(text);
  if (!WINS.test(prose)) return checked;
  const claims = claimsIn(text, prose);
  if (claims.length === 0) return checked;
  const replies = await judge(claims.map(({ end }) => end), until - performance.now());
  const notes = claims.flatMap(({ moves, from, end }, k) => {
    const reply = replies[k];
    // For the side that made the last move: ahead by the line, and no longer once the other has answered.
    const taken = (end.turn === "w" ? -1 : 1) * (material(end) - material(from));
    if (!reply || taken <= 0 || !takesBack(taken, reply) || text.includes(reply.sans[0]!.replace(/[+#]$/, ""))) return [];
    return [`After ${written(from.fullmove, from.turn, moves)} the engine plays ${reply.line}, which takes back what was won: the line wins no material in the end.`];
  });
  if (notes.length === 0) return checked;
  return { ok: false, notes: [...(checked.ok ? [] : checked.notes), ...new Set(notes)].slice(0, 5) };
}

interface Claim {
  from: Position;
  moves: string[];
  end: Position;
}

/** The rest of the sentence a line stands in; the next one, when the line ends its own. */
function sentenceAfter(text: string, at: number): string {
  const rest = text.slice(at, at + 400).split(/\n[^\S\n]*\n/)[0]!.replace(/[*_`]/g, "");
  const [, own, next = ""] = /^([^.!?;]*[.!?;]?)\s*([^.!?;]*[.!?;]?)/.exec(rest)!;
  return /[a-z]/i.test(own!) ? own! : next;
}

/** The lines that end by taking something and are said to win it, each from the one position it can be about. */
function claimsIn(text: string, prose: string): Claim[] {
  const claims = new Map<string, Claim>();
  const known = knownIn(text, prose);
  /** Where the line before ended, on the board when that is known, and in the text. */
  let last: { position?: Position; to: number } | undefined;
  for (const { at, is: line } of linesIn(prose)) {
    // "4. Bxc6 dxc6, and then 5. Nxe5": a line goes on from the one before it in its paragraph, when it can.
    const before = last && !/\n[^\S\n]*\n/.test(prose.slice(last.to, at)) ? last : undefined;
    last = { to: line.to };
    // After one that couldn't be placed, this one can't be either, unless it starts a game.
    if (before && !before.position && line.number !== 1) continue;
    const places = [before?.position ? [before.position] : [], [...known.values()]].map((all) => all.filter(({ turn, fullmove }) => turn === line.turn && fullmove === line.number));
    const from = places.find((all) => all.some((position) => playLine(position, line.moves).error === undefined)) ?? [];
    const played = from.map((position) => ({ position, ...playLine(position, line.moves) })).filter(({ error }) => error === undefined);
    // It fits more than one position shown: which is meant can't be told.
    if (played.length !== 1) continue;
    const { position, positions, sans } = played[0]!;
    for (const on of positions) known.set(writeFen(on), on);
    const end = positions.at(-1)!;
    last = { position: end, to: line.to };
    if (!sans.at(-1)!.includes("x")) continue;
    const said = sentenceAfter(prose, line.to);
    const claim = WINS.exec(said);
    if (!claim || NO_CLAIM.test(said) || said.endsWith("?")) continue;
    const winner = [...said.slice(0, claim.index).matchAll(/\b(white|black)\b(?!['’]s)/gi)].at(-1)?.[1]!.toLowerCase();
    if (winner !== undefined && winner !== (end.turn === "w" ? "black" : "white")) continue;
    claims.set(writeFen(end), { from: position, moves: sans, end });
  }
  return [...claims.values()].slice(0, MOST_LINES);
}

/** Every position the text shows on its boards, as FEN, or in its lines from move 1. */
function knownIn(text: string, prose: string): Map<string, Position> {
  const boards = boardsIn(text).flatMap(({ is }) => {
    const board = readBoard(is);
    return "script" in board ? playLine(board.positions[0]!, board.sans).positions : [];
  });
  return new Map([startPosition(), ...fensIn(prose).map(({ is }) => is), ...boards].map((position) => [writeFen(position), position]));
}
