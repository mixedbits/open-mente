import { randomStream } from "@openmente/simulation-sdk";
import { deck } from "./equity.ts";
import { boardAt, GAMES, hasBoard, isStud, lastStreet, type Game } from "./games.ts";
import { rankOf, type Seat, type State } from "./rules.ts";

/** What one player knows: their own cards, those they threw away, and what is on the table for all to see. */
export interface View {
  seat: Seat;
  hand: string[];
  thrown: string[];
  state: State;
}
const RANKS = "23456789TJQKA";
const at = (card: string) => RANKS.indexOf(card[0]!);

/** The places of the cards to throw away in 2–7, from 1. `count`: so many of them, whatever is usual. */
export function toThrow(hand: readonly string[], drawsLeft: number, count?: number): number[] {
  const places = hand.map((_, i) => i).sort((a, b) => at(hand[a]!) - at(hand[b]!));
  const kept = places.filter((place, i) => !i || at(hand[place]!) !== at(hand[places[i - 1]!]!));
  // First one of each pair, then the highest cards.
  const worst = [...places.filter((place) => !kept.includes(place)), ...kept.toReversed()];
  const highest = at(hand[places[4]!]!);
  const isStraight = kept.length === 5 && highest - at(hand[places[0]!]!) === 4;
  const isFlush = hand.every((card) => card[1] === hand[0]![1]);
  // A nine is good enough to stay on, and with one draw left a ten.
  const isGood = kept.length === 5 && !isStraight && !isFlush && highest <= RANKS.indexOf(drawsLeft === 1 ? "T" : "9");
  const usual = isGood ? 0 : Math.max(isStraight || isFlush ? 1 : 0, 5 - kept.filter((place) => at(hand[place]!) <= RANKS.indexOf("8")).length);
  return worst.slice(0, count ?? usual).map((place) => place + 1).sort();
}
function redrawn(hand: readonly string[], places: readonly number[], draw: () => string): string[] {
  const next = [...hand];
  for (const place of places) next[place - 1] = draw();
  return next;
}

/** The part of the pot the first hand wins, both complete. */
function shareOf(game: Game, a: readonly string[], b: readonly string[], board: readonly string[]): number {
  const [you, them] = [a, b].map((hand) => rankOf(game, hand, board)) as [ReturnType<typeof rankOf>, ReturnType<typeof rankOf>];
  const part = (x: number, y: number) => (x > y ? 1 : x === y ? 0.5 : 0);
  const high = part(you.best, them.best);
  return Math.max(you.qualifying, them.qualifying) === -Infinity ? high : (high + part(you.qualifying, them.qualifying)) / 2;
}
/** Deals both hands out to the end and says what the first wins. `left`: draws each has still to make in 2–7. */
function playOut(game: Game, a: readonly string[], b: readonly string[], board: readonly string[], left: readonly [number, number], draw: () => string): number {
  if (game === "27") {
    const [you, them] = [a, b].map((hand, i) => {
      let now = [...hand];
      for (let draws = left[i]!; draws > 0; draws--) now = redrawn(now, toThrow(now, draws), draw);
      return now;
    }) as [string[], string[]];
    return shareOf(game, you, them, board);
  }
  const fill = (cards: readonly string[], size: number) => [...cards, ...Array.from({ length: size - cards.length }, draw)];
  return isStud(game) ? shareOf(game, fill(a, 7), fill(b, 7), []) : shareOf(game, a, b, fill(board, 5));
}

const RIVALS = 500;
/** Hands dealt in 2–7 to find those: few of them would have drawn as the other did. */
const DEALT = 20_000;
const TRIES = 10;
/** Where each stands among all of them, from 0, the weakest, to 1. */
export function standing(strengths: readonly number[]): number[] {
  const order = strengths.map((_, i) => i).sort((a, b) => strengths[a]! - strengths[b]!);
  const places = Array<number>(order.length);
  order.forEach((hand, place) => (places[hand] = place / (order.length - 1)));
  return places;
}

/** So many of them, each as often as its weight says. */
function picked<T>(from: readonly T[], weights: readonly number[], count: number): T[] {
  const step = weights.reduce((sum, weight) => sum + weight, 0) / count;
  let [i, upTo] = [0, weights[0]!];
  return Array.from({ length: count }, (_, n) => {
    while (upTo < (n + 0.5) * step && i < from.length - 1) upTo += weights[++i]!;
    return from[i]!;
  });
}

/**
 * The share of the pot this hand wins on average, estimated by dealing out hands the other player may hold, in the games with too
 * many to go through: against any of them, and weighed by `likely`, how well each fits what the other did.
 * `throwing`: the places of the cards thrown away now, when that is what is decided.
 */
