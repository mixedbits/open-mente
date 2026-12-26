import { actions, isNatural, net, total, type Frame } from "./rules.ts";
import { advice, PLAYS, said, trueCount, type How } from "./levels.ts";
import { count, returns, strategy, UPS } from "./strategy.ts";

/**
 * What a coach beside the table would say of a move, worked out from the rules alone: which was right, why, and what another
 * costs. No model is asked, so it is there at every decision, at once and for nothing.
 */
export interface Verdict {
  action: string;
  best: string;
  isRight: boolean;
  /** What the move made gives away on average, in parts of the first bet. */
  cost: number;
  /** The kind of hand and the dealer's card: "hard 16 v T". */
  spot: string;
  why: string;
  /** What the learner goes by. */
  how: How;
}
/** Basic strategy, with nothing counted. */
export const BASIC: How = { running: 0, decks: 6 };

const RANKS = Array.from("A23456789TJQK");
const percent = (part: number) => Math.round(part * 100) + "%";
const DOING: Record<string, string> = { hit: "Hitting", stand: "Standing", double: "Doubling", split: "Splitting", surrender: "Surrendering" };
const name = (rank: string) => ("TJQK".includes(rank) ? "ten" : rank === "A" ? "ace" : rank);
const withArticle = (rank: string) => (rank === "A" || rank === "8" ? "an " : "a ") + name(rank);
const playing = (f: Frame) => f.hands.find((h) => !h.done);

/** A hand that was drawn to has a "+": it can't be doubled or given up any more, so its best move may be another. */
export function spotOf(f: Frame): string {
  const cards = playing(f)!.cards;
  const { value, soft } = total(cards);
  const rank = (card: string) => ("TJQK".includes(card[0]!) ? "T" : card[0]!);
  const hand = actions(f).includes("split") ? rank(cards[0]!) + "," + rank(cards[1]!) : (soft ? "soft " : "hard ") + value + (cards.length > 2 ? "+" : "");
  return hand + " v " + rank(f.dealer[0]!);
}

/** How often the dealer goes over, once it is known that there is no blackjack. */
export function dealerBusts(up: string): number {
  const known = new Map<string, number>();
  const from = (cards: string[], next = RANKS): number => {
    const { value, soft } = total(cards);
    if (value > 21) return 1;
    if (value >= 17) return 0;
    const key = value + "/" + soft;
    const seen = cards.length > 1 ? known.get(key) : undefined;
    const part = seen ?? next.reduce((sum, r) => sum + from([...cards, r]), 0) / next.length;
    if (cards.length > 1) known.set(key, part);
    return part;
  };
  return from([up[0]!], RANKS.filter((r) => !isNatural([up, r])));
}

/** Why the strategy's move is the one, with the numbers that decide it. `count`: the true count, for one who goes by it. */
export function reason(f: Frame, count = 0): string {
  const { cards } = playing(f)!;
  const { value, soft } = total(cards);
  const up = f.dealer[0]![0]!;
  const [action] = strategy(f);
  const all = returns(f, count);
  const most = all[0]!;
  const ahead = most.value - all.find((each) => each.action === action)!.value;
  if (ahead > 1e-9)
    return "That is the strategy's rule here. By this table's own sums " + DOING[most.action]!.toLowerCase() + " comes to more: " + (ahead < 0.01 ? "less than 0.01" : ahead.toFixed(2)) + " of a bet on average.";
  const over = percent(RANKS.filter((r) => total([...cards, r]).value > 21).length / 13);
  const theirs = percent(dealerBusts(up));
  const pair = cards[0]![0]!;
  switch (action) {
    case "split":
      if (pair === "A") return "Each ace begins a hand with 11, and together they are only 12.";
      if (pair === "8") return "16 is the worst total there is, and an 8 is a fair start to a hand.";
      return "Two hands that begin with " + withArticle(pair) + " come to more than one " + value + " here. The dealer goes over " + theirs + " of the time.";
    case "double":
      return soft
        ? "No card can take you over, and the dealer goes over " + theirs + " of the time from " + withArticle(up) + ": have more on the table."
        : "The likeliest card is a ten, for " + (value + 10) + ", and the dealer goes over " + theirs + " of the time from " + withArticle(up) + ": have twice the bet on it.";
    case "hit":
      if (soft) return "No card can take you over, and " + value + " as it stands wins too seldom against " + withArticle(up) + ".";
      if (value <= 11) return "No card can take you over.";
      return "From " + withArticle(up) + " the dealer goes over only " + theirs + " of the time, and only then does " + value + " win. A card takes you over " + over + " of the time.";
    default:
      if (soft) return "Soft " + value + " is good enough against " + withArticle(up) + " that another card would more often spoil it.";
      if (value >= 17) return "A card takes you over " + over + " of the time.";
      return "The dealer goes over " + theirs + " of the time from " + withArticle(up) + ", and a card takes you over " + over + ". Let the dealer take the risk.";
  }
}

/** The true count, for one who goes by it. */
export const counted = (how: How) => (how.level === "count" ? trueCount(how) : 0);

