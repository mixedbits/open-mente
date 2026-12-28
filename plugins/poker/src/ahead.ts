import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "./equity.ts";
import { boardAt, GAMES, hasBoard, isStud, lastStreet, type Game } from "./games.ts";
import { tendencies, type Reads } from "./levels.ts";
import { redrawn, rivalsOf, shareOf, toThrow, type Ranked, type View } from "./playout.ts";
import { legal, rankOf, type Seat, type State } from "./rules.ts";

/**
 * What a move is worth with all that may still be bet: the rest of the hand is played out many times, both players betting,
 * folding and drawing in a plain way. A draw is paid when it comes in, a weak hand pays for the streets to come, and a bluff
 * earns what the folds are worth. For the games Hold'em's own engine (opponent.ts) doesn't play.
 */

type Next = () => number;
/**
 * One way the cards may lie: where each hand stands among all it might be, on each street from now on, from 0, the worst, to 1,
 * and the share the first wins. A place, not a share: early on nearly every hand wins about half the time.
 */
interface Line {
  mine: number[];
  theirs: number[];
  share: number;
  style: Style;
}
/** How the other plays: by their cards, or betting or calling whatever they hold. */
type Style = "plain" | "bets" | "calls";
const LINES = 400;
/** Times the betting of one line is played for each move. */
const TIMES = 6;
const mean = (all: readonly number[]) => all.reduce((sum, n) => sum + n, 0) / all.length;

// ---------- 2–7: how a hand ends ----------

