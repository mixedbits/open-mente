import type { Game } from "./games.ts";
import type { Move, Seat } from "./rules.ts";

export const levels = {
  beginner: "Beginner",
  standard: "Standard",
  adaptive: "Adaptive",
  gto: "GTO study",
} as const;
export type Level = keyof typeof levels;
export const isLevel = (value: unknown): value is Level => typeof value === "string" && Object.hasOwn(levels, value);
/** GTO study needs the solver, and Adaptive an opponent that uses what it has seen. */
export const isOffered = (level: Level, game: Game) => (level === "gto" ? game === "holdem" : level !== "adaptive" || game !== "omaha8");
export const methods = { chart: "Opening chart", solver: "Local solver", estimate: "EV fallback" };
export type Method = keyof typeof methods;

// Count only public betting opportunities. Facing a blind isn't facing a raise.
export interface Counts {
  faced: number;
  folds: number;
  leads: number;
  bets: number;
}
export interface Reads {
  pre: Counts;
  post: Counts;
}
const empty = (): Counts => ({ faced: 0, folds: 0, leads: 0, bets: 0 });

export function readCounts(value: Reads): Reads {
  function checked(c: Counts) {
    const { faced, folds, leads, bets } = c;
    if (
      ![faced, folds, leads, bets].every((n) => Number.isInteger(n) && n >= 0 && n <= 1000) ||
      folds > faced ||
      bets > leads
    )
      throw Error("Invalid opponent history.");
    return { faced, folds, leads, bets };
  }
  return { pre: checked(value.pre), post: checked(value.post) };
}

/** Add a finished hand once, on departure. An undo or replay cannot teach the same pattern twice. */
export function observe(previous: Reads | undefined, moves: readonly Move[], learner: Seat = 0): Reads {
  const reads = previous ? readCounts(previous) : { pre: empty(), post: empty() };
  for (const { seat, street, raises, move } of moves) {
    if (seat !== learner || move[0] === "d") continue;
    const c = street ? reads.post : reads.pre;
    if (raises) {
      if (c.faced >= 1000) {
        c.faced = 500;
        c.folds = Math.round(c.folds / 2);
      }
      c.faced++;
      if (move === "f") c.folds++;
    } else {
      if (c.leads >= 1000) {
        c.leads = 500;
        c.bets = Math.round(c.bets / 2);
      }
      c.leads++;
      if (/^[br]/.test(move)) c.bets++;
    }
  }
  return reads;
}

/** Shrink observed frequencies towards a neutral opponent, especially early in a session. */
export function tendencies(c: Counts = empty()) {
  return {
    folding: (c.folds - 0.4 * c.faced) / (c.faced + 12),
    aggression: (c.bets - 0.45 * c.leads) / (c.leads + 12),
  };
}
