import { chart } from "./charts.ts";
import { deck } from "./equity.ts";
import { GAMES, isStud } from "./games.ts";
import { categoryOf, MOST_BETS, rankOf } from "./rules.ts";
import { readTable } from "./table.ts";

export const BUILDS = ["holdem", "omaha", "omaha8", "stud", "stud8", "27"] as const;
export type Built = (typeof BUILDS)[number];
/** A hand the learner saw somewhere and sets up move by move. It is kept like this, so that it can be changed later. */
export interface Draft {
  title: string;
  game: Built;
  /** From the button on, clockwise. `cards` are known all along; `shown` were seen at the end, or `-` for thrown away unseen. */
  seats: { name: string; stack: number; cards?: string; shown?: string }[];
  /** Small and big blind, in the games with blinds. */
  blinds?: [small: number, big: number];
  /** Ante each player pays, or 0; in Stud every player pays it. */
  ante: number;
  /** The big blind pays the ante for everyone. */
  isBigAnte?: boolean;
  /** In Stud, the bring-in. */
  bringIn?: number;
  /** In Stud, the small and big bet. */
  bets?: [small: number, big: number];
  /**
   * `f`, `k` check, `c` call, `r120` bets or raises to 120 in all on the street;
   * `=2c7dJh` what comes on the board; `+4s??7h` a Stud street's cards to the players still in, in seat order;
   * `d24:3h7d` or `d` what a 2–7 player throws away and draws; `~2` who acts first when an unknown upcard decides it.
   */
  log: string[];
  /** Who won, where nobody showed a hand: one for each pot asked about. */
  won?: number[];
}
export type Next =
  | { does: "move"; seat: number; call: number; pot: number; raise?: { min: number; max: number; all: number; isBet: boolean } }
  | { does: "board"; street: string; count: number }
  | { does: "deal"; street: string; seats: number[] }
  | { does: "first"; seats: number[] }
  | { does: "draw"; seat: number; street: string; cards: string[] }
  | { does: "show"; seat: number; missing?: number[] }
  | { does: "winner"; seats: number[]; chips: number }
  | { does: "done"; result: string };

export const MOST_PLAYERS = 9;
export const MOST_SEVEN_PLAYERS = 8;
const AT_THE_TABLE = 8;
const MOST_STEPS = 40;
const MOST_CHIPS = 100_000_000;
const LONGEST_MOVE = 40;
const RANKS = "23456789TJQKA";
const sum = (list: readonly number[]) => list.reduce((all, n) => all + n, 0);
const cardsIn = (text: string) => text.match(/../g) ?? [];
const height = (card: string) => RANKS.indexOf(card[0]!) * 4 + "cdhs".indexOf(card[1]!);
type Word = [seat: number, word: string];
type FinalHand = { cards?: string[]; fromShown?: boolean; missing?: number[] };
type DrawMade = { seat: number; slots: number[]; cards: string[] };

type StreetCard = { seat: number; card: string };

/** The table while a hand is being played, and what a move may change on it. */
interface Table {
  draft: Draft;
  game: Built;
  seats: Draft["seats"];
  count: number;
  limit: "no" | "pot" | "fixed";
  dealt: number;
  stud: boolean;
  draw: boolean;
  community: boolean;
  blinds: [number, number];
  smallAt: number;
  bigAt: number;
  antes: number[];
  stacks: number[];
  /** What each has put in beside the antes. */
  live: number[];
  paid: number[];
  folded: Set<number>;
  words: Word[][];
  board: string[];
  hands: string[][];
  used: Set<string>;
  streetDeals: StreetCard[][];
  streetDraws: DrawMade[][];
  awards: Word[];
  least: number;
  fixed: [number, number];
  /** What there was to match when a seat last acted on this street. */
  met: Map<number, number>;
  waiting: number[];
  pendingOpen?: number[];
  drawing: boolean;
  drawQueue: number[];
  done: number;
}

function put(t: Table, seat: number, chips: number) {
  t.stacks[seat]! -= chips;
  t.paid[seat]! += chips;
  t.live[seat]! += chips;
}
const left = (t: Table) => t.seats.map((_, i) => i).filter((i) => !t.folded.has(i));
const activeFrom = (t: Table, first: number) => t.seats.map((_, i) => (first + i) % t.count).filter((i) => !t.folded.has(i));
/** What a seat has to match. A big blind too short for the whole blind is still called at the whole, while others can play for it. */
const price = (t: Table, seat: number) =>
  Math.max(...t.paid, !t.stud && t.words.length === 1 && left(t).some((i) => i !== seat && t.stacks[i]) ? t.blinds[1]! : 0);
