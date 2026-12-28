import { play, type Draft } from "./build.ts";
import { deck } from "./equity.ts";
import { lastStreet, sizesOf } from "./games.ts";
import { tendencies, type Level, type Reads } from "./levels.ts";
import { categoryOf, rankOf, type Deal, type Legal } from "./rules.ts";

/** Three-handed Texas Hold'em practice: logical seats are You, Opp1 and Opp2. */
export type MultiSeat = 0 | 1 | 2;
export type MultiDeal = Deal & {
  game: "holdem";
  players: 3;
  button: MultiSeat;
  /** Starting chips by logical seat; the usual stack for each when left out. */
  stacks?: [number, number, number];
};
export const MULTI_NAMES = ["You", "Opp1", "Opp2"] as const;
/** Each player's two cards, then the five board cards. */
export const MULTI_CARDS = 11;

export const isMultiDeal = (deal: Deal): deal is MultiDeal => deal.players === 3;
const draftSeat = (deal: MultiDeal, logical: MultiSeat) => (logical - deal.button + 3) % 3;
const logicalSeat = (deal: MultiDeal, seat: number): MultiSeat => ((deal.button + seat) % 3) as MultiSeat;

/** A draft for the builder's rules, whose seats run from the button on. */
function draftOf(deal: MultiDeal): Draft {
  const { stack, forced } = sizesOf("holdem", deal.stakes);
  const seats = ([0, 1, 2] as const).map((offset) => {
    const seat = ((deal.button + offset) % 3) as MultiSeat;
    return {
      name: MULTI_NAMES[seat],
      stack: deal.stacks?.[seat] ?? stack,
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

/** Replays the stored actions with boards dealt from the stored cards; undefined if any move is illegal. */
export function multiState(deal: MultiDeal): MultiState | undefined {
  const draft = draftOf(deal);
  const actions: MultiAction[] = [];
  let boardUsed = 0;
  const sync = () => {
    let res = play(draft);
    if (res.log.length !== draft.log.length) return undefined;
    while (res.next.does === "board") {
      const count = res.next.count;
      const cards = deal.cards.slice(6 + boardUsed, 6 + boardUsed + count);
      if (cards.length !== count) return undefined;
      boardUsed += count;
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
  const liveOpponents = ([1, 2] as const).filter((seat) => !folded.has(seat)).length;
  const { stack } = sizesOf("holdem", deal.stakes);
  const start = deal.stacks?.[0] ?? stack;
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
  const liveOpponents = ([0, 1, 2] as const).filter((other) => other !== seat && !info.folded.has(other)).length;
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
  const count = Math.max(1, Math.min(2, opponents));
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

/** A practice opponent's move for one of the two other seats. Only its own cards and public play are passed in. */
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
  const strong = fair + (others >= 2 ? 0.18 : 0.13) - 0.09 * aggression;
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
  const names = (seat: MultiSeat) => MULTI_NAMES[seat];
  const foldedNames = ([0, 1, 2] as const).filter((seat) => folded.has(seat)).map(names);
  const shown =
    res.next.does === "done" && res.isShown
      ? ([1, 2] as const)
          .filter((seat) => !folded.has(seat))
          .map((seat) => {
            const cards = multiHand(deal, seat);
            return { name: names(seat), hand: cards, made: categoryOf("holdem", cards, board) };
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
  const winners = ([0, 1, 2] as const).flatMap((seat) => {
    const chips = totals.get(seat) ?? 0;
    return chips ? [{ name: names(seat), chips }] : [];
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