export function judge(f: Frame, action: string, how = BASIC): Verdict {
  const all = advice(f, how);
  const best = all[0]!;
  const made = all.find((c) => c.action === action)!;
  const [basic] = strategy(f);
  // One who plays by the few rules and knows better isn't wrong.
  const isRight = made.action === best.action || (how.level === "simple" && made.action === basic);
  let why = said(f, how)?.why ?? reason(f, counted(how));
  if (how.level === "simple" && best.action !== basic) why += " Later, basic strategy says " + basic + " here. " + reason(f);
  return { action, best: best.action, isRight, cost: isRight ? 0 : Math.max(0, best.value - made.value), spot: spotOf(f), why, how };
}

/** A verdict in words. */
export function say(v: Verdict, bet: number): string {
  if (v.isRight) return "Right. " + v.why;
  const chips = v.cost * bet;
  // Where the sums put it ahead of the strategy's move, it costs nothing.
  const cost = !v.cost ? "" : chips < 0.1 ? "next to nothing" : "about " + chips.toFixed(1) + " chips on average";
  return (v.how.level === "simple" ? "The simple rules: " : v.how.level === "count" ? "By the count: " : "Basic strategy: ") + v.best + ". " + v.why + (cost && " " + DOING[v.action] + " costs " + cost + ".");
}

/** Whether a hand of this kind can be dealt for practice and asks the same: one that came from a split may not. */
function canPractice(v: Verdict): boolean {
  const cards = cardsFor(v.spot, () => 0);
  if (!cards) return false;
  const [player, dealer] = [cards.player.map((rank, i) => rank + "dhs"[i]), cards.dealer + "c"];
  return advice({ dealer: [dealer], hands: [{ cards: player, bet: 1, done: false, surrendered: false }], action: "" }, v.how)[0]!.action === v.best;
}

/** What the learner has decided alone, and what they still owe: each kind of hand they missed, until they have it right twice. */
export interface Learnt {
  right: number;
  decided: number;
  owed: { [spot: string]: number };
}
/** Which of two tables knows more of the learner, for sorting: the one begun anew last, then the one with the most decisions. */
export const knowsMore = (a: Known, b: Known) => (a.resets ?? 0) - (b.resets ?? 0) || (a.record?.decided ?? 0) - (b.record?.decided ?? 0);
interface Known {
  record?: Learnt;
  resets?: number;
}
const MOST_OWED = 40;
export const NOTHING: Learnt = { right: 0, decided: 0, owed: {} };

export function learn(record: Learnt, v: Verdict, wasHelped: boolean): Learnt {
  const owed = { ...record.owed };
  if (!v.isRight && canPractice(v)) {
    delete owed[v.spot];
    owed[v.spot] = 2;
  } else if (v.isRight && owed[v.spot] && !wasHelped) {
    owed[v.spot]!--;
    if (owed[v.spot] === 0) delete owed[v.spot];
  }
  const spots = Object.entries(owed).slice(-MOST_OWED);
  return { right: record.right + (v.isRight && !wasHelped ? 1 : 0), decided: record.decided + (wasHelped ? 0 : 1), owed: Object.fromEntries(spots) };
}

/** Kinds of hand worth asking about: the others nobody gets wrong, or they come up by themselves. */
const WORTH = [
  ...[9, 10, 11, 12, 13, 14, 15, 16].map((n) => "hard " + n), ...[13, 14, 15, 16, 17, 18, 19].map((n) => "soft " + n),
  ...Array.from("2346789A").map((r) => r + "," + r),
];
export const SPOTS = WORTH.flatMap((hand) => UPS.map((up) => hand + " v " + up));

/** The next hand to practice: mostly one that is owed, the longest first, else any worth asking about. With `isCount`, any that the count decides. `random` is from 0 up to 1. */
export function nextSpot(record: Learnt, random: () => number, isCount = false): string {
  const worth = isCount ? PLAYS.map((play) => play.spot) : SPOTS;
  const owed = Object.keys(record.owed).filter((spot) => cardsFor(spot, () => 0));
  if (owed.length && random() < 0.7) return owed[Math.floor(random() * Math.min(3, owed.length))]!;
  return worth[Math.floor(random() * worth.length)]!;
}