const fromSeat = (t: Table, first: number) => t.seats.map((_, i) => (first + i) % t.count).filter((i) => !t.folded.has(i) && t.stacks[i]);
/** Those still to act, in turn. With the others all in, one who owes nothing has nothing to decide. */
function roundOf(t: Table, first: number) {
  const can = fromSeat(t, first);
  return can.length > 1 ? can : can.filter((i) => t.paid[i]! < price(t, i));
}
const potOf = (t: Table) => sum(t.antes) + sum(t.live);
const betAt = (t: Table, street: number) => (street < 2 ? t.fixed[0] : t.fixed[1]);
const raiseOf = (t: Table, seat: number) => {
  const top = price(t, seat);
  const all = t.paid[seat]! + t.stacks[seat]!;
  // With the others all in, more would only come back.
  if (all <= top || !left(t).some((i) => i !== seat && t.stacks[i])) return undefined;
  const before = t.met.get(seat);
  if (t.limit === "fixed") {
    const bet = betAt(t, t.words.length - 1);
    const bets = Math.floor(top / bet);
    // Someone all in for less than a raise doesn't let those who have acted raise again.
    if (bets >= MOST_BETS || (before !== undefined && bets === Math.floor(before / bet))) return undefined;
    const most = (bets + 1) * bet;
    const max = Math.min(all, most);
    return { min: Math.min(max, most), max, all, isBet: !top };
  }
  if (before !== undefined && top - before < t.least) return undefined;
  const most = t.limit === "no" ? all : 2 * top + potOf(t) - t.paid[seat]!;
  const max = Math.min(all, most);
  return { min: Math.min(max, top + t.least), max, all, isBet: !top };
};
/** Once a street is over, what nobody called goes back. */
function giveBack(t: Table) {
  const [most, second] = t.paid.toSorted((a, b) => b - a) as [number, number];
  if (most === second) return;
  const seat = t.paid.indexOf(most);
  t.words.at(-1)!.push([seat, `u${most - second}`]);
  t.paid[seat] = second;
  t.live[seat]! -= most - second;
  t.stacks[seat]! += most - second;
}

const upCards = (t: Table, seat: number, street: number) => {
  const count = 1 + Math.min(street, 3);
  return t.hands[seat]!.slice(2, 2 + count);
};
const showWorth = (t: Table, cards: string[]) => {
  const ranks = cards.map((card) => RANKS.indexOf(card[0]!));
  const times = (rank: number) => ranks.filter((other) => other === rank).length;
  const sorted = ranks.toSorted((a, b) => times(b) - times(a) || b - a);
  return [...sorted.map(times), ...sorted, ...(t.game === "stud" ? cards.map(height).sort((a, b) => b - a) : [])];
};
/** The best hand showing opens: pairs first, then high cards; Stud breaks ties by suit, Hi/Lo by seat. */
function opener(t: Table, street: number, active: number[]) {
  const worth = (seat: number) => showWorth(t, upCards(t, seat, street));
  let best = active[0]!;
  let bestWorth = worth(best);
  for (const seat of active.slice(1)) {
    const next = worth(seat);
    let better = false;
    for (let i = 0; i < Math.max(bestWorth.length, next.length); i++) {
      const a = next[i] ?? 0;
      const b = bestWorth[i] ?? 0;
      if (a !== b) {
        better = a > b;
        break;
      }
    }
    if (better) {
      best = seat;
      bestWorth = next;
    }
  }
  return best;
}
const unknownUp = (t: Table, street: number, active: number[]) => active.some((seat) => upCards(t, seat, street).includes("??"));

/** Stud: the lowest upcard brings it in. */
function startStud(t: Table) {
  let low = -1;
  for (let i = 0; i < t.count; i++) {
    const card = t.hands[i]![2]!;
    if (card === "??") continue;
    if (low < 0 || height(card) < height(t.hands[low]![2]!)) low = i;
  }
  const bringInSeat = Math.max(0, low);
  const chips = Math.min(t.draft.bringIn ?? 0, t.stacks[bringInSeat]!);
  if (chips) {
    put(t, bringInSeat, chips);
    t.words[0]!.push([bringInSeat, `p${chips}`]);
  }
  t.least = t.draft.bringIn ?? 0;
  return bringInSeat;
}
/** The button games: the small and big blinds. */
function postBlinds(t: Table) {
  for (const [seat, blind] of [[t.smallAt, t.blinds[0]!], [t.bigAt, t.blinds[1]!]] as const) {
    const chips = Math.min(blind, t.stacks[seat]!);
    if (!chips) continue;
    put(t, seat, chips);
    t.words[0]!.push([seat, `p${chips}`]);
  }
}

