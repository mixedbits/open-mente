import { play, type Draft } from "./build.ts";
import { deck } from "./equity.ts";
import { lastStreet, sizesOf } from "./games.ts";
import { tendencies, type Level, type Reads } from "./levels.ts";
import { categoryOf, rankOf, type Deal, type Legal } from "./rules.ts";

/** Multiway Texas Hold'em practice: logical seats are You, then Opp1 to Opp5. */
export type MultiSeat = 0 | 1 | 2 | 3 | 4 | 5;
export type MultiCount = 3 | 4 | 5 | 6;
export const MIN_MULTI_PLAYERS = 3;
export const MAX_MULTI_PLAYERS = 6;
export const isMultiCount = (value: unknown): value is MultiCount =>
  typeof value === "number" && Number.isInteger(value) && value >= MIN_MULTI_PLAYERS && value <= MAX_MULTI_PLAYERS;
export type MultiDeal = Deal & {
  game: "holdem";
  players: MultiCount;
  button: MultiSeat;
};
export const multiNames = (players: number): string[] => ["You", ...Array.from({ length: players - 1 }, (_, i) => `Opp${i + 1}`)];
export const multiCards = (players: number) => players * 2 + 5;

export const isMultiDeal = (deal: Deal): deal is MultiDeal =>
  typeof deal.players === "number" && isMultiCount(deal.players) && typeof deal.button === "number";
const draftSeat = (deal: MultiDeal, logical: number) =>
  (((logical - deal.button) % deal.players) + deal.players) % deal.players;
const logicalSeat = (deal: MultiDeal, seat: number): MultiSeat => ((deal.button + seat) % deal.players) as MultiSeat;
const seatsOf = (players: number): MultiSeat[] => Array.from({ length: players }, (_, i) => i as MultiSeat);

/** A draft for the builder's rules, whose seats run from the button on. */
function draftOf(deal: MultiDeal, stacks?: readonly number[]): Draft {
  const { stack, forced } = sizesOf("holdem", deal.stakes);
  const names = multiNames(deal.players);
  const seats = seatsOf(deal.players).map((offset) => {
    const seat = ((deal.button + offset) % deal.players) as MultiSeat;
    return {
      name: names[seat]!,
      stack: stacks?.[seat] ?? stack,
      cards: deal.cards.slice(seat * 2, seat * 2 + 2).join(""),
    };
  });
  return { title: "", game: "holdem", seats, blinds: [forced[0], forced[1]], ante: 0, log: [] };
}

export interface MultiAction {
  logical: MultiSeat;
  move: string;
  street: number;
  raises: number;
}

export interface MultiState {
  deal: MultiDeal;
  draft: Draft;
  res: ReturnType<typeof play>;
  you: number;
  actions: MultiAction[];
  street: number;
  board: string[];
  done: boolean;
  toAct?: MultiSeat;
  can?: Legal;
  pot: number;
  top: number;
  all: number;
  net: number;
  folded: Set<MultiSeat>;
  liveOpponents: number;
}

/**
 * Replays the stored actions with boards dealt from the stored cards; undefined if any move is illegal.
 * Starting chips by logical seat may be passed for tests that need unequal stacks; the usual stack is used when left out.
 */
