import { deck } from "./equity.ts";
import { handOf, played } from "./rules.ts";

/** Fixed turn and river spots for the native solver's repeatable check. */
export interface SolverFixture {
  name: string;
  log: string;
  cards: string;
  street: 2 | 3;
}

export const SOLVER_FIXTURES: readonly SolverFixture[] = [
  { name: "turn 1: facing a bet", log: "r5 c k b6 c k b12", cards: "Kc Ks Ah Ad Ac 3s 4h Jd Qd", street: 2 },
  { name: "turn 2: checked to", log: "r5 c k b6 c k", cards: "Qh Qd Ah Ad Ac 3s 4h Jd 9d", street: 2 },
  { name: "turn 3: facing a bet", log: "r5 c k b6 c k b12", cards: "Qh Qd Ks Kc Ah Ad Ac 3s 4h", street: 2 },
  { name: "river 1: checked to", log: "c k k k k k k", cards: "7c 2h Js Jd 2c 7d Jh 3s 4h", street: 3 },
  { name: "river 2: checked to", log: "r5 c k k k k k", cards: "Kc Qd Ah Ad Ac 3s 4h Jd 9d", street: 3 },
  { name: "river 3: checked to", log: "c k k k k k k", cards: "Ks Qs 2c 3s Kc Qd 8h Td 6d", street: 3 },
];

/** The public state and acting hand of a fixture, after checking its deal. */
export function solverFixtureView(fixture: SolverFixture) {
  const cards = fixture.cards.split(" ");
  if (cards.length !== 9 || new Set(cards).size !== 9 || cards.some((card) => !deck.includes(card)))
    throw Error(`Fixture ${fixture.name} doesn't hold nine distinct cards.`);
  const deal = { game: "holdem" as const, isButton: true, cards, log: fixture.log.split(" ") };
  const state = played(deal);
  if (!state || state.end || state.street !== fixture.street || state.toAct === undefined)
    throw Error(`Fixture ${fixture.name} doesn't reach the expected decision.`);
  const seat = state.toAct;
  return { state, seat, hand: handOf(deal, state, seat), thrown: [] };
}