/** 2–7: throws away the slots named and deals their replacements, then goes on to the next player. */
function dealDraw(t: Table, move: string): boolean {
  if (!t.draw) return false;
  if (!t.drawing) {
    if (t.waiting.length || t.words.length - 1 >= 3 || left(t).length < 2) return false;
    giveBack(t);
    t.words.push([]);
    t.streetDeals.push([]);
    t.streetDraws.push([]);
    t.paid = t.paid.map(() => 0);
    t.met.clear();
    t.least = t.blinds[1]!;
    t.drawing = true;
    t.drawQueue = activeFrom(t, 1);
  }
  if (!t.drawing || !t.drawQueue.length) return false;
  const seat = t.drawQueue[0]!;
  let parsed: { slots: number[]; cards: string[] } | undefined;
  if (move === "d" || move === "d0") parsed = { slots: [], cards: [] };
  else {
    const match = /^d([1-5]{1,5}):((?:[2-9TJQKA][cdhs]|\?\?){1,5})$/.exec(move);
    if (match) {
      const slotsText = match[1]!;
      const cards = cardsIn(match[2]!);
      const slots = [...slotsText].map(Number);
      if (new Set(slots).size === slots.length && slots.every((slot, i) => !i || slot > slots[i - 1]!) && cards.length === slots.length) parsed = { slots, cards };
    }
  }
  if (!parsed) return false;
  const fresh = new Set<string>();
  let valid = true;
  for (const card of parsed.cards) {
    if (card === "??") continue;
    if (!deck.includes(card) || t.used.has(card) || fresh.has(card)) {
      valid = false;
      break;
    }
    fresh.add(card);
  }
  if (!valid) return false;
  for (const [i, slot] of parsed.slots.entries()) {
    const card = parsed.cards[i]!;
    t.hands[seat]![slot - 1] = card;
  }
  for (const card of parsed.cards) if (card !== "??") t.used.add(card);
  t.streetDraws.at(-1)!.push({ seat, slots: parsed.slots, cards: parsed.cards });
  t.drawQueue.shift();
  if (!t.drawQueue.length) {
    t.drawing = false;
    t.waiting = roundOf(t, 1);
  }
  return true;
}

/** The board games: the flop, turn and river cards. */
function dealBoard(t: Table, move: string): boolean {
  const cards = cardsIn(move.slice(1));
  const street = t.words.length - 1;
  if (!t.community || t.waiting.length || t.board.length >= 5 || left(t).length < 2 || cards.length !== [3, 1, 1][street] || new Set(cards).size !== cards.length || cards.some((card) => t.used.has(card) || !deck.includes(card))) return false;
  giveBack(t);
  for (const card of cards) t.used.add(card);
  t.board.push(...cards);
  t.words.push([]);
  t.streetDeals.push([]);
  t.streetDraws.push([]);
  t.paid = t.paid.map(() => 0);
  t.least = t.blinds[1]!;
  t.met.clear();
  t.waiting = roundOf(t, 1);
  return true;
}

/** Stud: one card to each player still in, and whoever shows best opens unless an unknown upcard hides it. */
function dealStud(t: Table, move: string): boolean {
  const street = t.words.length - 1;
  if (!t.stud || t.waiting.length || t.pendingOpen || t.drawing || street >= 4 || left(t).length < 2) return false;
  const active = left(t);
  if (move.length !== 1 + 2 * active.length) return false;
  const tokens = cardsIn(move.slice(1));
  if (tokens.length !== active.length) return false;
  const seen = new Set<string>();
  let valid = true;
  for (const card of tokens) {
    if (card === "??") continue;
    if (!deck.includes(card) || t.used.has(card) || seen.has(card)) {
      valid = false;
      break;
    }
    seen.add(card);
  }
  if (!valid) return false;
  giveBack(t);
  t.words.push([]);
  t.streetDeals.push([]);
  t.streetDraws.push([]);
  for (const [i, seat] of active.entries()) {
    const card = tokens[i]!;
    t.hands[seat]!.push(card);
    if (card !== "??") t.used.add(card);
    t.streetDeals.at(-1)!.push({ seat, card });
  }
  t.paid = t.paid.map(() => 0);
  t.met.clear();
  t.least = t.draft.bringIn ?? 0;
  const nextStreet = t.words.length - 1;
  const bettors = active.filter((seat) => t.stacks[seat]);
  if (bettors.length >= 2) {
    if (unknownUp(t, nextStreet, active)) {
      t.pendingOpen = bettors;
      t.waiting = [];
    } else t.waiting = roundOf(t, opener(t, nextStreet, active));
  } else t.waiting = [];
  return true;
}

/** One betting move: fold, check, call, or raise to the amount named. */
function bet(t: Table, move: string): boolean {
  const seat = t.waiting[0];
  if (seat === undefined) return false;
  const top = Math.max(...t.paid);
  const due = price(t, seat);
  const cost = Math.min(t.stacks[seat]!, due - t.paid[seat]!);
  const street = t.words.at(-1)!;
  if (move === "f") {
    t.folded.add(seat);
    street.push([seat, "f"]);
    t.waiting = left(t).length < 2 ? [] : t.waiting.slice(1);
  } else if (move === "k" || move === "c") {
    if ((move === "c") !== cost > 0) return false;
    // More than anyone has put in yet, where the big blind was short: the table needs the amount.
    street.push([seat, t.paid[seat]! + cost > top ? `${top ? "r" : "b"}${t.paid[seat]! + cost}` : move]);
    put(t, seat, cost);
    t.waiting = t.waiting.slice(1);
  } else {
    const to = Number(/^r(\d{1,9})$/.exec(move)?.[1]);
    const can = raiseOf(t, seat);
    if (!can || !(to >= can.min && to <= can.max)) return false;
    t.least = Math.max(t.least, to - due);
    street.push([seat, `${top ? "r" : "b"}${to}`]);
    put(t, seat, to - t.paid[seat]!);
    t.waiting = fromSeat(t, seat + 1).filter((i) => i !== seat);
  }
  t.met.set(seat, Math.max(due, t.paid[seat]!));
  // The last one with chips, who owes nothing, has nothing to decide.
  if (t.waiting.length === 1 && fromSeat(t, 0).length === 1 && t.paid[t.waiting[0]!]! >= price(t, t.waiting[0]!)) t.waiting = [];
  return true;
}

