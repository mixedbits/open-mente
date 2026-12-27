import { expect, test } from "vitest";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { answer } from "./answer.ts";
import { codeOf } from "./code.ts";
import { deck, equity } from "./equity.ts";
import { GAMES, isStud, type Game } from "./games.ts";
import { likely, shares, sharesThrowing } from "./opponent.ts";
import { estimate, toThrow } from "./playout.ts";
import { practice, seen } from "./practice.ts";
import { cardsIn, handOf, legal, netOf, played, type Deal, type State } from "./rules.ts";
import { readTable } from "./table.ts";

type Reply = NonNullable<Awaited<ReturnType<typeof practice>>>;
const ask = (data: object) => answer({ id: 1, method: "ask", kind: "table", data: data as never }) as Reply | null;
const { next } = randomStream(11);
const games = Object.keys(GAMES) as Game[];
function some(state: State, folds = 0.04): string {
  if (state.isDraw) return "d" + [1, 2, 3, 4, 5].filter(() => next() < 0.4).join("");
  const { call, raise } = legal(state)!;
  const x = next();
  if (call && x < folds) return "f";
  if (!raise || x < 0.6) return call ? "c" : "k";
  return (Math.max(...state.paid) ? "r" : "b") + (raise.min + Math.floor(next() * (Math.min(raise.max, raise.min + state.pot) - raise.min)));
}
/** What the learner has seen of the deal: their own cards, the board, what lies open, and all once it is shown. */
function known(deal: Deal, state: State): string[] {
  const own = state.moves.map((_, i) => handOf(deal, { ...state, moves: state.moves.slice(0, i) }, 0)).flat();
  return [...own, ...handOf(deal, state, 0), ...state.board, ...state.up[1], ...(state.end?.isShown ? handOf(deal, state, 1) : [])];
}

test.each(games)("%s: any hand can be drawn at any step, with its chips and cards, and shows nothing unseen", (game) => {
  for (let i = 0; i < 60; i++) {
    const deal: Deal = { game, isButton: i % 2 === 0, cards: sample(next, deck, cardsIn(game)), log: [] };
    for (let state = played(deal)!; ; state = played(deal)!) {
      const session = { deal, game, session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] };
      const { block, steps, words, result, pot } = seen(session);
      const table = readTable(block);
      if (table.drill) throw Error();
      // The learner here raises without end, and the table has room for 40 steps.
      const { frames } = table.hand;
      expect(frames, block).toHaveLength(steps);
      expect(readTable(`kind: poker.table\ntitle: ${GAMES[game].title}\nhand: ${codeOf(block)}`)).toEqual(table);
      const last = frames.at(-1)!;
      expect(last.pot).toBe(result ? 0 : pot);
      if (result) expect(last.seats[0]!.stack - GAMES[game].stack).toBe(netOf(state));
      else expect(last.seats.map((seat) => seat.stack)).toEqual(state.stacks);
      if (!state.isDraw && !last.seats[0]!.folded) expect(last.seats[0]!.cards).toEqual(handOf(deal, state, 0));
      const seenCards = known(deal, state);
      for (const card of deck) if (!seenCards.includes(card)) expect(block + words, card).not.toMatch(new RegExp(`${card}(?![a-z])`));
      const order = deck.filter((card) => !seenCards.includes(card)).reverse();
      const swapped = { ...deal, cards: deal.cards.map((card) => (seenCards.includes(card) ? card : order.pop()!)) };
      if (!state.end?.isShown) expect(seen({ ...session, deal: swapped })).toEqual(seen(session));
      if (state.end || steps > 26) break;
      deal.log = [...deal.log, some(state)];
    }
  }
});

test.each(games)("%s: played to the end against the opponent, taken back, kept and gone on with", (game) => {
  let reply = ask({ action: "deal" })!;
  reply = ask({ action: "game", value: game, state: reply.game })!;
  expect(reply.game.deal.game).toBe(game);
  for (let hands = 0; hands < 3; ) {
    if (reply.result) {
      hands++;
      expect(reply.game.hands).toBe(hands);
      const back = ask({ action: "back", state: reply.game });
      if (back) expect(back.game.hands).toBe(hands - 1);
      reply = ask({ action: "next", state: reply.game })!;
      continue;
    }
    expect(reply.steps).toBeLessThanOrEqual(38);
    expect(ask({ action: "resume", state: JSON.parse(JSON.stringify(reply.game)) as object })!.words).toBe(reply.words);
    const move = some(played(reply.game.deal)!);
    reply = ask({ action: move, state: reply.game })!;
    expect(reply, move).not.toBeNull();
    expect(reply.game.said).toMatch(/share .*about \d+%/);
  }
}, 40_000);

test("another game comes with the next hand once this one is under way", () => {
  const first = ask({ action: "c", state: ask({ action: "deal" })!.game })!;
  const chosen = ask({ action: "game", value: "stud", state: first.game })!;
  if (!first.result) expect(chosen.game).toMatchObject({ game: "stud", deal: first.game.deal });
  expect(ask({ action: "game", value: "bridge", state: first.game })).toBeNull();
});

