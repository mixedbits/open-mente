import { verified } from "./decision.ts";
import { solve, type Question } from "./solver.ts";
import { spotAt } from "./spot.ts";
import { readTable } from "./table.ts";

// Only the acting seat's cards and public betting prefix enter the solver.
export function questionAt(block: string, step: number): Question | undefined {
  const table = readTable(block);
  if (table.drill) return;
  const { hand } = table;
  if (hand.frames[0]!.seats.length !== 2) return;
  const spot = spotAt(hand, step === -1 ? hand.frames.length - 1 : step, true);
  if (!spot || spot.hand.length !== 2 || spot.hand.includes("??")) return;
  const replay = verified(spot);
  if (!replay) return;
  const { start } = spot;
  return {
    small: replay.small,
    big: start.big,
    stack: Math.min(...spot.seats.map((s) => s.stack)),
    hand: spot.hand.join(""),
    board: start.board,
    moves: spot.streets.map((_, i) => start.moves.filter((m) => m.street === i).map((m) => m.move)),
  };
}

export async function advice(block: string, step: number, time: number, deep = false) {
  const question = questionAt(block, step);
  if (!question) return null;
  // The complete tree is large. Bound it to an opening decision or the first bet.
  if (deep && (question.board.length !== 3 || question.moves[1]!.some(move => move.startsWith("r")))) return null;
  const solved = await solve(question, time, deep);
  if (deep && solved?.betsTo !== 3) return null;
  if (!solved) return null;
  const assumptions =
    "Heads-up Hold’em, effective stacks, ranges inferred from bets since the blinds. " +
    (solved.street === 1 && solved.betsTo === 3
      ? "Includes river betting. "
      : solved.street
        ? "Flop model checks down the river. "
        : "") +
    (solved.rare < 0.1 ? "Rare line, uncertain ranges. " : "");
  const moves = solved.moves.map(
    (m) => `${m.move} ${(m.often * 100).toFixed(1)}% (${m.worth === null ? "unpriced" : m.worth.toFixed(2)})`,
  );
  return `Local solver for ${question.hand} on ${question.board.join("") || "preflop"}: ${assumptions}Frequency (chip EV vs folding), b/r amounts are totals: ${moves.join(", ")}. Estimated gap ${solved.off.toFixed(2)}% of pot.`;
}