/** A log move: who opens when an upcard is unknown, a draw, a board, a Stud deal, or a bet. */
function applyMove(t: Table, move: string): boolean {
  if (t.pendingOpen) {
    const seat = /^~(\d)$/.exec(move) ? Number(move.slice(1)) : -1;
    if (!t.pendingOpen.includes(seat) || t.folded.has(seat) || !t.stacks[seat]) return false;
    t.pendingOpen = undefined;
    t.waiting = roundOf(t, seat);
    return true;
  }
  if (move[0] === "d") return dealDraw(t, move);
  if (move[0] === "=") return dealBoard(t, move);
  if (move[0] === "+") return dealStud(t, move);
  if (t.pendingOpen || t.drawing) return false;
  return bet(t, move);
}

/** Plays a hand as far as it goes. A move that can't be made ends it there: `log` is what was played. */
export function play(draft: Draft) {
  const { game, seats, log, won } = draft;
  const count = seats.length;
  const { limit, dealt } = GAMES[game];
  const stud = isStud(game);
  const draw = game === "27";
  const community = !stud && !draw;
  const blinds: [number, number] = draft.blinds ?? [0, 0];
  const [smallAt, bigAt] = count === 2 ? [0, 1] : [1, 2];
  const antes = stud
    ? seats.map(({ stack }) => Math.min(draft.ante ?? 0, stack))
    : seats.map(({ stack }, i) => (draft.isBigAnte && i !== bigAt ? 0 : Math.min(draft.ante ?? 0, stack)));
  const stacks = seats.map(({ stack }, i) => stack - antes[i]!);
  const hands: string[][] = seats.map(({ cards }) => {
    const list = cards ? cardsIn(cards) : [];
    return list.length === dealt ? list : Array(dealt).fill("??");
  });
  const used = new Set<string>();
  for (const hand of hands) for (const card of hand) if (card !== "??") used.add(card);
  const fixed: [number, number] = stud
    ? [draft.bets?.[0] ?? GAMES[game].bets![0]!, draft.bets?.[1] ?? GAMES[game].bets!.at(-1)!]
    : [blinds[1]!, blinds[1]! * 2];
  const t: Table = {
    draft,
    game,
    seats,
    count,
    limit,
    dealt,
    stud,
    draw,
    community,
    blinds,
    smallAt,
    bigAt,
    antes,
    stacks,
    live: seats.map(() => 0),
    paid: seats.map(() => 0),
    folded: new Set<number>(),
    words: [[]],
    board: [],
    hands,
    used,
    streetDeals: [[]],
    streetDraws: [[]],
    awards: [],
    least: blinds[1]!,
    fixed,
    met: new Map<number, number>(),
    waiting: [],
    drawing: false,
    drawQueue: [],
    done: 0,
  };
  const bringInSeat = stud ? startStud(t) : (postBlinds(t), -1);
  t.waiting = stud ? roundOf(t, bringInSeat + 1).filter((i) => i !== bringInSeat) : roundOf(t, bigAt + 1);
  for (const move of log) {
    if (!applyMove(t, move)) break;
    t.done++;
  }

  const played = {
    words: t.words,
    waiting: t.waiting,
    board: t.board,
    stacks: t.stacks,
    paid: [...t.paid],
    antes: t.antes,
    folded: t.folded,
    awards: t.awards,
    isShown: false,
    log: log.slice(0, t.done),
    hands: t.hands,
    streetDeals: t.streetDeals,
    streetDraws: t.streetDraws,
    used: t.used,
    reveals: [] as number[],
  };
  const make = (next: Next, isShown = false, reveals: number[] = []) => ({ ...played, awards: t.awards, isShown, reveals, next });
  if (t.pendingOpen) return make({ does: "first", seats: t.pendingOpen });
  if (t.drawing) {
    const seat = t.drawQueue[0]!;
    return make({ does: "draw", seat, street: GAMES[game].streets[t.words.length - 1]!, cards: [...t.hands[seat]!] });
  }
  if (t.waiting.length) {
    const seat = t.waiting[0]!;
    const raise = raiseOf(t, seat);
    return make({ does: "move", seat, call: Math.min(t.stacks[seat]!, price(t, seat) - t.paid[seat]!), pot: potOf(t), ...(raise ? { raise } : {}) });
  }
  giveBack(t);
  const { board, live, awards } = t;
  const inIt = left(t);
  if (community) {
    if (t.board.length < 5 && inIt.length >= 2) {
      const street = t.words.length;
      return make({ does: "board", street: GAMES[game].streets[street]!, count: street === 1 ? 3 : 1 });
    }
  } else if (stud) {
    const street = t.words.length - 1;
    if (street < 4 && inIt.length >= 2) return make({ does: "deal", street: GAMES[game].streets[street + 1]!, seats: inIt });
  } else if (draw) {
    const street = t.words.length - 1;
    if (street < 3 && inIt.length >= 2) {
      const seat = activeFrom(t, 1)[0]!;
      return make({ does: "draw", seat, street: GAMES[game].streets[street + 1]!, cards: [...t.hands[seat]!] });
    }
  }
  const isShown = inIt.length > 1;
  const finalCount = stud ? 7 : dealt;
  const finals: FinalHand[] = seats.map((seat, i) => {
    const own = hands[i]!;
    const hasUnknown = own.length < finalCount || own.some((card) => card === "??");
    if (!hasUnknown) return { cards: own };
    if (seat.shown && seat.shown !== "-") {
      const cards = cardsIn(seat.shown);
      if (cards.length === finalCount && cards.every((card) => card !== "??")) return { cards, fromShown: true };
    }
    if (seat.shown === "-") return {};
    const missing: number[] = [];
    for (let j = 0; j < finalCount; j++) if (j >= own.length || own[j] === "??") missing.push(j);
    return { missing };
  });
  const unseen = isShown ? inIt.find((i) => finals[i]!.missing) : undefined;
  if (unseen !== undefined) {
    const next: Next = { does: "show", seat: unseen, ...(stud || draw ? { missing: finals[unseen]!.missing } : {}) };
    return make(next, isShown);
  }
  const reveals = seats.flatMap((_, i) => (inIt.includes(i) && finals[i]!.fromShown ? [i] : []));

  // A pot for each amount someone is all in for. What the big blind paid for everyone is in the first.
  const bigAnte = !stud && draft.isBigAnte === true;
  const own = live.map((n, i) => n + (bigAnte ? 0 : antes[i]!));
  const levels = [...new Set(inIt.map((i) => own[i]!))].sort((a, b) => a - b);
  const pots: { chips: number; seats: number[] }[] = [];
  let under = 0;
  for (const [i, level] of levels.entries()) {
    const upTo = i === levels.length - 1 ? Infinity : level;
    const chips = sum(own.map((n) => Math.max(0, Math.min(n, upTo) - under))) + (i || !bigAnte ? 0 : sum(antes));
    const those = inIt.filter((seat) => own[seat]! >= level);
    if (pots.length && those.length === pots.at(-1)!.seats.length) pots.at(-1)!.chips += chips;
    else if (chips) pots.push({ chips, seats: those });
    under = level;
  }
  const holds = finals.map((final) => (final.cards ? final.cards.join("") : undefined));
  const results: string[] = [];
  const settledStacks = [...stacks];
  let asked = 0;
  const pay = (verb: string, chips: number, winners: number[]) => {
    // An odd chip goes to the first after the button.
    const order = winners.toSorted((a, b) => (a || count) - (b || count));
    for (const [i, seat] of order.entries()) {
      const n = Math.floor(chips / order.length) + (i < chips % order.length ? 1 : 0);
      if (!n) continue;
      awards.push([seat, verb + n]);
      stacks[seat]! += n;
      const made = isShown && holds[seat] ? categoryOf(game, cardsIn(holds[seat]!), board) : "";
      results.push(`${seats[seat]!.name} wins ${n.toLocaleString("en-US")}${verb === "h" ? " for the high hand" : verb === "l" ? " for the low hand" : ""}${made ? ` with ${/^(?:Straight|F[lu])/.test(made) ? "a " : ""}${made[0]!.toLowerCase()}${made.slice(1)}` : ""}.`);
    }
  };
  for (const { chips, seats: those } of pots) {
    const known = those.filter((i) => holds[i]);
    if (those.length === 1) pay("w", chips, those);
    else if (!known.length) {
      const winner = won?.[asked++];
      if (winner === undefined || !those.includes(winner)) {
        awards.length = 0;
        for (let i = 0; i < stacks.length; i++) stacks[i] = settledStacks[i]!;
        return make({ does: "winner", seats: those, chips }, isShown, reveals);
      }
      pay("w", chips, [winner]);
    } else {
      const ranked = known.map((i) => ({ i, ...rankOf(game, cardsIn(holds[i]!), board) }));
      const best = (of: "best" | "qualifying") => {
        const top = Math.max(...ranked.map((each) => each[of]));
        return top === -Infinity ? [] : ranked.filter((each) => each[of] === top).map(({ i }) => i);
      };
      const split = game === "omaha8" || game === "stud8";
      const low = split ? best("qualifying") : [];
      pay(low.length ? "h" : "w", low.length ? Math.ceil(chips / 2) : chips, best("best"));
      if (low.length) pay("l", Math.floor(chips / 2), low);
    }
  }
  return make({ does: "done", result: results.join(" ") || `${seats[inIt[0]!]!.name} wins, with nothing in the pot.` }, isShown, reveals);
}

