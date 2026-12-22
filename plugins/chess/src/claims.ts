import type { Position } from "figurefactory-chess/rules";
import { squareOf } from "figurefactory-chess/rules";
import { pinsIn } from "./sees.ts";

/**
 * What a text says of a board that the board itself can answer. Only a plain statement that a named piece on a named
 * square is pinned, and only when a position shown has that piece there and it is pinned in none of them.
 */

const KINDS: Readonly<Record<string, string>> = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q" };
const PINNED = /\b(?:pin|pins|pinned|pinning)\b(?!-)/i;
/** Said of what may be, was, or isn't: not a claim about the board shown. */
const MAY_BE = /\b(?:if|unless|would|could|can|may|might|becomes?|will|not|no|never|without|avoids?|breaks?|un-?pin\w*|threat\w*|escape\w*|until|so-called|illusion|looks?|seems?)\b|n['’]t\b|\?/i;
/** Said of a position after moves the text may only name. */
const ELSEWHERE = /\b(?:after|once|when|before|then|later|variations?|lines?|defen[cs]es?)\b|\d\.{1,3}\s*[KQRBNOa-h]/i;
const PIECE = "(?:(?:white|black)(?:['’]s)? )?(?:(pawn|knight|bishop|rook|queen)(?: (?:on|at))? ([a-h][1-8])|([a-h][1-8])[- ](pawn|knight|bishop|rook|queen)|([NBRQ])([a-h][1-8]))\\b";
/** The three ways it is said outright: "pins the knight on c6", "the pinned knight on c6", "the knight on c6 is pinned". */
const SAID = [
  new RegExp(`\\bpin(?:s|ning) (?:down )?(?:the )?${PIECE}`, "i"),
  new RegExp(`\\bpinned ${PIECE}`, "i"),
  new RegExp(`\\b${PIECE} (?:is|stays|remains)(?: (?:now|still|already|also|absolutely|therefore))? pinned\\b`, "i"),
];
const LETTERS: Readonly<Record<string, string>> = { N: "knight", B: "bishop", R: "rook", Q: "queen" };

/** The piece a sentence says outright is pinned. */
function pinnedPiece(sentence: string): { name: string; square: string } | undefined {
  for (const way of SAID) {
    const found = way.exec(sentence);
    if (!found) continue;
    const [, name, square, square2, name2, letter, square3] = found;
    return { name: (name ?? name2 ?? LETTERS[letter!.toUpperCase()]!).toLowerCase(), square: (square ?? square2 ?? square3)!.toLowerCase() };
  }
  return undefined;
}

export function wrongPins(text: string, positions: readonly Position[], ofBoard = false): string[] {
  if (!PINNED.test(text)) return [];
  const sentences = text.replace(/[*_`]+/g, "").split(/(?<=[!?;:]|[^\d.]\.)\s+|\n+/);
  return sentences.flatMap((sentence) => {
    if (!PINNED.test(sentence) || MAY_BE.test(sentence) || (!ofBoard && ELSEWHERE.test(sentence))) return [];
    const said = pinnedPiece(sentence);
    const square = said && squareOf(said.square);
    if (!said || square === undefined) return [];
    const there = positions.filter(({ board }) => board[square]?.toLowerCase() === KINDS[said.name]);
    if (there.length === 0 || there.some(({ board }) => pinsIn(board).some((pin) => pin.square === square))) return [];
    return [`The ${said.name} on ${said.square} isn't pinned in any position shown: a pinned piece stands right between its attacker and a more valuable piece of its own side, with nothing else in between.`];
  });
}