export function multiState(deal: MultiDeal, stacks?: readonly number[]): MultiState | undefined {
  if (!isMultiDeal(deal) || deal.game !== "holdem") return undefined;
  const count = deal.players;
  if (deal.button !== undefined && !seatsOf(count).includes(deal.button)) return undefined;
  if (deal.cards.length !== multiCards(count)) return undefined;
  if ("stacks" in deal) return undefined;
  if (stacks !== undefined && (stacks.length !== count || stacks.some((chips) => !Number.isInteger(chips) || chips <= 0)))
    return undefined;
  const draft = draftOf(deal, stacks);
  const actions: MultiAction[] = [];
  let boardUsed = 0;
  const sync = () => {
    let res = play(draft);
    if (res.log.length !== draft.log.length) return undefined;
    while (res.next.does === "board") {
      const dealCount = res.next.count;
      const cards = deal.cards.slice(2 * deal.players + boardUsed, 2 * deal.players + boardUsed + dealCount);
      if (cards.length !== dealCount) return undefined;
      boardUsed += dealCount;
      draft.log.push("=" + cards.join(""));
      res = play(draft);
      if (res.log.length !== draft.log.length) return undefined;
    }
    if (res.next.does === "show" || res.next.does === "winner") return undefined;
    return res;
  };
  for (const action of deal.log) {
    const cur = sync();
    if (!cur || cur.next.does !== "move") return undefined;
    if (!/^(?:[fk]|c|r[1-9]\d{0,8})$/.test(action)) return undefined;
    const street = Math.max(0, cur.words.length - 1);
    const raises = (cur.words.at(-1) ?? []).filter(([, word]) => /^[br]/.test(word)).length;
    actions.push({ logical: logicalSeat(deal, cur.next.seat), move: action, street, raises });
    draft.log.push(action);
  }
  let res: ReturnType<typeof play> | undefined;
  try {
    res = sync();
  } catch {
    return undefined;
  }
  if (!res) return undefined;
  const you = draftSeat(deal, 0);
  const done = res.next.does === "done";
  const toAct = res.next.does === "move" ? logicalSeat(deal, res.next.seat) : undefined;
  const next = res.next;
  const folded = new Set<MultiSeat>();
  for (const seat of res.folded) folded.add(logicalSeat(deal, seat));
  const liveOpponents = seatsOf(count).filter((seat) => seat !== 0 && !folded.has(seat)).length;
  const { stack } = sizesOf("holdem", deal.stakes);
  const start = stacks?.[0] ?? stack;
  const can: Legal | undefined =
    next.does === "move" && toAct === 0
      ? { call: next.call, ...(next.raise ? { raise: { min: next.raise.min, max: next.raise.max } } : {}) }
      : undefined;
  const street = Math.max(0, res.words.length - 1);
  return {
    deal,
    draft,
    res,
    you,
    actions,
    street,
    board: res.board,
    done,
    ...(toAct === undefined ? {} : { toAct }),
    ...(can ? { can } : {}),
    pot: next.does === "move" ? next.pot : 0,
    top: res.paid?.length ? Math.max(...res.paid) : 0,
    all: next.does === "move" && next.raise ? next.raise.all : 0,
    net: done ? res.stacks[you]! - start : 0,
    folded,
    liveOpponents,
  };
}

export function multiHand(deal: MultiDeal, seat: MultiSeat): string[] {
  return deal.cards.slice(seat * 2, seat * 2 + 2);
}

/** The table draws at most 40 steps, counting the opening frame, street rows, actions and showdown. */
export const TABLE_STEPS = 40;

/**
 * Steps the table will have if nobody bets or raises again: the moves so far, everyone still to act
 * calling or checking, each later street checked around, and a showdown with as many awards as a
 * split pot could need. A hand that stays within this budget always fits the table.
 */
export function multiProjectedSteps(info: MultiState): number {
  if (info.done) return multiTable(info.deal, info)?.steps ?? Infinity;
  const { res, draft } = info;
  const currentStreet = Math.max(0, res.words.length - 1);
  const moves = res.words.reduce((sum, words) => sum + words.length, 0);
  const waiting = res.next.does === "move" ? res.waiting.length : 0;
  const active = draft.seats.map((_, i) => i).filter((i) => !res.folded.has(i));
  const top = Math.max(0, ...res.paid);
  const final = active.map((i) => {
    const left = res.stacks[i] ?? 0;
    const call = Math.min(left, Math.max(0, top - (res.paid[i] ?? 0)));
    const remaining = left - call;
    return { remaining, own: draft.seats[i]!.stack - remaining };
  });
  const levels = [...new Set(final.map(({ own }) => own))].sort((a, b) => a - b);
  const awards = Math.max(1, levels.reduce((sum, level) => sum + final.filter(({ own }) => own >= level).length, 0));
  const chipsPlayers = final.filter(({ remaining }) => remaining > 0).length;
  const futureStreets = Math.max(0, lastStreet("holdem") - currentStreet);
  const futureMoves = chipsPlayers >= 2 ? chipsPlayers * futureStreets : 0;
  // Four street rows and a showdown frame (with its awards) once the hand reaches the river.
  return 1 + 4 + moves + waiting + futureMoves + (active.length >= 2 ? 1 + awards : awards);
}