/** The rows of a table for a hand as far as it is played, in as many steps as there is room for. */
export function rowsOf(draft: Draft): { rows: string[]; out: number } {
  const { game, seats } = draft;
  const { words, waiting, board, awards, antes, isShown, folded, streetDeals, streetDraws, reveals } = play(draft);
  const stud = isStud(game);
  const draw = game === "27";
  const community = !stud && !draw;
  const streets = GAMES[game].streets;
  const say = (street: readonly Word[]) => (street.length ? ` "${street.map(([seat, word]) => `${seats[seat]!.name}:${word}`).join(" ")}"` : "");
  const showNames = (list: readonly number[]) =>
    seats.flatMap(({ name, shown }, i) => (list.includes(i) && shown && shown !== "-" ? [`${name}:${shown}`] : []));
  if (!community) {
    const isOver = awards.length > 0;
    const isShowdown = isOver && isShown;
    const shows = showNames(reveals);
    // Those whose only move was to fold at once. In the button games the button stays, for its place.
    const idle = seats.flatMap((_, i) => ((stud || i) && folded.has(i) && words.flat().filter(([seat]) => seat === i).length === 1 && words[0]!.some(([seat]) => seat === i) ? [i] : []));
    // First everything; then the antes as one action; then without those who only folded too. If a street is
    // only checks, leaving those steps out is the last way to make room.
    const plain: { collapse: boolean; out: number[]; quiet?: boolean }[] = [{ collapse: false, out: [] }, { collapse: true, out: [] }];
    if (idle.length) plain.push({ collapse: true, out: idle });
    const tries = [...plain, ...plain.map((tryOne) => ({ ...tryOne, quiet: true }))];
    for (const { collapse, out, quiet } of tries) {
      const kept = seats.map((_, i) => i).filter((i) => !out.includes(i));
      if (kept.length < 2 || kept.length > AT_THE_TABLE || (!collapse && out.length)) continue;
      const sharedAnte = draft.ante ?? 0;
      const shared = kept.filter((seat) => seats[seat]!.stack > sharedAnte && antes[seat] === sharedAnte && sharedAnte > 0);
      const allIn = kept.filter((seat) => seats[seat]!.stack <= sharedAnte && antes[seat] === seats[seat]!.stack);
      const individual = new Set(allIn);
      const collapsing = collapse && shared.length >= 2 && shared.length + allIn.length === kept.length;
      if (collapse && !collapsing && !out.length) continue;
      // A long hand shows the shared antes as one action, marked for the table reader so the real starting
      // stacks stay as they were and the one action still pays every shared seat's ante. Someone all in for
      // the ante keeps their own ante action.
      const anteSeat = shared[0]!;
      const totalAntes = collapsing ? sum(antes.filter((_, seat) => !individual.has(seat))) : 0;
      const anteWords: Word[] = [];
      if (collapsing) {
        anteWords.push([anteSeat, `a${totalAntes}`]);
        for (const seat of kept) if (individual.has(seat)) anteWords.push([seat, `a${antes[seat]!}`]);
      } else for (const seat of kept) if (antes[seat]! > 0) anteWords.push([seat, `a${antes[seat]!}`]);
      const streetWords: Word[][] = words.map((street, i) => {
        const shown = street.filter(([seat]) => !out.includes(seat));
        if (quiet && shown.length && shown.every(([, word]) => word === "k")) return i ? [] : anteWords;
        return [...(i ? [] : anteWords), ...shown];
      });
      if (isOver && !isShown) streetWords.at(-1)!.push(...awards);
      const steps = 1 + sum(streetWords.map((street) => 1 + street.length)) + (isShowdown ? 1 + awards.length : 0);
      if (steps > MOST_STEPS) continue;
      const rows = [
        `game ${game}`,
        ...(collapsing ? [`ante ${sharedAnte}`] : []),
        ...seats.flatMap(({ name, stack, cards }, i) => (out.includes(i) ? [] : [`seat ${name} ${stack}${cards ? ` ${cards}` : ""}`])),
        ...streetWords.map((street, i) => {
          const details = stud
            ? streetDeals[i]?.length
              ? ` deal="${streetDeals[i]!.map(({ seat, card }) => `${seats[seat]!.name}:${card}`).join(" ")}"`
              : ""
            : streetDraws[i]?.length
              ? ` deal="${streetDraws[i]!
                  .toSorted((a, b) => a.seat - b.seat)
                  .map(({ seat, slots, cards }) => `${seats[seat]!.name}:${slots.length ? `${slots.join("")}:${cards.join("")}` : "0"}`)
                  .join(" ")}"`
              : "";
          return `street ${streets[i]}${say(street)}${i ? details : ""}`;
        }),
        ...(isShowdown ? [`street show${say(awards)}${shows.length ? ` deal="${shows.join(" ")}"` : ""}`] : []),
      ];
      return { rows, out: out.length };
    }
    throw Error("This hand is too long for the table, which has room for 8 players and 40 steps.");
  }
  // Those whose only move was to fold at once. The button stays, for its place.
  const idle = seats.flatMap((_, i) => (i && folded.has(i) && words.flat().filter(([seat]) => seat === i).length === 1 && words[0]!.some(([seat]) => seat === i) ? [i] : []));
  // A ninth player waits for a place until someone has folded, or has to act.
  const late = waiting.findLast((i) => i && !words.flat().some(([seat]) => seat === i));
  // First everything; then the antes as chips that are in already; then without those who only folded, or the last who hasn't acted.
  for (const [isAnteShown, out] of [[true, []], [false, []], [false, idle], [false, late === undefined ? idle : [...idle, late]]] as [boolean, number[]][]) {
    // Someone all in for the ante has nothing left to be drawn with but that.
    const isDrawn = (seat: number) => !out.includes(seat) && (isAnteShown || antes[seat] === seats[seat]!.stack);
    const streetWords = words.map((street, i) => [...(i ? [] : antes.flatMap((n, seat): Word[] => (n && isDrawn(seat) ? [[seat, `a${n}`]] : []))), ...street].filter(([seat]) => !out.includes(seat)));
    const isOver = awards.length > 0;
    if (isOver && !isShown) streetWords.at(-1)!.push(...awards);
    const isShowdown = isOver && isShown;
    const steps = 1 + sum(streetWords.map((street) => 1 + street.length)) + (isShowdown ? 1 + awards.length : 0);
    if (seats.length - out.length > AT_THE_TABLE || steps > MOST_STEPS) continue;
    const shows = seats.flatMap(({ name, shown }, i) => (reveals.includes(i) && !out.includes(i) && shown && shown !== "-" ? [`${name}:${shown}`] : []));
    const inAlready = sum(antes.filter((_, seat) => !isDrawn(seat)));
    return {
      rows: [
        ...(game === "holdem" ? [] : [`game ${game}`]),
        ...(inAlready ? [`pot ${inAlready}`] : []),
        ...seats.flatMap(({ name, stack, cards }, i) => (out.includes(i) ? [] : [`seat ${name} ${stack - (isDrawn(i) ? 0 : antes[i]!)}${cards ? ` ${cards}` : ""}`])),
        ...streetWords.map((street, i) => `street ${streets[i]}${say(street)}${i ? ` cards=${board.slice(i === 1 ? 0 : i + 1, i + 2).join("")}` : ""}`),
        ...(isShowdown ? [`street show${say(awards)}${shows.length ? ` deal="${shows.join(" ")}"` : ""}`] : []),
      ],
      out: out.length,
    };
  }
  throw Error("This hand is too long for the table, which has room for 8 players and 40 steps.");
}

