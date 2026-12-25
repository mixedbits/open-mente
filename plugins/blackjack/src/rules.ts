// Adapted from blackjack-trainer src/utils/deck.js at ea948aa2d15b8e1df717573f519f4cacf4ec3d55.
// Modified for compact cards and soft totals. Original MIT notice in licenses/blackjack-trainer.txt.
export function total(cards: readonly string[]) {
  let value = 0,
    aces = 0;
  for (const card of cards) {
    const rank = card[0]!;
    if (rank === "A") aces++;
    value += rank === "A" ? 11 : "TJQK".includes(rank) ? 10 : Number(rank);
  }
  while (value > 21 && aces > 0) {
    value -= 10;
    aces--;
  }
  return { value, soft: aces > 0 };
}

export interface Hand {
  cards: string[];
  bet: number;
  done: boolean;
  surrendered: boolean;
}
export interface Frame {
  dealer: string[];
  hands: Hand[];
  action: string;
}

export function actions(frame: Frame) {
  const hand = frame.hands.find((h) => !h.done);
  if (!hand) return [];
  const allowed = ["hit", "stand"];
  if (hand.cards.length === 2) {
    allowed.push("double");
    if (frame.hands.length === 1) {
      allowed.push("surrender");
      if (hand.cards[0]![0] === hand.cards[1]![0]) allowed.push("split");
    }
  }
  return allowed;
}

/** Whether a dealer showing `up` has looked under it for blackjack before anyone plays. */
export function looks(up: string) {
  return "ATJQK".includes(up[0]!);
}
/** The two cards that are 21 at once. */
export function isNatural(cards: readonly string[]) {
  return cards.length === 2 && total(cards).value === 21;
}

// Positive numbers are profit, excluding the returned stake. Unknown results stay open.
export function net(frame: Frame, hand: Hand): number | null {
  if (hand.surrendered) return -hand.bet / 2;
  const player = total(hand.cards).value;
  if (player > 21) return -hand.bet;
  if (!hand.done || frame.dealer.length < 2) return null;
  const dealer = total(frame.dealer).value;
  const natural = frame.hands.length === 1 && hand.cards.length === 2 && player === 21;
  if (frame.dealer.length === 2 && dealer === 21) return natural ? 0 : -hand.bet;
  if (natural) return hand.bet * 1.5;
  if (dealer < 17) return null;
  if (dealer > 21 || player > dealer) return hand.bet;
  return player === dealer ? 0 : -hand.bet;
}

export function describe(frame: Frame) {
  const cards = (list: string[]) => {
    const { value, soft } = total(list);
    return list.join(" ") + " (" + (soft ? "soft " : "") + value + ")";
  };
  const dealer = frame.dealer.length === 1 ? frame.dealer[0] + " and a face-down card" : cards(frame.dealer);
  const hands = frame.hands.map((h, i) => {
    const result = net(frame, h);
    const label = frame.hands.length > 1 ? "Hand " + (i + 1) : "Player";
    return (
      label + " " + cards(h.cards) + ", bet " + h.bet + (result === null ? "" : ", net " + (result > 0 ? "+" : "") + result)
    );
  });
  return [frame.action, "Dealer " + dealer, ...hands].join(". ") + ".";
}
