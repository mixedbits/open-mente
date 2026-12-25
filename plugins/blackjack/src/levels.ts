import { actions, total, type Frame } from "./rules.ts";
import { returns } from "./strategy.ts";

/** What a learner goes by: a beginner's few rules, basic strategy when there is none, or basic strategy changed by the count. */
export type Level = "simple" | "count";
/** A level, and what is counted: the running Hi-Lo count and the decks left. */
export interface How {
  level?: Level | undefined;
  running: number;
  decks: number;
}

const isIn = (cards: string, card: string) => cards.includes(card[0]!);
/** Six rules that give away under half a bet in a hundred against basic strategy (`levels.test.ts` works it out). The first that fits is the one. */
const SIMPLE: { rule: string; move: (value: number, soft: boolean, up: string, first: string | false) => string | false }[] = [
  { rule: "Split aces and eights, and no other pair.", move: (_value, _soft, _up, pair) => pair !== false && isIn("A8", pair) && "split" },
  { rule: "Surrender 16 against a 9, a ten or an ace.", move: (value, soft, up) => value === 16 && !soft && isIn("9TJQKA", up) && "surrender" },
  { rule: "Double 11, and 10 unless the dealer has a ten or an ace.", move: (value, soft, up) => !soft && (value === 11 || (value === 10 && !isIn("TJQKA", up))) && "double" },
  { rule: "With an ace that counts 11, hit up to 17 and stand from 18.", move: (value, soft) => soft && (value < 18 ? "hit" : "stand") },
  { rule: "Hit 11 or less, and stand on 17 or more.", move: (value) => (value <= 11 ? "hit" : value >= 17 && "stand") },
  { rule: "With 12 to 16, stand against 2 to 6 and hit against 7 or higher.", move: (_value, _soft, up) => (isIn("23456", up) ? "stand" : "hit") },
];
export const SIMPLE_RULES = SIMPLE.map(({ rule }) => rule);

/**
 * Where the count changes basic strategy: the Illustrious 18 without insurance, which this table hasn't, and the Fab 4 surrenders,
 * for a dealer who stands on soft 17. From the true count `from` the first move is right, under it the second.
 */
export const PLAYS = ([
  ["14", "T", "surrender", "hit", 3], ["15", "T", "surrender", "hit", 0], ["15", "9", "surrender", "hit", 2], ["15", "A", "surrender", "hit", 1],
  ["16", "T", "stand", "hit", 0], ["16", "9", "stand", "hit", 5], ["15", "T", "stand", "hit", 4],
  ["13", "2", "stand", "hit", -1], ["13", "3", "stand", "hit", -2],
  ["12", "2", "stand", "hit", 3], ["12", "3", "stand", "hit", 2], ["12", "4", "stand", "hit", 0], ["12", "5", "stand", "hit", -2], ["12", "6", "stand", "hit", -1],
  ["11", "A", "double", "hit", 1], ["10", "T", "double", "hit", 4], ["10", "A", "double", "hit", 4], ["9", "2", "double", "hit", 1], ["9", "7", "double", "hit", 3],
  ["T,T", "5", "split", "stand", 5], ["T,T", "6", "split", "stand", 4],
] as const).map(([hand, up, above, below, from]) => ({
  hand, up, above, below, from,
  /** The kind of hand it is dealt as for practice. 15 and 16 are given up on two cards: they are played when a card was drawn. */
  spot: (hand === "T,T" ? hand : "hard " + hand + (above === "stand" && Number(hand) > 14 ? "+" : "")) + " v " + up,
}));
type Play = (typeof PLAYS)[number];
/** A 16 against a ten is hit at zero itself: every other play begins at its number. */
const isAboveZero = ({ hand, from }: Play) => hand === "16" && from === 0;
const startOf = (play: Play) => (isAboveZero(play) ? "above 0" : "from " + signed(play.from));
/** A play in a line, as a list has it: "drawn 15 v 10: stand from +4, else hit". */
export const inLine = (play: Play) =>
  `${play.spot.includes("+") ? "drawn " : ""}${play.hand.replaceAll("T", "10")} v ${play.up.replace("T", "10")}: ${play.above} ${startOf(play)}, else ${play.below}`;

const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
export const trueCount = ({ running, decks }: How) => running / decks;
/** The count in words: "true count +2.3 (running +9, 4 decks left)". */
export const countIn = (how: How) => `true count ${signed(Number(trueCount(how).toFixed(1)))} (running ${signed(how.running)}, ${decksIn(how.decks)})`;
export const decksIn = (decks: number) => `${decks} ${decks > 1 ? "decks" : "deck"} left`;

export const BETS = [10, 25, 50, 100];
/** What to bet on the next hand: the least until the true count is 2, then more with each one. */
export const betAt = (count: number) => BETS[Math.min(3, Math.max(0, Math.floor(count) - 1))]!;
export const BET_RULE = `Bet ${BETS[0]} until the true count is +2, then ${BETS[1]}, ${BETS[2]} from +3 and ${BETS[3]} from +4.`;

/** The play that the count decides at this hand, if there is one. */
export function playAt(f: Frame): Play | undefined {
  const can = actions(f);
  const { cards } = f.hands.find((h) => !h.done)!;
  const { value, soft } = total(cards);
  const rank = (card: string) => (isIn("TJQK", card) ? "T" : card[0]!);
  // Two fives are played as a 10. Two sevens are a 14 where the count decides a 14: against a ten they aren't split.
  const isPair = can.includes("split") && !isIn("57", cards[0]!);
  const hand = isPair ? rank(cards[0]!) + "," + rank(cards[1]!) : String(value);
  const play = soft ? undefined : PLAYS.find((p) => p.hand === hand && p.up === rank(f.dealer[0]!) && can.includes(p.above));
  // What is given up at any count isn't played.
  return play && play.above !== "surrender" && returns(f)[0]!.action === "surrender" ? undefined : play;
}

/** What the learner's level says to do and why, where it isn't for basic strategy to say. */
export function said(f: Frame, how: How): { move: string; why: string } | undefined {
  const can = actions(f);
  if (!can.length) return undefined;
  if (how.level === "simple") {
    const { cards } = f.hands.find((h) => !h.done)!;
    const { value, soft } = total(cards);
    for (const { rule, move } of SIMPLE) {
      const found = move(value, soft, f.dealer[0]!, can.includes("split") && cards[0]!);
      if (found && can.includes(found)) return { move: found, why: rule };
    }
  }
  const play = how.level === "count" && playAt(f);
  if (!play) return undefined;
  const { above, below, from } = play;
  const count = trueCount(how);
  const move = (isAboveZero(play) ? count > 0 : count >= from) ? above : below;
  return { move, why: `The ${countIn(how)}: ${above} ${startOf(play)}, else ${below}.` };
}

/** Each move with what it is worth, the one to make at the learner's level first. */
export function advice(f: Frame, how: How) {
  const all = returns(f, how.level === "count" ? trueCount(how) : 0);
  const right = said(f, how)?.move ?? returns(f)[0]?.action;
  return all.sort((a, b) => Number(b.action === right) - Number(a.action === right));
}

/** What a model is told of a level when it asks. */
export const strategies = () => ({
  simple: SIMPLE_RULES,
  count: { trueCount: "running Hi-Lo count / decks left", bets: BET_RULE, plays: PLAYS.map(inLine) },
});