const isChips = (n: unknown, least: number): n is number => Number.isInteger(n) && (n as number) >= least && (n as number) <= MOST_CHIPS;
/** What the learner has entered, or what is wrong with it, in words for them. */
function read(value: unknown): Draft {
  const { title, game, seats, blinds, ante, isBigAnte, bringIn, bets, log, won } = (value ?? {}) as Draft;
  if (!BUILDS.includes(game) || !Array.isArray(seats) || !Array.isArray(log) || log.length > 120 || log.some((move) => typeof move !== "string" || move.length > LONGEST_MOVE)) throw Error("This hand can’t be read any more.");
  const stud = isStud(game);
  const draw = game === "27";
  const maxPlayers = stud || draw ? MOST_SEVEN_PLAYERS : MOST_PLAYERS;
  if (seats.length < 2 || seats.length > maxPlayers || !seats.every(Boolean)) throw Error(`A hand has two to ${maxPlayers} players.`);
  const used = new Set<string>();
  const { dealt } = GAMES[game];
  const cardsOf = (text: unknown, name: string) => {
    const cards = typeof text === "string" ? cardsIn(text) : [];
    if (!cards.length) return undefined;
    if (cards.length !== dealt || cards.some((card) => card !== "??" && !deck.includes(card)) || (!(stud || draw) && cards.some((card) => card === "??"))) throw Error(`${name} needs ${dealt} cards, or none if you didn’t see them.`);
    for (const card of cards) {
      if (card === "??") continue;
      if (used.has(card)) throw Error(`${card} is there twice.`);
      used.add(card);
    }
    return cards.join("");
  };
  const names = new Set<string>();
  const people = seats.map(({ name, stack, cards, shown }, i) => {
    if (typeof name !== "string" || !/^[a-z][a-z0-9]{0,7}$/i.test(name)) throw Error(`Player ${i + 1} needs a name of up to 8 letters or digits.`);
    if (names.has(name.toLowerCase())) throw Error(`Two players are called ${name}.`);
    names.add(name.toLowerCase());
    if (!isChips(stack, 1)) throw Error(`${name} needs a stack, in whole chips.`);
    const own = cardsOf(cards, name);
    if (stud && (!own || own.slice(4, 6) === "??")) throw Error(`${name} needs 3 cards, with the third one face up.`);
    const keep = typeof shown === "string" && (!own || stud || draw);
    return { name, stack, ...(own ? { cards: own } : {}), ...(keep ? { shown } : {}) };
  });
  if (!isChips(ante, 0)) throw Error("The ante is whole chips, or 0.");
  if (stud) {
    if (!isChips(bringIn, 1)) throw Error("The bring-in is whole chips.");
    const usual: [number, number] = [GAMES[game].bets![0]!, GAMES[game].bets!.at(-1)!];
    const pair: unknown = bets === undefined ? usual : bets;
    if (!Array.isArray(pair) || pair.length !== 2 || !isChips(pair[0], 1) || !isChips(pair[1], 1) || pair[1] < pair[0]) throw Error("The bets are whole chips, the big one at least as much as the small.");
    if (bringIn > pair[0]) throw Error("The bring-in can’t be more than a small bet.");
    return { title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 60) : "", game, seats: people, ante, bringIn, bets: [pair[0], pair[1]], log, ...(Array.isArray(won) && won.length ? { won: won.filter(Number.isInteger).slice(0, MOST_PLAYERS) } : {}) };
  }
  if (!Array.isArray(blinds) || !isChips(blinds[0], 0) || !isChips(blinds[1], 1) || blinds[0] > blinds[1]) throw Error("The blinds are whole chips, the big one at least as much as the small.");
  return { title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 60) : "", game, seats: people, blinds: [blinds[0], blinds[1]], ante, ...(isBigAnte === true ? { isBigAnte } : {}), log, ...(Array.isArray(won) && won.length ? { won: won.filter(Number.isInteger).slice(0, MOST_PLAYERS) } : {}) };
}

