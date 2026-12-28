import { randomStream } from "@openmente/simulation-sdk";
import { deck, rank } from "./equity.ts";
import { likely } from "./opponent.ts";
import { standing } from "./playout.ts";
import preflop from "./preflop.json" with { type: "json" };
import { handView, type Hand } from "./table.ts";

const RANKS = "23456789TJQKA";
const STREETS = ["pre", "flop", "turn", "river"] as const;
const FRAME_STREET: Record<string, number> = { Preflop: 0, Flop: 1, Turn: 2, River: 3, Showdown: 4 };

interface StreetRow {
  name: string;
  cards: string[];
  words: { seat: string; word: string }[];
}

function streetRows(block: string): StreetRow[] {
  return block.split(/\r?\n/).flatMap((row) => {
    const match = /^\s*street\s+(\w+)(.*)$/i.exec(row);
    if (!match) return [];
    const rest = match[2] ?? "";
    const cards = /\bcards=([2-9TJQKA?][cdhs?]+)/i.exec(rest)?.[1] ?? "";
    const words = (rest.replace(/\b(?:cards|deal)=("[^"]*"|\S+)/gi, "").match(/[a-z][a-z0-9]{0,7}:[apbrickfuwhl]\d*/gi) ?? []).map(
      (word) => {
        const at = word.indexOf(":");
        return { seat: word.slice(0, at), word: word.slice(at + 1).toLowerCase() };
      },
    );
    return [{ name: match[1]!.toLowerCase(), cards: cards.match(/../g) ?? [], words }];
  });
}

function nameOf(a: number, b: number): string {
  const cards = [deck[a]!, deck[b]!].toSorted((x, y) => RANKS.indexOf(y[0]!) - RANKS.indexOf(x[0]!));
  const [high, low] = cards as [string, string];
  return high[0]! + low[0]! + (high[0] === low[0] ? "" : high[1] === low[1] ? "s" : "o");
}

/** The seat next to act on this postflop street, from the visible actions before this step. */
function actorAt(hand: Hand, index: number, rows: StreetRow[], street: number) {
  const names = hand.frames[0]!.seats.map((seat) => seat.id);
  const frame = hand.frames[index]!;
  const header = hand.frames.find((candidate) => FRAME_STREET[candidate.street] === street);
  if (!header) return;
  // Postflop action starts left of the button, which is the first seat at this table.
  const order = names.map((_, i) => (i + 1) % names.length);
  const folded = new Set<number>();
  const stack = new Map<number, number>();
  header.seats.forEach((seat, i) => {
    if (seat.folded) folded.add(i);
    stack.set(i, seat.stack);
  });
  const paid = names.map(() => 0);
  const acted = new Set<number>();
  let top = 0;
  let last: number | undefined;
  const count = hand.frames
    .slice(0, index + 1)
    .filter((candidate) => candidate.street === frame.street && candidate.actor !== undefined).length;
  const row = rows.find((candidate) => candidate.name === STREETS[street]!);
  const words = row?.words.slice(0, count) ?? [];
  for (const { seat: id, word } of words) {
    const i = names.indexOf(id);
    if (i < 0 || folded.has(i)) continue;
    const verb = word[0]!;
    const amount = Number(word.slice(1));
    if (verb === "f") folded.add(i);
    else if (verb === "k") acted.add(i);
    else if (verb === "c") {
      const chips = Math.min(stack.get(i) ?? 0, Math.max(0, top - paid[i]!));
      stack.set(i, (stack.get(i) ?? 0) - chips);
      paid[i] = paid[i]! + chips;
      acted.add(i);
    } else if (verb === "b" || verb === "r") {
      const target = Number.isFinite(amount) ? amount : top;
      const chips = Math.max(0, target - paid[i]!);
      stack.set(i, (stack.get(i) ?? 0) - Math.min(stack.get(i) ?? 0, chips));
      paid[i] = target;
      if (target > top) {
        top = target;
        acted.clear();
      }
      acted.add(i);
    } else if (verb === "i") {
      const target = paid[i]! + (stack.get(i) ?? 0);
      stack.set(i, 0);
      paid[i] = target;
      if (target > top) {
        top = target;
        acted.clear();
      }
      acted.add(i);
    } else if (verb === "u") {
      paid[i] = Math.max(0, paid[i]! - (Number.isFinite(amount) ? amount : 0));
      continue;
    } else continue;
    last = i;
  }
  const live = names.map((_, i) => i).filter((i) => !folded.has(i));
  if (live.length < 2) return;
  const canAct = names.map((_, i) => i).filter((i) => !folded.has(i) && (stack.get(i) ?? 0) > 0);
  if (!canAct.length) return;
  const start = last === undefined ? 0 : (order.indexOf(last) + 1) % order.length;
  for (let k = 0; k < order.length; k++) {
    const i = order[(start + k) % order.length]!;
    if (folded.has(i) || (stack.get(i) ?? 0) <= 0) continue;
    if (!acted.has(i) || paid[i]! < top) return names[i];
  }
}

export interface MultiwayFacts {
  supported: boolean;
  reason?: string;
  game?: string;
  players?: number;
  street?: string;
  liveOpponents?: number;
  actor?: string;
  pot?: number;
  toCall?: number;
  potOdds?: number;
  breakEven?: number;
  estimatedEquity?: number;
  uniformEquity?: number;
  estimatedCallEv?: number;
  equityMethod?: string;
  assumptions?: string;
  limitations?: string;
}

const NOT_GTO = "This is a labelled estimate, not a GTO solution; solve-spot and verified hints remain heads-up Hold’em only.";

function equityAt(
  hand: Hand,
  index: number,
  street: number,
  view: ReturnType<typeof handView>,
  actor: string,
  hiddenSeats: string[],
  fixed: Map<string, [number, number]>,
  hiddenActions: Map<string, { street: number; word: string }[]>,
  liveOpponents: string[],
) {
  const actorSeat = view.seats.find((seat) => seat.id === actor);
  if (!actorSeat || actorSeat.cards.length !== 2 || actorSeat.cards.includes("??") || view.board.includes("??")) return;
  const own = actorSeat.cards.map((card) => deck.indexOf(card));
  if (own.some((card) => card < 0)) return;
  const board = view.board.map((card) => deck.indexOf(card));
  const known = new Set([...own, ...board]);
  for (const [a, b] of fixed.values()) {
    known.add(a);
    known.add(b);
  }
  const free = deck.flatMap((_, i) => (known.has(i) ? [] : [i]));
  const combos: [number, number][] = [];
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) combos.push([free[i]!, free[j]!]);
  if (!combos.length) return;

  const boardAtStreet = (s: number) => {
    const frame = hand.frames.slice(0, index + 1).find((candidate) => FRAME_STREET[candidate.street] === s);
    const cards = frame?.board ?? [];
    return cards.filter((card) => card !== "??").map((card) => deck.indexOf(card));
  };
  const percentiles = new Map<number, number[]>();
  for (let s = 0; s <= street; s++) {
    const then = s === 0 ? [] : boardAtStreet(s);
    if (s && then.length < 3) continue;
    const values = combos.map(([a, b]) =>
      s === 0 ? (preflop as Record<string, number>)[nameOf(a, b)] ?? 0.5 : rank([a, b, ...then], "holdem").best,
    );
    percentiles.set(s, standing(values));
  }

  const ranges = hiddenSeats.map((seat) => {
    const weights = combos.map(() => 1);
    const actions = hiddenActions.get(seat) ?? [];
    for (const action of actions) {
      const strength = percentiles.get(action.street);
      if (!strength) continue;
      const verb = action.word[0]!;
      const amount = Number(action.word.slice(1));
      const size = Number.isFinite(amount) && amount > 0 ? Math.min(2, amount / Math.max(1, view.pot)) : 0;
      for (let i = 0; i < weights.length; i++) {
        weights[i] = weights[i]! * likely(verb, strength[i]!, size, verb === "r");
      }
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const cumulative: number[] = [];
    let sum = 0;
    for (const weight of weights) cumulative.push((sum += weight / total));
    return cumulative;
  });

  const run = (weighted: boolean, trials: number) => {
    const { next } = randomStream(9173301);
    const pick = (cumulative: number[] | undefined) => {
      if (!cumulative) return Math.floor(next() * combos.length);
      const roll = next();
      let low = 0;
      let high = cumulative.length - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (cumulative[mid]! < roll) low = mid + 1;
        else high = mid;
      }
      return low;
    };
    let won = 0;
    let rounds = 0;
    for (let trial = 0; trial < trials; trial++) {
      const used = new Set<number>(known);
      const opponents: [number, number][] = [];
      for (const [a, b] of fixed.values()) opponents.push([a, b]);
      let ok = true;
      for (let k = 0; k < hiddenSeats.length; k++) {
        let chosen: [number, number] | undefined;
        for (let attempt = 0; attempt < 40; attempt++) {
          const pair = combos[pick(weighted ? ranges[k] : undefined)]!;
          if (!used.has(pair[0]) && !used.has(pair[1])) {
            chosen = pair;
            break;
          }
        }
        if (!chosen) {
          ok = false;
          break;
        }
        used.add(chosen[0]);
        used.add(chosen[1]);
        opponents.push(chosen);
      }
      if (!ok) continue;
      const remaining = deck.flatMap((_, i) => (used.has(i) ? [] : [i]));
      const need = Math.max(0, 5 - board.length);
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(next() * (remaining.length - i));
        [remaining[i], remaining[j]] = [remaining[j]!, remaining[i]!];
      }
      const end = [...board, ...remaining.slice(0, need)];
      const mine = rank([...own, ...end], "holdem").best;
      let best = -Infinity;
      let ties = 0;
      for (const opponent of opponents) {
        const score = rank([opponent[0], opponent[1], ...end], "holdem").best;
        if (score > best) {
          best = score;
          ties = 1;
        } else if (score === best) ties++;
      }
      rounds++;
      if (mine > best) won += 1;
      else if (mine === best) won += 1 / (1 + ties);
    }
    return rounds ? won / rounds : undefined;
  };

  const trials = 500;
  const estimatedEquity = run(true, trials);
  const uniformEquity = run(false, Math.max(1, Math.floor(trials / 2)));
  if (estimatedEquity === undefined) return;
  return {
    estimatedEquity,
    ...(uniformEquity === undefined ? {} : { uniformEquity }),
    hiddenOpponents: hiddenSeats.length,
    visibleOpponents: liveOpponents.length - hiddenSeats.length,
    trials,
  };
}

