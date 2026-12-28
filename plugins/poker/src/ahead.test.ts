import { expect, test } from "vitest";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { bestThrow, fits, worth } from "./ahead.ts";
import { deck } from "./equity.ts";
import { GAMES, type Game } from "./games.ts";
import { beginner, decide } from "./opponent.ts";
import { estimate } from "./playout.ts";
import { practice } from "./practice.ts";
import { cardsIn, handOf, legal, played, thrown, type Deal } from "./rules.ts";

const others = (["omaha", "omaha8", "stud", "stud8", "27"] as const satisfies readonly Game[]);
/** The opponent's view with these cards, the learner's and the rest being any others. */
function view(game: Game, own: string, log = "", { board = "", learner = "", isButton = true, unseen = 1 } = {}) {
  const [hand, shown, theirs] = [own, board, learner].map((text) => text.split(" ").filter(Boolean)) as [string[], string[], string[]];
  const { next } = randomStream(unseen);
  const rest = sample(next, deck.filter((card) => ![...hand, ...shown, ...theirs].includes(card)), 30);
  const size = game === "27" ? 5 : 4;
  while (theirs.length < size) theirs.push(rest.pop()!);
  const cards = [...theirs, ...hand, ...shown, ...rest].slice(0, game === "27" ? 40 : cardsIn(game));
  const deal: Deal = { game, isButton, cards, log: log.split(" ").filter(Boolean) };
  const state = played(deal)!;
  expect(state.toAct).toBe(1);
  return { seat: 1 as const, hand: handOf(deal, state, 1), thrown: thrown(deal, state, 1), state };
}
const rolls = [0.1, 0.3, 0.5, 0.7, 0.9];
const moves = (v: ReturnType<typeof view>) => rolls.map((roll) => decide(v, randomStream(roll * 100).next)[0]);
const evOf = (v: ReturnType<typeof view>, move: string) => rolls.reduce((sum, roll) => sum + worth(v, roll * 1e6).find((o) => o.move[0] === move)!.ev, 0) / rolls.length;

test("before the first draw it folds junk to a raise and raises good hands", () => {
  for (const junk of ["9c 9d Kh Ks Ac", "Tc Jd Qh Qs Ac"]) expect(moves(view("27", junk, "r20")).filter((m) => m === "f").length, junk).toBeGreaterThanOrEqual(4);
  for (const good of ["2c 3d 4h 7s Kc", "2c 3d 4h 5s 7c"]) expect(moves(view("27", good, "r20")), good).toEqual(rolls.map(() => "r"));
});

test("bad Omaha hands are worth less than good ones, with all that may still be bet", () => {
  const worthOf = (hand: string) => evOf(view("omaha", hand, "r6"), "c");
  expect(worthOf("Jh Th 9s 8s")).toBeGreaterThan(worthOf("Kc 8d 3h 2s") + 3);
});

test("a draw to the best hand is worth more than its pot odds: it is paid when it comes in", () => {
  const flushDraw = view("omaha", "As 5s 9d 3c", "c k k k b4", { board: "Ks 8s 2h Jd", isButton: false });
  const { call } = legal(flushDraw.state)!;
  const now = estimate(flushDraw, fits).likely * (flushDraw.state.pot + call) - call;
  expect(now).toBeLessThan(0);
  expect(evOf(flushDraw, "c")).toBeGreaterThan(1);
});

test("with nothing at the end it bluffs at times, and not always", () => {
  const v = view("27", "2c 2d 4h 7s 8c", "r20 c d d1 k k d d1 k k d d1");
  expect(v.state).toMatchObject({ street: 3, isDraw: false });
  const bets = Array.from({ length: 30 }, (_, i) => decide(v, randomStream(i).next)[0]).filter((move) => move === "b").length;
  expect(bets).toBeGreaterThan(0);
  expect(bets).toBeLessThan(30);
}, 20_000);

test("it throws away what leaves the best hand", () => {
  const log = ["r20 c", "r20 c d d k k", "r20 c d d k k d d k k"];
  const at = (hand: string, street: number) => {
    const v = view("27", hand, log[street - 1]);
    return bestThrow(v).map((place) => v.hand[place - 1]).join(" ");
  };
  for (const street of [1, 2, 3]) {
    expect(at("2c 3d 4h 5s 7c", street)).toBe("");
    expect(at("2c 3d 4h 5s 6c", street)).toBe("6c");
    expect(at("2c 3d 7h Js Kc", street)).toBe("Js Kc");
  }
});

test("the cards it can't see change nothing", () => {
  for (const game of ["omaha", "omaha8"] as const) {
    const [a, b] = [1, 2].map((unseen) => view(game, "As 2s Qd Jd", "c k", { board: "Kc 8s 4h", isButton: true, unseen }));
    expect(worth(a!, 7)).toEqual(worth(b!, 7));
  }
  const [a, b] = [1, 2].map((unseen) => view("27", "2c 3d 4h 7s Kc", "r20", { unseen }));
  expect(worth(a!, 7)).toEqual(worth(b!, 7));
});

test.each(others)("whole hands of %s are played with moves that can be made, at every level and stake", (game) => {
  const { next } = randomStream(77);
  for (const [i, choose] of [decide, beginner, decide].entries()) {
    const deal: Deal = { game, isButton: i === 0, cards: sample(next, deck, cardsIn(game)), log: [], ...(i === 2 ? { stakes: { times: 25, depth: GAMES[game].limit === "pot" ? 0.2 : 2 } } : {}) };
    for (let state = played(deal)!; !state.end; state = played(deal)!) {
      const seat = state.toAct!;
      deal.log.push(choose({ seat, hand: handOf(deal, state, seat), thrown: thrown(deal, state, seat), state }, next, state.raises > 2));
      expect(played(deal), `${game} ${deal.log.join(" ")}`).toBeDefined();
    }
  }
}, 20_000);

test("a lesson's Stud hand with short, unequal stacks is played on, all in for what the shorter stack has", async () => {
  for (const [a, b] of [[60, 100], [30, 45], [500, 60]]) {
    const block = `kind: poker.table\ngame stud\nseat A ${a} AsKdQh\nseat B ${b} ????6c\nstreet third "A:a2 B:a2 B:p4"`;
    let game = (await practice({ action: "from", block, step: 4 }))!.game;
    for (let i = 0; i < 12 && !played(game.deal)!.end; i++) {
      const can = legal(played(game.deal)!)!;
      expect(can.raise?.max ?? 0).toBeLessThanOrEqual(Math.min(a!, b!));
      game = (await practice({ action: can.raise ? (can.call ? "r" : "b") + can.raise.max : can.call ? "c" : "k", state: game }))!.game;
    }
    const state = played(game.deal)!;
    expect(state.end).toBeDefined();
    expect(Math.min(...state.stacks)).toBeGreaterThanOrEqual(0);
  }
}, 20_000);

test("a 2–7 hand that begins after the draws takes the other to have drawn", () => {
  const v = view("27", "3c 4d 6h 8s Jc", "r20 c d d k k d d k k d d b20", { isButton: false });
  const begun = { ...v, state: { ...v.state, moves: v.state.moves.filter((m) => m.street === 3 && m.move[0] !== "d") } };
  // J-8-6-4-3 beats most hands as dealt, and fewer than half after three draws.
  expect(estimate(begun, fits).any).toBeLessThan(0.45);
});
