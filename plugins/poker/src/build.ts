import { chart } from "./charts.ts";
import { deck } from "./equity.ts";
import { GAMES } from "./games.ts";
import { categoryOf, MOST_BETS, rankOf } from "./rules.ts";
import { readTable } from "./table.ts";

export const BUILDS = ["holdem", "omaha", "omaha8"] as const;
export type Built = (typeof BUILDS)[number];
/** A hand the learner saw somewhere and sets up move by move. It is kept like this, so that it can be changed later. */
export interface Draft {
  title: string;
  game: Built;
  /** From the button on, clockwise. `cards` are known all along; `shown` were seen at the end, or `-` for thrown away unseen. */
  seats: { name: string; stack: number; cards?: string; shown?: string }[];
  blinds: [small: number, big: number];
  ante: number;
  /** The big blind pays the ante for everyone. */
  isBigAnte?: boolean;
  /** `f`, `k` check, `c` call, `r120` bets or raises to 120 in all on the street, and `=2c7dJh` what comes on the board. */
  log: string[];
  /** Who won, where nobody showed a hand: one for each pot asked about. */
  won?: number[];
}
export type Next =
  | { does: "move"; seat: number; call: number; pot: number; raise?: { min: number; max: number; all: number; isBet: boolean } }
  | { does: "board"; street: string; count: number }
  | { does: "show"; seat: number }
  | { does: "winner"; seats: number[]; chips: number }
  | { does: "done"; result: string };

export const MOST_PLAYERS = 9;
const AT_THE_TABLE = 8;
const MOST_STEPS = 40;
const MOST_CHIPS = 100_000_000;
const { streets: STREETS } = GAMES.holdem;
const sum = (list: readonly number[]) => list.reduce((all, n) => all + n, 0);
const cardsIn = (text: string) => text.match(/../g) ?? [];
type Word = [seat: number, word: string];

