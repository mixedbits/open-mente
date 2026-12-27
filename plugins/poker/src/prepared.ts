import tables from "./flops.json" with { type: "json" };
import type { Question, Solved } from "./solver.ts";

interface Prepared {
  spot: Omit<Question, "hand"> & { small: number };
  solved: Omit<Solved, "moves"> & { moves: Pick<Solved["moves"][number], "move" | "all">[] };
  hands: Partial<Record<string, number[][]>>;
}

// Suit names and the order of cards within the flop or hand do not affect play.
// Each prepared flop has three distinct ranks. Keep every suit relationship,
// including the two remaining suits on a two-tone board.
function mapped(board: readonly string[], hand: string, target: readonly string[]) {
  const suits = new Map<string, string>();
  for (const card of board) {
    const other = target.find((t) => t[0] === card[0]);
    if (!other) return;
    if (suits.has(card[1]!) && suits.get(card[1]!) !== other[1]) return;
    suits.set(card[1]!, other[1]!);
  }
  if (suits.size !== new Set(suits.values()).size) return;
  const spare = [..."cdhs"].filter((s) => ![...suits.values()].includes(s));
  for (const s of "cdhs") if (!suits.has(s)) suits.set(s, spare.pop()!);
  return hand[0]! + suits.get(hand[1]!) + hand[2]! + suits.get(hand[3]!);
}

export function prepared(q: Question): Solved | undefined {
  if (!("small" in q) || q.ante || q.board.length !== 3 || q.hand.length !== 4) return;
  for (const { spot, solved, hands } of tables as Prepared[]) {
    const scale = q.big / spot.big;
    if (q.small !== scale * spot.small || q.stack !== scale * spot.stack) continue;
    const scaled = (move: string) => (/^[br]/.test(move) ? move[0]! + String(Number(move.slice(1)) * scale) : move);
    if (JSON.stringify(q.moves) !== JSON.stringify(spot.moves.map((row) => row.map(scaled)))) continue;
    const hand = mapped(q.board, q.hand, spot.board);
    if (!hand) continue;
    const pair = hands[hand] ?? hands[hand.slice(2) + hand.slice(0, 2)];
    if (!pair) continue;
    const [freq, ev] = pair;
    const zero = solved.moves[0]!.move === "f" ? ev![0]! : 0;
    // The guide faces a pot-sized bet. GTOpen raises by 70% of the
    // pot after calling. Scale before rounding to the nearest chip.
    const bet = Number(spot.moves[1]![0]!.slice(1));
    const raiseTo = bet + 0.7 * (solved.pot + bet);
    const moves = solved.moves.map(({ move, all }, i) => ({
      move: move.startsWith("r") ? "r" + Math.round(raiseTo * scale) : scaled(move),
      all,
      often: freq![i]!,
      worth: (ev![i]! - zero) * scale,
    }));
    if (moves.some((m) => /^[br]/.test(m.move) && !Number.isInteger(Number(m.move.slice(1))))) continue;
    if (Math.abs(moves.reduce((sum, m) => sum + m.often, 0) - 1) > 0.001) continue;
    return { ...solved, moves, pot: solved.pot * scale };
  }
}
