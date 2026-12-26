import { categoryAt, deck, rank } from "./equity.ts";

/** Two-player no-limit Texas Hold'em, as practiced: each hand begins with the same stacks, so nobody is ever all in for less. */
export const STACK = 200;
const [SMALL, BIG] = [1, 2];
export const STREETS = ["pre", "flop", "turn", "river"] as const;
/** Cards on the board at each street. */
export const BOARD = [0, 3, 4, 5];

export interface Deal {
  /** Whether the learner has the button: first to act before the flop, last after it. */
  isButton: boolean;
  /** The learner's two, the opponent's two, then the board's five. */
  cards: string[];
  /** Every move so far, in order: k, c, f, or what is bet or raised to in all on the street, b8 or r24. */
  log: string[];
}
/** Seat 0 is the learner, seat 1 the opponent. */
export type Seat = 0 | 1;
export interface Move {
  seat: Seat;
  street: number;
  move: string;
}
export interface State {
  street: number;
  board: string[];
  stacks: [number, number];
  paid: [number, number];
  pot: number;
  toAct: Seat | undefined;
  moves: Move[];
  /** The least a raise adds. */
  least: number;
  end?: { isShown: boolean; won: [number, number] };
}
export interface Legal {
  call: number;
  /** What may be bet or raised to in all on this street. */
  raise?: { min: number; max: number };
}

const other = (seat: Seat): Seat => (seat ? 0 : 1);

export function legal({ toAct, stacks, paid, least }: State): Legal | undefined {
  if (toAct === undefined) return undefined;
  const top = Math.max(...paid);
  const call = Math.min(stacks[toAct], top - paid[toAct]);
  const max = paid[toAct] + stacks[toAct];
  return { call, ...(stacks[other(toAct)] && max > top ? { raise: { min: Math.min(max, top + least), max } } : {}) };
}

/** Plays a deal through; undefined when a move in it couldn't be made. */
export function played({ isButton, cards, log }: Deal): State | undefined {
  const button: Seat = isButton ? 0 : 1;
  const blinds: [number, number] = isButton ? [SMALL, BIG] : [BIG, SMALL];
  const s: State = { street: 0, board: [], stacks: [STACK - blinds[0], STACK - blinds[1]], paid: blinds, pot: SMALL + BIG, toAct: button, moves: [], least: BIG };
  let acted = 0;
  const pay = (seat: Seat, to: number) => {
    const chips = to - s.paid[seat];
    s.stacks[seat] -= chips;
    s.paid[seat] = to;
    s.pot += chips;
  };
  for (const move of log) {
    const seat = s.toAct;
    const can = legal(s);
    if (seat === undefined || !can) return undefined;
    s.moves.push({ seat, street: s.street, move });
    acted++;
    if (move === "f") {
      if (!can.call) return undefined;
      s.toAct = undefined;
      const won: [number, number] = [0, 0];
      won[other(seat)] = s.pot;
      s.end = { isShown: false, won };
      continue;
    }
    if (move === "k" || move === "c") {
      if ((move === "c") !== can.call > 0) return undefined;
      pay(seat, s.paid[seat] + can.call);
    } else {
      const [, kind, amount] = /^([br])(\d{1,3})$/.exec(move) ?? [];
      const to = Number(amount);
      const top = Math.max(...s.paid);
      if (!can.raise || (kind === "b") !== (top === 0) || to < can.raise.min || to > can.raise.max) return undefined;
      s.least = Math.max(s.least, to - top);
      pay(seat, to);
    }
    s.toAct = other(seat);
    if (acted < 2 || s.paid[0] !== s.paid[1]) continue;
    // The street is over. With someone all in, the rest of the board comes at once.
    const isLast = s.street === 3 || !s.stacks[0];
    s.street = isLast ? 3 : s.street + 1;
    s.board = cards.slice(4, 4 + BOARD[s.street]!);
    if (isLast) {
      s.toAct = undefined;
      const [you, them] = [0, 2].map((at) => scoreOf(cards.slice(at, at + 2), s.board)) as [number, number];
      s.end = { isShown: true, won: you === them ? [s.pot / 2, s.pot / 2] : you > them ? [s.pot, 0] : [0, s.pot] };
      continue;
    }
    acted = 0;
    s.paid = [0, 0];
    s.least = BIG;
    s.toAct = other(button);
  }
  return s;
}

/** How good the best five of these are: more is better. */
export function scoreOf(hand: readonly string[], board: readonly string[]): number {
  return rank([...hand, ...board].map((card) => deck.indexOf(card)), "holdem").best;
}
/** What those five make, such as One pair. */
export const categoryOf = (hand: readonly string[], board: readonly string[]) => categoryAt(scoreOf(hand, board), "holdem");
/** What the learner has won or lost in a hand that is over. */
export const netOf = (s: State) => s.stacks[0] + s.end!.won[0] - STACK;
