import { actions, net, total, type Frame, type Hand } from "./rules.ts";

const SUITS: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
export const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);

function made(className: string, ...inside: (Node | string)[]): HTMLElement {
  const element = document.createElement("div");
  element.className = className;
  element.append(...inside);
  return element;
}

function card(value: string): HTMLElement {
  if (value === "??") return made("bj-card back");
  const rank = value[0] === "T" ? "10" : value[0]!;
  const suit = SUITS[value[1]!]!;
  return made("bj-card" + ("dh".includes(value[1]!) ? " red" : ""), made("corner", rank, made("", suit)), made("pip", suit));
}

/** Where each card lies: one that wasn't there in the hand before is dealt in. */
const placed = (frame: Frame) => new Set([...frame.dealer.map((c, i) => `d${i}${c}`), ...frame.hands.flatMap((h, n) => h.cards.map((c, i) => `${n}-${i}${c}`))]);
function count(cards: readonly string[]): string {
  const { value, soft } = total(cards);
  return cards.length === 2 && value === 21 ? "21" : (soft && value < 21 ? "Soft " : "") + value;
}
function outcome(frame: Frame, hand: Hand): string {
  if (hand.surrendered) return "Surrendered";
  if (total(hand.cards).value > 21) return "Bust";
  const won = net(frame, hand);
  return won === null ? "" : won > 0 ? "Win" : won < 0 ? "Lose" : "Push";
}

/** The table a hand is played at. `before`: the frame that was shown last, if this goes on from it. */
export function felt(frame: Frame, before: Frame | undefined, says: { left: string; right: string; middle: string; isOver: boolean }): HTMLElement {
  const were = before && placed(before);
  let dealt = 0;
  const cards = (values: string[], where: string) => {
    const row = made("bj-cards", ...values.map((value, i) => {
      const element = card(value);
      if (were && value !== "??" && !were.has(where + i + value)) {
        element.classList.add("dealt");
        element.style.setProperty("--wait", `${dealt++ * 160}ms`);
      }
      return element;
    }));
    row.style.setProperty("--n", String(values.length));
    return row;
  };
  const isHidden = frame.dealer.length === 1;
  const active = actions(frame).length ? frame.hands.findIndex((h) => !h.done) : -1;
  // The player's cards are dealt before the dealer's are shown.
  const hands = frame.hands.map((hand, i) => {
    const how = outcome(frame, hand);
    return made("bj-hand" + (active === i ? " active" : active >= 0 ? " waits" : "") + (how ? " " + how.toLowerCase() : ""),
      cards(hand.cards, i + "-"),
      made("bj-row", made("bj-total", count(hand.cards)), ...(how ? [made("bj-how", how)] : []), made("bj-chip", String(hand.bet))));
  });
  const dealer = made("bj-hand", made("bj-row", "Dealer", ...(isHidden ? [] : [made("bj-total", count(frame.dealer))]), ...(total(frame.dealer).value > 21 ? [made("bj-how", "Bust")] : [])), cards(isHidden ? [...frame.dealer, "??"] : frame.dealer, "d"));
  const middle = made("bj-middle" + (says.isOver ? " result" : ""), says.middle);
  middle.style.setProperty("--wait", `${dealt * 160}ms`);
  return made("bj-felt" + (frame.hands.length > 1 ? " split" : "") + (frame.hands.some((h) => h.cards.length > 4) ? " long" : ""),
    made("bj-top", made("", says.left), made("", says.right)), dealer, middle, made("bj-hands", ...hands));
}
