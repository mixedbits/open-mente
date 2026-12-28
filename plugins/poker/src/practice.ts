import { randomInt } from "node:crypto";
import { deck } from "./equity.ts";
import { codeOf } from "./code.ts";
import { boardAt, DEPTHS, GAMES, hasBoard, isStud, lastStreet, PLAIN, sizesOf, TIMES, type Game, type Stakes } from "./games.ts";
import { isLevel, levels, methods, observe, readCounts, type Level, type Method, type Reads } from "./levels.ts";
import { solverPlay } from "./solver-play.ts";
import type { SolveEvent } from "./solver-play.ts";
import { RESPONSE_BUDGET_MS } from "./solver-limits.ts";
import { verified } from "./decision.ts";
import { beginner, decide, shares, sharesThrowing } from "./opponent.ts";
import type { View } from "./playout.ts";
import { cardsIn, categoryOf, handOf, legal, netOf, played, thrown, type Deal, type Seat, type State } from "./rules.ts";
import {
  isMultiDeal,
  isMultiCount,
  multiCoach,
  multiMoves,
  multiState,
  multiTable,
  multiDecide,
  multiView,
  multiKnown,
  multiHistoryLine,
  multiCards,
  multiNames,
  multiFits,
  type MultiDeal,
  type MultiSeat,
  type MultiState,
} from "./multi.ts";
import { isLong, readSpot, type Spot } from "./spot.ts";

/** What is kept of a table. The cards nobody has seen yet are in it, and never in the words for the tutor. */
export interface Session {
  deal: Deal;
  /** Hold’em only. Older saves use Standard. */
  level?: Level;
  reads?: Reads;
  method?: Method;
  /** The game of the next hand. */
  game: Game;
  /** Hold'em only: 3 to 6 for multiway practice; absent means two players. */
  players?: 3 | 4 | 5 | 6;
  /** What the next hand is played for. */
  stakes?: Stakes;
  /** The session its hands are kept under, and how many hands were dealt in it. */
  session: string;
  dealt: number;
  /** The step of a lesson's hand that is played on from. */
  from?: { block: string; step: number };
  /** A decision of this hand was taken back, so it doesn't count. */
  isTaken?: boolean;
  /** Chips won and lost over the hands finished, and how many there were. */
  won: number;
  hands: number;
  /** What was said of the learner's last decision. */
  said?: string;
  /** The decisions of this hand, and the last hands finished, for the tutor. */
  decisions: string[];
  past: string[];
}
const MOST_PAST = 4;
const LONGEST_PAST = 240;
/** With its code after it. */
const LONGEST_CODED = LONGEST_PAST + 500;
const MOST_WORDS = 2000;
const random = () => randomInt(2 ** 32) / 2 ** 32;
/** The coach's notes on a hand, as many whole ones as there is room for. */
const notesOf = (decisions: string[]) => {
  const all = decisions.join(" ");
  return all.length <= 300 ? all : all.slice(0, all.lastIndexOf(". ", 295) + 1) + " …";
};
/** Said where the codes are: told only in the kind's help, a tutor wrote the hand out again in rows. */
const SHOWN = "To show or replay one that ends with a hand: row, the whole figure is two rows: kind: poker.table and then that row copied from here. ";
const percent = (share: number) => Math.round(share * 100) + "%";
const chips = (n: number) => `${n} ${n === 1 ? "chip" : "chips"}`;

/** What a call cost and what it was worth, in full and in short. Never which move was best: that hangs on all that would still be bet. */
export function coach(view: View, move: string): { said: string; short: string } {
  const { state: before } = view;
  const { game, street, isDraw } = before;
  const places = [...move.slice(1)].map(Number);
  const { any, likely } = isDraw ? sharesThrowing(view, places) : shares(view);
  const anyHand = game === "holdem" ? "any two cards" : "any hand";
  // Nothing the opponent did says anything about its cards yet.
  const isOpen = !before.moves.some(({ seat }) => seat === 1);
  const about = `about ${percent(likely)} against ${isOpen ? anyHand : `the hands that fit its betting, ${percent(any)} against ${anyHand}`}`;
  const short = `${GAMES[game].streets[street]}: ${move}, share ${percent(likely)}`;
  if (isDraw) return { said: `${places.length ? `You drew ${places.length}` : "You stood pat"}, for a share of ${about}.`, short: short + "." };
  const { call } = legal(before)!;
  if (!call) return { said: `Your share of the pot was ${about}.`, short: short + "." };
  const pot = before.pot + call;
  const need = call / pot;
  const exact = likely * pot - call;
  const gain = Math.round(exact);
  const does = gain === 0 ? `${likely > need ? "gains" : "loses"} less than a chip` : `${gain > 0 ? "gains" : "loses"} about ${chips(Math.abs(gain))}`;
  const worth = `${move === "c" ? "Calling" : "A call"} ${Math.abs(exact) < 0.1 * call ? "about breaks even" : does + " on average"}${street === lastStreet(game) || call === before.stacks[0] || !before.stacks[1] ? "" : ", if nobody bets again"}.`;
  return { said: `Pot odds: ${call} to win ${before.pot}, so a call needs ${percent(need)}. Your share was ${about}. ${worth}`, short: `${short}, call ${call} needs ${percent(need)}.` };
}