/** What the frame asks for after each thing the learner enters: the hand as far as it can be played, its table, and what comes next. */
export function build(value: unknown) {
  try {
    let draft = read(value);
    const first = play(draft);
    const { log } = first;
    // What was played on other blinds or stacks goes on as far as it still can.
    if (log.length < draft.log.length) {
      const { won: _, ...rest } = draft;
      draft = { ...rest, log, seats: draft.seats.map(({ shown: _, ...seat }) => seat) };
    }
    const current = play(draft);
    const finalCount = isStud(draft.game) ? 7 : GAMES[draft.game].dealt;
    const taken = new Set(current.used);
    for (const [i, seat] of draft.seats.entries()) {
      if (current.folded.has(i)) {
        delete seat.shown;
        continue;
      }
      if (typeof seat.shown !== "string" || seat.shown === "-") continue;
      const cards = cardsIn(seat.shown);
      const own = current.hands[i]!;
      let valid = cards.length === finalCount && new Set(cards).size === cards.length && cards.every((card) => deck.includes(card)) && own.length === finalCount;
      const added: string[] = [];
      if (valid) {
        for (let j = 0; j < finalCount; j++) {
          if (own[j] !== "??") {
            if (own[j] !== cards[j]) {
              valid = false;
              break;
            }
          } else if (taken.has(cards[j]!)) {
            valid = false;
            break;
          } else added.push(cards[j]!);
        }
      }
      if (!valid) delete seat.shown;
      else for (const card of added) taken.add(card);
    }
    const final = play(draft);
    const { next } = final;
    const { rows, out } = rowsOf(draft);
    const block = ["kind: poker.table", ...(draft.title ? [`title: ${draft.title}`] : []), ...rows].join("\n");
    readTable(block);
    // Two blinds end at step 3. Nine-seat pictures can omit players
    // who folded immediately. Skip their frames but retain their folds
    // in the actual betting prefix passed to the chart.
    const before: (string | null)[] = [];
    if (draft.game === "holdem" && draft.seats.length > 2 && !draft.ante) {
      const visible = new Set(rows.filter((row) => row.startsWith("seat ")).map((row) => row.split(" ")[1]));
      for (let at = 0; at < Math.min(final.log.length, draft.seats.length); at++) {
        if (final.log[at]!.startsWith("=")) break;
        if (!visible.has(draft.seats[(at + 3) % draft.seats.length]!.name)) continue;
        before.push(chart({ ...draft, log: final.log.slice(0, at) }) ?? null);
      }
    }
    const analysis = next.does === "move" ? chart(draft) : undefined;
    return { draft, next, block, before, ...(analysis ? { analysis } : {}), used: [...taken], out };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
