import { randomInt } from "node:crypto";
import { table, visibleBlock } from "./table.ts";
import { actions, isNatural, net, type Frame } from "./rules.ts";
import { BASIC, cardsFor, inShort, judge, knowsMore, learn, nextSpot, NOTHING, play, reason, say, type Learnt, type Playing } from "./coach.ts";
import { advice, betAt, BETS, countIn, playAt, said, trueCount, type How, type Level } from "./levels.ts";
import { count, strategy } from "./strategy.ts";

export interface Session {
  block: string;
  shoe: string[];
  hints: boolean;
  prior: number;
  /** Chips on the next hand, and all won and lost so far. */
  bet: number;
  won: number;
  /** Deal what the learner misses, rather than from the top of the shoe. */
  drill: boolean;
  record: Learnt;
  /** The best move was said before this one is made. */
  told?: boolean;
  /** The count of the cards before this hand was made up, for practice. */
  isMadeUp?: boolean;
  /** What the learner goes by, when it isn't basic strategy. */
  level?: Level;
  /** The hand being played, and the last ones finished, for the tutor. */
  playing?: Playing;
  past?: string[];
  /** The decks of the shoe in play and of the next one, when not six. */
  size?: number;
  decks?: number;
  /** How often the learner began anew. */
  resets?: number;
}
const MOST_PAST = 4;
export const DECKS = [1, 2, 4, 6, 8];
const SIX = 6;
/** Whether the next hand is dealt from a new shoe: too few cards are left, or another number of decks was chosen. The most a hand can take of one deck is under half of it. */
const isShuffled = ({ shoe, size = SIX, decks = SIX }: Session) => size !== decks || shoe.length < least(size);
const least = (size: number) => Math.min(52, size * 26);
/** Six is left out of what is kept, as it was before there was a choice. */
const unlessSix = <K extends string>(name: K, n = SIX) => (n === SIX ? {} : { [name]: n }) as { [name in K]?: number };
/** What is counted now. The decks left are told to the half, as they are judged at a table. */
function howOf(game: Session, frame: Frame): How {
  return { level: game.level, running: game.prior + count(frame), decks: Math.max(0.5, Math.round(game.shoe.length / 26) / 2), size: game.size };
}
const wonIn = (frame: Frame) => frame.hands.reduce((sum, hand) => sum + (net(frame, hand) ?? 0), 0);
function cardsOf(frame: Frame) {
  return [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)];
}
/** A shuffled shoe of `size` decks, without the cards that are `used`. */
function fresh(size = SIX, used: string[] = []) {
  const cards = Array.from("cdhs").flatMap((s) => Array.from("23456789TJQKA", (r) => r + s));
  const shoe = Array.from({ length: size }, () => cards).flat();
  for (const card of used) shoe.splice(shoe.indexOf(card), 1);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shoe[i], shoe[j]] = [shoe[j]!, shoe[i]!];
  }
  return shoe;
}
function append(game: Session, move: string) {
  game.block += (game.block.includes("\nmoves:") ? " " : "\nmoves: ") + move;
  return table(game.block).frames.at(-1)!;
}
// Keep the dealer's hole card at the far end of the shoe until the reveal.
function finish(game: Session) {
  let frame = table(game.block).frames.at(-1)!;
  if (actions(frame).length) return game;
  frame = append(game, "/ " + game.shoe.shift());
  while (frame.hands.some((h) => net(frame, h) === null)) frame = append(game, game.shoe.pop()!);
  game.won += wonIn(frame);
  game.past = [...(game.past ?? []), inShort(game.playing, frame, table(game.block).deal.bet)].slice(-MOST_PAST);
  delete game.playing;
  return game;
}
const random = () => randomInt(2 ** 32) / 2 ** 32;
/** What goes on from one hand to the next. */
function carried(previous?: Session) {
  const { hints = false, bet = BETS[0]!, won = 0, drill = false, record = NOTHING, level, past, decks, resets } = previous ?? {};
  return { hints, bet, won, drill, record, ...(level ? { level } : {}), ...(past ? { past } : {}), ...unlessSix("decks", decks), ...(resets ? { resets } : {}) };
}
function begun(dealer: string, player: string, bet: number) {
  return "kind: blackjack.table\ndealer: " + dealer + "\nplayer: " + player + (bet === BETS[0] ? "" : "\nbet: " + bet);
}
/** It is the player's turn, so the dealer has looked and has no blackjack. */
function looked(shoe: string[], dealer: string) {
  const hole = shoe.findIndex((card) => !isNatural([dealer, card]));
  [shoe[0], shoe[hole]] = [shoe[hole]!, shoe[0]!];
  return shoe;
}
function deal(previous?: Session) {
  const kept = carried(previous);
  if (kept.drill) {
    const spot = nextSpot(kept.record, random, kept.level === "count");
    const { player, dealer } = cardsFor(spot, random)!;
    // Suits in turn: one deck has each card once.
    const turn = randomInt(4);
    const [up, first, second, third] = [dealer, ...player].map((rank, i) => rank + "cdhs"[(turn + i) % 4]) as [string, string, string, string?];
    const size = kept.decks ?? SIX;
    const shoe = looked(fresh(size, [up, first, second, ...(third ? [third] : [])]), up);
    const game: Session = { block: begun(up, first + second, kept.bet) + (third ? "\nmoves: h" + third : ""), shoe, prior: 0, ...unlessSix("size", size), ...kept };
    const frame = table(game.block).frames.at(-1)!;
    const play = kept.level === "count" && playAt(frame);
    if (play) {
      // From the middle of a shoe, with a count within two of where the move changes.
      const most = Math.min(9, 2 * size - 1);
      const decks = randomInt(Math.min(3, most), most + 1) / 2;
      shoe.splice(1, shoe.length - decks * 52);
      game.prior = Math.round((play.from + randomInt(-2, 3)) * decks) - count(frame);
      game.isMadeUp = true;
    }
    return game;
  }
  const shuffle = !previous || isShuffled(previous);
  const size = shuffle ? kept.decks : previous.size;
  const shoe = shuffle ? fresh(size) : previous.shoe;
  const prior = shuffle ? 0 : previous.prior + count(table(previous.block).frames.at(-1)!);
  const first = shoe.pop()!,
    dealer = shoe.pop()!,
    second = shoe.pop()!;
  const game = { block: begun(dealer, first + second, kept.bet), shoe, prior, ...unlessSix("size", size), ...kept };
  // The dealer looks at the hole card first. With blackjack there, there is nothing to decide.
  if (isNatural([dealer, shoe[0]!]) && !isNatural([first, second])) append(game, "s");
  return finish(game);
}
function isRecord(r: Learnt): boolean {
  const whole = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  return whole(r?.right) && whole(r?.decided) && r.right <= r.decided && typeof r.owed === "object" && r.owed !== null &&
    Object.entries(r.owed).every(([spot, n]) => /^(?:(?:hard \d{1,2}|soft \d\d)\+?|[2-9TA],[2-9TA]) v [2-9TA]$/.test(spot) && (n === 1 || n === 2));
}
function isPlaying(p: Playing): boolean {
  return typeof p?.spot === "string" && p.spot.length < 20 && (p.average === null || Number.isFinite(p.average)) && Number.isFinite(p.gave) && isTexts(p.missed, 3, 30) && [undefined, "simple", "count"].includes(p.level);
}
const isTexts = (list: unknown, most: number, longest: number) => Array.isArray(list) && list.length <= most && list.every((text) => typeof text === "string" && text.length <= longest);
export function restore(state: unknown): Session {
  const s = state as Session;
  const size = s?.size ?? SIX;
  if (
    typeof s?.block !== "string" ||
    !Array.isArray(s.shoe) ||
    !DECKS.includes(size) ||
    !DECKS.includes(s.decks ?? SIX) ||
    s.shoe.length > size * 52 - 3 ||
    typeof s.hints !== "boolean" ||
    typeof s.drill !== "boolean" ||
    ![undefined, "simple", "count"].includes(s.level) ||
    !BETS.includes(s.bet) ||
    !Number.isFinite(s.won) ||
    !isRecord(s.record) ||
    (s.past !== undefined && !isTexts(s.past, MOST_PAST, 200)) ||
    (s.playing !== undefined && !isPlaying(s.playing)) ||
    (s.resets !== undefined && !(Number.isSafeInteger(s.resets) && s.resets > 0)) ||
    !Number.isInteger(s.prior) ||
    Math.abs(s.prior) > 120
  )
    throw Error("Invalid practice save.");
  const f = table(s.block).frames.at(-1)!;
  if (
    (f.dealer.length === 1 &&
      (!actions(f).length || s.shoe.length + cardsOf(f).length < least(size) || isNatural([f.dealer[0]!, s.shoe[0]!]))) ||
    (f.dealer.length > 1 && f.hands.some((h) => net(f, h) === null))
  )
    throw Error("Incomplete save.");
  const seen = new Map<string, number>();
  for (const c of [...cardsOf(f), ...s.shoe]) {
    if (typeof c !== "string" || !/^[2-9TJQKA][cdhs]$/.test(c)) throw Error("Invalid shoe.");
    const n = (seen.get(c) ?? 0) + 1;
    if (n > size) throw Error("Invalid shoe.");
    seen.set(c, n);
  }
  return { block: s.block, shoe: [...s.shoe], prior: s.prior, ...unlessSix("size", size), ...carried(s), ...(s.told === true ? { told: true } : {}), ...(s.isMadeUp === true ? { isMadeUp: true } : {}), ...(s.playing ? { playing: s.playing } : {}) };
}
/** What the learner has learned and won is taken from the table that knows more of it. */
function caughtUp(game: Session, from?: Session): Session {
  if (!from || knowsMore(from, game) <= 0) return game;
  const { past: _, resets: __, ...rest } = game;
  return { ...rest, record: from.record, won: from.won, ...(from.past ? { past: from.past } : {}), ...(from.resets ? { resets: from.resets } : {}) };
}
/** What was kept by another figure of the learner's: all that can be read of it. */
function before(from: unknown): Session | undefined {
  try {
    return restore(from);
  } catch {
    return undefined;
  }
}
/** `from`: the learner's last table, when this one has none. `asked`: they asked the tutor about this decision. */
export function practice(data: unknown) {
  const { action, state, block, from, asked, value } = data as { action: string; state?: unknown; block?: string; from?: unknown; asked?: boolean; value?: unknown };
  let game: Session;
  let verdict = "";
  let isRight: boolean | undefined;
  let worth: { action: string; value: number }[] = [];
  let betSaid = "";
  let isCountTold = false;
  if (action === "deal") game = deal(from === undefined ? undefined : { ...(before(from) ?? { block: "", prior: 0, ...carried() }), shoe: [] });
  else if (action === "branch" && typeof block === "string") {
    const t = table(block),
      frame = t.frames.at(-1)!;
    if (!actions(frame).length) throw Error("Choose a decision.");
    const kept = carried(before(from));
    // A lesson's hand may hold a card more often than the learner's shoe does: it is played from one that has them.
    const cards = cardsOf(frame);
    const size = DECKS.find((n) => n >= (kept.decks ?? SIX) && cards.every((card) => cards.filter((other) => other === card).length <= n))!;
    game = { block: visibleBlock(t, t.frames.length - 1), shoe: looked(fresh(size, cards), frame.dealer[0]!), prior: 0, ...unlessSix("size", size), ...kept, hints: false, drill: false };
  } else {
    game = caughtUp(restore(state), before(from));
    const f = table(game.block).frames.at(-1)!;
    if (action === "next" && f.dealer.length >= 2) {
      const how = howOf(game, f);
      const right = betAt(trueCount(how));
      if (game.level === "count" && !game.drill && !isShuffled(game) && (right !== game.bet || right !== BETS[0]))
        betSaid = "The " + countIn(how) + (right === game.bet ? ": " + right + " is the right bet." : " calls for a bet of " + right + ", and you bet " + game.bet + ".");
      game = deal(game);
    }
    // The score, the misses and the hands before are gone, and the shoe is new. What was chosen stays.
    else if (action === "reset") {
      const { past: _, ...rest } = game;
      game = deal({ ...rest, shoe: [], won: 0, record: NOTHING, resets: (game.resets ?? 0) + 1 });
    }
    else if (action === "level") {
      const { level: _, ...rest } = game;
      game = value === "simple" || value === "count" ? { ...rest, level: value } : rest;
    }
    else if (action === "hints") {
      if (game.hints && actions(f).length) game.told = true;
      game.hints = !game.hints;
    }
    else if (action === "drill") {
      game.drill = !game.drill;
      // A drill deals from a shoe of its own, and leaves nothing to count on from.
      if (f.dealer.length >= 2) game = deal({ ...game, shoe: [] });
      else if (!game.drill && game.isMadeUp) {
        game.prior = 0;
        delete game.isMadeUp;
      }
    } else if (action === "decks" && DECKS.includes(value as number)) {
      const { decks: _, ...rest } = game;
      game = { ...rest, ...unlessSix("decks", value as number) };
    } else if (action === "bet" && BETS.includes(value as number)) game.bet = value as number;
    else if (action !== "resume") {
      if (!actions(f).includes(action)) throw Error("Action unavailable.");
      const how = howOf(game, f);
      const found = judge(f, action, how);
      isCountTold = how.level === "count" && said(f, how) !== undefined;
      // By the few rules, the bars show what basic strategy says.
      worth = advice(f, how.level === "simple" ? { ...BASIC, size: game.size } : how);
      const { bet } = f.hands.find((h) => !h.done)!;
      verdict = say(found, bet);
      game.playing = play(game.playing, f, found, bet);
      isRight = found.isRight;
      game.record = learn(game.record, found, game.hints || game.told === true || asked === true);
      delete game.told;
      const move =
        action === "split"
          ? "p" + game.shoe.pop() + game.shoe.pop()
          : action === "double"
            ? "d" + game.shoe.pop()
            : action === "hit"
              ? "h" + game.shoe.pop()
              : action === "stand"
                ? "s"
                : "r";
      append(game, move);
      finish(game);
    }
  }
  const frame = table(game.block).frames.at(-1)!;
  const how = howOf(game, frame);
  const level = game.hints ? said(frame, how) : undefined;
  const best = game.hints ? (level ? [level.move] : strategy(frame)) : [];
  return {
    game,
    hint: best.length ? best.join(" or ") + ". " + (level?.why ?? reason(frame, how)) : "",
    running: how.running,
    decks: how.decks,
    /** Nothing has been dealt from this shoe before this hand: its count starts here. */
    isNewShoe: game.shoe.length + cardsOf(frame).length === (game.size ?? SIX) * 52,
    /** The verdict or the hint has said what the count is. */
    isCountTold: isCountTold || (level !== undefined && how.level === "count"),
    ...(betSaid ? { betSaid } : {}),
    ...(verdict ? { verdict, isRight, worth } : {}),
  };
}
