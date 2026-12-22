import { type Position, squareOf } from "figurefactory-chess/rules";
import { mayBePinned } from "./sees.ts";

/**
 * What a board's own captions say of it that the board can answer: that a piece is pinned. Only there is it certain which
 * position is meant. In running text it isn't: a pin may be in a line the text only names, or be denied a sentence later.
 */

const KINDS: Readonly<Record<string, string>> = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q" };
const LETTERS: Readonly<Record<string, string>> = { N: "knight", B: "bishop", R: "rook", Q: "queen" };
const PIECE = "(?:(?:white|black)(?:['’]s)? )?(?:(pawn|knight|bishop|rook|queen)(?: (?:on|at))? ([a-h][1-8])|([a-h][1-8])[- ](pawn|knight|bishop|rook|queen)|([NBRQ])([a-h][1-8]))\\b";
/** The ways it is said outright: "pins the knight on c6", "the pinned knight on c6", "The knight on c6 is pinned". */
const SAID = [new RegExp(`\\bpins (?:the )?${PIECE}`, "i"), new RegExp(`\\bpinned ${PIECE}`, "i"), new RegExp(`^(?:the )?${PIECE} is pinned\\b`, "i")];
/** Said of what may be, was, isn't, or is in another position: nothing the board shown can answer. */
const ELSEWHERE = /\b(?:if|unless|would|could|can|may|might|becomes?|will|not|no|never|neither|nor|without|avoids?|breaks?|threat\w*|until|so-called|looks|seems?|after|once|when\w*|before|then|next|later|with|soon|moment|ideas?|plans?|wants?|imagine|suppose|variations?|lines?|defen[cs]es?|mistakes?|wrong|false|true|myth|think|believes?|sa(?:y|ys|id)|claims?|only|formerly)\b|n['’]t\b|\?/i;

export function wrongPins(captions: readonly string[], positions: readonly Position[]): string[] {
  return captions.flatMap((caption) => caption.split(/(?<=[.!?])\s+/)).flatMap((sentence) => {
    if (ELSEWHERE.test(sentence)) return [];
    const found = SAID.map((way) => way.exec(sentence)).find((each) => each !== null);
    if (!found) return [];
    // Another square named, but as where a piece stands, may be a move that isn't on the board yet.
    if (/[a-h][1-8]/i.test(sentence.replace(found[0], "").replace(/\b(?:on|at) [a-h][1-8]\b/gi, ""))) return [];
    const [, name, square, square2, name2, letter, square3] = found;
    const piece = (name ?? name2 ?? LETTERS[letter!.toUpperCase()]!).toLowerCase();
    const at = squareOf(square ?? square2 ?? square3!)!;
    const there = positions.filter(({ board }) => board[at]?.toLowerCase() === KINDS[piece]);
    if (there.length === 0 || there.some(({ board }) => mayBePinned(board, at))) return [];
    return [`"${sentence.slice(0, 120)}": the ${piece} on ${(square ?? square2 ?? square3!).toLowerCase()} isn't pinned on this board. A pinned piece stands between its attacker and a better piece of its own side, with nothing else in between, not even a pawn.`];
  });
}
