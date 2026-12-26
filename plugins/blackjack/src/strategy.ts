import { actions, isNatural, total, type Frame } from "./rules.ts";

// Adapted from blackjack-trainer src/utils/deck.js (MIT, licenses/blackjack-trainer.txt).
// Count the compact, exposed cards once each, including both split hands.
export function count(frame: Frame) {
  return [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)].reduce(
    (n, c) => n + ("23456".includes(c[0]!) ? 1 : "TJQKA".includes(c[0]!) ? -1 : 0),
    0,
  );
}

const ranks = Array.from("A23456789TJQK");

/** What each move open to the player comes to on average, in units of the first bet, the most first. Draws are independent, from a shoe with the `trueCount`: for each one more, a deck has half a card more of the tens and aces and half a card less of 2 to 6. `size`: the decks a full shoe has. */
export function returns(f: Frame, trueCount = 0, size = 6): { action: string; value: number }[] {
  const hand = f.hands.find((h) => !h.done);
  if (!hand) return [];
  const up = f.dealer[0]!;
  // Draws are from a full shoe without the dealer's card. Which cards the player holds isn't counted: the chart goes by totals.
  const average = (score: (rank: string) => number, of = ranks) => {
    let sum = 0,
      cards = 0;
    for (const rank of of) {
      const left = 4 * size * (1 + (trueCount / 40) * ("23456".includes(rank) ? -1 : "TJQKA".includes(rank) ? 1 : 0)) - (rank === up[0] ? 1 : 0);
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
  return actions(f)
    .map((action) => ({ action, value: worth[action]!() }))
    .sort((a, b) => b.value - a.value);
}

/**
 * Basic strategy: the tables of "Optimal Blackjack Strategy" (people.tamu.edu/~phoward/m442/strategy21.pdf), followed in every square.
 * It never surrenders, and in a few squares `returns` puts another move a little ahead: the coach says so. A pair is split before anything else,
 * so its double of a soft 12, two aces, against a 5 never comes up.
 */
export function strategy(f: Frame): string[] {
  const hand = f.hands.find((h) => !h.done);
  if (!hand) return [];
  const can = actions(f);
  const up = total([f.dealer[0]!]).value;
  const isFrom = (low: number, high: number) => up >= low && up <= high;
  const { value, soft } = total(hand.cards);
  if (can.includes("split")) {
    const pair = hand.cards[0]![0]!;
    const isSplit = "A8".includes(pair) || (pair === "9" && (isFrom(2, 6) || isFrom(8, 9))) || (pair === "7" && isFrom(2, 8)) || ("236".includes(pair) && isFrom(2, 7)) || (pair === "4" && up === 5);
    if (isSplit) return ["split"];
  }
  const isDouble = soft
    ? (value === 17 && isFrom(3, 6)) || (value === 18 && isFrom(4, 6)) || (value >= 13 && value <= 16 && isFrom(5, 6))
    : (value === 9 && isFrom(2, 6)) || (value === 10 && isFrom(2, 9)) || (value === 11 && isFrom(2, 10));
  if (isDouble && can.includes("double")) return ["double"];
  const standsFrom = soft ? (isFrom(9, 10) ? 19 : 18) : isFrom(2, 3) ? 13 : isFrom(4, 6) ? 12 : 17;
  return [value >= standsFrom ? "stand" : "hit"];
}

/** The dealer's cards, as a chart has them. */
export const UPS = Array.from("23456789TA");
let known: { row: string; moves: string[] }[] | undefined;
/** The whole of basic strategy: a row for each kind of two cards, a move for each of the dealer's. D is double or else hit, Ds double or else stand. */
export function chart() {
  const letters: Record<string, string> = { hit: "H", stand: "S", split: "P" };
  const row = (name: string, cards: string) => ({
    row: name,
    moves: UPS.map((up) => {
      const best = strategy({ dealer: [up + "h"], hands: [{ cards: [cards[0] + "c", cards[1] + "d"], bet: 1, done: false, surrendered: false }], action: "" })[0]!;
      // Only a soft 18 stands when it can't be doubled.
      return letters[best] ?? (cards === "A7" ? "Ds" : "D");
    }),
  });
  return (known ??= [
    ...["26", "27", "28", "29", "T2", "T3", "T4", "T5", "T6", "T7"].map((cards, i) => row("hard " + (8 + i), cards)),
    ...Array.from("23456789", (low, i) => row("soft " + (13 + i), "A" + low)),
    ...Array.from("23456789TA", (rank) => row(rank + "," + rank, rank + rank)),
  ]);
}

/** The rules of the table, as a learner is told them. */
export const RULES =
  "Six decks. The dealer looks for blackjack before anyone plays and stands on soft 17. Blackjack pays 3:2. Double on any two cards, also after a split. Split two cards of one rank once; split aces get one card each. Surrender the first two cards for half the bet. No insurance.";
