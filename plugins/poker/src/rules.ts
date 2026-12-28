import { categoryAt, deck, rank } from "./equity.ts";
import { boardAt, GAMES, hasBoard, isStud, lastStreet, sizesOf, type Game, type Stakes } from "./games.ts";

/** Two players' hand of one of the six games, from the deal with the same stacks, or on from a hand in a lesson. */
export interface Deal {
  game: Game;
  /** Whether the learner has the button: first to act on the first street, last after it. Stud has none, and goes by the cards showing. */
  isButton: boolean;
  /** All there is to deal: the learner's cards, the opponent's, then the board, or what is drawn, in order. In stud seven each. */
  cards: string[];
  /** Every move so far, in order: k, c, f, what is bet or raised to in all on the street, b8 or r24, and in 2–7 the places of the cards thrown away, d or d25. */
  log: string[];
  /** Where a hand from a lesson is played on from; without it, a new hand. */
  start?: Start;
  /** What it is played for; the usual sizes without it. */
  stakes?: Stakes;
  /** Multiway Hold'em practice only: 3 to 6 seats, with `cards` as You, Opp1… then the board. */
  players?: 3 | 4 | 5 | 6;
  /** Multiway Hold'em practice only: the logical seat with the button (0 You, 1 Opp1 … 5 Opp5). */
  button?: 0 | 1 | 2 | 3 | 4 | 5;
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
/** What both players see. */
export interface State {
  game: Game;
  stakes?: Stakes;
  street: number;
  board: string[];
  /** Each player's cards that lie open, in stud. */
  up: [string[], string[]];
  stacks: [number, number];
  paid: [number, number];
  pot: number;
  toAct: Seat | undefined;
  /** Cards are to be thrown away, not chips bet. */
  isDraw: boolean;
  moves: Move[];
  /** The least a raise adds. */
  least: number;
  raises: number;
  end?: { isShown: boolean; won: [number, number]; high?: [number, number]; low?: [number, number] };
}
export interface Legal {
  call: number;
  /** What may be bet or raised to in all on this street. */
  raise?: { min: number; max: number };
}

const other = (seat: Seat): Seat => (seat ? 0 : 1);
const RANKS = "23456789TJQKA";
/** A bet and four raises on one street of a fixed-limit game, as at the World Series of Poker. */
export const MOST_BETS = 5;

export function legal({ game, stakes, toAct, isDraw, stacks, paid, least, street, raises, pot }: State): Legal | undefined {
  if (toAct === undefined || isDraw) return undefined;
  const { limit } = GAMES[game];
  const { bets } = sizesOf(game, stakes);
  const top = Math.max(...paid);
  const call = Math.min(stacks[toAct], top - paid[toAct]);
  const rival = other(toAct);
  // No more than the other can match.
  const all = Math.min(paid[toAct] + stacks[toAct], paid[rival] + stacks[rival]);
  const canRaise = stacks[rival] && all > top;
  if (limit === "fixed") {
    // The blind is the first bet. In stud the first raise fills the bring-in up to a bet.
    const isFull = raises + (street === 0 && !isStud(game) ? 1 : 0) >= MOST_BETS;
    const to = Math.min(all, (top % bets![street]! ? 0 : top) + bets![street]!);
    return { call, ...(isFull || !canRaise ? {} : { raise: { min: to, max: to } }) };
  }
  const max = limit === "pot" ? Math.min(all, top + pot + call) : all;
  return { call, ...(canRaise ? { raise: { min: Math.min(max, top + least), max } } : {}) };
}

/** A card's place among all of them, by rank and then suit. */
const height = (card: string) => RANKS.indexOf(card[0]!) * 4 + "cdhs".indexOf(card[1]!);
/** The best hand showing opens, by pairs and then high cards. Of two alike it goes by suit, or in Hi/Lo by seat, as in PokerKit. */
function opens(game: Game, up: State["up"]): Seat {
  const worth = (cards: string[]) => {
    const ranks = cards.map((card) => RANKS.indexOf(card[0]!));
    const times = (rank: number) => ranks.filter((other) => other === rank).length;
    ranks.sort((a, b) => times(b) - times(a) || b - a);
    return [...ranks.map(times), ...ranks, ...(game === "stud" ? cards.map(height).sort((a, b) => b - a) : [])];
  };
  const [you, them] = up.map(worth) as [number[], number[]];
  const at = you.findIndex((part, i) => part !== them[i]);
  return at < 0 || you[at]! > them[at]! ? 0 : 1;
}
/** The lowest card showing brings it in. */
const bringsIn = ([[you], [them]]: State["up"]): Seat => (height(you!) < height(them!) ? 0 : 1);

/** Plays a deal through; undefined when a move in it couldn't be made. */
export function played(deal: Deal): State | undefined {
  if (deal.players !== undefined) return undefined;
  const { game, isButton, cards, log, start, stakes } = deal;
  const { stack, forced, bets } = sizesOf(game, stakes);
  const button: Seat = isButton ? 0 : 1;
  const last = lastStreet(game);
  const upAt = (street: number): State["up"] => (isStud(game) ? [cards.slice(2, 3 + Math.min(street, 3)), cards.slice(9, 10 + Math.min(street, 3))] : [[], []]);
  let s: State;
  if (start) {
    const { street, board, stacks, paid, pot, toAct, least, raises, moves } = start;
    s = structuredClone({ game, street, board, up: upAt(street), stacks, paid, pot, toAct, isDraw: false, moves, least, raises } as State);
  } else {
    const up = upAt(0);
    const first = isStud(game) ? bringsIn(up) : button;
    const paid: [number, number] = [0, 0];
    paid[first] = isStud(game) ? forced[1] : forced[0];
    if (!isStud(game)) paid[other(first)] = forced[1];
    const ante = isStud(game) ? forced[0] : 0;
    s = { game, street: 0, board: [], up, stacks: [stack - ante - paid[0], stack - ante - paid[1]], paid, pot: 2 * ante + paid[0] + paid[1], toAct: isStud(game) ? other(first) : first, isDraw: false, moves: [], least: forced[1], raises: 0 };
  }
  if (stakes) s.stakes = stakes;
  // The bring-in is a move: once it is called, the street is over.
  let acted = start?.acted ?? (isStud(game) ? 1 : 0);
  const pay = (seat: Seat, to: number) => {
    const chips = to - s.paid[seat];
    s.stacks[seat] -= chips;
    s.paid[seat] = to;
    s.pot += chips;
  };
  const deals = () => {
    acted = s.raises = 0;
    s.paid = [0, 0];
    s.least = start?.big ?? bets?.[s.street] ?? forced[1];
    s.up = upAt(s.street);
    s.toAct = isStud(game) ? opens(game, s.up) : other(button);
  };
  for (const move of log) {
    const seat = s.toAct;
    if (seat === undefined) return undefined;
    if (s.isDraw) {
      if (!/^d1?2?3?4?5?$/.test(move)) return undefined;
      s.moves.push({ seat, street: s.street, move, size: 0, raises: 0 });
      if (seat === button) s.isDraw = false;
      s.toAct = other(seat);
      continue;
    }
    const can = legal(s)!;
    const made: Move = { seat, street: s.street, move, size: can.call / s.pot, raises: s.raises };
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
      s.raises++;
      pay(seat, to);
    }
    s.toAct = other(seat);
    // With one all in and the bets even, nobody has anything left to decide.
    if (s.paid[0] !== s.paid[1] || (acted < 2 && s.stacks[0] && s.stacks[1])) continue;
    // The street is over. With someone all in, the rest of the board comes at once.
    const isLast = s.street === last || !s.stacks[0] || !s.stacks[1];
    s.street = isLast ? last : s.street + 1;
    if (hasBoard(game)) s.board = cards.slice(-5).slice(0, boardAt(s.street));
    if (isLast) {
      s.toAct = undefined;
      s.end = showdown(deal, s);
      continue;
    }
    deals();
    s.isDraw = game === "27";
  }
  return s;
}

