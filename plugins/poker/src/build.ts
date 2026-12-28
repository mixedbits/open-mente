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

/** Plays a hand as far as it goes. A move that can't be made ends it there: `log` is what was played. */
export function play(draft: Draft) {
  const { game, seats, log, won } = draft;
  const count = seats.length;
  const { limit, dealt } = GAMES[game];
  const stud = isStud(game);
  const draw = game === "27";
  const community = !stud && !draw;
  const blinds = draft.blinds ?? [0, 0];
  const [smallAt, bigAt] = count === 2 ? [0, 1] : [1, 2];
  const antes = stud
    ? seats.map(({ stack }) => Math.min(draft.ante ?? 0, stack))
    : seats.map(({ stack }, i) => (draft.isBigAnte && i !== bigAt ? 0 : Math.min(draft.ante ?? 0, stack)));
  const stacks = seats.map(({ stack }, i) => stack - antes[i]!);
  let paid = seats.map(() => 0);
  /** What each has put in beside the antes. */
  const live = seats.map(() => 0);
  const folded = new Set<number>();
  const words: Word[][] = [[]];
  const board: string[] = [];
  const hands: string[][] = seats.map(({ cards }) => {
    const list = cards ? cardsIn(cards) : [];
    return list.length === dealt ? list : Array(dealt).fill("??");
  });
  const used = new Set<string>();
  for (const hand of hands) for (const card of hand) if (card !== "??") used.add(card);
  const streetDeals: { seat: number; card: string }[][] = [[]];
  const streetDraws: DrawMade[][] = [[]];
  const awards: Word[] = [];
  const put = (seat: number, chips: number) => {
    stacks[seat]! -= chips;
    paid[seat]! += chips;
    live[seat]! += chips;
  };
  const left = () => seats.map((_, i) => i).filter((i) => !folded.has(i));
  const activeFrom = (first: number) => seats.map((_, i) => (first + i) % count).filter((i) => !folded.has(i));
  /** What a seat has to match. A big blind too short for the whole blind is still called at the whole, while others can play for it. */
  const price = (seat: number) => Math.max(...paid, !stud && words.length === 1 && left().some((i) => i !== seat && stacks[i]) ? blinds[1]! : 0);
  const from = (first: number) => seats.map((_, i) => (first + i) % count).filter((i) => !folded.has(i) && stacks[i]);
  /** Those still to act, in turn. With the others all in, one who owes nothing has nothing to decide. */
  const round = (first: number) => {
    const can = from(first);
    return can.length > 1 ? can : can.filter((i) => paid[i]! < price(i));
  };
  const pot = () => sum(antes) + sum(live);
  let least = blinds[1]!;
  let bringInSeat = -1;
  if (stud) {
    let low = -1;
    for (let i = 0; i < count; i++) {
      const card = hands[i]![2]!;
      if (card === "??") continue;
      if (low < 0 || height(card) < height(hands[low]![2]!)) low = i;
    }
    bringInSeat = Math.max(0, low);
    const chips = Math.min(draft.bringIn ?? 0, stacks[bringInSeat]!);
    if (chips) {
      put(bringInSeat, chips);
      words[0]!.push([bringInSeat, `p${chips}`]);
    }
    least = draft.bringIn ?? 0;
  } else {
    for (const [seat, blind] of [[smallAt, blinds[0]!], [bigAt, blinds[1]!]] as const) {
      const chips = Math.min(blind, stacks[seat]!);
      if (!chips) continue;
      put(seat, chips);
      words[0]!.push([seat, `p${chips}`]);
    }
  }
  const fixed: [number, number] = stud
    ? [draft.bets?.[0] ?? GAMES[game].bets![0]!, draft.bets?.[1] ?? GAMES[game].bets!.at(-1)!]
    : [blinds[1]!, blinds[1]! * 2];
  const betAt = (street: number) => (street < 2 ? fixed[0] : fixed[1]);
  /** What there was to match when a seat last acted on this street. */
  const met = new Map<number, number>();
  const raiseOf = (seat: number) => {
    const top = price(seat);
    const all = paid[seat]! + stacks[seat]!;
    // With the others all in, more would only come back.
    if (all <= top || !left().some((i) => i !== seat && stacks[i])) return undefined;
    const before = met.get(seat);
    if (limit === "fixed") {
      const bet = betAt(words.length - 1);
      const bets = Math.floor(top / bet);
      // Someone all in for less than a raise doesn't let those who have acted raise again.
      if (bets >= MOST_BETS || (before !== undefined && bets === Math.floor(before / bet))) return undefined;
      const most = (bets + 1) * bet;
      const max = Math.min(all, most);
      return { min: Math.min(max, most), max, all, isBet: !top };
    }
    if (before !== undefined && top - before < least) return undefined;
    const most = limit === "no" ? all : 2 * top + pot() - paid[seat]!;
    const max = Math.min(all, most);
    return { min: Math.min(max, top + least), max, all, isBet: !top };
  };
  /** Once a street is over, what nobody called goes back. */
  const giveBack = () => {
    const [most, second] = paid.toSorted((a, b) => b - a) as [number, number];
    if (most === second) return;
    const seat = paid.indexOf(most);
    words.at(-1)!.push([seat, `u${most - second}`]);
    paid[seat] = second;
    live[seat]! -= most - second;
    stacks[seat]! += most - second;
  };
  const upCards = (seat: number, street: number) => {
    const count = 1 + Math.min(street, 3);
    return hands[seat]!.slice(2, 2 + count);
  };
  const showWorth = (cards: string[]) => {
    const ranks = cards.map((card) => RANKS.indexOf(card[0]!));
    const times = (rank: number) => ranks.filter((other) => other === rank).length;
    const sorted = ranks.toSorted((a, b) => times(b) - times(a) || b - a);
    return [...sorted.map(times), ...sorted, ...(game === "stud" ? cards.map(height).sort((a, b) => b - a) : [])];
  };
  /** The best hand showing opens: pairs first, then high cards; Stud breaks ties by suit, Hi/Lo by seat. */
  const opener = (street: number, active: number[]) => {
    const worth = (seat: number) => showWorth(upCards(seat, street));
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
  };
  const unknownUp = (street: number, active: number[]) => active.some((seat) => upCards(seat, street).includes("??"));
  let waiting: number[] = stud
    ? round(bringInSeat + 1).filter((i) => i !== bringInSeat)
    : round(bigAt + 1);
  let pendingOpen: number[] | undefined;
  let drawing = false;
  let drawQueue: number[] = [];
  let done = 0;
  for (const move of log) {
    if (pendingOpen) {
      const seat = /^~(\d)$/.exec(move) ? Number(move.slice(1)) : -1;
      if (!pendingOpen.includes(seat) || folded.has(seat) || !stacks[seat]) break;
      pendingOpen = undefined;
      waiting = round(seat);
      done++;
      continue;
    }
    if (move[0] === "d") {
      if (!draw) break;
      if (!drawing) {
        if (waiting.length || words.length - 1 >= 3 || left().length < 2) break;
        giveBack();
        words.push([]);
        streetDeals.push([]);
        streetDraws.push([]);
        paid = paid.map(() => 0);
        met.clear();
        least = blinds[1]!;
        drawing = true;
        drawQueue = activeFrom(1);
      }
      if (!drawing || !drawQueue.length) break;
      const seat = drawQueue[0]!;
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
      if (!parsed) break;
      const fresh = new Set<string>();
      let valid = true;
      for (const card of parsed.cards) {
        if (card === "??") continue;
        if (!deck.includes(card) || used.has(card) || fresh.has(card)) {
          valid = false;
          break;
        }
        fresh.add(card);
      }
      if (!valid) break;
      for (const [i, slot] of parsed.slots.entries()) {
        const card = parsed.cards[i]!;
        hands[seat]![slot - 1] = card;
      }
      for (const card of parsed.cards) if (card !== "??") used.add(card);
      streetDraws.at(-1)!.push({ seat, slots: parsed.slots, cards: parsed.cards });
      drawQueue.shift();
      if (!drawQueue.length) {
        drawing = false;
        waiting = round(1);
      }
      done++;
      continue;
    }
    if (move[0] === "=") {
      const cards = cardsIn(move.slice(1));
      const street = words.length - 1;
      if (!community || waiting.length || board.length >= 5 || left().length < 2 || cards.length !== [3, 1, 1][street] || new Set(cards).size !== cards.length || cards.some((card) => used.has(card) || !deck.includes(card))) break;
      giveBack();
      for (const card of cards) used.add(card);
      board.push(...cards);
      words.push([]);
      streetDeals.push([]);
      streetDraws.push([]);
      paid = paid.map(() => 0);
      least = blinds[1]!;
      met.clear();
      waiting = round(1);
      done++;
      continue;
    }
    if (move[0] === "+") {
      const street = words.length - 1;
      if (!stud || waiting.length || pendingOpen || drawing || street >= 4 || left().length < 2) break;
      const active = left();
      if (move.length !== 1 + 2 * active.length) break;
      const tokens = cardsIn(move.slice(1));
      if (tokens.length !== active.length) break;
      const seen = new Set<string>();
      let valid = true;
      for (const card of tokens) {
        if (card === "??") continue;
        if (!deck.includes(card) || used.has(card) || seen.has(card)) {
          valid = false;
          break;
        }
        seen.add(card);
      }
      if (!valid) break;
      giveBack();
      words.push([]);
      streetDeals.push([]);
      streetDraws.push([]);
      for (const [i, seat] of active.entries()) {
        const card = tokens[i]!;
        hands[seat]!.push(card);
        if (card !== "??") used.add(card);
        streetDeals.at(-1)!.push({ seat, card });
      }
      paid = paid.map(() => 0);
      met.clear();
      least = draft.bringIn ?? 0;
      const nextStreet = words.length - 1;
      const bettors = active.filter((seat) => stacks[seat]);
      if (bettors.length >= 2) {
        if (unknownUp(nextStreet, active)) {
          pendingOpen = bettors;
          waiting = [];
        } else waiting = round(opener(nextStreet, active));
      } else waiting = [];
      done++;
      continue;
    }
    if (pendingOpen || drawing) break;
    const seat = waiting[0];
    if (seat === undefined) break;
    const top = Math.max(...paid);
    const due = price(seat);
    const cost = Math.min(stacks[seat]!, due - paid[seat]!);
    const street = words.at(-1)!;
    if (move === "f") {
      folded.add(seat);
      street.push([seat, "f"]);
      waiting = left().length < 2 ? [] : waiting.slice(1);
    } else if (move === "k" || move === "c") {
      if ((move === "c") !== cost > 0) break;
      // More than anyone has put in yet, where the big blind was short: the table needs the amount.
      street.push([seat, paid[seat]! + cost > top ? `${top ? "r" : "b"}${paid[seat]! + cost}` : move]);
      put(seat, cost);
      waiting = waiting.slice(1);
    } else {
      const to = Number(/^r(\d{1,9})$/.exec(move)?.[1]);
      const can = raiseOf(seat);
      if (!can || !(to >= can.min && to <= can.max)) break;
      least = Math.max(least, to - due);
      street.push([seat, `${top ? "r" : "b"}${to}`]);
      put(seat, to - paid[seat]!);
      waiting = from(seat + 1).filter((i) => i !== seat);
    }
    met.set(seat, Math.max(due, paid[seat]!));
    // The last one with chips, who owes nothing, has nothing to decide.
    if (waiting.length === 1 && from(0).length === 1 && paid[waiting[0]!]! >= price(waiting[0]!)) waiting = [];
    done++;
  }

  const played = {
    words,
    waiting,
    board,
    stacks,
    paid: [...paid],
    antes,
    folded,
    awards,
    isShown: false,
    log: log.slice(0, done),
    hands,
    streetDeals,
    streetDraws,
    used,
    reveals: [] as number[],
  };
  const make = (next: Next, isShown = false, reveals: number[] = []) => ({ ...played, awards, isShown, reveals, next });
  if (pendingOpen) return make({ does: "first", seats: pendingOpen });
  if (drawing) {
    const seat = drawQueue[0]!;
    return make({ does: "draw", seat, street: GAMES[game].streets[words.length - 1]!, cards: [...hands[seat]!] });
  }
  if (waiting.length) {
    const seat = waiting[0]!;
    const raise = raiseOf(seat);
    return make({ does: "move", seat, call: Math.min(stacks[seat]!, price(seat) - paid[seat]!), pot: pot(), ...(raise ? { raise } : {}) });
  }
  giveBack();
  const inIt = left();
  if (community) {
    if (board.length < 5 && inIt.length >= 2) {
      const street = words.length;
      return make({ does: "board", street: GAMES[game].streets[street]!, count: street === 1 ? 3 : 1 });
    }
  } else if (stud) {
    const street = words.length - 1;
    if (street < 4 && inIt.length >= 2) return make({ does: "deal", street: GAMES[game].streets[street + 1]!, seats: inIt });
  } else if (draw) {
    const street = words.length - 1;
    if (street < 3 && inIt.length >= 2) {
      const seat = activeFrom(1)[0]!;
      return make({ does: "draw", seat, street: GAMES[game].streets[street + 1]!, cards: [...hands[seat]!] });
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
      const collapsing = collapse && sum(antes) > 0;
      if (collapse && !collapsing && !out.length) continue;
      // Someone all in for the ante starts with their stack and pays it all; another keeps the combined antes. The
      // table has no pot row for Stud or 2–7, so a long hand shows the antes as one action instead.
      const allIn = (seat: number) => antes[seat] === seats[seat]!.stack && antes[seat]! > 0;
      const anteSeat = kept.find((seat) => !allIn(seat)) ?? kept[0]!;
      const individual = new Set(collapsing ? kept.filter((seat) => seat !== anteSeat && allIn(seat)) : []);
      const totalAntes = collapsing ? sum(antes.filter((_, seat) => !individual.has(seat))) : 0;
      const stackOf = (seat: number) => {
        if (!collapsing) return seats[seat]!.stack;
        if (seat === anteSeat) return seats[seat]!.stack - antes[seat]! + totalAntes;
        if (individual.has(seat)) return seats[seat]!.stack;
        return seats[seat]!.stack - antes[seat]!;
      };
      if (kept.some((seat) => stackOf(seat) < 1 || stackOf(seat) > MOST_CHIPS)) continue;
      const anteWords: Word[] = [];
      for (const seat of kept) {
        if (collapsing && seat === anteSeat) {
          if (totalAntes) anteWords.push([seat, `a${totalAntes}`]);
        } else if (antes[seat]! > 0 && (!collapsing || individual.has(seat))) anteWords.push([seat, `a${antes[seat]!}`]);
      }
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
        ...seats.flatMap(({ name, cards }, i) => (out.includes(i) ? [] : [`seat ${name} ${stackOf(i)}${cards ? ` ${cards}` : ""}`])),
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