/** The ranks that make a kind of hand, two or with a "+" three, and the dealer's; nothing when none do. */
export function cardsFor(spot: string, random: () => number): { player: string[]; dealer: string } | undefined {
  const [, hand, dealer] = /^(.+) v ([2-9TA])$/.exec(spot) ?? [];
  if (!hand || !dealer) return undefined;
  const pair = /^([2-9TA]),\1$/.exec(hand);
  if (pair) return { player: [pair[1]!, pair[1]!], dealer };
  const [, kind, total, more] = /^(hard|soft) (\d+)(\+?)$/.exec(hand) ?? [];
  const value = Number(total);
  const rank = (n: number) => (n === 10 ? "T" : String(n));
  /** Two different cards from 2 to ten that come to `sum`. */
  const pairs = (sum: number) => [2, 3, 4, 5, 6, 7, 8, 9].filter((low) => low < sum - low && sum - low <= 10).map((low) => [rank(sum - low), rank(low)]);
  const ways: string[][] =
    kind === "soft"
      ? value > 20 || value < 13 ? [] : !more ? [["A", rank(value - 11)]] : value === 13 ? [] : [["A", "A", rank(value - 12)], ...pairs(value - 11).map((two) => ["A", ...two])]
      : kind === "hard"
        ? value > 20 ? [] : !more ? (value === 20 ? [["T", "J"]] : pairs(value)) : [2, 3, 4, 5, 6].flatMap((last) => pairs(value - last).map((two) => [...two, String(last)]))
        : [];
  return ways.length ? { player: ways[Math.floor(random() * ways.length)]!, dealer } : undefined;
}

/** A hand while it is played, from the learner's first decision on. In chips. */
export interface Playing {
  spot: string;
  /** What the best play from there wins on average, by what the learner goes by. Unknown for one taken up after a split: another hand has a part in the result. */
  average: number | null;
  /** What the moves that weren't the best gave away, on average. */
  gave: number;
  missed: string[];
  level?: How["level"];
}
export function play(before: Playing | undefined, f: Frame, v: Verdict, bet: number): Playing {
  const all = advice(f, v.how);
  const { spot, average, gave, missed } = before ?? { spot: v.spot, average: f.hands.length > 1 ? null : all[0]!.value * bet, gave: 0, missed: [] };
  // Better than what the learner goes by knows: no luck. After the first decision the average has it already.
  const gain = before ? 0 : Math.max(0, all.find((c) => c.action === v.action)!.value - all[0]!.value) * bet;
  return { spot, average: average === null ? null : average + gain, gave: gave + v.cost * bet, missed: v.isRight ? missed : [...missed, v.action + " for " + v.best].slice(-3), ...(v.how.level ? { level: v.how.level } : {}) };
}
/** A finished hand in a line: its result is the average, less what was given away, and the rest is luck. */
export function inShort(played: Playing | undefined, f: Frame, bet: number): string {
  const won = f.hands.reduce((sum, hand) => sum + (net(f, hand) ?? 0), 0);
  const chips = (n: number) => String(Number(n.toFixed(1)));
  const end = ", bet " + bet + (f.hands.length > 1 ? ", split" : "") + (f.hands.some((hand) => hand.bet > bet) ? ", doubled" : "") + ", net " + chips(won);
  if (!played) return "nothing to decide" + end;
  const gave = Number(played.gave.toFixed(1));
  const missed = played.missed.length ? (gave ? "" : ", next to nothing") + " (" + played.missed.join(", ") + ")" : "";
  const by = played.level === "count" ? " by the count" : played.level === "simple" ? " by the simple rules" : "";
  const average = played.average === null ? undefined : Number(played.average.toFixed(1));
  return played.spot.replace("+", " drawn to") + end + ":" + (average === undefined ? " taken up after a split" : " average " + average) + by + ", given away " + gave + missed + (average === undefined ? "" : ", luck " + chips(won - average + gave));
}
/** The hands before, for the learner's tutor. */
export function lately(past: readonly string[] = []): string {
  return past.length ? " Hands finished, each told by its first decision, the newest last, in chips, where net = average with best play - given away by wrong moves + luck: " + past.join("; ") + "." : "";
}

/** The record in a few words, for the learner's tutor. */
export function told(record: Learnt): string {
  if (!record.decided) return "";
  const owed = Object.keys(record.owed).slice(-5);
  return " Alone they made " + record.right + " of " + record.decided + " decisions right" + (owed.length ? ", and still miss " + owed.join(", ").replaceAll("+", " drawn to") : "") + ".";
}

/**
 * What a model is told of a table: what is needed to talk about it and nothing it would have to work out. Each move is with
 * what it is worth, in parts of the bet, and why the best is the best. A level other than basic strategy is told only to one who plays by it.
 */
export function facts(f: Frame, how = BASIC) {
  const all = advice(f, how);
  const level = said(f, how);
  const active = f.hands.findIndex((h) => !h.done);
  return {
    dealer: f.dealer.join(" "),
    hands: f.hands.map((h) => {
      const { value, soft } = total(h.cards);
      const result = net(f, h);
      return h.cards.join(" ") + " = " + (soft ? "soft " : "") + value + (result === null ? "" : ", net " + result);
    }),
    ...(f.hands.length > 1 && active >= 0 ? { playing: "hand " + (active + 1) } : {}),
    ...(all.length
      ? { basicStrategy: strategy(f).join(" or "), why: reason(f, counted(how)), worth: Object.fromEntries(all.map(({ action, value }) => [action, Number(value.toFixed(2))])) }
      : {}),
    ...(level ? { [how.level === "simple" ? "simpleRule" : "byCount"]: level.move + ". " + level.why } : how.level === "count" ? { trueCount: Number(trueCount(how).toFixed(1)) } : {}),
    hiLo: count(f),
  };
}