test("the estimate comes near the plain equity where nothing has been bet", () => {
  const near = (deal: Deal, hands: string, dead = "") => {
    const state = played(deal)!;
    const { any } = shares({ seat: 0, hand: handOf(deal, state, 0), thrown: [], state });
    expect(any).toBeCloseTo(equity(deal.game, hands, state.board.join(""), dead)!.shares[0]!, 1);
  };
  const omaha = "As Kd Qh 2c 9c 9d 8s 7h Kc 7d 2s Jh 3c".split(" ");
  near({ game: "omaha", isButton: true, cards: omaha, log: ["c", "k"] }, "AsKdQh2c,????????");
  near({ game: "omaha8", isButton: true, cards: omaha, log: ["c", "k"] }, "AsKdQh2c,????????");
  const stud = "As Ad 7c 2h 9s Jc 4d Kc Qd 3h 5s 6d Th 8c".split(" ");
  near({ game: "stud", isButton: true, cards: stud, log: [] }, "AsAd7c????????,????3h????????");
  near({ game: "stud8", isButton: true, cards: stud, log: [] }, "AsAd7c????????,????3h????????");
});

test("what is usually thrown away in 2–7", () => {
  const thrown = (hand: string, left: number) => toThrow(hand.split(" "), left).join("");
  expect(thrown("2c 3d 4h 5s 7c", 3)).toBe("");
  expect(thrown("2c 3d 4h 5s 6c", 3)).toBe("5");
  expect(thrown("2c 3c 4c 5c 7c", 3)).toBe("5");
  expect(thrown("2c 2d 4h Ks 7c", 3)).toHaveLength(2);
  expect(thrown("2c 3d 4h 7s Tc", 1)).toBe("");
  expect(thrown("2c 3d 4h 7s Tc", 2)).toBe("5");
  expect(toThrow("2c 3d 4h 7s 8c".split(" "), 2, 1)).toEqual([5]);
});
test("throwing good cards away costs a share of the pot", () => {
  const deal: Deal = { game: "27", isButton: false, cards: [..."2c 3d 4h 7s Kc".split(" "), ...deck.filter((card) => !["2c", "3d", "4h", "7s", "Kc"].includes(card)).slice(0, 35)], log: ["c", "k"] };
  const state = played(deal)!;
  expect(state).toMatchObject({ isDraw: true, toAct: 0 });
  const view = { seat: 0 as const, hand: handOf(deal, state, 0), thrown: [], state };
  expect(sharesThrowing(view, [5]).any).toBeGreaterThan(sharesThrowing(view, [1, 2, 3]).any + 0.05);
});
test("the share against one who stood pat three times is no matter of chance", () => {
  const own = "2s 4s 5h 8d 9c".split(" ");
  const deal: Deal = { game: "27", isButton: false, cards: [...own, ...deck.filter((card) => !own.includes(card)).slice(0, 35)], log: "r20 c d d k b10 c d d k b20 c d d k b20".split(" ") };
  const state = played(deal)!;
  const found = [1, 2, 3, 4, 5, 6].map((seed) => estimate({ seat: 0, hand: own, thrown: [], state }, likely, undefined, seed).likely);
  expect(Math.max(...found) - Math.min(...found), found.join(" ")).toBeLessThan(0.12);
});
test("a hand told by its ranks keeps its capitals", () => {
  const own = "Kc Jd 7h 4s 3c".split(" ");
  const deal: Deal = { game: "27", isButton: true, cards: [...own, ...deck.filter((card) => !own.includes(card)).slice(0, 35)], log: [] };
  const { made, words } = seen({ deal, game: "27", session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] });
  expect(made).toBe("K-J-7-4-3");
  expect(words).toContain("(K-J-7-4-3)");
});
test("the longest hand there is can be drawn", () => {
  // Stud Hi/Lo with both halves shared: the bring-in, four moves on each street, and four awards.
  const cards = "2c 3d 4c 5d 7c Kc Kd 2d 3c 4d 5c 7d Ks Kh".split(" ");
  const deal: Deal = { game: "stud8", isButton: true, cards, log: [] };
  for (let state = played(deal)!; !state.end; state = played(deal)!) {
    const { raise, call } = legal(state)!;
    const isLate = state.moves.filter((move) => move.street === state.street).length > 2;
    deal.log.push(raise && !isLate ? (Math.max(...state.paid) ? "r" : "b") + raise.min : call ? "c" : "k");
  }
  const { block, steps } = seen({ deal, game: "stud8", session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] });
  const table = readTable(block);
  expect(table.drill ? 0 : table.hand.frames.length).toBe(steps);
  expect(steps).toBeGreaterThan(33);
});
test("in stud the open cards decide who acts", () => {
  const cards = "As Ad 7c 2h 9s Jc 4d Kc Qd 3h 5s 6d Th 8c".split(" ");
  // The three brings it in, so the learner acts first; then the seven high shows more than the five.
  expect(played({ game: "stud", isButton: true, cards, log: [] })).toMatchObject({ toAct: 0, pot: 8, up: [["7c"], ["3h"]] });
  expect(played({ game: "stud", isButton: true, cards, log: ["c"] })).toMatchObject({ toAct: 0, street: 1, pot: 12 });
  expect(isStud("stud8")).toBe(true);
});
