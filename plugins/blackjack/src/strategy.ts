import { actions, net, total, type Frame } from "./rules.ts";

// Adapted from blackjack-trainer src/utils/deck.js (MIT, licenses/blackjack-trainer.txt).
// Count the compact, exposed cards once each, including both split hands.
export function count(frame: Frame) {
  return [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)].reduce(
    (n, c) => n + ("23456".includes(c[0]!) ? 1 : "TJQKA".includes(c[0]!) ? -1 : 0),
    0,
  );
}

const ranks = Array.from("A23456789TJQK");
function average(score: (rank: string) => number) {
  return ranks.reduce((sum, rank) => sum + score(rank), 0) / 13;
}

// Basic strategy with independent rank draws. No knowledge of the shoe or hole card.
// Compare returns in units of the original bet. A dealer natural beats a drawn 21.
export function strategy(f: Frame) {
  const hand = f.hands.find((h) => !h.done);
  if (!hand) return [];
  const up = f.dealer[0]!;
  const values = new Map<number, number>();
  function stand(value: number) {
    if (value > 21) return -1;
    const known = values.get(value);
    if (known !== undefined) return known;
    const dealerCache = new Map<string, number>();
    function dealer(cards: string[]): number {
      const t = total(cards);
      if (t.value > 21) return 1;
      if (t.value === 21 && cards.length === 2) return -1;
      if (t.value >= 17) return Math.sign(value - t.value);
      const key = t.value + "/" + t.soft;
      if (!dealerCache.has(key))
        dealerCache.set(
          key,
          average((r) => dealer([...cards, r])),
        );
      return dealerCache.get(key)!;
    }
    const result = average((r) => dealer([up, r]));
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
  const choices = actions(f).map((action) => ({
    action,
    score:
      action === "stand"
        ? stand(total(hand.cards).value)
        : action === "hit"
          ? hit(hand.cards)
          : action === "double"
            ? double(hand.cards)
            : action === "split"
              ? split()
              : -0.5,
  }));
  const best = Math.max(...choices.map((c) => c.score));
  return choices.filter((c) => best - c.score < 1e-9).map((c) => c.action);
}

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
    rules:
      "Six decks, S17, 3:2 natural, no peek, early surrender, all bets at risk, double on any initial two including splits, one same-rank split, one card on split aces. Strategy assumes independent draws.",
  };
}