/** Plays a hand as far as it goes. A move that can't be made ends it there: `log` is what was played. */
export function play({ game, seats, blinds, ante, isBigAnte, log, won }: Draft) {
  const count = seats.length;
  const { limit } = GAMES[game];
  const [smallAt, bigAt] = count === 2 ? [0, 1] : [1, 2];
  const antes = seats.map(({ stack }, i) => (isBigAnte && i !== bigAt ? 0 : Math.min(ante, stack)));
  const stacks = seats.map(({ stack }, i) => stack - antes[i]!);
  let paid = seats.map(() => 0);
  /** What each has put in beside the antes. */
  const live = seats.map(() => 0);
  const folded = new Set<number>();
  const words: Word[][] = [[]];
  const board: string[] = [];
  const used = new Set(seats.flatMap(({ cards }) => cardsIn(cards ?? "")));
  const put = (seat: number, chips: number) => {
    stacks[seat]! -= chips;
    paid[seat]! += chips;
    live[seat]! += chips;
  };
  for (const [seat, blind] of [[smallAt, blinds[0]], [bigAt, blinds[1]]] as const) {
    const chips = Math.min(blind, stacks[seat]!);
    if (!chips) continue;
    put(seat, chips);
    words[0]!.push([seat, `p${chips}`]);
  }
  const left = () => seats.map((_, i) => i).filter((i) => !folded.has(i));
  /** What a seat has to match. A big blind too short for the whole blind is still called at the whole, while others can play for it. */
  const price = (seat: number) => Math.max(...paid, words.length === 1 && left().some((i) => i !== seat && stacks[i]) ? blinds[1] : 0);
  const from = (first: number) => seats.map((_, i) => (first + i) % count).filter((i) => !folded.has(i) && stacks[i]);
  /** Those still to act, in turn. With the others all in, one who owes nothing has nothing to decide. */
  const round = (first: number) => {
    const can = from(first);
    return can.length > 1 ? can : can.filter((i) => paid[i]! < price(i));
  };
  let least = blinds[1];
  /** What there was to match when a seat last acted on this street. */
  const met = new Map<number, number>();
  let waiting = round(bigAt + 1);
  const pot = () => sum(antes) + sum(live);
  const isDealt = () => board.length === 5 || left().length < 2;
  const raiseOf = (seat: number) => {
    const top = price(seat);
    const all = paid[seat]! + stacks[seat]!;
    // With the others all in, more would only come back.
    if (all <= top || !left().some((i) => i !== seat && stacks[i])) return undefined;
    const bet = blinds[1] * (words.length > 2 ? 2 : 1);
    const bets = Math.floor(top / bet);
    const before = met.get(seat);
    // Someone all in for less than a raise doesn't let those who have acted raise again.
    if (limit === "fixed" ? bets >= MOST_BETS || (before !== undefined && bets === Math.floor(before / bet)) : before !== undefined && top - before < least) return undefined;
    const most = limit === "no" ? all : limit === "pot" ? 2 * top + pot() - paid[seat]! : (bets + 1) * bet;
    const max = Math.min(all, most);
    return { min: Math.min(max, limit === "fixed" ? most : top + least), max, all, isBet: !top };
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
  let done = 0;
  for (const move of log) {
    if (move[0] === "=") {
      const cards = cardsIn(move.slice(1));
      if (waiting.length || isDealt() || cards.length !== [3, 1, 1][words.length - 1] || new Set(cards).size !== cards.length || cards.some((card) => used.has(card) || !deck.includes(card))) break;
      giveBack();
      for (const card of cards) used.add(card);
      board.push(...cards);
      words.push([]);
      paid = paid.map(() => 0);
      least = blinds[1];
      met.clear();
      waiting = round(1);
    } else {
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
    }
    done++;
  }

  const played = { words, waiting, board, stacks, antes, folded, awards: [] as Word[], isShown: false, log: log.slice(0, done) };
  const inIt = left();
  if (waiting.length) {
    const seat = waiting[0]!;
    const raise = raiseOf(seat);
    return { ...played, next: { does: "move", seat, call: Math.min(stacks[seat]!, price(seat) - paid[seat]!), pot: pot(), ...(raise ? { raise } : {}) } as Next };
  }
  giveBack();
  if (!isDealt()) return { ...played, next: { does: "board", street: STREETS[words.length]!, count: words.length === 1 ? 3 : 1 } as Next };
  const isShown = inIt.length > 1;
  const unseen = isShown ? inIt.find((i) => !seats[i]!.cards && !seats[i]!.shown) : undefined;
  if (unseen !== undefined) return { ...played, isShown, next: { does: "show", seat: unseen } as Next };

  // A pot for each amount someone is all in for. What the big blind paid for everyone is in the first.
  const own = live.map((n, i) => n + (isBigAnte ? 0 : antes[i]!));
  const levels = [...new Set(inIt.map((i) => own[i]!))].sort((a, b) => a - b);
  const pots: { chips: number; seats: number[] }[] = [];
  let under = 0;
  for (const [i, level] of levels.entries()) {
    const upTo = i === levels.length - 1 ? Infinity : level;
    const chips = sum(own.map((n) => Math.max(0, Math.min(n, upTo) - under))) + (i || !isBigAnte ? 0 : sum(antes));
    const those = inIt.filter((seat) => own[seat]! >= level);
    if (pots.length && those.length === pots.at(-1)!.seats.length) pots.at(-1)!.chips += chips;
    else if (chips) pots.push({ chips, seats: those });
    under = level;
  }
  const holds = seats.map(({ cards, shown }) => cards ?? (shown === "-" ? undefined : shown));
  const { awards } = played;
  const results: string[] = [];
  let asked = 0;
  const pay = (verb: string, chips: number, winners: number[]) => {
    // An odd chip goes to the first after the button.
    const order = winners.toSorted((a, b) => (a || count) - (b || count));
    for (const [i, seat] of order.entries()) {
      const n = Math.floor(chips / order.length) + (i < chips % order.length ? 1 : 0);
      if (!n) continue;
      awards.push([seat, verb + n]);
      stacks[seat]! += n;
      const made = isShown && holds[seat] ? categoryOf(game, cardsIn(holds[seat]), board) : "";
      results.push(`${seats[seat]!.name} wins ${n.toLocaleString("en-US")}${verb === "h" ? " for the high hand" : verb === "l" ? " for the low hand" : ""}${made ? ` with ${/^(?:Straight|F[lu])/.test(made) ? "a " : ""}${made[0]!.toLowerCase()}${made.slice(1)}` : ""}.`);
    }
  };
  for (const { chips, seats: those } of pots) {
    const known = those.filter((i) => holds[i]);
    if (those.length === 1) pay("w", chips, those);
    else if (!known.length) {
      const winner = won?.[asked++];
      if (winner === undefined || !those.includes(winner)) return { ...played, awards: [], isShown, next: { does: "winner", seats: those, chips } as Next };
      pay("w", chips, [winner]);
    } else {
      const ranked = known.map((i) => ({ i, ...rankOf(game, cardsIn(holds[i]!), board) }));
      const best = (of: "best" | "qualifying") => {
        const top = Math.max(...ranked.map((each) => each[of]));
        return top === -Infinity ? [] : ranked.filter((each) => each[of] === top).map(({ i }) => i);
      };
      const low = game === "omaha8" ? best("qualifying") : [];
      pay(low.length ? "h" : "w", low.length ? Math.ceil(chips / 2) : chips, best("best"));
      if (low.length) pay("l", Math.floor(chips / 2), low);
    }
  }
  return { ...played, isShown, next: { does: "done", result: results.join(" ") || `${seats[inIt[0]!]!.name} wins, with nothing in the pot.` } as Next };
}

/** The rows of a table for a hand as far as it is played, in as many steps as there is room for. */
export function rowsOf(draft: Draft): { rows: string[]; out: number } {
  const { game, seats } = draft;
  const { words, waiting, board, awards, antes, isShown, folded } = play(draft);
  // Those whose only move was to fold at once. The button stays, for its place.
  const idle = seats.flatMap((_, i) => (i && folded.has(i) && words.flat().filter(([seat]) => seat === i).length === 1 && words[0]!.some(([seat]) => seat === i) ? [i] : []));
  // A ninth player waits for a place until someone has folded, or has to act.
  const late = waiting.findLast((i) => i && !words.flat().some(([seat]) => seat === i));
  // First everything; then the antes as chips that are in already; then without those who only folded, or the last who hasn't acted.
  for (const [isAnteShown, out] of [[true, []], [false, []], [false, idle], [false, late === undefined ? idle : [...idle, late]]] as [boolean, number[]][]) {
    // Someone all in for the ante has nothing left to be drawn with but that.
    const isDrawn = (seat: number) => !out.includes(seat) && (isAnteShown || antes[seat] === seats[seat]!.stack);
    const streets = words.map((street, i) => [...(i ? [] : antes.flatMap((n, seat): Word[] => (n && isDrawn(seat) ? [[seat, `a${n}`]] : []))), ...street].filter(([seat]) => !out.includes(seat)));
    const isOver = awards.length > 0;
    if (isOver && !isShown) streets.at(-1)!.push(...awards);
    const isShowdown = isOver && isShown;
    const steps = 1 + sum(streets.map((street) => 1 + street.length)) + (isShowdown ? 1 + awards.length : 0);
    if (seats.length - out.length > AT_THE_TABLE || steps > MOST_STEPS) continue;
    const say = (street: readonly Word[]) => (street.length ? ` "${street.map(([seat, word]) => `${seats[seat]!.name}:${word}`).join(" ")}"` : "");
    const shows = seats.flatMap(({ name, cards, shown }, i) => (!cards && shown && shown !== "-" && !folded.has(i) ? [`${name}:${shown}`] : []));
    const inAlready = sum(antes.filter((_, seat) => !isDrawn(seat)));
    return {
      rows: [
        ...(game === "holdem" ? [] : [`game ${game}`]),
        ...(inAlready ? [`pot ${inAlready}`] : []),
        ...seats.flatMap(({ name, stack, cards }, i) => (out.includes(i) ? [] : [`seat ${name} ${stack - (isDrawn(i) ? 0 : antes[i]!)}${cards ? ` ${cards}` : ""}`])),
        ...streets.map((street, i) => `street ${STREETS[i]}${say(street)}${i ? ` cards=${board.slice(i === 1 ? 0 : i + 1, i + 2).join("")}` : ""}`),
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
  const { title, game, seats, blinds, ante, isBigAnte, log, won } = (value ?? {}) as Draft;
  if (!BUILDS.includes(game) || !Array.isArray(seats) || !Array.isArray(blinds) || !Array.isArray(log) || log.length > 120 || log.some((move) => typeof move !== "string" || move.length > 12)) throw Error("This hand can’t be read any more.");
  if (seats.length < 2 || seats.length > MOST_PLAYERS || !seats.every(Boolean)) throw Error(`A hand has two to ${MOST_PLAYERS} players.`);
  const used = new Set<string>();
  const { dealt } = GAMES[game];
  const cardsOf = (text: unknown, name: string) => {
    const cards = typeof text === "string" ? cardsIn(text) : [];
    if (!cards.length) return undefined;
    if (cards.length !== dealt || cards.some((card) => !deck.includes(card))) throw Error(`${name} needs ${dealt} cards, or none if you didn’t see them.`);
    for (const card of cards) {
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
    return { name, stack, ...(own ? { cards: own } : {}), ...(!own && typeof shown === "string" ? { shown } : {}) };
  });
  if (!isChips(blinds[0], 0) || !isChips(blinds[1], 1) || blinds[0] > blinds[1]) throw Error("The blinds are whole chips, the big one at least as much as the small.");
  if (!isChips(ante, 0)) throw Error("The ante is whole chips, or 0.");
  return { title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 60) : "", game, seats: people, blinds: [blinds[0], blinds[1]], ante, ...(isBigAnte === true ? { isBigAnte } : {}), log, ...(Array.isArray(won) && won.length ? { won: won.filter(Number.isInteger).slice(0, MOST_PLAYERS) } : {}) };
}

/** What the frame asks for after each thing the learner enters: the hand as far as it can be played, its table, and what comes next. */
export function build(value: unknown) {
  try {
    let draft = read(value);
    const known = new Set(draft.seats.flatMap(({ cards }) => cardsIn(cards ?? "")));
    // What was played on other blinds or stacks goes on as far as it still can.
    const { log } = play(draft);
    if (log.length < draft.log.length) {
      const { won: _, ...rest } = draft;
      draft = { ...rest, log, seats: draft.seats.map(({ shown: _, ...seat }) => seat) };
    }
    const board = new Set(log.filter((move) => move[0] === "=").flatMap((move) => cardsIn(move.slice(1))));
    for (const seat of draft.seats) {
      const cards = seat.shown && seat.shown !== "-" ? cardsIn(seat.shown) : [];
      if (cards.length && (cards.length !== GAMES[draft.game].dealt || cards.some((card) => !deck.includes(card) || known.has(card) || board.has(card)))) delete seat.shown;
      else for (const card of cards) known.add(card);
    }
    const { next } = play(draft);
    const { rows, out } = rowsOf(draft);
    const block = ["kind: poker.table", ...(draft.title ? [`title: ${draft.title}`] : []), ...rows].join("\n");
    readTable(block);
    // Two blinds end at step 3. Nine-seat pictures can omit players
    // who folded immediately. Skip their frames but retain their folds
    // in the actual betting prefix passed to the chart.
    const before: (string | null)[] = [];
    if (draft.seats.length > 2 && !draft.ante) {
      const visible = new Set(rows.filter(row => row.startsWith("seat ")).map(row => row.split(" ")[1]));
      for (let at = 0; at < Math.min(log.length, draft.seats.length); at++) {
        if (log[at]!.startsWith("=")) break;
        if (!visible.has(draft.seats[(at + 3) % draft.seats.length]!.name)) continue;
        before.push(chart({ ...draft, log: log.slice(0, at) }) ?? null);
      }
    }
    const analysis = next.does === "move" ? chart(draft) : undefined;
    return { draft, next, block, before, ...(analysis ? { analysis } : {}), used: [...known, ...board], out };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
