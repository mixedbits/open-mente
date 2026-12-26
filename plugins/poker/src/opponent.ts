import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck, rank } from "./equity.ts";
import { BOARD, legal, type Seat, type State } from "./holdem.ts";
import preflop from "./preflop.json" with { type: "json" };

/** What one player knows: their own two cards, and what is on the table for all to see. */
export interface View {
  seat: Seat;
  hand: string[];
  state: State;
}
/** How often the opponent raises on one street, so that a hand comes to an end. */
const MOST_RAISES = 2;
const RANKS = "23456789TJQKA";
const isRaise = (move: string) => /^[br]/.test(move);

/** Every two cards the other player may hold. */
function combos(known: readonly number[]): [number, number][] {
  const free = deck.map((_, i) => i).filter((i) => !known.includes(i));
  return free.flatMap((a, i) => free.slice(i + 1).map((b): [number, number] => [a, b]));
}
/** How the board may end: every way there is when one card is to come, a repeatable sample when more are. */
function boards(board: readonly number[], known: readonly number[], most: number): number[][] {
  const free = deck.map((_, i) => i).filter((i) => !known.includes(i));
  const missing = 5 - board.length;
  if (!missing) return [[...board]];
  if (missing === 1) return free.map((card) => [...board, card]);
  const { next } = randomStream(9173301);
  return Array.from({ length: most }, () => [...board, ...sample(next, free, missing)]);
}
/** The score of each hand on each finished board; -Infinity where the board has one of its cards. */
function scores(hands: readonly [number, number][], ends: readonly number[][]): Float64Array[] {
  return ends.map((end) => Float64Array.from(hands, ([a, b]) => (end.includes(a) || end.includes(b) ? -Infinity : rank([a, b, ...end], "holdem").best)));
}
/** Where each hand stands among all of them, from 0, the weakest, to 1. */
function standing(strengths: readonly number[]): number[] {
  const order = strengths.map((_, i) => i).sort((a, b) => strengths[a]! - strengths[b]!);
  const places = Array<number>(order.length);
  order.forEach((hand, place) => (places[hand] = place / (order.length - 1)));
  return places;
}
function strengthsOn(hands: readonly [number, number][], table: readonly Float64Array[]): number[] {
  const sums = hands.map(() => 0);
  const times = hands.map(() => 0);
  for (const row of table) {
    const sorted = row.filter((score) => score > -Infinity).sort();
    const below = new Map<number, number>();
    sorted.forEach((score, i) => below.has(score) || below.set(score, i));
    row.forEach((score, hand) => {
      if (score === -Infinity) return;
      sums[hand]! += below.get(score)! / sorted.length;
      times[hand]!++;
    });
  }
  return sums.map((sum, i) => sum / times[i]!);
}
/** A starting hand's name, such as AKs, 72o or 99. */
export function nameOf(hand: readonly string[]): string {
  const [high, low] = hand.toSorted((a, b) => RANKS.indexOf(b[0]!) - RANKS.indexOf(a[0]!)) as [string, string];
  return high[0]! + low[0]! + (high[0] === low[0] ? "" : high[1] === low[1] ? "s" : "o");
}

const rise = (at: number, from: number) => 1 / (1 + Math.exp(-14 * (at - from)));
/** How likely a player is to make this move with a hand that stands there: strong hands bet, some weak ones bluff, middling ones call. */
function likely(move: string, at: number, size: number, isAgain: boolean): number {
  if (move === "k") return 1 - 0.7 * rise(at, 0.7);
  if (move === "c") return 0.04 + rise(at, 0.3 + 0.15 * Math.min(size, 2)) * (1 - 0.5 * rise(at, 0.92));
  return (isAgain ? 0.2 : 0.45) + rise(at, (isAgain ? 0.75 : 0.55) + 0.1 * Math.min(size, 1.5));
}