/** Whether a move can be made and the rest of the hand checked and called within the table's 40 steps. */
export function multiFits(deal: MultiDeal, action: string): boolean {
  const next = { ...deal, log: [...deal.log, action] } as MultiDeal;
  const info = multiState(next);
  return !!info && multiProjectedSteps(info) <= TABLE_STEPS;
}

/** The public information an opponent sees, plus its own cards. Never another hand or a card still to come. */
export interface MultiView {
  seat: MultiSeat;
  hand: string[];
  street: number;
  board: string[];
  pot: number;
  call: number;
  raise?: { min: number; max: number; all: number; isBet: boolean };
  top: number;
  liveOpponents: number;
  raisesThisStreet: number;
  ownRaisesThisStreet: number;
  isRiver: boolean;
}

export function multiView(info: MultiState, seat: MultiSeat): MultiView | undefined {
  const { res, deal } = info;
  const next = res.next;
  if (next.does !== "move" || logicalSeat(deal, next.seat) !== seat) return undefined;
  const words = res.words.at(-1) ?? [];
  const aggressive = (seatIndex: number) =>
    words.filter(([who, word]) => who === seatIndex && /^[br]/.test(word)).length;
  const liveOpponents = seatsOf(deal.players).filter((other) => other !== seat && !info.folded.has(other)).length;
  return {
    seat,
    hand: multiHand(deal, seat),
    street: info.street,
    board: info.board,
    pot: next.pot,
    call: next.call,
    ...(next.raise ? { raise: next.raise } : {}),
    top: info.top,
    liveOpponents,
    raisesThisStreet: words.filter(([, word]) => /^[br]/.test(word)).length,
    ownRaisesThisStreet: aggressive(next.seat),
    isRiver: info.street === lastStreet("holdem"),
  };
}

/** A player's share of the pot against the other hands still in, treating them as unknown and uniform. */
export function multiShare(hand: readonly string[], board: readonly string[], opponents: number, rounds = 320): number {
  const count = Math.max(1, Math.min(MAX_MULTI_PLAYERS - 1, opponents));
  const known = new Set([...hand, ...board]);
  const pool = deck.filter((card) => !known.has(card));
  const need = Math.max(0, 5 - board.length) + 2 * count;
  if (pool.length < need) return 0;
  let seed = 9173301;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  let won = 0;
  for (let round = 0; round < rounds; round++) {
    const cards = [...pool];
    for (let i = 0; i < need; i++) {
      const j = i + Math.floor(next() * (cards.length - i));
      [cards[i], cards[j]] = [cards[j]!, cards[i]!];
    }
    const end = [...board, ...cards.slice(0, Math.max(0, 5 - board.length))];
    const mine = rankOf("holdem", hand, end).best;
    let others = 0;
    let best = -Infinity;
    for (let i = 0; i < count; i++) {
      const at = Math.max(0, 5 - board.length) + i * 2;
      const rank = rankOf("holdem", cards.slice(at, at + 2), end).best;
      if (rank > best) {
        best = rank;
        others = 1;
      } else if (rank === best) others++;
    }
    if (mine > best) won += 1;
    else if (mine === best) won += 1 / (1 + others);
  }
  return won / rounds;
}

export interface MultiChoice {
  level?: Level;
  reads?: Reads;
  calm?: boolean;
}

