import { categoryAt, deck, rank } from "./equity.ts";

/** Two-player no-limit Texas Hold'em, from the deal with the same stacks, or on from a hand in a lesson. */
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
  /** Where a hand from a lesson is played on from; without it, a new hand. */
  start?: Start;
}
export interface Start {
  street: number;
  board: string[];
  stacks: [number, number];
  paid: [number, number];
  pot: number;
  toAct: Seat;
  least: number;
  big: number;
  /** Moves of the two, and raises of anyone's, on this street so far. */
  acted: number;
  raises: number;
  moves: Move[];
  /** The learner's chips at the start of the hand. */
  stack: number;
}
/** Seat 0 is the learner, seat 1 the opponent. */
export type Seat = 0 | 1;
export interface Move {
  seat: Seat;
  street: number;
  move: string;
  /** What it cost beside the pot: a raise over the bet before it, or a call. */
  size: number;
  /** Bets and raises before it on the street. */
  raises: number;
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
  const rival = other(toAct);
  // No more than the other can match.
  const max = Math.min(paid[toAct] + stacks[toAct], paid[rival] + stacks[rival]);
  return { call, ...(stacks[rival] && max > top ? { raise: { min: Math.min(max, top + least), max } } : {}) };
}

/** Plays a deal through; undefined when a move in it couldn't be made. */
export function played({ isButton, cards, log, start }: Deal): State | undefined {
  const button: Seat = isButton ? 0 : 1;
  const blinds: [number, number] = isButton ? [SMALL, BIG] : [BIG, SMALL];
  const { street, board, stacks, pot, toAct, moves, least } = start ?? {};
  const s: State = start ? structuredClone({ street, board, stacks, paid: start.paid, pot, toAct, moves, least } as State) : { street: 0, board: [], stacks: [STACK - blinds[0], STACK - blinds[1]], paid: blinds, pot: SMALL + BIG, toAct: button, moves: [], least: BIG };
  let acted = start?.acted ?? 0;
  let raises = start?.raises ?? 0;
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
    const made: Move = { seat, street: s.street, move, size: can.call / s.pot, raises };
    s.moves.push(made);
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
      const [, kind, amount] = /^([br])(\d{1,9})$/.exec(move) ?? [];
      const to = Number(amount);
      const top = Math.max(...s.paid);
      if (!can.raise || (kind === "b") !== (top === 0) || to < can.raise.min || to > can.raise.max) return undefined;
      s.least = Math.max(s.least, to - top);
      made.size = (to - top) / (s.pot + can.call);
      raises++;
      pay(seat, to);
    }
    s.toAct = other(seat);
    // With one all in and the bets even, nobody has anything left to decide.
    if (s.paid[0] !== s.paid[1] || (acted < 2 && s.stacks[0] && s.stacks[1])) continue;
    // The street is over. With someone all in, the rest of the board comes at once.
    const isLast = s.street === 3 || !s.stacks[0] || !s.stacks[1];
    s.street = isLast ? 3 : s.street + 1;
    s.board = cards.slice(4, 4 + BOARD[s.street]!);
    if (isLast) {
      s.toAct = undefined;
      const [you, them] = [0, 2].map((at) => scoreOf(cards.slice(at, at + 2), s.board)) as [number, number];
      // An odd chip goes to the first after the button.
      const [half, rest] = [Math.floor(s.pot / 2), Math.ceil(s.pot / 2)];
      s.end = { isShown: true, won: you === them ? (isButton ? [half, rest] : [rest, half]) : you > them ? [s.pot, 0] : [0, s.pot] };
      continue;
    }
    acted = raises = 0;
    s.paid = [0, 0];
    s.least = start?.big ?? BIG;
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
export const netOf = (s: State, stack = STACK) => s.stacks[0] + s.end!.won[0] - stack;