/** The share of the pot this hand wins on average: against any two cards, and against the hands the other player's betting makes likely. */
export function shares({ seat, hand, state }: View): { any: number; likely: number } {
  const own = hand.map((card) => deck.indexOf(card));
  const board = state.board.map((card) => deck.indexOf(card));
  const known = [...own, ...board];
  const hands = combos(known);
  const table = scores(hands, boards(board, known, board.length ? 110 : 150));
  const weights = hands.map(() => 1);
  let paid: [number, number] = [0, 0];
  let pot = 0;
  for (let street = 0; street <= state.street; street++) {
    const moves = state.moves.filter((m) => m.street === street);
    // The blinds: the first to act before the flop has the small one.
    paid = street ? [0, 0] : moves[0]?.seat === 1 || (!moves.length && state.toAct === 1) ? [2, 1] : [1, 2];
    pot += paid[0] + paid[1];
    let at: number[] | undefined;
    const places = () => {
      if (street === 0) return standing(hands.map((pair) => preflop[nameOf(pair.map((card) => deck[card]!)) as keyof typeof preflop]));
      const then = board.slice(0, BOARD[street]);
      return standing(strengthsOn(hands, street === state.street ? table : scores(hands, boards(then, known, 40))));
    };
    let raises = street ? 0 : 1;
    for (const { seat: by, move } of moves) {
      const top = Math.max(...paid);
      const to = move === "c" ? top : isRaise(move) ? Number(move.slice(1)) : paid[by];
      const more = isRaise(move) ? to - top : top - paid[by];
      const size = more / (pot + (isRaise(move) ? top - paid[by] : 0));
      if (by !== seat) {
        const where = (at ??= places());
        weights.forEach((weight, i) => (weights[i] = weight * likely(move[0]!, where[i]!, size, raises > (street ? 0 : 1))));
      }
      if (isRaise(move)) raises++;
      pot += to - paid[by];
      paid[by] = to;
    }
  }
  const share = (weight: (i: number) => number) => {
    let won = 0;
    let all = 0;
    boards(board, known, board.length ? 110 : 150).forEach((end, row) => {
      const mine = rank([...own, ...end], "holdem").best;
      table[row]!.forEach((score, i) => {
        if (score === -Infinity) return;
        all += weight(i);
        won += score < mine ? weight(i) : score === mine ? weight(i) / 2 : 0;
      });
    });
    return won / all;
  };
  return { any: share(() => 1), likely: share((i) => weights[i]!) };
}

/** The practice opponent's move. It is given a view, so it can't know more than one. */
export function decide(view: View, random: () => number): string {
  const { seat, state } = view;
  const { call, raise } = legal(state)!;
  const { likely: share } = shares(view);
  const price = call / (state.pot + call);
  const own = state.moves.filter((m) => m.seat === seat && m.street === state.street && isRaise(m.move)).length;
  const raised = state.moves.filter((m) => m.street === state.street && isRaise(m.move)).length;
  const canRaise = raise && own < MOST_RAISES;
  const top = Math.max(...state.paid);
  const isRiver = state.street === 3;

  const bet = () => {
    const part = [0.5, 0.67, 0.8, 1][Math.floor(random() * 4)]!;
    const to = Math.max(raise!.min, top + Math.round(part * (state.pot + call)));
    // With little left behind, all of it.
    return (top ? "r" : "b") + (to > 0.7 * raise!.max ? raise!.max : to);
  };
  const isStrong = share > (call ? 0.62 : 0.57) + 0.07 * raised;
  if (canRaise && (isStrong || (state.street === 0 && !raised && share > 0.5)) && random() < 0.8) return bet();
  const bluffs = call ? (raised > 1 || isRiver ? 0.02 : 0.06) : isRiver ? 0.3 : 0.25;
  if (canRaise && share < 0.38 && random() < bluffs) return bet();
  if (!call) return "k";
  // Before the river some of a hand's share is bet away, and it isn't sure of what the other holds.
  return share + (random() - 0.5) * 0.06 > price + (isRiver ? 0 : 0.03) ? "c" : "f";
}