/** A practice opponent's move for one of the other seats. Only its own cards and public play are passed in. */
export function multiDecide(view: MultiView, random: () => number, { level = "standard", reads, calm = false }: MultiChoice = {}): string {
  const { hand, board, street, pot, call, raise, top, liveOpponents, raisesThisStreet, ownRaisesThisStreet, isRiver } = view;
  const others = Math.max(1, liveOpponents);
  const share = multiShare(hand, board, others);
  const fair = 1 / (others + 1);
  const price = call / Math.max(1, pot + call);
  const read = level === "adaptive" ? tendencies(street ? reads?.post : reads?.pre) : { folding: 0, aggression: 0 };
  const { folding, aggression } = read;
  const cap = level === "beginner" ? 1 : 2;
  const canRaise = !!raise && !calm && ownRaisesThisStreet < cap && raisesThisStreet < 5;
  const boost = others === 1 ? 0.13 : others === 2 ? 0.18 : Math.min(0.28, 0.18 + 0.04 * (others - 2));
  const strong = fair + boost - 0.09 * aggression;
  const bet = (sharePart: number) => {
    const part = sharePart || [0.5, 0.67, 0.8, 1][Math.floor(random() * 4)]!;
    let to = Math.max(raise!.min, top + Math.round(part * (pot + call)));
    if (to > 0.7 * raise!.max) to = raise!.max;
    to = Math.min(raise!.max, Math.max(raise!.min, to));
    return "r" + to;
  };
  if (level === "beginner") {
    if (canRaise && !raisesThisStreet && share > strong + 0.12 && random() < 0.5) return bet(0.5);
    if (!call) return "k";
    return share * (pot + call) - call >= -0.06 * (pot + call) ? "c" : "f";
  }
  const value = share > strong + 0.07 * raisesThisStreet;
  if (canRaise && (value || (street === 0 && !raisesThisStreet && share > strong - 0.04)) && random() < 0.8) return bet(0);
  const bluffs = call ? (raisesThisStreet > 1 || isRiver ? 0.02 : 0.06) : isRiver ? 0.28 : 0.22;
  if (canRaise && share < fair * 0.78 && random() < Math.max(0.01, bluffs + 0.15 * folding)) return bet(0);
  if (!call) return "k";
  return share + (random() - 0.5) * 0.06 > price + (isRiver ? 0 : 0.02) - 0.04 * folding ? "c" : "f";
}

/** The table the learner sees: opponents' cards are hidden until they are shown, and no undealt card is written. */
export function multiTable(deal: MultiDeal, info = multiState(deal)): { block: string; steps: number } | undefined {
  if (!info) return undefined;
  const { res, draft, you } = info;
  const names = draft.seats.map((seat) => seat.name);
  const rows = ["kind: poker.table", "title: Texas Hold’em"];
  rows.push(
    ...draft.seats.map((seat, i) => `seat ${seat.name} ${seat.stack}${i === you ? ` ${deal.cards.slice(0, 2).join("")}` : ""}`),
  );
  const streetWords = res.words.map((street) => street.map(([seat, word]) => `${names[seat]}:${word}`));
  const isShowdown = res.next.does === "done" && res.isShown;
  const awards = res.awards.map(([seat, word]) => `${names[seat]}:${word}`);
  if (res.next.does === "done" && !res.isShown && awards.length) streetWords.at(-1)!.push(...awards);
  const streetNames = ["pre", "flop", "turn", "river"] as const;
  streetWords.forEach((moves, i) => {
    const cards = i ? res.board.slice(i === 1 ? 0 : i + 1, i + 2) : [];
    rows.push(
      `street ${streetNames[i]}${moves.length ? ` "${moves.join(" ")}"` : ""}${cards.length ? ` cards=${cards.join("")}` : ""}`,
    );
  });
  if (isShowdown) {
    const reveals = draft.seats.flatMap((seat, i) =>
      i !== you && !res.folded.has(i) ? [`${seat.name}:${res.hands[i]!.join("")}`] : [],
    );
    rows.push(`street show${awards.length ? ` "${awards.join(" ")}"` : ""}${reveals.length ? ` deal="${reveals.join(" ")}"` : ""}`);
  }
  const steps =
    1 +
    streetWords.reduce((sum, moves) => sum + 1 + moves.length, 0) +
    (isShowdown ? 1 + awards.length : 0);
  return { block: rows.join("\n"), steps };
}

