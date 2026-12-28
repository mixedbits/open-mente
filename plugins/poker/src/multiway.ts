import { randomStream } from "@openmente/simulation-sdk";
import { deck, rank } from "./equity.ts";
import { likely } from "./opponent.ts";
import { standing } from "./playout.ts";
import preflop from "./preflop.json" with { type: "json" };
import { handView, readTable, type Hand } from "./table.ts";

const RANKS = "23456789TJQKA";
const STREETS = ["pre", "flop", "turn", "river"] as const;
const FRAME_STREET: Record<string, number> = { Preflop: 0, Flop: 1, Turn: 2, River: 3, Showdown: 4 };

interface StreetRow {
  name: string;
  words: { seat: string; word: string }[];
}

function streetRows(block: string): StreetRow[] {
  return block.split(/\r?\n/).flatMap((row) => {
    const match = /^\s*street\s+(\w+)(.*)$/i.exec(row);
    if (!match) return [];
    const rest = match[2] ?? "";
    const words = (rest.replace(/\b(?:cards|deal)=("[^"]*"|\S+)/gi, "").match(/[a-z][a-z0-9]{0,7}:[apbrickfuwhl]\d*/gi) ?? []).map(
      (word) => {
        const at = word.indexOf(":");
        return { seat: word.slice(0, at), word: word.slice(at + 1).toLowerCase() };
      },
    );
    return [{ name: match[1]!.toLowerCase(), words }];
  });
}

function nameOf(a: number, b: number): string {
  const cards = [deck[a]!, deck[b]!].toSorted((x, y) => RANKS.indexOf(y[0]!) - RANKS.indexOf(x[0]!));
  const [high, low] = cards as [string, string];
  return high[0]! + low[0]! + (high[0] === low[0] ? "" : high[1] === low[1] ? "s" : "o");
}

/** A public betting action, replayed with the pot, sizes and raise count the rules use. */
interface ReplayAction {
  seat: string;
  street: number;
  move: string;
  size: number;
  raises: number;
}

interface ReplayState {
  names: string[];
  folded: Set<number>;
  stack: number[];
  paid: number[];
  contributed: number[];
  pot: number;
  top: number;
  raises: number;
  acted: Set<number>;
  last?: number;
  actions: ReplayAction[];
}

/** Replays only the public rows up to this step. `u` returns chips without becoming a betting action. */
function replay(hand: Hand, index: number, rows: StreetRow[], currentStreet: number): ReplayState {
  const frame = hand.frames[index]!;
  const names = hand.frames[0]!.seats.map((seat) => seat.id);
  const folded = new Set<number>();
  const stack = hand.frames[0]!.seats.map((seat, i) => {
    if (seat.folded) folded.add(i);
    return seat.stack;
  });
  let pot = hand.frames[0]!.pot;
  let paid = names.map(() => 0);
  const contributed = names.map(() => 0);
  let top = 0;
  let raises = 0;
  let acted = new Set<number>();
  let last: number | undefined;
  const actions: ReplayAction[] = [];
  const currentCount = hand.frames
    .slice(0, index + 1)
    .filter((candidate) => FRAME_STREET[candidate.street] === currentStreet && candidate.actor !== undefined).length;

  for (let street = 0; street <= currentStreet; street++) {
    const row = rows.find((candidate) => candidate.name === STREETS[street]!);
    if (!row) continue;
    paid = names.map(() => 0);
    top = 0;
    raises = 0;
    acted = new Set<number>();
    last = undefined;
    const count = street === currentStreet ? currentCount : row.words.length;
    for (const { seat, word } of row.words.slice(0, count)) {
      const i = names.indexOf(seat);
      if (i < 0) continue;
      const verb = word[0]!;
      const amount = Number(word.slice(1));
      const potBefore = pot;
      const topBefore = top;
      const raisesBefore = raises;
      if (verb === "a" || verb === "p") {
        const chips = Math.min(stack[i]!, Math.max(0, Number.isFinite(amount) ? amount : 0));
        stack[i]! -= chips;
        contributed[i]! += chips;
        pot += chips;
        if (verb === "p") {
          paid[i]! += chips;
          top = Math.max(top, paid[i]!);
        }
        continue;
      }
      if (verb === "u") {
        const back = Math.min(Math.max(0, Number.isFinite(amount) ? amount : 0), paid[i]!);
        paid[i]! -= back;
        stack[i]! += back;
        contributed[i]! -= back;
        pot = Math.max(0, pot - back);
        top = Math.max(0, ...paid);
        // An uncalled return is not a betting action: it changes no turn or raise count.
        continue;
      }
      if (verb === "f") {
        folded.add(i);
        last = i;
        continue;
      }
      if (folded.has(i)) continue;
      if (verb === "k") {
        acted.add(i);
        actions.push({ seat, street, move: "k", size: 0, raises: raisesBefore });
        last = i;
      } else if (verb === "c") {
        const cost = Math.min(stack[i]!, Math.max(0, topBefore - paid[i]!));
        stack[i]! -= cost;
        paid[i]! += cost;
        contributed[i]! += cost;
        pot += cost;
        acted.add(i);
        actions.push({ seat, street, move: "c", size: cost / Math.max(1, potBefore), raises: raisesBefore });
        last = i;
      } else if (verb === "b" || verb === "r" || verb === "i") {
        const before = paid[i]!;
        const allIn = verb === "i" ? stack[i]! : verb === "b" ? (Number.isFinite(amount) ? amount : 0) : 0;
        const wanted = verb === "i" ? before + allIn : verb === "r" ? (Number.isFinite(amount) ? amount : before) : before + allIn;
        const chips = Math.max(0, Math.min(stack[i]!, wanted - before));
        const target = before + chips;
        const call = Math.min(stack[i]!, Math.max(0, topBefore - before));
        const isRaise = target > topBefore;
        const size = isRaise ? (target - topBefore) / Math.max(1, potBefore + call) : chips / Math.max(1, potBefore);
        stack[i]! -= chips;
        paid[i]! = target;
        contributed[i]! += chips;
        pot += chips;
        const move = isRaise ? (topBefore ? "r" : "b") : "c";
        actions.push({ seat, street, move, size, raises: raisesBefore });
        if (isRaise) {
          top = target;
          raises = raisesBefore + 1;
          acted.clear();
        }
        acted.add(i);
        last = i;
      } else continue;
    }
  }
  return { names, folded, stack, paid, contributed, pot, top, raises, acted, ...(last === undefined ? {} : { last }), actions };
}

/** The seat next to act on this postflop street, from the public actions before this step. */
function actorAt(hand: Hand, index: number, rows: StreetRow[], street: number) {
  const state = replay(hand, index, rows, street);
  const { names, folded, stack, paid, top, acted, last } = state;
  const live = names.map((_, i) => i).filter((i) => !folded.has(i));
  if (live.length < 2) return;
  const canAct = live.filter((i) => stack[i]! > 0);
  if (!canAct.length) return;
  // With everyone else all in, the last player with chips owes nothing and has nothing to decide.
  if (canAct.length === 1 && paid[canAct[0]!]! >= top) return;
  // Postflop action starts left of the button, which is the first seat at this table.
  const order = names.map((_, i) => (i + 1) % names.length);
  const start = last === undefined ? 0 : (order.indexOf(last) + 1) % order.length;
  for (let k = 0; k < order.length; k++) {
    const i = order[(start + k) % order.length]!;
    if (folded.has(i) || stack[i]! <= 0) continue;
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
  contestablePot?: number;
  pots?: { amount: number; eligible: string[]; actorEquity: number }[];
  estimatedEquity?: number;
  uniformEquity?: number;
  estimatedCallEv?: number;
  equityMethod?: string;
  exact?: boolean;
  trials?: number;
  baselineTrials?: number;
  assumptions?: string;
  limitations?: string;
}

const NOT_GTO = "This is not a GTO solution; solve-spot and verified hints remain heads-up Hold’em only.";

interface HiddenSeat {
  seat: string;
  card?: number;
}

interface Pot {
  chips: number;
  eligible: number[];
}

/** Main and side pots the actor can win if they call, built from total contributions. */
function actorPots(
  seats: ReturnType<typeof handView>["seats"],
  actor: string,
  toCall: number,
  contributions: number[],
  basePot: number,
): { pots: Pot[]; total: number } | undefined {
  const actorIdx = seats.findIndex((seat) => seat.id === actor);
  if (actorIdx < 0) return;
  const finalContrib = seats.map((seat, i) => (contributions[i] ?? 0) + (i === actorIdx ? toCall : 0));
  const liveIdx = seats.flatMap((seat, i) => (seat.folded ? [] : [i]));
  if (!liveIdx.includes(actorIdx)) return;
  const levels = [...new Set(liveIdx.map((i) => finalContrib[i]!))].sort((a, b) => a - b);
  const allPots: Pot[] = [];
  let under = 0;
  for (const [j, level] of levels.entries()) {
    const upTo = j === levels.length - 1 ? Infinity : level;
    let chips = 0;
    for (const amount of finalContrib) chips += Math.max(0, Math.min(amount, upTo) - under);
    const eligible = liveIdx.filter((i) => finalContrib[i]! >= level);
    const previous = allPots.at(-1);
    if (previous && previous.eligible.length === eligible.length && previous.eligible.every((seat, k) => seat === eligible[k])) {
      previous.chips += chips;
    } else allPots.push({ chips, eligible });
    under = level;
  }
  if (!allPots.length) allPots.push({ chips: 0, eligible: liveIdx });
  if (basePot > 0) allPots[0]!.chips += basePot;
  const pots = allPots.filter((pot) => pot.chips > 0 && pot.eligible.includes(actorIdx));
  return { pots, total: pots.reduce((sum, pot) => sum + pot.chips, 0) };
}

interface Estimate {
  estimatedEquity: number;
  uniformEquity?: number;
  exact: boolean;
  trials: number;
  baselineTrials?: number;
  hiddenOpponents: number;
  visibleOpponents: number;
  pots: { chips: number; eligible: number[]; equity: number }[];
}

function equityAt(
  hand: Hand,
  index: number,
  street: number,
  view: ReturnType<typeof handView>,
  actor: string,
  pots: Pot[],
  totalPot: number,
  hiddenSeats: HiddenSeat[],
  fixed: Map<string, [number, number]>,
  hiddenActions: Map<string, ReplayAction[]>,
  liveOpponents: string[],
): Estimate | undefined {
  const frame = hand.frames[index]!;
  const actorIdx = view.seats.findIndex((seat) => seat.id === actor);
  const actorSeat = view.seats[actorIdx];
  if (!actorSeat || actorSeat.cards.length !== 2 || actorSeat.cards.includes("??") || view.board.includes("??")) return;
  const own = actorSeat.cards.map((card) => deck.indexOf(card));
  if (own.some((card) => card < 0)) return;
  const board = view.board.map((card) => deck.indexOf(card));
  if (board.some((card) => card < 0)) return;
  if (!totalPot || !pots.length) return;
  // Every supplied visible card comes out of the deck, including folded cards and one card of a hidden hand.
  const known = new Set<number>([...own, ...board]);
  for (const seat of frame.seats) {
    for (const card of seat.cards) {
      if (card !== "??" && deck.includes(card)) known.add(deck.indexOf(card));
    }
  }
  for (const [a, b] of fixed.values()) {
    known.add(a);
    known.add(b);
  }
  const required = new Set(hiddenSeats.flatMap((hidden) => (hidden.card === undefined ? [] : [hidden.card])));
  const initialUsed = new Set([...known].filter((card) => !required.has(card)));
  const free = deck.flatMap((_, i) => (known.has(i) ? [] : [i]));

  const boardAtStreet = (s: number) => {
    const then = hand.frames.slice(0, index + 1).find((candidate) => FRAME_STREET[candidate.street] === s);
    const cards = then?.board ?? [];
    return cards.filter((card) => card !== "??").map((card) => deck.indexOf(card)).filter((card) => card >= 0);
  };
  const streetBoard = new Map<number, number[]>();
  for (let s = 1; s <= street; s++) streetBoard.set(s, boardAtStreet(s));

  const seatIndex = new Map(view.seats.map((seat, i) => [seat.id, i]));
  const liveIdx = view.seats.flatMap((seat, i) => (seat.folded ? [] : [i]));
  const baseHands: ([number, number] | undefined)[] = view.seats.map((seat, i) =>
    i === actorIdx ? (own as [number, number]) : fixed.get(seat.id),
  );
  const hiddenIdx = hiddenSeats.map((hidden) => seatIndex.get(hidden.seat)!);
  const potReturns = (end: number[], hands: ([number, number] | undefined)[]) => {
    const scores = new Map<number, number>();
    for (const i of liveIdx) {
      const hand = hands[i];
      if (!hand) return;
      scores.set(i, rank([...hand, ...end], "holdem").best);
    }
    const mine = scores.get(actorIdx)!;
    return pots.map((pot) => {
      let best = -Infinity;
      for (const i of pot.eligible) best = Math.max(best, scores.get(i)!);
      if (mine !== best) return 0;
      const winners = pot.eligible.filter((i) => scores.get(i) === best).length;
      return pot.chips / winners;
    });
  };

  if (!hiddenSeats.length) {
    if (liveOpponents.some((id) => !baseHands[seatIndex.get(id)!])) return;
    const need = 5 - board.length;
    if (need < 0 || need > 2 || free.length < need) return;
    const runouts: number[][] = [];
    if (!need) runouts.push([]);
    else if (need === 1) for (const card of free) runouts.push([card]);
    else for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) runouts.push([free[i]!, free[j]!]);
    let totalReturn = 0;
    const potWon = pots.map(() => 0);
    for (const extra of runouts) {
      const returns = potReturns([...board, ...extra], baseHands);
      if (!returns) return;
      returns.forEach((chips, j) => {
        potWon[j]! += chips;
        totalReturn += chips;
      });
    }
    const share = totalReturn / runouts.length / totalPot;
    return {
      estimatedEquity: share,
      uniformEquity: share,
      exact: true,
      trials: runouts.length,
      hiddenOpponents: 0,
      visibleOpponents: liveOpponents.length,
      pots: pots.map((pot, j) => ({ ...pot, equity: potWon[j]! / runouts.length / pot.chips })),
    };
  }

  const ranges = hiddenSeats.map((hidden) => {
    const combos: [number, number][] =
      hidden.card === undefined ? free.flatMap((a, i) => free.slice(i + 1).map((b): [number, number] => [a, b])) : free.map((card): [number, number] => [hidden.card!, card]);
    if (!combos.length) return;
    const percentiles = new Map<number, number[]>();
    for (let s = 0; s <= street; s++) {
      const then = s === 0 ? [] : (streetBoard.get(s) ?? []);
      if (s && then.length < 3) continue;
      const values = combos.map(([a, b]) =>
        s === 0 ? (preflop as Record<string, number>)[nameOf(a, b)] ?? 0.5 : rank([a, b, ...then], "holdem").best,
      );
      percentiles.set(s, standing(values));
    }
    const weights = combos.map(() => 1);
    for (const action of hiddenActions.get(hidden.seat) ?? []) {
      const strength = percentiles.get(action.street);
      if (!strength) continue;
      for (let i = 0; i < weights.length; i++) {
        weights[i] = weights[i]! * likely(action.move, strength[i]!, action.size, action.raises > 0);
      }
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const cumulative: number[] = [];
    let sum = 0;
    for (const weight of weights) cumulative.push((sum += weight / total));
    return { combos, cumulative };
  });
  if (ranges.some((range) => range === undefined)) return;
  const prepared = ranges as { combos: [number, number][]; cumulative: number[] }[];

  const run = (weighted: boolean, target: number) => {
    const { next } = randomStream(9173301);
    let won = 0;
    let rounds = 0;
    const potWon = pots.map(() => 0);
    for (let trial = 0; trial < target; trial++) {
      const used = new Set(initialUsed);
      const hands = [...baseHands];
      let ok = true;
      for (let k = 0; k < prepared.length; k++) {
        const range = prepared[k]!;
        let chosen: [number, number] | undefined;
        for (let attempt = 0; attempt < 80; attempt++) {
          let index: number;
          if (weighted) {
            const roll = next();
            let low = 0;
            let high = range.cumulative.length - 1;
            while (low < high) {
              const mid = (low + high) >> 1;
              if (range.cumulative[mid]! < roll) low = mid + 1;
              else high = mid;
            }
            index = low;
          } else index = Math.floor(next() * range.combos.length);
          const pair = range.combos[index]!;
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
        hands[hiddenIdx[k]!] = chosen;
      }
      if (!ok) continue;
      const remaining = deck.flatMap((_, i) => (used.has(i) ? [] : [i]));
      const need = Math.max(0, 5 - board.length);
      if (remaining.length < need) continue;
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(next() * (remaining.length - i));
        [remaining[i], remaining[j]] = [remaining[j]!, remaining[i]!];
      }
      const end = [...board, ...remaining.slice(0, need)];
      const returns = potReturns(end, hands);
      if (!returns) continue;
      rounds++;
      returns.forEach((chips, j) => {
        potWon[j]! += chips;
        won += chips;
      });
    }
    return {
      equity: rounds ? won / rounds / totalPot : undefined,
      rounds,
      pots: pots.map((pot, j) => ({ ...pot, equity: rounds ? potWon[j]! / rounds / pot.chips : 0 })),
    };
  };

  const weighted = run(true, 500);
  if (weighted.equity === undefined) return;
  const baseline = run(false, 250);
  return {
    estimatedEquity: weighted.equity,
    ...(baseline.equity === undefined ? {} : { uniformEquity: baseline.equity }),
    exact: false,
    trials: weighted.rounds,
    baselineTrials: baseline.rounds,
    hiddenOpponents: hiddenSeats.length,
    visibleOpponents: liveOpponents.length - hiddenSeats.length,
    pots: weighted.pots,
  };
}

/** Public betting actions as replayed for hidden-range weighting; exposed for tests. */
export function replayedActions(block: string, step = -1): ReplayAction[] | undefined {
  const table = readTable(block);
  if (table.drill) return;
  const { hand } = table;
  const index = step === -1 ? hand.frames.length - 1 : step;
  const frame = hand.frames[index];
  const street = frame ? FRAME_STREET[frame.street] : undefined;
  if (!frame || street === undefined) return;
  return replay(hand, index, streetRows(hand.block), street).actions;
}

/** The public postflop step to use for a tutor looking at a table block as it stands. */
export function tutorFactsStep(hand: Hand): number {
  const firstPostflop = hand.frames.findIndex((frame) => (FRAME_STREET[frame.street] ?? 0) >= 1 && frame.board.length >= 3);
  // A complete hand block carries future streets and a showdown: keep to the first public postflop step there.
  if (firstPostflop >= 0 && hand.frames.some((frame) => frame.street === "Showdown")) return firstPostflop;
  return hand.frames.length - 1;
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
  const state = replay(hand, index, rows, street);
  const actor = actorAt(hand, index, rows, street);
  const view = handView(hand, index);
  const result: MultiwayFacts = {
    supported: true,
    game: hand.game,
    players,
    street: STREETS[street],
    ...(actor ? { actor } : {}),
    pot: view.pot,
    limitations:
      "Visible cards and public actions only; main and side pots by contribution, hidden ranges estimated when needed, uniform runout, no further betting or rake. " +
      NOT_GTO +
      " Other games and preflop multiway spots are not estimated here.",
  };
  if (!actor) {
    result.assumptions = "No seat is to act from the visible public actions at this step.";
    return result;
  }
  const live = view.seats.filter((seat) => seat.id !== actor && !seat.folded);
  result.liveOpponents = live.length;
  if (!live.length) {
    result.assumptions = "No other seat is still in the hand.";
    return result;
  }
  const actorSeat = view.seats.find((seat) => seat.id === actor);
  const toCall = actorSeat?.toMatch ?? 0;
  result.toCall = toCall;
  const contributions = view.seats.map((seat) => state.contributed[state.names.indexOf(seat.id)] ?? 0);
  const basePot = Math.max(0, view.pot - contributions.reduce((sum, chips) => sum + chips, 0));
  const built = actorPots(view.seats, actor, toCall, contributions, basePot);
  const contestable = built?.total ?? 0;
  if (toCall > 0 && contestable > 0) {
    result.contestablePot = contestable;
    result.potOdds = toCall / contestable;
    result.breakEven = result.potOdds;
  }
  const hiddenActions = new Map<string, ReplayAction[]>();
  for (const seat of live) hiddenActions.set(seat.id, []);
  for (const action of state.actions) {
    if (action.seat !== actor && hiddenActions.has(action.seat)) hiddenActions.get(action.seat)!.push(action);
  }
  // Visible opponents are fixed; hidden opponents get ranges from their public play.
  // A partially known hidden hand keeps its visible card and samples only the other.
  const fixed = new Map<string, [number, number]>();
  const hidden: HiddenSeat[] = [];
  for (const seat of live) {
    const known = seat.cards.filter((card) => card !== "??" && deck.includes(card));
    if (seat.cards.length === 2 && known.length === 2) {
      fixed.set(seat.id, [deck.indexOf(known[0]!), deck.indexOf(known[1]!)]);
    } else hidden.push({ seat: seat.id, ...(known.length === 1 ? { card: deck.indexOf(known[0]!) } : {}) });
  }
  const estimate = equityAt(
    hand,
    index,
    street,
    view,
    actor,
    built?.pots ?? [],
    contestable,
    hidden,
    fixed,
    hiddenActions,
    live.map((seat) => seat.id),
  );
  if (!estimate) {
    result.assumptions = "The actor’s two cards are not both visible, so no pot share or call EV is estimated.";
    return result;
  }
  result.estimatedEquity = estimate.estimatedEquity;
  if (estimate.uniformEquity !== undefined) result.uniformEquity = estimate.uniformEquity;
  result.exact = estimate.exact;
  result.trials = estimate.trials;
  if (estimate.baselineTrials !== undefined) result.baselineTrials = estimate.baselineTrials;
  result.pots = estimate.pots.map((pot) => ({
    amount: pot.chips,
    eligible: pot.eligible.map((i) => view.seats[i]!.id),
    actorEquity: pot.equity,
  }));
  result.equityMethod = estimate.exact
    ? `exact over ${estimate.trials} runout${estimate.trials === 1 ? "" : "s"} for visible hands`
    : `seeded estimate: ${estimate.trials} completed weighted trials; ${estimate.baselineTrials ?? 0} completed baseline trials with uniform hidden hands`;
  const price =
    "Actor equity is expected return divided by the total final actor-eligible pot across main and side pots; break-even is the share of that total needed. ";
  result.assumptions = estimate.exact
    ? `Exact share against ${live.length} visible opponent${live.length === 1 ? "" : "s"} over the possible runouts; known visible cards removed, side pots by contribution, no further betting or rake. ` +
      price +
      NOT_GTO
    : `This is an estimate against ${live.length} live opponent${live.length === 1 ? "" : "s"} ` +
      `(${estimate.visibleOpponents} visible fixed, ${estimate.hiddenOpponents} hidden). ` +
      "Hidden opponents’ hands are assumed drawn from ranges weighted only by their public actions; known cards are never dealt, " +
      "and a partially known hidden hand is restricted to its known card. Uniform runout, side pots by contribution, no further betting. " +
      price +
      NOT_GTO;
  if (toCall > 0 && contestable > 0) result.estimatedCallEv = estimate.estimatedEquity * contestable - toCall;
  return result;
}