export function estimate({ seat, hand, thrown, state }: View, likely: (move: string, at: number, size: number, isAgain: boolean) => number, throwing?: number[], seed = 9173301): { any: number; likely: number } {
  const { game, street, board, up, moves } = state;
  const rival: Seat = seat ? 0 : 1;
  const { next } = randomStream(seed);
  const known = new Set([...hand, ...thrown, ...board, ...up[rival]]);
  const rest = deck.filter((card) => !known.has(card));
  const drawsOf = (who: Seat) => moves.filter((m) => m.seat === who && m.move[0] === "d");
  const theirDraws = drawsOf(rival);
  // One deal at a time, off the top of a deck shuffled as far as it is needed.
  const dealer = (from: string[]) => {
    let top = 0;
    return () => {
      const j = top + Math.floor(next() * (from.length - top));
      [from[top], from[j]] = [from[j]!, from[top]!];
      return from[top++]!;
    };
  };
  const last = Math.min(street, lastStreet(game));
  const fit: number[] = [];
  /** Hands the other may have been dealt: their cards on each street. */
  const dealt = Array.from({ length: theirDraws.length ? DEALT : RIVALS }, () => {
    const pool = [...rest];
    const draw = dealer(pool);
    const take = (n: number) => Array.from({ length: n }, draw);
    let weight = 1;
    let hands: string[][];
    if (isStud(game)) {
      const [first, second, seventh] = take(3) as [string, string, string];
      hands = Array.from({ length: last + 1 }, (_, i) => [first, second, ...up[rival].slice(0, i + 1), ...(i === 4 ? [seventh] : [])]);
    } else if (game === "27") {
      let now = take(5);
      hands = [now];
      theirDraws.forEach(({ move }, i) => {
        const count = move.length - 1;
        // Few throw away more or fewer than is usual.
        weight *= 0.15 ** Math.abs(count - toThrow(now, 3 - i).length);
        now = redrawn(now, toThrow(now, 3 - i, count), draw);
        hands.push(now);
      });
    } else hands = Array.from({ length: last + 1 }, () => []).fill(take(GAMES[game].dealt) as never);
    fit.push(weight);
    return hands;
  });
  const rivals = theirDraws.length ? picked(dealt, fit, RIVALS) : dealt;
  const weights = rivals.map(() => 1);
  for (let s = 0; s <= last; s++) {
    const own = moves.filter((m) => m.seat === rival && m.street === s && m.move[0] !== "d");
    if (!own.length) continue;
    const then = hasBoard(game) ? board.slice(0, boardAt(s)) : [];
    const places = standing(rivals.map((hands) => {
      const theirs = hands[Math.min(s, hands.length - 1)]!;
      const showing = up[seat].slice(0, Math.min(s, 3) + 1);
      const free = deck.filter((card) => !theirs.includes(card) && !then.includes(card) && !showing.includes(card));
      let sum = 0;
      for (let i = 0; i < TRIES; i++) {
        const draw = dealer(free);
        const size = isStud(game) ? 3 + s : GAMES[game].dealt;
        const mine = [...showing, ...Array.from({ length: size - showing.length }, draw)];
        sum += playOut(game, theirs, mine, then, [3 - s, 3 - s], draw);
      }
      return sum;
    }));
    for (const { move, size, raises } of own) places.forEach((place, i) => (weights[i]! *= likely(move[0]!, place, size, raises > 0)));
  }
  const left: [number, number] = [3 - drawsOf(seat).length, 3 - theirDraws.length];
  const wins = (hands: string[][]) => {
    const theirs = hands.at(-1)!;
    const out = new Set([...theirs, ...(isStud(game) ? [] : hands.flat())]);
    const free = rest.filter((card) => !out.has(card));
    let sum = 0;
    for (let n = 0; n < 4; n++) {
      const draw = dealer(free);
      const mine = throwing ? redrawn(hand, throwing, draw) : hand;
      sum += playOut(game, mine, theirs, board, throwing ? [left[0] - 1, left[1]] : left, draw) / 4;
    }
    return sum;
  };
  const average = (hands: string[][][], weigh: (i: number) => number) => {
    let [sum, all] = [0, 0];
    hands.forEach((hand, i) => {
      sum += weigh(i) * wins(hand);
      all += weigh(i);
    });
    return sum / all;
  };
  return { any: average(dealt.slice(0, RIVALS), () => 1), likely: average(rivals, (i) => weights[i]!) };
}