/** The learner's cards, the board and what the learner can know of the hand so far, for words and facts. */
export function multiKnown(info: MultiState): { hand: string[]; made: string; shown: { name: string; hand: string[]; made: string }[]; foldedNames: string[]; winners: { name: string; chips: number }[] } {
  const { deal, res, folded } = info;
  const hand = multiHand(deal, 0);
  const board = res.board;
  const made = categoryOf("holdem", hand, board);
  const names = multiNames(deal.players);
  const seats = seatsOf(deal.players);
  const name = (seat: MultiSeat) => names[seat]!;
  const foldedNames = seats.filter((seat) => folded.has(seat)).map(name);
  const shown =
    res.next.does === "done" && res.isShown
      ? seats
          .filter((seat) => seat !== 0 && !folded.has(seat))
          .map((seat) => {
            const cards = multiHand(deal, seat);
            return { name: name(seat), hand: cards, made: categoryOf("holdem", cards, board) };
          })
      : [];
  const totals = new Map<MultiSeat, number>();
  if (res.next.does === "done") {
    for (const [seat, word] of res.awards) {
      const chips = Number(word.slice(1));
      if (!Number.isFinite(chips)) continue;
      const logical = logicalSeat(deal, seat);
      totals.set(logical, (totals.get(logical) ?? 0) + chips);
    }
  }
  const winners = seats.flatMap((seat) => {
    const chips = totals.get(seat) ?? 0;
    return chips ? [{ name: name(seat), chips }] : [];
  });
  return { hand, made, shown, foldedNames, winners };
}

export function multiCoach(info: MultiState, move: string): { said: string; short: string } {
  const { deal, res, can, pot, street, board, liveOpponents } = info;
  const hand = multiHand(deal, 0);
  const share = multiShare(hand, board, Math.max(1, liveOpponents));
  const percent = (n: number) => Math.round(n * 100) + "%";
  const chips = (n: number) => `${n} ${n === 1 ? "chip" : "chips"}`;
  const streetName = ["pre", "flop", "turn", "river"][street]!;
  const short = `${streetName}: ${move}, share ${percent(share)}`;
  const about = `about ${percent(share)} against ${liveOpponents === 1 ? "one opponent" : `${liveOpponents} opponents`} (assuming random hands)`;
  const call = can?.call ?? 0;
  if (!call) return { said: `Your share of the pot was ${about}.`, short: short + "." };
  const total = pot + call;
  const need = call / total;
  const exact = share * total - call;
  const gain = Math.round(exact);
  const does =
    gain === 0
      ? `${share > need ? "gains" : "loses"} less than a chip`
      : `${gain > 0 ? "gains" : "loses"} about ${chips(Math.abs(gain))}`;
  const you = info.you;
  const anyChips = [...res.stacks.keys()].some((i) => i !== you && !res.folded.has(i) && res.stacks[i]! > 0);
  const worth = `${move === "c" ? "Calling" : "A call"} ${Math.abs(exact) < 0.1 * call ? "about breaks even" : does + " on average"}${street === lastStreet("holdem") || call >= res.stacks[you]! || !anyChips ? "" : ", if nobody bets again"}.`;
  return {
    said: `Pot odds: ${call} to win ${pot}, so a call needs ${percent(need)}. Your share was ${about}. ${worth}`,
    short: `${short}, call ${call} needs ${percent(need)}.`,
  };
}

/** Moves of the learner as the adaptive setting keeps its public counts. */
export function multiMoves(deal: MultiDeal): { seat: 0; street: number; move: string; size: number; raises: number }[] {
  const info = multiState(deal);
  if (!info) return [];
  return info.actions
    .filter((action) => action.logical === 0)
    .map((action) => ({
      seat: 0 as const,
      street: action.street,
      move: action.move,
      size: 0,
      raises: action.raises,
    }));
}

/** A description of the hand for the history line, with only the learner's cards. */
export function multiHistoryLine(deal: MultiDeal, info: MultiState): string {
  const { res } = info;
  const hand = multiHand(deal, 0).join(" ");
  const board = res.board.length ? " on " + res.board.join(" ") : "";
  return `${hand}${board}`;
}
