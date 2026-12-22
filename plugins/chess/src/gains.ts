import type { Position } from "figurefactory-chess/rules";
import type { check } from "./check.ts";
import { written } from "./check.ts";
import { readBoard } from "./figure.ts";
import { judge, material, takesBack } from "./judge.ts";
import { boardsIn, fensIn, linesIn, playLine, startPosition, withoutBoards, writeFen } from "./lines.ts";

/**
 * A line a text says wins something, looked at one move further by the engine: 5. Nxe5 takes a pawn, and 5… Qd4 takes it
 * back. Only where a paragraph says so of a line that ends by taking something, and the note says what the engine found.
 */

type Checked = ReturnType<typeof check>;

const THINGS = "(?:pawns?|knight|bishop|rook|queen|piece|exchange|material|[a-h][1-8])";
const WINS = new RegExp(`\\b(?:wins?|winning|won|gains?|gaining|picks? up|nets?)\\b[^.!?\\n]{0,30}\\b${THINGS}\\b|\\b${THINGS} (?:falls|(?:is|was|has been) (?:now |really |simply )?won|won)\\b`, "i");
/** Said already, or said not to be so. What the note says is true either way, so nothing else keeps it back. */
const TAKEN_BACK = /\b(?:back|regains?|recovers?|temporar\w*|trap|compensation)\b|\b(?:n['’]t|not|never|no(?:thing)?|cannot)\b[^.!?\n]{0,15}\bwins?\b[^.!?\n]{0,12}\b(?:pawn|material)/i;
/** Lines looked at in one text: each takes the engine about a tenth of a second. */
const MOST_LINES = 4;

export async function checkGains(text: string, checked: Checked, until: number): Promise<Checked> {
  const prose = withoutBoards(text);
  const paragraphs = prose.split(/\n[^\S\n]*\n/);
  if (!paragraphs.some((paragraph) => WINS.test(paragraph))) return checked;
  const claims = claimsIn(paragraphs, knownIn(text, prose));
  if (claims.length === 0) return checked;
  const replies = await judge(claims.map(({ end }) => end), until - performance.now());
  const notes = claims.flatMap(({ moves, from, end }, k) => {
    const reply = replies[k];
    if (!reply) return [];
    // For the side that made the last move: ahead by the line, and no longer once the other has answered.
    const taken = (end.turn === "w" ? -1 : 1) * (material(end) - material(from));
    if (taken <= 0 || !takesBack(taken, reply) || text.includes(reply.sans[0]!.replace(/[+#]$/, ""))) return [];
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

/** The lines that end by taking something, in paragraphs that say something is won. */
function claimsIn(paragraphs: readonly string[], known: readonly Position[]): Claim[] {
  const claims = new Map<string, Claim>();
  for (const paragraph of paragraphs) {
    if (!WINS.test(paragraph) || TAKEN_BACK.test(paragraph)) continue;
    for (const { is: line } of linesIn(paragraph)) {
      if (!line.moves.at(-1)!.includes("x")) continue;
      for (const from of known.filter(({ turn, fullmove }) => turn === line.turn && fullmove === line.number)) {
        const { positions, sans, error } = playLine(from, line.moves);
        if (error !== undefined) continue;
        const end = positions.at(-1)!;
        claims.set(writeFen(end), { from, moves: sans, end });
        break;
      }
    }
  }
  return [...claims.values()].slice(0, MOST_LINES);
}

/** Every position the text shows on its boards, as FEN, or in its lines from move 1. */
function knownIn(text: string, prose: string): Position[] {
  const start = startPosition();
  const boards = boardsIn(text).flatMap(({ is }) => {
    const board = readBoard(is);
    return "script" in board ? playLine(board.positions[0]!, board.sans).positions : [];
  });
  const lines = linesIn(prose).slice(0, 20).flatMap(({ is }) => (is.number === 1 && is.turn === "w" ? playLine(start, is.moves).positions : []));
  return [...new Map([...fensIn(prose).map(({ is }) => is), ...boards, ...lines].map((position) => [writeFen(position), position])).values()];
}