function fresh(game: Game, isButton: boolean, stakes?: Stakes): Deal {
  return { game, isButton, cards: shuffled(deck).slice(0, cardsIn(game)), log: [], ...(stakes ? { stakes } : {}) };
}
function freshMulti(players: 3 | 4 | 5 | 6, button: MultiSeat, stakes?: Stakes): Deal {
  return {
    game: "holdem",
    isButton: button === 0,
    players,
    button,
    cards: shuffled(deck).slice(0, multiCards(players)),
    log: [],
    ...(stakes ? { stakes } : {}),
  };
}
/** The next hand's button: it moves round in multiway play and alternates in heads-up. */
function nextDeal(prev: Deal, game: Game, players: number, stakes?: Stakes): Deal {
  if (game === "holdem" && isMultiCount(players)) {
    const button = (isMultiDeal(prev) && prev.players === players && prev.button !== undefined ? (prev.button + 1) % players : 0) as MultiSeat;
    return freshMulti(players, button, stakes);
  }
  return fresh(game, isMultiDeal(prev) ? true : !prev.isButton, stakes);
}
const newSession = () => randomInt(2 ** 47).toString(36);
function shuffled(from: readonly string[]): string[] {
  const cards = [...from];
  for (let i = 0; i < cards.length - 1; i++) {
    const j = randomInt(i, cards.length);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}
/** A lesson's hand from one of its steps: the opponent's cards and those to come are dealt anew. */
function freshFrom({ game, isButton, start, hand, shown, opponent }: Spot): Deal {
  if (isStud(game)) {
    const rest = shuffled(deck.filter((card) => !shown.includes(card)));
    let at = 0;
    const take = () => rest[at++]!;
    const cards = [
      ...Array.from({ length: 7 }, (_, i) => hand[i] ?? take()),
      ...Array.from({ length: 7 }, (_, i) => opponent?.[i] ?? take()),
    ];
    return { game, isButton, cards, log: [], start };
  }
  const { dealt } = GAMES[game];
  const rest = shuffled(deck.filter((card) => !shown.includes(card)));
  if (game === "27") {
    const drawsLeft = Math.max(0, lastStreet(game) - start.street);
    return { game, isButton, cards: [...hand, ...rest.slice(0, 5 + drawsLeft * 10)], log: [], start };
  }
  return {
    game,
    isButton,
    cards: [...hand, ...rest.slice(0, dealt), ...start.board, ...rest.slice(dealt, dealt + 5 - start.board.length)],
    log: [],
    start,
  };
}
const spotOf = ({ from }: Session) => (from ? readSpot(from.block, from.step) : undefined);
const viewOf = (deal: Deal, state: State, seat: Seat): View => ({ seat, hand: handOf(deal, state, seat), thrown: thrown(deal, state, seat), state });
const netIn = (game: Session, state: State) => netOf(state, game.deal.start?.stack);
const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
const countWord = (n: number) => ["", "", "two", "three", "four", "five", "six"][n] ?? String(n);
function add(game: Session, move: string): State {
  game.deal = { ...game.deal, log: [...game.deal.log, move] };
  const state = played(game.deal);
  if (!state) throw Error("That move can't be made here.");
  return state;
}
function finish(game: Session, state: State, spot?: Spot) {
  if (state.end) {
    const net = netIn(game, state);
    if (!game.isTaken) {
      game.won += net;
      game.hands++;
    }
    game.past = [...game.past, `${state.game === "holdem" ? "" : GAMES[state.game].title + ", "}${handOf(game.deal, state, 0).join(" ")}${state.board.length ? " on " + state.board.join(" ") : ""}: ${signed(net)}${game.isTaken ? " (a move taken back)" : ""}. ${game.decisions.join(" ")}`.slice(0, LONGEST_PAST).trim() + (spot ? "" : ` hand: ${codeOf(tableOf(game.deal, state).block)}`)].slice(-MOST_PAST);
  }
}

function show(game: Session, from: number, solve?: readonly SolveEvent[]) {
  return {game, from, ...seen(game), ...(solve?.length ? {solve} : {})};
}
type Reply = ReturnType<typeof show>;

/** The opponent may close one street and open the next in a single
 * request. Share a deadline across both moves inside the host’s six seconds. */
function advance(game: Session, from: number) {
  delete game.method;
  const solve: SolveEvent[] = [];
  const deadline = performance.now() + RESPONSE_BUDGET_MS;
  const spot = spotOf(game);
  const gto = game.deal.game === "holdem" && game.level === "gto";
  const replay = gto && spot?.seats.length === 2 && verified(spot);
  const blinds = replay && spot ? {
    small: replay.small,
    big: spot.start.big,
    stack: Math.min(...spot.seats.map(s => s.stack)),
  } : undefined;
  let fallback = false;
  function go(state: State): Reply | Promise<Reply> {
    while (state.toAct === 1) {
      const view = viewOf(game.deal, state, 1);
      const calm = isLong(tableOf(game.deal, state, spot).steps, lastStreet(state.game) - state.street);
      if (gto && (!spot || blinds)) {
        return solverPlay(view, random, calm, deadline, {blinds}).then(({move,method,reason}) => {
          solve.push({street: state.street, method, ...(reason ? {reason} : {})});
          fallback ||= method === "estimate";
          game.method = fallback ? "estimate" : method;
          return go(add(game,move));
        });
      }
      if (gto) {
        game.method = "estimate";
        solve.push({street: state.street, method: "estimate", reason: "unsupported"});
      }
      const move = game.level === "beginner" && state.game === "holdem" ? beginner(view,random,calm)
        : decide(view,random,calm,game.level === "adaptive" ? game.reads : undefined);
      state = add(game, move);
    }
    finish(game, state, spot);
    return show(game, from, solve);
  }
  return go(played(game.deal)!);
}

function begin(deal: Deal, before?: Partial<Session>): Session {
  const { won = 0, hands = 0, past = [], from, stakes, session = newSession(), dealt = 0 } = before ?? {};
  let reads = before?.reads;
  const multi = isMultiDeal(deal);
  const level = before?.level === "gto" && multi ? undefined : before?.level;
  const prior = before?.deal;
  if (prior?.game === "holdem" && !before?.isTaken) {
    if (isMultiDeal(prior)) {
      const state = multiState(prior);
      if (state?.done) reads = observe(reads, multiMoves(prior));
    } else {
      const state = played(prior);
      if (state?.end) reads = observe(reads, state.moves.slice(prior.start?.moves.length ?? 0));
    }
  }
  return { deal, ...(level ? {level} : {}), ...(reads ? {reads} : {}), game: before?.game ?? deal.game, ...(multi ? { players: deal.players } : {}), won, hands, past, session, dealt: dealt + 1, decisions: [], ...(stakes ? { stakes } : {}), ...(from ? { from } : {}) };
}
/** How many of the moves come before the learner's last one; undefined when there is none to take back. */
function beforeLast({ log, start }: Deal, { moves }: State): number | undefined {
  const at = moves.findLastIndex(({ seat }) => seat === 0) - (start?.moves.length ?? 0);
  return at < 0 ? undefined : Math.min(at, log.length);
}
/** The same cards again, from the learner's last decision. */
function takeBack(game: Session, state: State): Session | null {
  const at = beforeLast(game.deal, state);
  if (at === undefined) return null;
  const { said: _, method: ignored, ...rest } = game;
  const isCounted = state.end && !game.isTaken;
  return {
    ...rest,
    deal: { ...game.deal, log: game.deal.log.slice(0, at) },
    isTaken: true,
    decisions: game.decisions.slice(0, -1),
    won: game.won - (isCounted ? netIn(game, state) : 0),
    hands: game.hands - (isCounted ? 1 : 0),
    past: state.end ? game.past.slice(0, -1) : game.past,
  };
}

const isGame = (value: unknown): value is Game => typeof value === "string" && Object.hasOwn(GAMES, value);
/** The usual sizes are left out. */
function stakesIn(value: unknown): Stakes | undefined {
  const { times, depth } = (value ?? {}) as Stakes;
  if (!TIMES.includes(times as never) || !DEPTHS.includes(depth as never)) throw Error("These stakes can't be played.");
  return times === PLAIN.times && depth === PLAIN.depth ? undefined : { times, depth };
}
const isText = (value: unknown, longest: number) => typeof value === "string" && value.length <= longest;
const isTexts = (list: unknown, most: number, longest: number): list is string[] => Array.isArray(list) && list.length <= most && list.every((text) => isText(text, longest));
export function restore(kept: unknown): Session {
  const s = kept as Session;
  const { game, isButton, cards, log } = s?.deal ?? {};
  const multi = s?.deal?.players !== undefined;
  if (s?.deal?.players !== undefined && !isMultiCount(s.deal.players)) throw Error("This table can't be read any more.");
  if (s?.players !== undefined && !isMultiCount(s.players)) throw Error("This table can't be read any more.");
  if (s?.players !== undefined && s?.game !== "holdem") throw Error("This table can't be read any more.");
  if (
    (s?.level !== undefined && !isLevel(s.level)) ||
    (s?.level === "gto" && (multi || s?.players !== undefined)) ||
    (s?.method !== undefined && (s.level !== "gto" || game !== "holdem" || multi || typeof s.method !== "string" || !Object.hasOwn(methods, s.method))) ||
    !isGame(game) ||
    !isGame(s.game) ||
    typeof isButton !== "boolean" ||
    !isTexts(cards, 40, 2) ||
    new Set(cards).size !== cards.length ||
    cards.some((card) => !deck.includes(card)) ||
    !isTexts(log, 80, 10) ||
    (s.from !== undefined && (!isText(s.from?.block, 4000) || !Number.isInteger(s.from.step))) ||
    !Number.isInteger(s.won) ||
    !Number.isInteger(s.hands) ||
    s.hands < 0 ||
    !isTexts(s.past, MOST_PAST, LONGEST_CODED) ||
    !isTexts(s.decisions, 40, 80) ||
    (s.said !== undefined && !isText(s.said, 400))
  )
    throw Error("This table can't be read any more.");
  const [stakes, next] = [s.deal.stakes, s.stakes].map((each) => (each === undefined ? undefined : stakesIn(each)));
  const isKept = isText(s.session, 12) && /^[a-z0-9]+$/.test(s.session) && Number.isInteger(s.dealt) && s.dealt > 0;
  if (multi) {
    const players = s.deal.players!;
    const button = s.deal.button;
    if (
      game !== "holdem" ||
      s.from !== undefined ||
      s.method !== undefined ||
      (s.deal as Deal & { stacks?: unknown }).stacks !== undefined ||
      !Number.isInteger(button) || button! < 0 || button! >= players ||
      isButton !== (button === 0) ||
      cards.length !== multiCards(players) ||
      !log.every((move) => /^(?:[fk]|c|r[1-9]\d{0,8})$/.test(move))
    )
      throw Error("This table can't be read any more.");
    const deal: MultiDeal = { game: "holdem", isButton, players, button: button as MultiSeat, cards, log, ...(stakes ? { stakes } : {}) };
    const state = multiState(deal);
    if (!state || (state.toAct !== undefined && state.toAct !== 0)) throw Error("This table can't be read any more.");
    return {
      deal,
      ...(s.level ? { level: s.level } : {}),
      ...(s.reads === undefined ? {} : { reads: readCounts(s.reads) }),
      game: s.game,
      ...(s.players !== undefined ? { players: s.players } : {}),
      ...(next ? { stakes: next } : {}),
      session: isKept ? s.session : newSession(),
      dealt: isKept ? s.dealt : s.hands + 1,
      ...(s.isTaken === true ? { isTaken: true } : {}),
      won: s.won,
      hands: s.hands,
      past: s.past,
      decisions: s.decisions,
      ...(s.said ? { said: s.said } : {}),
    };
  }
  if (cards.length > cardsIn(game)) throw Error("This table can't be read any more.");
  const from = s.from && { block: s.from.block, step: s.from.step };
  const spot = from && readSpot(from.block, from.step);
  const expectedCards = game === "27" ? (spot ? 10 + 10 * (lastStreet(game) - spot.start.street) : 40) : cardsIn(game);
  if (cards.length !== expectedCards) throw Error("This table can't be read any more.");
  const deal: Deal = { game, isButton, cards, log, ...(spot ? { start: spot.start } : {}), ...(stakes ? { stakes } : {}) };
  const state = played(deal);
  const { dealt } = GAMES[game];
  const preserved: [number, string][] = spot
    ? isStud(game)
      ? [...spot.hand.map((card, i): [number, string] => [i, card]), ...(spot.opponent ?? []).flatMap((card, i): [number, string][] => (card ? [[7 + i, card]] : []))]
      : game === "27"
        ? spot.hand.map((card, i): [number, string] => [i, card])
        : [...spot.hand, ...spot.start.board].map((card, i): [number, string] => [i < dealt ? i : i + dealt, card])
    : [];
  if (spot && (spot.game !== game || spot.isButton !== isButton || preserved.some(([i, card]) => cards[i] !== card))) throw Error("This table can't be read any more.");
  if (!state || state.toAct === 1) throw Error("This table can't be read any more.");
  return { deal, ...(s.level ? {level:s.level} : {}), ...(s.method ? {method:s.method} : {}), ...(s.reads === undefined ? {} : {reads:readCounts(s.reads)}), game: s.game, ...(s.players !== undefined ? { players: s.players } : {}), ...(next ? { stakes: next } : {}), session: isKept ? s.session : newSession(), dealt: isKept ? s.dealt : s.hands + 1, ...(from ? { from } : {}), ...(s.isTaken === true ? { isTaken: true } : {}), won: s.won, hands: s.hands, past: s.past, decisions: s.decisions, ...(s.said ? { said: s.said } : {}) };
}

const [YOU, THEM] = ["You", "Opponent"] as const;
/** The hand as the learner sees it, in the writing of a recorded table, and how many steps that has. */
function tableOf(deal: Deal, state: State, spot?: Spot): { block: string; steps: number } {
  const { game, isButton, cards, start } = deal;
  const { title, streets: named, dealt } = GAMES[game];
  const { stack, forced } = sizesOf(game, deal.stakes);
  const names = spot?.names ?? [YOU, THEM];
  const [you, them] = names;
  const hidden = (n: number) => "??".repeat(n);
  // The first to act on the first street has the small blind; in stud it is the other who brought it in.
  const first = isStud(game) ? (state.moves[0]?.seat ?? state.toAct!) : isButton ? 0 : 1;
  const forcedMoves = isStud(game) ? [`${you}:a${forced[0]}`, `${them}:a${forced[0]}`, `${names[1 - first]}:p${forced[1]}`] : [`${names[first]}:p${forced[0]}`, `${names[1 - first]}:p${forced[1]}`];
  // While cards are thrown away, what comes for them isn't on the table yet.
  const last = state.isDraw ? state.street - 1 : state.street;
  const streets = Array.from({ length: last + 1 }, (_, i) => [...(spot?.streets[i]?.words ?? (i ? [] : forcedMoves))]);
  for (const { seat, street, move } of state.moves.slice(start?.moves.length)) if (move[0] !== "d") streets[street]!.push(`${names[seat]}:${move}`);
  const dealtOn = (street: number): string => {
    if (!street) return "";
    if (hasBoard(game)) return ` cards=${state.board.slice(boardAt(street - 1), boardAt(street)).join("")}`;
    if (isStud(game)) return ` deal="${you}:${cards[2 + street]} ${them}:${street === 4 ? "??" : cards[9 + street]}"`;
    const draws = ([0, 1] as const).map((seat) => {
      const at = state.moves.findIndex((m) => m.seat === seat && m.street === street && m.move[0] === "d");
      if (at < 0) return `${names[seat]}:0`;
      const places = state.moves[at]!.move.slice(1);
      const now = handOf(deal, { ...state, moves: state.moves.slice(0, at + 1) }, seat);
      return `${names[seat]}:${places ? `${places}:${seat ? hidden(places.length) : [...places].map((place) => now[Number(place) - 1]).join("")}` : "0"}`;
    });
    return ` deal="${draws.join(" ")}"`;
  };
  const show = (seat: Seat) => (isStud(game) ? (seat ? hidden(2) + cards[9] : cards.slice(0, 3).join("")) : seat ? "" : cards.slice(0, dealt).join(""));
  const seats = spot?.seats ?? ([0, 1] as const).map((seat) => ({ id: names[seat]!, stack }));
  const heading = spot ? spot.title : title;
  const rows = ["kind: poker.table", ...(heading ? [`title: ${heading}`] : []), ...(game === "holdem" ? [] : [`game ${game}`]), ...(spot?.ante ? [`ante ${spot.ante}`] : []), ...seats.map(({ id, stack }) => `seat ${id} ${stack} ${id === you ? show(0) : id === them ? show(1) : ""}`.trim())];
  let shown: string[] = [];
  if (state.end) {
    const { isShown, won, high, low } = state.end;
    const extra = isShown ? 0 : Math.abs(state.paid[0] - state.paid[1]);
    const pays = (verb: string, part: readonly number[]) => part.flatMap((n, seat) => (n ? [`${names[seat]}:${verb}${n}`] : []));
    if (isShown) shown = high && low ? [...pays("h", high), ...pays("l", low)] : pays("w", won);
    else streets[last]!.push(...(extra ? pays("u", won.map((n) => n && extra)) : []), ...pays("w", won.map((n) => n && n - extra)));
  }
  streets.forEach((moves, street) => rows.push(`street ${named[street]}${moves.length ? ` "${moves.join(" ")}"` : ""}${dealtOn(street)}`));
  if (shown.length) rows.push(`street show "${shown.join(" ")}" deal="${them}:${handOf(deal, state, 1).join("")}"`);
  return { block: rows.join("\n"), steps: 1 + streets.reduce((sum, moves) => sum + 1 + moves.length, 0) + (shown.length ? 1 + shown.length : 0) };
}

/** Within a sentence. A hand told by its ranks, K-J-7-4-3, stays as it is. */
const small = (text: string) => (text[1] === "-" ? text : text.charAt(0).toLowerCase() + text.slice(1));
const drew = (move: string) => (move.length > 1 ? `drew ${move.length - 1}` : "stood pat");
/** What the learner may know of the table: for the frame to draw, and in words for the tutor. */
export function seen(game: Session) {
  if (isMultiDeal(game.deal)) return seenMulti(game);
  const { deal } = game;
  const state = played(deal)!;
  const { title, streets, limit } = GAMES[deal.game];
  const { stack, forced } = sizesOf(deal.game, deal.stakes);
  const hand = handOf(deal, state, 0);
  // Two cards alone say nothing yet.
  const made = categoryOf(deal.game, hand, state.board);
  const spot = spotOf(game);
  const { block, steps } = tableOf(deal, state, spot);
  const { end, pot, board, up, moves, isDraw, street } = state;
  const can = legal(state);
  const net = end ? netIn(game, state) : 0;
  const theirs = end?.isShown ? categoryOf(deal.game, handOf(deal, state, 1), board) : "";
  const half = ([you, them]: [number, number]) => (you && them ? "is shared" : you ? "is yours" : "is the opponent's");
  const result = !end
    ? ""
    : (theirs ? `${made} against ${small(theirs)}. ` : moves.at(-1)!.seat ? "The opponent folds. " : "You fold. ") +
      (end.high && end.low ? `The high half ${half(end.high)}, the low half ${half(end.low)}. ` : "") +
      (net > 0 ? `You win ${chips(net)}.` : net < 0 ? `You lose ${chips(-net)}.` : "You end up even.") +
      (game.isTaken ? " It isn't counted: you took a move back." : "");
  const theirDraw = moves.findLast((m) => m.seat === 1 && m.street === street && m.move[0] === "d");
  const betting = streets.flatMap((name, at) => {
    const made = moves.filter((m) => m.street === at).map(({ seat, move }) => (seat ? "opponent " : "learner ") + (move[0] === "d" ? drew(move) : move));
    return made.length ? [`${name}: ${made.join(", ")}`] : [];
  });
  const holds = `${hand.join(" ")}${made ? ` (${small(made)})` : ""}.`;
  const sizes = isStud(deal.game) ? `antes ${forced[0]}, bring-in ${forced[1]}` : `blinds ${forced[0]} and ${forced[1]}`;
  const words = [
    spot
      ? `Playing on from step ${game.from!.step} of the lesson's hand as ${spot.names[0]} against ${spot.names[1]}, whose cards and those to come are dealt anew.${hasBoard(deal.game) ? ` The learner acts ${deal.isButton ? "last" : "first"} after the flop.` : ""} They have ${holds}`
      : `Playing two-player ${title} for practice chips, ${limit === "fixed" ? "fixed limit" : limit + " limit"}, ${sizes}, ${stack} each at the start of a hand. The learner ${isStud(deal.game) ? "has" : (deal.isButton ? "has the button" : "is in the big blind") + " with"} ${holds}`,
    deal.game === "holdem" && game.level ? `Opponent setting: ${levels[game.level]}.` : "",
    board.length ? `Board ${board.join(" ")}.` : "",
    up[1].length ? `Of these ${up[0].join(" ")} lie open; the opponent shows ${up[1].join(" ")}.` : "",
    !end && can ? `Legal: ${can.call ? "fold or call " + can.call : "check"}${can.raise ? ", or " + (Math.max(...state.paid) ? "raise to " : "bet ") + can.raise.min + (can.raise.max === can.raise.min ? "" : "–" + can.raise.max) : ""}.` : "",
    betting.length ? `Moves (k check, c call, f fold, b bet, r raise to): ${betting.join("; ")}.` : "",
    end ? result + (theirs ? ` The opponent showed ${handOf(deal, state, 1).join(" ")}.` : "") : `Pot ${pot}. The learner is to ${isDraw ? "choose which cards to throw away" : "act"}${can?.call ? `: ${can.call} to call, which needs ${percent(can.call / (pot + can.call))}` : ""}.`,
    game.isTaken && !end ? "They took a decision of this hand back." : "",
    game.said ? `Said of the ${end ? "last decision" : "decision before this one, whose share is another"}: ${game.said}` : "",
    `${signed(game.won)} chips over ${game.hands} ${game.hands === 1 ? "hand" : "hands"}.`,
  ];
  // The table now, for the tutor to copy and mark. A code is shorter; a lesson's names need its rows.
  let pointer: string;
  try {
    pointer = !spot ? `kind: poker.table|hand: ${codeOf(block)}` : block.replaceAll("\n", "|");
  } catch {
    pointer = block.replaceAll("\n", "|");
  }
  const pointing = ` The table now, as a poker.table block (| parts its lines): ${pointer}`;
  // The oldest go first where there is no room: a code cut short is none. Keep the current hand's words before past ones.
  const current = words.filter(Boolean).join(" ");
  let past = game.past;
  const last = () => (past.length ? ` Last hands, the newest last. ${past.some((hand) => hand.includes(" hand: ")) ? SHOWN : ""}${past.join(" | ")}` : "");
  while (past.length && current.length + pointing.length + last().length > MOST_WORDS) past = past.slice(1);
  const said = current.slice(0, Math.max(0, MOST_WORDS - pointing.length - last().length));
  return {
    block,
    steps,
    names: spot?.names ?? [YOU, THEM],
    isButton: deal.isButton,
    canTakeBack: beforeLast(deal, state) !== undefined,
    made: small(made),
    /** The learner's cards, when some are to be thrown away. */
    throwing: isDraw ? hand : undefined,
    /** What the opponent did with its cards on this draw. */
    news: theirDraw && !end ? `The opponent ${drew(theirDraw.move)}.` : "",
    note: "",
    pot,
    top: Math.max(...state.paid),
    can,
    /** What puts one of the two all in. */
    all: Math.min(state.paid[0] + state.stacks[0], state.paid[1] + state.stacks[1]),
    result,
    words: said + pointing + last(),
    /** A hand that is over, for the history. */
    ...(end && !spot ? { finished: { n: game.dealt, code: codeOf(block), net, decisions: notesOf(game.decisions), ...(game.isTaken ? { isTaken: true } : {}) } } : {}),
  };
}

/** What the learner sees in a multiway Hold'em hand: three to six seats, unknown cards hidden until shown. */
function seenMulti(game: Session) {
  const deal = game.deal as MultiDeal;
  const players = deal.players;
  const names = multiNames(players);
  const info = multiState(deal)!;
  const { block, steps } = multiTable(deal, info)!;
  const { hand, made, shown, foldedNames, winners } = multiKnown(info);
  const { stack, forced } = sizesOf("holdem", deal.stakes);
  let can = info.can;
  let heldBack = false;
  if (can?.raise) {
    if (!multiFits(deal, "r" + can.raise.min)) {
      heldBack = true;
      const allIn = can.raise.max > can.raise.min && multiFits(deal, "r" + can.raise.max);
      can = allIn ? { call: can.call, raise: { min: can.raise.max, max: can.raise.max } } : { call: can.call };
    }
  }
  const note = heldBack
    ? can?.raise
      ? "Raising is normally allowed; smaller raises are held back to fit the table’s 40 steps, leaving all in."
      : "Raising is normally allowed; it is held back to fit the table’s 40 steps."
    : "";
  const net = info.done ? info.net : 0;
  const position =
    deal.button === 0
      ? "has the button"
      : (deal.button + 1) % players === 0
        ? "is in the small blind"
        : (deal.button + 2) % players === 0
          ? "is in the big blind"
          : (deal.button + 3) % players === 0
            ? "is under the gun"
            : `is in seat ${((0 - deal.button + players) % players) + 1}`;
  const holds = `${hand.join(" ")}${made ? ` (${small(made)})` : ""}.`;
  const board = info.board;
  const parts: string[] = [];
  if (info.done) {
    if (info.res.isShown) {
      if (foldedNames.includes("You")) parts.push("You fold.");
      else parts.push(`You have ${small(made)}.`);
      for (const each of shown) parts.push(`${each.name} showed ${each.hand.join(" ")}${each.made ? ` (${small(each.made)})` : ""}.`);
      for (const name of foldedNames) if (name !== "You") parts.push(`${name} folds.`);
    } else {
      for (const name of foldedNames) parts.push(name === "You" ? "You fold." : `${name} folds.`);
    }
    if (winners.some((w) => w.name !== "You") || winners.length > 1)
      parts.push(
        winners.map((w) => `${w.name} ${w.name === "You" ? "take" : "takes"} ${chips(w.chips)} from the pot`).join(", ") + ".",
      );
  }
  const result =
    !info.done
      ? ""
      : parts.join(" ") +
        " " +
        (net > 0 ? `That leaves you ${chips(net)} ahead.` : net < 0 ? `That leaves you ${chips(-net)} behind.` : "You end up even.") +
        (game.isTaken ? " It isn't counted: you took a move back." : "");
  const streetNames = ["pre", "flop", "turn", "river"] as const;
  const betting = streetNames.flatMap((name, at) => {
    const words = (info.res.words[at] ?? []).flatMap(([seat, word]) => {
      if (!/^[fkcbr]/.test(word)) return [];
      const logical = ((deal.button + seat) % players) as MultiSeat;
      return [`${logical === 0 ? "learner" : names[logical]} ${word}`];
    });
    return words.length ? [`${name}: ${words.join(", ")}`] : [];
  });
  const cappedAllIn = heldBack && !!can?.raise && can.raise.min === can.raise.max && can.raise.min === info.all;
  const legalText = !can
    ? ""
    : `Legal: ${can.call ? "fold or call " + can.call : "check"}${can.raise ? ", or " + (cappedAllIn ? `go all in for ${can.raise.min}` : (info.top ? "raise to " : "bet ") + can.raise.min + (can.raise.max === can.raise.min ? "" : "–" + can.raise.max)) : ""}.${note ? ` ${note}` : ""}`;
  const toAct = info.toAct === 0 ? "The learner" : info.toAct === undefined ? "" : names[info.toAct];
  const statusLine = info.done
    ? result
    : `Pot ${info.pot}. ${toAct} is to act${can?.call ? `: ${can.call} to call, which needs ${percent(can.call / (info.pot + can.call))}` : ""}.`;
  const words = [
    `Playing ${countWord(players)}-player Texas Hold’em for practice chips, no limit, blinds ${forced[0]} and ${forced[1]}, ${stack} each at the start of a hand. The learner ${position} with ${holds}`,
    game.level ? `Opponent setting: ${levels[game.level]}.` : "",
    board.length ? `Board ${board.join(" ")}.` : "",
    !info.done && can ? legalText : "",
    betting.length ? `Moves (k check, c call, f fold, b bet, r raise to): ${betting.join("; ")}.` : "",
    statusLine,
    game.isTaken && !info.done ? "They took a decision of this hand back." : "",
    game.said ? `Said of the ${info.done ? "last decision" : "decision before this one, whose share is another"}: ${game.said}` : "",
    `${signed(game.won)} chips over ${game.hands} ${game.hands === 1 ? "hand" : "hands"}.`,
  ];
  let pointer: string;
  try {
    pointer = `kind: poker.table|hand: ${codeOf(block)}`;
  } catch {
    pointer = block.replaceAll("\n", "|");
  }
  const pointing = ` The table now, as a poker.table block (| parts its lines): ${pointer}`;
  const current = words.filter(Boolean).join(" ");
  let past = game.past;
  const last = () => (past.length ? ` Last hands, the newest last. ${past.some((hand) => hand.includes(" hand: ")) ? SHOWN : ""}${past.join(" | ")}` : "");
  while (past.length && current.length + pointing.length + last().length > MOST_WORDS) past = past.slice(1);
  const said = current.slice(0, Math.max(0, MOST_WORDS - pointing.length - last().length));
  return {
    block,
    steps,
    names,
    isButton: deal.isButton,
    canTakeBack: info.actions.some((action) => action.logical === 0),
    made: small(made),
    throwing: undefined as string[] | undefined,
    news: "",
    note,
    pot: info.pot,
    top: info.top,
    can,
    all: info.all,
    result,
    words: said + pointing + last(),
    ...(info.done ? { finished: { n: game.dealt, code: codeOf(block), net, decisions: notesOf(game.decisions), ...(game.isTaken ? { isTaken: true } : {}) } } : {}),
  };
}

/** Adds the learner's move in the builder's log form: f, k, c, or r plus the total. */
function multiAction(info: MultiState, action: string): string | undefined {
  const next = info.res.next;
  if (next.does !== "move" || info.toAct !== 0) return undefined;
  if (action === "f") return next.call > 0 ? "f" : undefined;
  if (action === "k") return next.call === 0 ? "k" : undefined;
  if (action === "c") return next.call > 0 ? "c" : undefined;
  const match = /^([br])(\d{1,9})$/.exec(action);
  if (!match || !next.raise) return undefined;
  const to = Number(match[2]);
  if (to < next.raise.min || to > next.raise.max) return undefined;
  if ((match[1] === "b") !== next.raise.isBet) return undefined;
  return "r" + to;
}

/** The opponent's move in the builder's log form; an impossible move is a bug, never a quiet call or check. */
export function opponentAction(info: MultiState, move: string): string {
  const next = info.res.next;
  if (next.does !== "move") throw Error("That move can't be made here.");
  if (move === "f" && next.call > 0) return "f";
  if (move === "k" && next.call === 0) return "k";
  if (move === "c" && next.call > 0) return "c";
  const match = /^[br](\d{1,9})$/.exec(move);
  if (match && next.raise) {
    const to = Number(match[1]);
    if (to >= next.raise.min && to <= next.raise.max) return "r" + to;
  }
  throw Error("That move can't be made here.");
}

function finishMulti(game: Session, info: MultiState) {
  if (!info.done) return;
  const net = info.net;
  if (!game.isTaken) {
    game.won += net;
    game.hands++;
  }
  const table = multiTable(info.deal, info);
  const summary = `${multiHistoryLine(info.deal, info)}: ${signed(net)}${game.isTaken ? " (a move taken back)" : ""}. ${game.decisions.join(" ")}`.slice(0, LONGEST_PAST).trim();
  const line = table ? `${summary} hand: ${codeOf(table.block)}` : summary;
  game.past = [...game.past, line.length <= LONGEST_CODED ? line : summary].slice(-MOST_PAST);
}

/** The opponent's moves and the boards to come, until the learner is to act or the hand is over. */
function advanceMulti(game: Session, from: number): Reply {
  delete game.method;
  const level: Level = game.level ?? "standard";
  for (;;) {
    const info = multiState(game.deal as MultiDeal);
    if (!info) throw Error("This table can't be read any more.");
    if (info.done) {
      finishMulti(game, info);
      return show(game, from);
    }
    if (info.toAct === 0) return show(game, from);
    if (info.toAct === undefined) throw Error("This table can't be read any more.");
    const view = multiView(info, info.toAct);
    if (!view) throw Error("This table can't be read any more.");
    const deal = game.deal as MultiDeal;
    const raiseFits = !!view.raise && multiFits(deal, "r" + view.raise.min);
    const calm = info.actions.length > 30 || view.raisesThisStreet >= 4 || !raiseFits;
    const fits = (move: string) => move.startsWith("r") && !multiFits(deal, move);
    let move = multiDecide(view, random, { level, reads: level === "adaptive" ? game.reads : undefined, calm });
    let action = opponentAction(info, move);
    if (fits(action)) {
      move = multiDecide(view, random, { level, reads: level === "adaptive" ? game.reads : undefined, calm: true });
      action = opponentAction(info, move);
    }
    const next = { ...deal, log: [...deal.log, action] };
    if (!multiState(next)) throw Error("That move can't be made here.");
    game.deal = next;
  }
}

function takeBackMulti(game: Session, info: MultiState): Session | null {
  const at = info.actions.findLastIndex((action) => action.logical === 0);
  if (at < 0) return null;
  const { said: _, method: ignored, ...rest } = game;
  const wasCounted = info.done && !game.isTaken;
  return {
    ...rest,
    deal: { ...game.deal, log: game.deal.log.slice(0, at) },
    isTaken: true,
    decisions: game.decisions.slice(0, -1),
    won: game.won - (wasCounted ? info.net : 0),
    hands: game.hands - (wasCounted ? 1 : 0),
    past: info.done ? game.past.slice(0, -1) : game.past,
  };
}

/** What the frame asks for: a first table, a lesson's hand from a step, one that was kept, the next hand, another game or other stakes, a new session, a decision taken back, or the learner's move and the opponent's answer to it. */
export function practice(data: unknown) {
  const { action, state, block, step, value } = data as { action?: unknown; state?: unknown; block?: unknown; step?: unknown; value?: unknown };
  if (typeof action !== "string") return null;
  const showDealt = (game: Session) => {
    if (isMultiDeal(game.deal)) return advanceMulti(game, seen(game).steps - 1);
    return advance(game, seen(game).steps - 1);
  };
  if (action === "deal") return showDealt(begin(fresh("holdem", true)));
  if (action === "from") return typeof block === "string" && Number.isInteger(step) ? showDealt(begin(freshFrom(readSpot(block, step as number)), { from: { block, step: step as number } })) : null;
  let game = restore(state);
  const { steps } = seen(game);
  if (action === "resume") return show(game, steps - 1);
  const multi = isMultiDeal(game.deal);
  const info = multi ? multiState(game.deal as MultiDeal)! : undefined;
  const now = multi ? undefined : played(game.deal)!;
  const done = multi ? info!.done : now!.end !== undefined;
  const targetPlayers = (session: Session): 2 | 3 | 4 | 5 | 6 =>
    session.game === "holdem" && session.players !== undefined && isMultiCount(session.players) ? session.players : 2;
  const untouched = multi ? !info!.actions.some((action) => action.logical === 0) : beforeLast(game.deal, now!) === undefined;
  if (action === "level") {
    if (game.deal.game !== "holdem" || !isLevel(value)) return null;
    if ((multi || (game.players ?? 2) > 2) && value === "gto") return null;
    if (value !== game.level) delete game.method;
    game.level = value;
    return show(game, steps - 1);
  }
  if (action === "new") {
    if (game.from) return null;
    const players = targetPlayers(game);
    const deal = nextDeal(game.deal, game.game, players, game.stakes);
    return showDealt(begin(deal, { game: game.game, level: game.level, ...(game.stakes ? { stakes: game.stakes } : {}), ...(isMultiCount(players) ? { players } : {}) }));
  }
  if (action === "game" || action === "stakes" || action === "players") {
    if (game.from) return null;
    if (action === "stakes") {
      const { stakes: _, ...rest } = game;
      const stakes = stakesIn(value);
      game = { ...rest, ...(stakes ? { stakes } : {}) };
    } else if (action === "game") {
      if (!isGame(value)) return null;
      if (value !== "holdem" || game.game !== "holdem") delete game.players;
      game.game = value;
      if (game.game !== "holdem") delete game.players;
      if ((game.players ?? 2) > 2 && game.level === "gto") {
        game.level = "standard";
        delete game.method;
      }
    } else {
      if (game.game !== "holdem" || (value !== 2 && !isMultiCount(value))) return null;
      if (isMultiCount(value)) game.players = value;
      else delete game.players;
      if ((game.players ?? 2) > 2 && game.level === "gto") {
        game.level = "standard";
        delete game.method;
      }
    }
    // A hand the learner has done nothing in yet makes way for it.
    if (done || untouched) {
      const players = targetPlayers(game);
      const deal = nextDeal(game.deal, game.game, players, game.stakes);
      return showDealt(begin(deal, { ...game, dealt: game.dealt - (done ? 0 : 1) }));
    }
    return show(game, steps - 1);
  }
  if (action === "next") {
    if (!done) return null;
    const spot = multi ? undefined : spotOf(game);
    const players = targetPlayers(game);
    const deal = spot ? freshFrom(spot) : nextDeal(game.deal, game.game, players, game.stakes);
    return showDealt(begin(deal, { ...game, ...(isMultiCount(players) ? { players } : {}) }));
  }
  if (action === "back") {
    const before = multi ? takeBackMulti(game, info!) : takeBack(game, now!);
    return before && show(before, seen(before).steps - 1);
  }
  if (done) return null;
  if (multi) {
    const normalized = multiAction(info!, action);
    if (!normalized) return null;
    if (normalized.startsWith("r") && !multiFits(game.deal as MultiDeal, normalized)) return null;
    const { said, short } = multiCoach(info!, action);
    game.deal = { ...game.deal, log: [...game.deal.log, normalized] };
    game.said = said;
    game.decisions = [...game.decisions, short];
    return advanceMulti(game, steps);
  }
  add(game, action);
  const { said, short } = coach(viewOf(game.deal, now!, 0), action);
  game.said = said;
  game.decisions = [...game.decisions, short];
  return advance(game, steps);
}
