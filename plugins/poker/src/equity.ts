import { sample } from "@openmente/simulation-sdk/math";
import { randomStream } from "@openmente/simulation-sdk";
import ranks from "./ranks.json" with { type: "json" };
import type { Hand } from "./table.ts";

export const deck = Object.keys(ranks.primes).flatMap((rank) => Array.from("cdhs", (s) => rank + s));
const factors = deck.map((card) => ranks.primes[card[0] as keyof typeof ranks.primes]);
function lookup(table: typeof ranks.high) {
  const bytes = Buffer.from(table.keys, "base64");
  const map = new Map<number, number>();
  for (let i = 0; i < bytes.length; i += 4) map.set(bytes.readUInt32LE(i), i / 4);
  return map;
}
const high = lookup(ranks.high),
  draw = lookup(ranks.draw),
  low = lookup(ranks.low);

function choose(items: number[], n: number): number[][] {
  if (!n) return [[]];
  return items.flatMap((item, i) => choose(items.slice(i + 1), n - 1).map((rest) => [item, ...rest]));
}
const seven = choose([0, 1, 2, 3, 4, 5, 6], 5);
const omaha = choose([0, 1, 2, 3], 2).flatMap((pair) => choose([4, 5, 6, 7, 8], 3).map((triple) => pair.concat(triple)));
const five = [[0, 1, 2, 3, 4]];

export function rank(cards: number[], game: Hand["game"]) {
  const deuce = game === "27",
    split = game.endsWith("8");
  const choices = deuce ? five : game.startsWith("omaha") ? omaha : seven;
  let best = -Infinity,
    qualifying = -Infinity;
  let made: number[] = [],
    madeLow: number[] = [];
  for (const indexes of choices) {
    let product = 1,
      flush = true;
    const suit = cards[indexes[0]!]! % 4;
    for (const i of indexes) {
      product *= factors[cards[i]!]!;
      if (cards[i]! % 4 !== suit) flush = false;
    }
    const key = 2 * product + Number(flush);
    const score = deuce ? -draw.get(key)! : high.get(key)!;
    if (score > best) {
      best = score;
      made = indexes;
    }
    if (split) {
      const score = -(low.get(2 * product) ?? Infinity);
      if (score > qualifying) {
        qualifying = score;
        madeLow = indexes;
      }
    }
  }
  return { best, qualifying, made, madeLow };
}

export function categoryAt(best: number, game: string) {
  const labels = game === "27" ? ranks.draw.labels : ranks.high.labels;
  return String(labels.find((row) => Number(row[0]) >= Math.abs(best))![1]);
}

function parse(text: string) {
  if (text.length > 104 || !/^(?:[2-9TJQKA][cdhs]|\?\?)*$/.test(text)) throw Error("Expected card pairs.");
  return (text.match(/../g) ?? []).map((card) => deck.indexOf(card));
}

