import { actions, isNatural, net, total, type Frame } from "./rules.ts";

// Adapted from blackjack-trainer src/utils/deck.js (MIT, licenses/blackjack-trainer.txt).
// Count the compact, exposed cards once each, including both split hands.
export function count(frame: Frame) {
  return [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)].reduce(
    (n, c) => n + ("23456".includes(c[0]!) ? 1 : "TJQKA".includes(c[0]!) ? -1 : 0),
    0,
  );
}

const ranks = Array.from("A23456789TJQK");

/** What each move open to the player comes to on average, in units of the first bet, the best first. Draws are independent: nothing is known of the shoe. */
export function returns(f: Frame): { action: string; value: number }[] {
  const hand = f.hands.find((h) => !h.done);
  if (!hand) return [];
  const up = f.dealer[0]!;
  // Draws are from six decks without the dealer's card. Which cards the player holds isn't counted: the chart goes by totals.
  const average = (score: (rank: string) => number, of = ranks) => {
    let sum = 0,
      cards = 0;
    for (const rank of of) {
      const left = rank === up[0] ? 23 : 24;
      sum += left * score(rank);
      cards += left;
    }
    return sum / cards;
  };
  // The dealer has looked: the hole card is one that makes no blackjack.
  const holes = ranks.filter((r) => !isNatural([up, r]));
  const values = new Map<number, number>();
  function stand(value: number) {
    if (value > 21) return -1;
    const known = values.get(value);
    if (known !== undefined) return known;
    const dealerCache = new Map<string, number>();
    function dealer(cards: string[]): number {
      const t = total(cards);
      if (t.value > 21) return 1;
      if (t.value >= 17) return Math.sign(value - t.value);
      const key = t.value + "/" + t.soft;
      if (!dealerCache.has(key))
        dealerCache.set(
          key,
          average((r) => dealer([...cards, r])),
        );
      return dealerCache.get(key)!;
    }
    const result = average((r) => dealer([up, r]), holes);
    values.set(value, result);
    return result;
  }
  const cache = new Map<string, number>();
  function hit(cards: string[]): number {
    const { value, soft } = total(cards);
    if (value >= 21) return stand(value);
    const key = value + "/" + soft;
    if (!cache.has(key))
      cache.set(
        key,
        average((r) => {
          const next = [...cards, r];
          return Math.max(stand(total(next).value), hit(next));
        }),
      );
    return cache.get(key)!;
  }
  function double(cards: string[]) {
    return 2 * average((r) => stand(total([...cards, r]).value));
  }
  function split() {
    const first = hand!.cards[0]!;
    return (
      2 *
      average((r) => {
        const pair = [first, r],
          hold = stand(total(pair).value);
        return first[0] === "A" ? hold : Math.max(hold, hit(pair), double(pair));
      })
    );
  }
  const { cards } = hand;
  const worth: Record<string, () => number> = {
    stand: () => stand(total(cards).value),
    hit: () => hit(cards),
    double: () => double(cards),
    split,
    surrender: () => -0.5,
  };
  const all = actions(f)
    .map((action) => ({ action, value: worth[action]!() }))
    .sort((a, b) => b.value - a.value);
  // An ace and a two against a five: doubling and hitting come within half a hundredth of a bet of each other, and the charts, which know the cards held, say double.
  const { value, soft } = total(cards);
  if (up[0] === "5" && soft && value === 13 && all[1]?.action === "double") all.unshift(...all.splice(1, 1));
  return all;
}

/** Basic strategy: the move that comes to most, or moves when they come to the same. */
export function strategy(f: Frame) {
  const all = returns(f);
  return all.filter((c) => Math.abs(all[0]!.value - c.value) < 1e-9).map((c) => c.action);
}

/** The rules of the table, as they are told to a learner and a model alike. */
export const RULES =
  "Six decks. The dealer looks for blackjack before anyone plays and stands on soft 17. Blackjack pays 3:2. Double on any two cards, also after a split. Split two cards of one rank once; split aces get one card each. Surrender the first two cards for half the bet. No insurance.";

export function facts(f: Frame) {
  return {
    action: f.action,
    dealer: f.dealer,
    hands: f.hands.map((h) => ({
      cards: h.cards,
      bet: h.bet,
      ...total(h.cards),
      done: h.done,
      surrendered: h.surrendered,
      net: net(f, h),
    })),
    activeHand: f.hands.findIndex((h) => !h.done) + 1 || null,
    actions: actions(f),
    basicStrategy: strategy(f),
    hiLoFromZero: count(f),
  };
}
