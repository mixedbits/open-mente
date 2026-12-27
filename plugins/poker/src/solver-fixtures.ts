import { handOf, played } from "./rules.ts";

/** Fixed turn and river spots for the native solver's repeatable check. */
export interface SolverFixture {
  name: string;
  log: string;
  cards: string;
  street: 2 | 3;
}

export const SOLVER_FIXTURES: readonly SolverFixture[] = [
  { name: "turn: paired board, facing a bet", log: "r5 c k b6 c k b12", cards: "Kc Ks Ah Ad Ac 3s 4h Jd Qd", street: 2 },
  { name: "turn: button check-raises", log: "r5 c k b6 c k", cards: "Qh Qd Ah Ad Ac 3s 4h Jd Qd", street: 2 },
  { name: "turn: second pair on a dry board", log: "r5 c k b6 c k b12", cards: "Qh Qd Ks Kc Ah Ad Ac 3s 4h", street: 2 },
  { name: "river: checked to the button", log: "c k k k k k k", cards: "7c 2h Js Jd 2c 7d Jh 3s 4h", street: 3 },
  { name: "river: top pair after a checked turn", log: "r5 c k k k k k", cards: "Kc Qd Ah Ad Ac 3s 4h Jd 9d", street: 3 },
  { name: "river: top pair on a paired board", log: "c k k k k k k", cards: "Ks Qs 2c 3s Kc Qd 8h Td 6d", street: 3 },
];

/** The public state and acting hand of a fixture. */
export function solverFixtureView(fixture: SolverFixture) {
  const deal = { game: "holdem" as const, isButton: true, cards: fixture.cards.split(" "), log: fixture.log.split(" ") };
  const state = played(deal);
  if (!state || state.end || state.street !== fixture.street || state.toAct === undefined)
    throw Error(`Fixture ${fixture.name} doesn't reach the expected decision.`);
  const seat = state.toAct;
  return { state, seat, hand: handOf(deal, state, seat), thrown: [] };
}
