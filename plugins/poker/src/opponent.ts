import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck, rank, holdemBoard } from "./equity.ts";
import heads from "./heads.json" with { type: "json" };
import { boardAt, lastStreet, sizesOf } from "./games.ts";
import { estimate, standing, toThrow, type View } from "./playout.ts";
import { legal } from "./rules.ts";
import preflop from "./preflop.json" with { type: "json" };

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
  return ends.map((end) => {
    const evaluate = holdemBoard(end);
    return Float64Array.from(hands, ([a, b]) => (end.includes(a) || end.includes(b) ? -Infinity : evaluate(a, b)));
  });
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
function nameOf(hand: readonly string[]): string {
  const [high, low] = hand.toSorted((a, b) => RANKS.indexOf(b[0]!) - RANKS.indexOf(a[0]!)) as [string, string];
  return high[0]! + low[0]! + (high[0] === low[0] ? "" : high[1] === low[1] ? "s" : "o");
}

const rise = (at: number, from: number) => 1 / (1 + Math.exp(-14 * (at - from)));
/** How likely a player is to make this move with a hand that stands there: strong hands bet, some weak ones bluff, middling ones call. */
export function likely(move: string, at: number, size: number, isAgain: boolean): number {
  if (move === "k") return 1 - 0.7 * rise(at, 0.7);
  if (move === "c") return 0.04 + rise(at, 0.3 + 0.15 * Math.min(size, 2)) * (1 - 0.5 * rise(at, 0.92));
  return (isAgain ? 0.2 : 0.45) + rise(at, (isAgain ? 0.75 : 0.55) + 0.1 * Math.min(size, 1.5));
}

