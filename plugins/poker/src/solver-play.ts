import { sizesOf } from "./games.ts";
import type { Method } from "./levels.ts";
import { chartMove, decide, streetRanges } from "./opponent.ts";
import type { View } from "./playout.ts";
import { legal, type State } from "./rules.ts";
import { solve, type Question, type Solved } from "./solver.ts";

interface Blinds {
  small: number;
  big: number;
  stack: number;
}
function allowed(state: State, move: string, calm: boolean) {
  const { call, raise } = legal(state)!;
  if (call ? move === "c" || move === "f" : move === "k") return true;
  const amount = Number(move.slice(1));
  return (
    !calm &&
    !!raise &&
    /^[br][1-9]\d*$/.test(move) &&
    move[0] === (Math.max(...state.paid) ? "r" : "b") &&
    amount >= raise.min &&
    amount <= raise.max
  );
}

/** Facing a solver reply, reject a stale pot, uncertain line, illegal
 * distribution or large gap. Sample the mix rather than always picking
 * its most frequent action, which would remove the solver’s bluffs. */
export function sampleSolution(state: State, result: Solved, random: () => number, calm: boolean) {
  const { street, moves, rare, off, pot } = result;
  if (street !== state.street || !(Math.abs(state.pot - pot) < 0.01) || !(rare >= 0.1 && off >= 0 && off <= 5)) return;
  let sum = 0;
  for (const { move, often } of moves) {
    if (!(often >= 0 && often <= 1) || (often > 0 && !allowed(state, move, calm))) return;
    sum += often;
  }
  if (Math.abs(sum - 1) > 0.001) return;
  let roll = random() * sum;
  return moves.find(({ often }) => (roll -= often) < 0)?.move;
}

/** A quick solve from the blinds often spends the turn/river budget on
 * the flop. Start those solves on their own street, with estimated public
 * ranges for both seats. The native solver itself accounts for this street. */
export function solverSpot({ state: s, hand }: View, blinds?: Blinds): Question {
  const sizes = sizesOf("holdem", s.stakes);
  const { small, big, stack } = blinds ?? { small: sizes.forced[0], big: sizes.forced[1], stack: sizes.stack };
  const common = { big, board: s.board, hand: hand.join("") };
  const moves = Array.from({ length: s.street + 1 }, (_, at) => s.moves.filter((m) => m.street === at).map((m) => m.move));
  if (s.street <= 1) return { ...common, small, stack, moves };
  return {
    ...common,
    pot: s.pot - s.paid[0] - s.paid[1],
    stack: Math.min(s.stacks[0] + s.paid[0], s.stacks[1] + s.paid[1]),
    moves: [moves[s.street]!],
    ranges: streetRanges(s),
  };
}

export async function solverPlay(
  view: View,
  random: () => number,
  calm: boolean,
  deadline: number,
  { ask = solve, blinds }: { ask?: typeof solve; blinds?: Blinds } = {},
): Promise<{ move: string; method: Method }> {
  const { state } = view;
  if (!state.street && (!blinds || (blinds.big === 2 && blinds.small === 1 && blinds.stack === 200))) {
    const move = chartMove(view, random);
    if (move && allowed(state, move, calm)) return { move, method: "chart" };
  }
  const left = deadline - performance.now();
  if (!calm && left > 250) {
    const result = await ask(solverSpot(view, blinds), Math.min(left, [1350, 4300, 2100, 1500][state.street]!)).catch(
      () => undefined,
    );
    const move = result && sampleSolution(state, result, random, calm);
    if (move) return { move, method: "solver" };
  }
  return { move: decide(view, random, calm), method: "estimate" };
}