const ENDS = 1000;
const suits = "cdhsc";
const ends = new Map<string, Float64Array>();
const score = (hand: readonly string[]) => rankOf("27", hand).best;
/** What the hand comes to with so many draws to make, as a sorted sample. `places`: what is thrown away first. */
function endsOf(hand: readonly string[], draws: number, places: readonly number[] = draws ? toThrow(hand, draws) : []): Float64Array {
  if (!places.length) return Float64Array.of(score(hand));
  const kept = hand.filter((_, i) => !places.includes(i + 1)).map((card) => card[0]!).sort().join("");
  const key = kept + draws;
  const known = ends.get(key);
  if (known) return known;
  const { next } = randomStream([...key].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 1e9, 7));
  // Suits hardly matter in a hand still to be drawn to.
  const cards = [...kept].map((rank, i) => rank + suits[i]);
  const free = deck.filter((card) => !cards.includes(card));
  // One card to come: every one there is.
  if (draws === 1 && places.length === 1) {
    const every = Float64Array.from(free, (card) => score([...cards, card])).sort();
    ends.set(key, every);
    return every;
  }
  const found = Float64Array.from({ length: ENDS }, () => {
    const after = endsOf([...cards, ...sample(next, free, places.length)], draws - 1);
    return after[Math.floor(next() * after.length)]!;
  }).sort();
  ends.set(key, found);
  return found;
}
/** What the other comes to, by the draws left and how many they threw away last: 4 for four or five, 5 before any draw. */
let fields: Float64Array[][] | undefined;
function fieldOf(left: number, drew?: number): Float64Array {
  if (!fields) {
    const { next } = randomStream(27);
    const found: number[][][] = Array.from({ length: 4 }, () => Array.from({ length: 6 }, () => []));
    const one = (all: Float64Array) => all[Math.floor(next() * all.length)]!;
    for (let i = 0; i < 6000; i++) {
      const cards = sample(next, deck, 20);
      let hand = cards.splice(0, 5);
      found[3]![5]!.push(one(endsOf(hand, 3)));
      for (let draws = 3; draws; draws--) {
        const places = toThrow(hand, draws);
        hand = redrawn(hand, places, () => cards.pop()!);
        const end = one(endsOf(hand, draws - 1));
        found[draws - 1]![Math.min(places.length, 4)]!.push(end);
        found[draws - 1]![5]!.push(end);
      }
    }
    fields = found.map((row) => row.map((all) => Float64Array.from(all).sort()));
  }
  const field = fields[left]![drew === undefined ? 5 : Math.min(drew, 4)]!;
  return field.length > 20 ? field : fields[left]![5]!;
}
/** The part of a sorted sample that is below, ties counted half. */
function below(field: Float64Array, value: number): number {
  const edge = (isAfter: boolean) => {
    let [low, high] = [0, field.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (field[middle]! < value || (isAfter && field[middle] === value)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return (edge(false) + edge(true)) / 2 / field.length;
}
const shareIn = (all: Float64Array, field: Float64Array) => all.reduce((sum, end) => sum + below(field, end), 0) / all.length;

/** The shares of any hands with so many draws left, sorted: a hand's place among them is where it stands. */
const usual27: Float64Array[] = [];
function placeIn27(hand: readonly string[], left: number, drew?: number): number {
  usual27[left] ??= (() => {
    const { next } = randomStream(270 + left);
    return Float64Array.from({ length: 400 }, () => {
      const cards = sample(next, deck, 20);
      let one = cards.splice(0, 5);
      for (let draws = 3; draws > left; draws--) one = redrawn(one, toThrow(one, draws), () => cards.pop()!);
      return shareIn(endsOf(one, left), fieldOf(left));
    }).sort();
  })();
  return below(usual27[left]!, shareIn(endsOf(hand, left), fieldOf(left, drew)));
}

/** The cards to throw away in 2–7 that leave the best hand against what the other comes to. */
export function bestThrow({ seat, hand, state }: View): number[] {
  const draws = 4 - state.street;
  const drew = state.moves.findLast(({ seat: who, move, street }) => who !== seat && move[0] === "d" && street === state.street)?.move.length;
  const field = fieldOf(draws - 1, drew === undefined ? undefined : drew - 1);
  let best = toThrow(hand, draws);
  let worth = shareIn(endsOf(hand, draws, best), field) + 0.02;
  for (let set = 0; set < 32; set++) {
    const places = [1, 2, 3, 4, 5].filter((place) => set & (1 << (place - 1)));
    const kept = hand.filter((_, i) => !places.includes(i + 1)).map((card) => card[0]);
    if (places.length && new Set(kept).size < kept.length) continue;
    const found = shareIn(endsOf(hand, draws, places), field);
    if (found > worth) [best, worth] = [places, found];
  }
  return best;
}

// ---------- Stud ----------

const against = (one: Ranked, field: readonly Ranked[]) => mean(field.map((other) => shareOf(one, other)));
/** What a player may be up against: any hand with the cards the other shows. */
const studField = (game: Game, shown: readonly string[], free: readonly string[], next: Next): Ranked[] =>
  Array.from({ length: 60 }, () => rankOf(game, [...shown, ...sample(next, free, 7 - shown.length)]));
function studShare(game: Game, cards: readonly string[], field: readonly Ranked[], free: readonly string[], next: Next): number {
  if (cards.length === 7) return against(rankOf(game, cards), field);
  const left = free.filter((card) => !cards.includes(card));
  return mean(Array.from({ length: 4 }, () => against(rankOf(game, [...cards, ...sample(next, left, 7 - cards.length)]), field)));
}
const usual = new Map<string, Float64Array>();
/** The shares of any hands on a street, sorted. */
function usualStud(game: Game, street: number): Float64Array {
  const known = usual.get(game + street);
  if (known) return known;
  const { next } = randomStream(700 + street);
  const found = Float64Array.from({ length: 300 }, () => {
    const cards = sample(next, deck, 14);
    const shown = cards.slice(9, 10 + Math.min(street, 3));
    const free = deck.filter((card) => !shown.includes(card));
    return studShare(game, cards.slice(0, 3 + street), studField(game, shown, free, next), free, next);
  }).sort();
  usual.set(game + street, found);
  return found;
}

// ---------- the lines ----------

function lines(view: View, seed: number): Line[] {
  const { seat, hand, state } = view;
  const { game, street, board, up, moves } = state;
  const rival: Seat = seat ? 0 : 1;
  const last = lastStreet(game);
  const { rivals, weights: fitting, rest, dealer } = rivalsOf(view, fits, seed);
  const careless = carelessly(moves.filter((m) => m.seat === rival).map((m) => m.move));
  const weights = fitting.map((weight) => 0.9 * weight + careless.bets + careless.calls);
  const { next } = randomStream(seed + 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const pick = () => {
    let roll = next() * total;
    const found = weights.findIndex((weight) => (roll -= weight) < 0);
    const at = found < 0 ? rivals.length - 1 : found;
    const kind = next() * weights[at]!;
    const style: Style = kind < careless.bets ? "bets" : kind < careless.bets + careless.calls ? "calls" : "plain";
    return { hands: rivals[at]!, style };
  };
  const streets = Array.from({ length: last - street + 1 }, (_, i) => street + i);

  if (game === "27") {
    const drew = (who: Seat) => moves.findLast((m) => m.seat === who && m.move[0] === "d")?.move.slice(1).length;
    return Array.from({ length: LINES }, () => {
      const { hands, style } = pick();
      const out = new Set(hands.flat());
      const draw = dealer(rest.filter((card) => !out.has(card)));
      let [a, b, drewA, drewB] = [hand, hands.at(-1)!, drew(seat), drew(rival)];
      const line: Line = { mine: [], theirs: [], share: 0, style };
      for (const at of streets) {
        if (at > street) {
          const [x, y] = [toThrow(a, 4 - at), toThrow(b, 4 - at)];
          [a, b, drewA, drewB] = [redrawn(a, x, draw), redrawn(b, y, draw), x.length, y.length];
        }
        line.mine.push(placeIn27(a, 3 - at, drewB));
        line.theirs.push(placeIn27(b, 3 - at, drewA));
      }
      line.share = shareOf(rankOf(game, a), rankOf(game, b));
      return line;
    });
  }

  if (isStud(game)) {
    const fieldFor = (shown: readonly string[], known: readonly string[]) => studField(game, shown, deck.filter((card) => !known.includes(card)), next);
    const [forMe, forThem] = [fieldFor(up[rival], [...hand, ...up[rival]]), fieldFor(up[seat], [...up[0], ...up[1]])];
    return Array.from({ length: LINES }, () => {
      const { hands, style } = pick();
      const theirs = hands.at(-1)!;
      const free = rest.filter((card) => !theirs.includes(card));
      const cards = sample(next, free, 2 * (last - street));
      const line: Line = { mine: [], theirs: [], share: 0, style };
      let [a, b] = [hand, theirs];
      for (const at of streets) {
        if (at > street) [a, b] = [[...a, cards.pop()!], [...b, cards.pop()!]];
        line.mine.push(below(usualStud(game, at), studShare(game, a, forMe, free, next)));
        line.theirs.push(below(usualStud(game, at), studShare(game, b, forThem, free, next)));
      }
      line.share = shareOf(rankOf(game, a), rankOf(game, b));
      return line;
    });
  }

  // With a board, a few hands are looked at on each of many ways it may end: how it ends matters most.
  const missing = 5 - board.length;
  const runs = !missing ? 1 : missing === 1 ? 40 : 64;
  return Array.from({ length: runs }, () => {
    const end = [...board, ...sample(next, rest, missing)];
    const clear = (cards: readonly string[]) => !cards.some((card) => end.includes(card));
    const them: { cards: string[]; style: Style }[] = [];
    for (let tries = 0; them.length < Math.ceil(LINES / runs) && tries < 2000; tries++) {
      const { hands, style } = pick();
      const cards = hands.at(-1)!;
      if (clear(cards)) them.push({ cards, style });
    }
    const field = Array.from({ length: missing ? 24 : 60 }, () => sample(next, rest, GAMES[game].dealt));
    const free = rest.filter((card) => !end.includes(card));
    const all = [hand, ...them.map(({ cards }) => cards), ...field];
    const looks = streets.map((at) => {
      const now = end.slice(0, boardAt(at));
      const boards = at === last ? [end] : Array.from({ length: 4 }, () => [...now, ...sample(next, free, 5 - now.length)]);
      const each = boards.map((full) => {
        const ranked = all.map((cards) => (cards.some((card) => full.includes(card)) ? undefined : rankOf(game, cards, full)));
        const others = ranked.slice(-field.length).filter((one) => one !== undefined);
        return ranked.map((one) => one && against(one, others));
      });
      const shares = all.map((_, i) => {
        const seen = each.flatMap((row) => row[i] ?? []);
        return seen.length ? mean(seen) : 0.5;
      });
      const sorted = Float64Array.from(shares.slice(-field.length)).sort();
      return shares.map((share) => below(sorted, share));
    });
    const mine = rankOf(game, hand, end);
    return them.map(({ cards, style }, i) => ({ style, mine: looks.map((row) => row[0]!), theirs: looks.map((row) => row[i + 1]!), share: shareOf(mine, rankOf(game, cards, end)) }));
  }).flat();
}

// ---------- the betting ----------

/** How a player strays from the plain way: less of a hand needed to call, more bluffs. */
interface Lean {
  folding: number;
  aggression: number;
}
const PLAIN: Lean = { folding: 0, aggression: 0 };

/** Bluffs for each bet with a good hand, by the size of the bet as a part of the pot. */
const bluffsFor = (size: number) => size / (1 + size);
/** A plain player's move with a hand that stands there, from 0 to 1. `strength`: what the other has bet and called on streets before. */
function plain(s: State, place: number, strength: number, next: Next, { folding, aggression }: Lean): string {
  // The more chips the other has put in, the better its hands, and the worse this one stands among them.
  const at = place - 0.05 * strength;
  const { call, raise } = legal(s)!;
  const top = Math.max(...s.paid);
  const to = raise ? sizeOf(s, 0.75) : 0;
  // As many bluffs for the bets with good hands as make the other's call a close one.
  const bluffs = bluffsFor((to - top) / (s.pot + call));
  const bet = () => (top ? "r" : "b") + to;
  if (!call) return raise && next() < (at > 0.6 - 0.4 * aggression ? 0.85 : at < 0.35 ? bluffs + 0.5 * aggression : 0.1) ? bet() : "k";
  if (raise && next() < (at > 0.76 + 0.06 * s.raises ? 0.8 : at < 0.3 ? 0.25 * bluffs : 0)) return bet();
  return at > (0.8 * call) / (s.pot + call) + 0.04 + 0.04 * s.raises + 0.5 * folding ? "c" : "f";
}
function careless(s: State, style: Style): string {
  const { call, raise } = legal(s)!;
  if (style === "bets" && raise && s.raises < 3) return (Math.max(...s.paid) ? "r" : "b") + sizeOf(s, 0.75);
  return call ? "c" : "k";
}
/** What to bet or raise to, for a part of the pot; in a fixed-limit game there is one size. */
function sizeOf(s: State, part: number): number {
  const { call, raise } = legal(s)!;
  return Math.min(raise!.max, Math.max(raise!.min, Math.max(...s.paid) + Math.round(part * (s.pot + call))));
}

/** How likely the plain player makes a move with a hand that stands there among all it may have: what the other's moves say of its cards. */
export function fits(move: string, at: number, size: number, isAgain: boolean): number {
  const over = (from: number) => 1 / (1 + Math.exp(-14 * (at - from)));
  if (move === "k") return 1 - 0.5 * over(0.65);
  if (move === "c") return 0.05 + over(0.3 + 0.15 * Math.min(size, 2)) * (1 - 0.5 * over(0.92));
  return (isAgain ? 0.35 : 0.9) * bluffsFor(size) + over(isAgain ? 0.74 : 0.6);
}

/**
 * How likely one who doesn't look at their cards makes these moves: one in twenty bets nearly always, one in twenty hardly ever.
 * It is the same for any hand, so the more of the same a player does, the less it says of their cards.
 */
function carelessly(moves: readonly string[]): { bets: number; calls: number } {
  const bets = moves.filter((move) => /^[br]/.test(move)).length;
  const others = moves.filter((move) => move === "k" || move === "c").length;
  return { bets: 0.05 * 0.9 ** bets * 0.1 ** others, calls: 0.05 * 0.05 ** bets * 0.95 ** others };
}

/** Plays a line's betting out from this move and returns what the player wins from here on. */
function bettingOf(from: State, first: string, line: Line, opener: Seat, next: Next, lean: Lean): number {
  const seat = from.toAct!;
  const s: State = { ...from, stacks: [...from.stacks], paid: [...from.paid] };
  const last = lastStreet(s.game);
  let acted = s.moves.filter((m) => m.street === s.street && m.move[0] !== "d").length + (isStud(s.game) && !s.street ? 1 : 0);
  const pay = (who: Seat, to: number) => {
    const chips = to - s.paid[who];
    s.stacks[who] -= chips;
    s.paid[who] = to;
    s.pot += chips;
  };
  const had = s.stacks[seat];
  const weightOf = (move: string) => (/^[br]/.test(move) ? 1 : move === "c" ? 0.5 : 0);
  const put: [number, number] = [0, 0];
  for (const m of s.moves) if (m.street < s.street) put[m.seat] += weightOf(m.move);
  let now: [number, number] = [0, 0];
  for (const m of s.moves) if (m.street === s.street) now[m.seat] += weightOf(m.move);
  for (let move: string | undefined = first; ; move = undefined) {
    const who = s.toAct!;
    const other: Seat = who ? 0 : 1;
    if (who !== seat && line.style !== "plain") move ??= careless(s, line.style);
    move ??= plain(s, (who === seat ? line.mine : line.theirs)[s.street - from.street]!, put[other], next, who === seat ? PLAIN : lean);
    acted++;
    now[who] += weightOf(move);
    if (move === "f") return s.stacks[seat] - had + (who === seat ? 0 : s.pot);
    if (move === "k" || move === "c") pay(who, s.paid[who] + legal(s)!.call);
    else {
      const to = Number(move.slice(1));
      s.least = Math.max(s.least, to - Math.max(...s.paid));
      s.raises++;
      pay(who, to);
    }
    s.toAct = other;
    if (s.paid[0] !== s.paid[1] || (acted < 2 && s.stacks[0] && s.stacks[1])) continue;
    if (s.street === last || !s.stacks[0] || !s.stacks[1]) return s.stacks[seat] - had + line.share * s.pot;
    s.street++;
    put[0] += now[0];
    put[1] += now[1];
    now = [0, 0];
    s.paid = [0, 0];
    s.raises = acted = 0;
    s.least = from.least;
    s.toAct = opener;
  }
}

/** What each move earns on average from here, in chips: folding 0. */
export const worth = (view: View, seed: number, isCalm = false) => weighed(view, seed, isCalm).moves;
/** The same, and the share the hand wins with no more betting. */
function weighed(view: View, seed: number, isCalm: boolean, reads?: Reads): { moves: { move: string; ev: number }[]; share: number } {
  const { state } = view;
  const { call, raise } = legal(state)!;
  const { street, moves, game } = state;
  const top = Math.max(...state.paid);
  const sizes = raise && !isCalm ? (GAMES[game].limit === "fixed" ? [raise.min] : [...new Set([sizeOf(state, 0.5), sizeOf(state, 1)])]) : [];
  const options = [...(call ? ["f", "c"] : ["k"]), ...sizes.map((to) => (top ? "r" : "b") + to)];
  // The button is first before the flop or the first draw, and last after it.
  const began = moves.find((m) => m.street === street && m.move[0] !== "d")?.seat ?? state.toAct!;
  const opener: Seat = !street && !isStud(game) ? (began ? 0 : 1) : began;
  const all = lines(view, seed);
  const { next } = randomStream(seed + 2);
  const lean = tendencies(street ? reads?.post : reads?.pre);
  const found = options.map((move) => {
    if (move === "f") return { move, ev: 0 };
    let sum = 0;
    for (const line of all) for (let i = 0; i < TIMES; i++) sum += bettingOf(state, move, line, opener, next, lean);
    return { move, ev: sum / all.length / TIMES };
  });
  return { moves: found, share: mean(all.map((line) => line.share)) };
}

/** How often it bluffs where a bluff earns most: one who always did would be called every time. */
const BLUFFS = 0.45;
/** The opponent's move: what earns most. The seed differs from hand to hand, so close choices aren't always made alike. */
export function ahead(view: View, random: Next, isCalm = false, reads?: Reads): string {
  const { state } = view;
  if (state.isDraw) return "d" + bestThrow(view).join("");
  const { moves, share } = weighed(view, Math.floor(random() * 1e9), isCalm, reads);
  const isBet = ({ move }: { move: string }) => /^[br]/.test(move);
  // A bet that is hardly better isn't: the best of several estimates is most often one that came out too high.
  const { call } = legal(state)!;
  // With streets to come, seeing the next card is worth a little more than found: it plays on better than the plain player does.
  const isOpen = state.street > 0 && state.street < lastStreet(state.game);
  const value = ({ move, ev }: (typeof moves)[number]) => ev + (state.pot + call) * ((isBet({ move }) ? -0.05 : 0) + (isOpen && move !== "f" ? 0.07 : 0));
  const top = (from: typeof moves) => from.reduce((a, b) => (value(b) > value(a) ? b : a));
  let best = top(moves);
  if (isBet(best) && share < 0.38 && random() > BLUFFS) best = top(moves.filter((move) => !isBet(move)));
  // A starting hand worth next to nothing isn't worth playing: a real player makes it pay more than the plain one does.
  return call && !state.street && best.ev < 0.08 * (state.pot + call) ? "f" : best.move;
}