/** The share of the pot this hand wins on average: against any two cards, and against the hands the other player's betting makes likely. */
export function shares(view: View): { any: number; likely: number } {
  const { seat, hand, state } = view;
  if (state.game !== "holdem") return estimate(view, likely);
  const own = hand.map((card) => deck.indexOf(card));
  const board = state.board.map((card) => deck.indexOf(card));
  const known = [...own, ...board];
  const hands = combos(known);
  const ends = boards(board, known, board.length ? 110 : 150);
  const table = scores(hands, ends);
  const weights = hands.map(() => 1);
  for (let street = 0; street <= state.street; street++) {
    const moves = state.moves.filter((m) => m.seat !== seat && m.street === street);
    if (!moves.length) continue;
    const then = board.slice(0, boardAt(street));
    const places = !street
      ? standing(hands.map((pair) => preflop[nameOf(pair.map((card) => deck[card]!)) as keyof typeof preflop]))
      : standing(strengthsOn(hands, street === state.street ? table : scores(hands, boards(then, known, 40))));
    for (const { move, size, raises } of moves)
      weights.forEach((weight, i) => (weights[i] = weight * likely(move[0]!, places[i]!, size, raises > 0)));
  }
  const share = (weight: (i: number) => number) => {
    let won = 0;
    let all = 0;
    ends.forEach((end, row) => {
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

/** The share after throwing these cards away, in 2–7. */
export const sharesThrowing = (view: View, places: number[]) => estimate(view, likely, places);

/** The practice opponent's move. It is given a view, so it can't know more than one. `isCalm`: it has raised enough for one hand. */
export function classic(view: View, random: () => number, isCalm = false): string {
  const { seat, hand, state } = view;
  if (state.isDraw) return "d" + toThrow(hand, 4 - state.street).join("");
  const { call, raise } = legal(state)!;
  const { likely: share } = shares(view);
  const price = call / (state.pot + call);
  const own = state.moves.filter((m) => m.seat === seat && m.street === state.street && isRaise(m.move)).length;
  const raised = state.moves.filter((m) => m.street === state.street && isRaise(m.move)).length;
  const canRaise = raise && own < MOST_RAISES && !isCalm;
  const top = Math.max(...state.paid);
  const isRiver = state.street === lastStreet(state.game);

  const bet = () => {
    const part = [0.5, 0.67, 0.8, 1][Math.floor(random() * 4)]!;
    const to = Math.max(raise!.min, top + Math.round(part * (state.pot + call)));
    // With little left behind, all of it; no more than the game allows.
    return (top ? "r" : "b") + (to > (state.game === "holdem" ? 0.7 : 1) * raise!.max ? raise!.max : to);
  };
  const isStrong = share > (call ? 0.62 : 0.57) + 0.07 * raised;
  if (canRaise && (isStrong || (state.street === 0 && !raised && share > 0.5)) && random() < 0.8) return bet();
  const bluffs = call ? (raised > 1 || isRiver ? 0.02 : 0.06) : isRiver ? 0.3 : 0.25;
  if (canRaise && share < 0.38 && random() < bluffs) return bet();
  if (!call) return "k";
  // Before the river some of a hand's share is bet away, and it isn't sure of what the other holds.
  return share + (random() - 0.5) * 0.06 > price + (isRiver ? 0 : 0.03) ? "c" : "f";
}

type Node = { moves: string[]; rows: number[][] };
const charts = heads.tables as unknown as Record<number, Record<string, Node>>;

/** Resolve a size to the closest branch of the preflop tree. A raise
 * remains a total on the street, scaled to the actual blinds. */
function opening({ state, hand }: View, random: () => number, calm: boolean) {
  const {
    stack,
    forced: [, big],
  } = sizesOf("holdem", state.stakes);
  const { call, raise } = legal(state)!;
  const depth = stack / big;
  const name = nameOf(hand);
  const equity = preflop[name as keyof typeof preflop];
  const price = call ? call / (state.pot + call) : 0;
  const passive = call ? "c" : "k";
  const top = Math.max(...state.paid);
  // A lesson can start with different stacks and dead money.
  const standardStacks = state.stacks.every((chips, i) => chips + state.paid[i]! === stack);
  const posted = state.raises ? top > big : top === big && state.paid.every((paid) => paid === big || paid === big / 2);
  const table = posted && standardStacks && state.pot === state.paid[0] + state.paid[1] ? charts[depth] : undefined;
  let path = "";
  let node = table?.[path];
  for (const { move } of state.moves) {
    if (!node) break;
    const size = (Number(move.slice(1)) * 2) / big;
    const raises = node.moves.filter(isRaise);
    const diff = (m: string) => Math.abs(Math.log(Number(m.slice(1)) / size));
    const branch = isRaise(move) ? raises.sort((a, b) => diff(a) - diff(b))[0] : move;
    if (!branch || (isRaise(branch) && diff(branch) > Math.log(1.75))) {
      node = undefined;
      break;
    }
    path += branch;
    node = table?.[path];
  }
  // Enormous bets and deep re-raises need a tighter calling range than
  // the nearest ordinary open. Off-tree hands get a price-based decision.
  const threshold = price + (top >= stack / 3 ? 0.16 : 0.09);
  const solvedJam = !raise && path.endsWith("r" + 2 * depth);
  if (!node || (!solvedJam && (!raise || state.raises >= 3))) {
    if (!top && !state.pot) return !calm && raise && equity > 0.6 ? "b" + raise.min : "k";
    if (!calm && raise && equity >= 0.79) return (top ? "r" : "b") + raise.max;
    return equity >= threshold || !call ? passive : "f";
  }
  const weights = node.rows[heads.hands.indexOf(name)]!;
  let roll = random() * weights.reduce((a, b) => a + b, 0);
  const move = node.moves[weights.findIndex((w) => (roll -= w) < 0)] ?? passive;
  if (!isRaise(move)) return call ? (move === "f" ? "f" : "c") : "k";
  if (!raise || calm) return call && equity < threshold ? "f" : passive;
  if (state.raises && equity < 0.52 && random() < 0.75) return price + 0.09 > equity ? "f" : passive;
  const standard = Math.round((Number(move.slice(1)) * big) / 2);
  // A loose caller can pay a larger price. Keep much of the original mix.
  const size = equity > 0.6 && random() < 0.7 ? Math.max(standard, top + 3 * (state.pot + call)) : standard;
  return "r" + Math.max(raise.min, Math.min(raise.max, size));
}

/** Strength against the field on this street. Splitting tied ranks is
 * important when the board plays. */
function field(row: Float64Array) {
  const sorted = row.filter(Number.isFinite).sort();
  const scores = new Map<number, number>();
  for (let i = 0; i < sorted.length; ) {
    let end = i + 1;
    while (end < sorted.length && sorted[i] === sorted[end]) end++;
    scores.set(sorted[i]!, (i + end) / (2 * sorted.length));
    i = end;
  }
  return scores;
}

/** Solve a one-bet game against a weighted calling range. Fold wins
 * the current pot. Called bets pay according to the completed board,
 * averaging over the remaining cards without looking at the deal. */
export function values({ hand, state: s, seat }: View, calm = false) {
  const { call, raise } = legal(s)!;
  const top = Math.max(...s.paid);
  const price = s.pot + call;
  const sizes = new Set([0]);
  if (!calm && raise && s.raises < 3) {
    for (const part of [0.5, 1, 1.5, 2.5, 4])
      sizes.add(Math.min(raise.max, Math.max(raise.min, top + Math.round(part * price))) - top);
  }
  const own = hand.map((c) => deck.indexOf(c));
  const board = s.board.map((c) => deck.indexOf(c));
  const known = [...own, ...board];
  const hands = combos(known);
  const weights = hands.map(() => 1);
  for (let at = 0; at <= s.street; at++) {
    const history = s.moves.filter((m) => m.street === at && m.seat !== seat);
    if (!history.length) continue;
    const prior = board.slice(0, boardAt(at));
    const rated = at ? scores(hands, [prior])[0]! : undefined;
    const strength = rated ? field(rated) : undefined;
    hands.forEach((pair, i) => {
      const power = rated ? strength!.get(rated[i]!)! : preflop[nameOf(pair.map((c) => deck[c]!)) as keyof typeof preflop];
      for (const { move, raises } of history) {
        const value = rise(power, at ? (raises ? 0.81 : 0.65) : raises ? 0.65 : 0.52);
        const bluff = at && power < 0.38 ? (raises ? 0.055 : 0.2) : 0.04;
        const chance =
          move === "k"
            ? 1 - 0.72 * value
            : move === "c"
              ? (0.1 + 0.9 * rise(power, at ? 0.36 : 0.39)) * (1 - 0.6 * value)
              : bluff + 0.78 * value;
        weights[i]! *= chance;
      }
    });
  }
  const ends = boards(board, known, 56);
  const wins = new Float64Array(hands.length),
    powers = new Float64Array(hands.length),
    count = new Uint16Array(hands.length);
  for (const end of ends) {
    const mine = rank([...own, ...end], "holdem").best;
    const row = scores(hands, [end])[0]!;
    const strength = field(row);
    row.forEach((value, i) => {
      if (!Number.isFinite(value)) return;
      count[i]!++;
      wins[i]! += value < mine ? 1 : value === mine ? 0.5 : 0;
      powers[i]! += strength.get(value)!;
    });
  }
  const options = call ? [{ move: "f", ev: 0 }] : [];
  for (const extra of sizes) {
    const total = price + 2 * extra;
    const need =
      extra / Math.max(1, total) + (s.street === 3 ? 0.015 : 0.04) + 0.04 * Math.log1p(extra / Math.max(1, price));
    let gain = 0,
      mass = 0;
    for (let i = 0; i < hands.length; i++) {
      if (!count[i]) continue;
      const w = weights[i]!;
      const match = extra ? rise(powers[i]! / count[i]!, need) : 1;
      const showdown = (wins[i]! / count[i]!) * total - call - extra;
      mass += w;
      gain += w * ((1 - match) * s.pot + match * showdown);
    }
    const move = extra ? (top ? "r" : "b") + (top + extra) : call ? "c" : "k";
    // Allow for model error on chips committed beyond a pot-size bet.
    options.push({ move, ev: gain / mass - 0.04 * Math.max(0, extra - price) });
  }
  return options;
}

export function decide(view: View, random: () => number, calm = false): string {
  if (view.state.game !== "holdem") return classic(view, random, calm);
  if (!view.state.street) return opening(view, random, calm);
  const options = values(view, calm);
  const passive = options.find((o) => o.move === "k" || o.move === "c")!;
  const best = options.reduce((a, b) => (b.ev > a.ev + 1e-8 ? b : a));
  if (isRaise(best.move)) {
    const { call } = legal(view.state)!;
    const equity = (passive.ev + call) / Math.max(1, view.state.pot + call);
    if (equity < (call ? 0.65 : 0.55) && random() > (call ? 0.05 : 0.25))
      return passive.ev > 0 || !call ? passive.move : "f";
  }
  return best.move;
}