export function equity(game: string, hands: string, board: string, dead: string) {
  if (!["holdem", "omaha", "omaha8", "stud", "stud8", "27"].includes(game) || hands.length > 150) return null;
  const sharedSeventh = game.startsWith("stud") && board.length === 2;
  const size = game === "holdem" ? 2 : game.startsWith("omaha") ? 4 : game === "27" ? 5 : sharedSeventh ? 6 : 7;
  const boardSize = size <= 4 ? 5 : sharedSeventh ? 1 : 0;
  const community = parse(board),
    removed = parse(dead),
    players = hands.split(",").map(parse);
  if (
    community.length > boardSize ||
    removed.includes(-1) ||
    players.length < 2 ||
    players.length > 8 ||
    players.some((h) => h.length !== size)
  )
    return null;
  while (community.length < boardSize) community.push(-1);
  const all = [...players, community];
  const known = all
    .flat()
    .filter((i) => i >= 0)
    .concat(removed);
  const used = new Set(known);
  const pool = deck.map((_, i) => i).filter((i) => !used.has(i));
  const slots = all.flatMap((row) => row.flatMap((card, i) => (card < 0 ? [{ row, i }] : [])));
  if (used.size !== known.length || pool.length < slots.length) return null;
  const shares = players.map(() => 0);
  let rounds = 0;
  const showdown: { category: string; cards: string; low?: string }[] = [];
  function award(scores: number[], pot: number) {
    const best = Math.max(...scores);
    const share = pot / scores.filter((n) => n === best).length;
    scores.forEach((score, i) => {
      if (score === best) shares[i]! += share;
    });
  }
  function run() {
    rounds++;
    const evaluated = players.map((h) => rank(h.concat(community), game as Hand["game"]));
    const lows = evaluated.map((h) => h.qualifying);
    const split = lows.some(Number.isFinite);
    award(
      evaluated.map((h) => h.best),
      split ? 0.5 : 1,
    );
    if (split) award(lows, 0.5);
    if (!slots.length)
      evaluated.forEach(({ best, made, madeLow }, i) => {
        const cards = players[i]!.concat(community);
        const show = (indices: number[]) => indices.map((j) => deck[cards[j]!]).join("");
        showdown.push({
          category: categoryAt(best, game),
          cards: show(made),
          ...(madeLow.length ? { low: show(madeLow) } : {}),
        });
      });
  }
  // Enumerate ordered assignments for up to two unknowns. Larger spaces use a
  // repeatable partial Fisher-Yates shuffle without replacement on each trial.
  const exact = slots.length <= 2;

  function deal(depth: number) {
    const slot = slots[depth];
    if (!slot) {
      run();
      return;
    }
    for (let i = depth; i < pool.length; i++) {
      slot.row[slot.i] = pool[i]!;
      [pool[depth], pool[i]] = [pool[i]!, pool[depth]!];
      deal(depth + 1);
      [pool[depth], pool[i]] = [pool[i]!, pool[depth]!];
    }
  }
  if (exact) deal(0);
  else {
    const random = randomStream(9173301);
    for (let trial = 0; trial < 3000; trial++) {
      const cards = sample(random.next, pool, slots.length);
      slots.forEach(({ row, i }, j) => {
        row[i] = cards[j]!;
      });
      run();
    }
  }
  return {
    game,
    method: exact ? "exact" : "seeded estimate",
    rounds,
    shares: shares.map((n) => n / rounds),
    ...(showdown.length ? { showdown } : {}),
    assumptions: "One shared pot, uniform unseen cards, no further betting or discards.",
  };
}

// Weights specify a conditional range after accounting for blockers. Reject
// incompatible cards instead of silently dropping part of a writer's range.
export function rangeEquity(hero: string, range: string, board: string, dead: string) {
  if (range.length > 300 || hero.includes("?") || parse(hero).length !== 2) return null;
  const entries = range.split(",");
  if (entries.length > 12) return null;
  const seen = new Set<string>();
  const results = entries.map((entry) => {
    const match = /^([2-9TJQKA][cdhs][2-9TJQKA][cdhs])@(\d{1,6}(?:\.\d{1,6})?)$/.exec(entry);
    if (!match || !Number(match[2])) throw Error("Invalid combo weight.");
    const cards = match[1]!,
      key = parse(cards).sort().join(",");
    if (seen.has(key)) throw Error("Repeated combo.");
    seen.add(key);
    const result = equity("holdem", hero + "," + cards, board, dead);
    if (!result) throw Error("Incompatible cards.");
    return { cards, weight: Number(match[2]), heroShare: result.shares[0]!, method: result.method };
  });
  const total = results.reduce((sum, r) => sum + r.weight, 0);
  return {
    heroShare: results.reduce((sum, r) => sum + r.weight * r.heroShare, 0) / total,
    results,
    assumptions: "Heads-up Hold’em, supplied conditional weights, uniform runout, no further betting.",
  };
}

// Many evaluations share the same board. A non-flush score depends only
// on the multiset of ranks. Its prime product is exact for up to seven
// cards. Keep a separate cache for each possible number of cards.
const plain = Array.from({ length: 3 }, () => new Map<number, number>());
export function holdemBoard(board: number[]) {
  const cache = plain[board.length - 3]!;
  let product = 1;
  const counts = [0, 0, 0, 0];
  for (const card of board) {
    product *= factors[card]!;
    counts[card % 4]!++;
  }
  const suit = counts.findIndex((n) => n >= 3);
  return (a: number, b: number) => {
    if (suit !== -1 && counts[suit]! + Number(a % 4 === suit) + Number(b % 4 === suit) >= 5)
      return rank([a, b, ...board], "holdem").best;
    const key = product * factors[a]! * factors[b]!;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const best = rank([a, b, ...board], "holdem").best;
    cache.set(key, best);
    return best;
  };
}