function showdown(deal: Deal, s: State): State["end"] {
  const [you, them] = ([0, 1] as const).map((seat) => rankOf(s.game, handOf(deal, s, seat), s.board)) as [Ranked, Ranked];
  const share = (pot: number, a: number, b: number): [number, number] => {
    // An odd chip goes to the first after the button.
    const [half, rest] = [Math.floor(pot / 2), Math.ceil(pot / 2)];
    return a === b ? (deal.isButton ? [half, rest] : [rest, half]) : a > b ? [pot, 0] : [0, pot];
  };
  if (Math.max(you.qualifying, them.qualifying) === -Infinity) return { isShown: true, won: share(s.pot, you.best, them.best) };
  const high = share(s.pot / 2, you.best, them.best);
  const low = share(s.pot / 2, you.qualifying, them.qualifying);
  return { isShown: true, won: [high[0] + low[0], high[1] + low[1]], high, low };
}

/** A player's cards as the hand stands. Not for the other player: `State` is what both see. */
export function handOf({ game, cards }: Deal, { street, moves }: State, seat: Seat): string[] {
  if (isStud(game)) return cards.slice(seat * 7, seat * 7 + 3 + street);
  const { dealt } = GAMES[game];
  if (game !== "27") return cards.slice(seat * dealt, (seat + 1) * dealt);
  const hands = [cards.slice(0, 5), cards.slice(5, 10)];
  let next = 10;
  for (const { seat, move } of moves) if (move[0] === "d") for (const place of move.slice(1)) hands[seat]![Number(place) - 1] = cards[next++]!;
  return hands[seat]!;
}
/** What a player has thrown away so far. */
export function thrown(deal: Deal, state: State, seat: Seat): string[] {
  return state.moves.flatMap((made, i) => {
    if (made.seat !== seat || made.move[0] !== "d") return [];
    const before = handOf(deal, { ...state, moves: state.moves.slice(0, i) }, seat);
    return [...made.move.slice(1)].map((place) => before[Number(place) - 1]!);
  });
}

type Ranked = ReturnType<typeof rank>;
/** How good the best five of these are, high and low: more is better. */
export const rankOf = (game: Game, hand: readonly string[], board: readonly string[] = []) => rank([...hand, ...board].map((card) => deck.indexOf(card)), game);
/** What a hand comes to so far, such as One pair, or 9-7-5-3-2 in 2–7. Empty while it has fewer than five cards. */
export function categoryOf(game: Game, hand: readonly string[], board: readonly string[] = []): string {
  const all = [...hand, ...board];
  if (all.length < 5) return "";
  const { best, madeLow } = rankOf(game, hand, board);
  const ranks = (cards: readonly string[], order: string) => cards.map((card) => card[0]!).sort((a, b) => order.indexOf(b) - order.indexOf(a)).join("-");
  const high = categoryAt(best, game);
  if (game === "27" && high === "High card") return ranks(hand, RANKS);
  return high + (madeLow.length ? ` and a low, ${ranks(madeLow.map((i) => all[i]!), "A23456789")}` : "");
}
/** What the learner has won or lost in a hand that is over. */
export const netOf = (s: State, stack = sizesOf(s.game, s.stakes).stack) => s.stacks[0] + s.end!.won[0] - stack;
/** How many cards a deal takes. */
export const cardsIn = (game: Game) => (isStud(game) ? 14 : game === "27" ? 40 : 2 * GAMES[game].dealt + 5);