/** Multiway Hold’em facts after the flop: visible made hands, the actor's price, and labelled estimates. Never a GTO claim. */
export function multiway(hand: Hand, index: number): MultiwayFacts | undefined {
  const frame = hand.frames[index];
  if (!frame) return;
  const players = hand.frames[0]!.seats.length;
  if (players < 3) return;
  if (hand.game !== "holdem") {
    return { supported: false, game: hand.game, reason: "Multiway analysis supports Texas Hold’em only." };
  }
  const street = FRAME_STREET[frame.street];
  if (street === 4) {
    return { supported: false, game: hand.game, reason: "No decision to analyze at showdown." };
  }
  if (street === undefined || street < 1 || street > 3 || frame.board.length < 3) {
    return { supported: false, game: hand.game, reason: "Multiway estimates cover Hold’em flop, turn and river spots only." };
  }
  if (frame.board.includes("??")) {
    return { supported: false, game: hand.game, reason: "The board is not fully visible." };
  }
  const rows = streetRows(hand.block);
  const actor = actorAt(hand, index, rows, street);
  const view = handView(hand, index);
  const result: MultiwayFacts = {
    supported: true,
    game: hand.game,
    players,
    street: STREETS[street],
    liveOpponents: view.seats.filter((seat) => seat.id !== actor && !seat.folded).length,
    ...(actor ? { actor } : {}),
    pot: view.pot,
    limitations:
      "Visible cards and public actions only; one shared pot, estimated hidden ranges, uniform runout, no further betting or rake. " +
      NOT_GTO +
      " Other games and preflop multiway spots are not estimated here.",
  };
  if (!actor) {
    result.assumptions = "No seat is to act from the visible public actions at this step.";
    return result;
  }
  const actorSeat = view.seats.find((seat) => seat.id === actor);
  const toCall = actorSeat?.toMatch ?? 0;
  result.toCall = toCall;
  if (toCall > 0) {
    result.potOdds = toCall / (view.pot + toCall);
    result.breakEven = result.potOdds;
  }
  const live = view.seats.filter((seat) => seat.id !== actor && !seat.folded);
  if (!live.length) {
    result.assumptions = "No other seat is still in the hand.";
    return result;
  }
  // Only public actions up to this step weigh hidden ranges. Never use later streets or showdown cards.
  const hiddenActions = new Map<string, { street: number; word: string }[]>();
  for (const seat of live) hiddenActions.set(seat.id, []);
  for (let s = 0; s <= street; s++) {
    const row = rows.find((candidate) => candidate.name === STREETS[s]!);
    if (!row) continue;
    const count =
      s === street
        ? hand.frames.slice(0, index + 1).filter((candidate) => candidate.street === frame.street && candidate.actor !== undefined).length
        : row.words.length;
    for (const { seat, word } of row.words.slice(0, count)) {
      const verb = word[0]!;
      if (!"kcbri".includes(verb) || seat === actor || !hiddenActions.has(seat)) continue;
      hiddenActions.get(seat)!.push({ street: s, word });
    }
  }
  // Visible opponents are fixed; hidden opponents get ranges from their public play.
  const fixed = new Map<string, [number, number]>();
  const hidden: string[] = [];
  for (const seat of live) {
    const cards = seat.cards;
    if (cards.length === 2 && !cards.includes("??") && cards.every((card) => deck.includes(card))) {
      fixed.set(seat.id, [deck.indexOf(cards[0]!), deck.indexOf(cards[1]!)]);
    } else hidden.push(seat.id);
  }
  const estimate = equityAt(hand, index, street, view, actor, hidden, fixed, hiddenActions, live.map((seat) => seat.id));
  if (!estimate) {
    result.assumptions = "The actor’s two cards are not both visible, so no pot share or call EV is estimated.";
    return result;
  }
  result.estimatedEquity = estimate.estimatedEquity;
  if ("uniformEquity" in estimate && estimate.uniformEquity !== undefined) result.uniformEquity = estimate.uniformEquity;
  result.equityMethod = `seeded estimate (${estimate.trials} runouts; visible hands fixed, hidden hands weighted only by public betting)`;
  result.assumptions =
    `Actor’s known cards against ${live.length} live opponent${live.length === 1 ? "" : "s"} ` +
    `(${estimate.visibleOpponents} visible, ${estimate.hiddenOpponents} hidden). ` +
    "Hidden hands are sampled from ranges weighted only by their public actions; uniform runout, single pot, no further betting. " +
    NOT_GTO;
  if (toCall > 0) result.estimatedCallEv = estimate.estimatedEquity * (view.pot + toCall) - toCall;
  return result;
}
