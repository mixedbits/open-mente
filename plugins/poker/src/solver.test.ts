import { describe, expect, test } from "vitest";
import { legal, played } from "./rules.ts";
import { hasSolver, solve, type Question } from "./solver.ts";

const start = { small: 1, big: 2, stack: 200 };
/** With time to spare: it answers when it is close enough. */
const ask = async (question: Question) => (await solve(question, 25_000))!;
const often = async (question: Question, move: string) => (await ask(question)).moves.find((each) => each.move === move)!.often;

/** How often postflop (engine/README.md) makes each move, in percent, given the same hands and bet sizes and solved to 0.05% of the pot. */
const RANGES = [
  "22-99,A2s-A9s,K2s-KTs,QTs,JTs,T9s,98s,87s,76s,A9o-A7o,KTo-KJo,QTo-QJo,JTo",
  "22+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,A8o+,KTo+,QTo+,JTo",
] as const;
const POSTFLOP = [
  { board: ["Qs", "Jh", "2h", "8c", "4d"], pot: 20, stack: 90, mixes: { QhTd: [40.8, 59.2, 0, 0], JsTs: [61.8, 38.2, 0, 0], KhTc: [83.1, 16.9, 0, 0], As8s: [100, 0, 0, 0], Ac7d: [100, 0, 0, 0] } },
  { board: ["Kd", "7c", "5s", "2d", "Kh"], pot: 30, stack: 60, mixes: { As7s: [23.9, 76.1, 0, 0], KsJc: [0, 99.9, 0.1, 0], "7d7s": [39.8, 60.1, 0, 0.1], "6c6d": [0, 100, 0, 0], Ac8c: [100, 0, 0, 0], "5c5d": [99.7, 0.2, 0, 0] } },
  { board: ["Kd", "7c", "5s", "2d"], pot: 20, stack: 90, mixes: { "5c5d": [64.1, 35.9], "7h7s": [99.7, 0.3], QdTh: [84.7, 15.3], KcJs: [95.3, 4.7], KhTc: [100, 0] } },
];

describe.runIf(hasSolver())("the solver", () => {
  test.each(POSTFLOP)("agrees with postflop on $board", async ({ mixes, ...spot }) => {
    let apart = 0;
    for (const [hand, mix] of Object.entries(mixes)) {
      const { moves, off } = await ask({ ...spot, big: 2, ranges: RANGES, hand, moves: [[]] });
      expect(off).toBeLessThan(0.2);
      expect(moves).toHaveLength(mix.length);
      // Where two moves are worth the same, either may be made more: postflop's mix has to be worth as much as the best here.
      const best = Math.max(...moves.map((move) => move.worth!));
      const theirs = moves.reduce((sum, move, i) => sum + (move.worth! * mix[i]!) / 100, 0);
      expect(best - theirs, hand).toBeLessThan(0.005 * spot.pot);
      apart += moves.reduce((sum, move, i) => sum + Math.abs(move.often - mix[i]! / 100), 0) / 2;
    }
    expect(apart / Object.keys(mixes).length).toBeLessThan(0.15);
  }, 30_000);

  test("plays before the flop as anyone would", async () => {
    expect(await often({ ...start, hand: "AsAd", board: [], moves: [["r5"]] }, "f")).toBeLessThan(0.01);
    expect(await often({ ...start, hand: "7s2d", board: [], moves: [[]] }, "f")).toBeGreaterThan(0.95);
    // All-in for eight big blinds.
    expect(await often({ ...start, stack: 16, hand: "AhKd", board: [], moves: [["r16"]] }, "c")).toBeGreaterThan(0.99);
    expect(await often({ ...start, stack: 16, hand: "7h2d", board: [], moves: [["r16"]] }, "f")).toBeGreaterThan(0.99);
  });

  test("goes through a hand from the deal to the river, and bets as they were made", async () => {
    // Three jacks, facing a bet, have nothing to fold for.
    const { street, moves, betsTo } = await ask({ ...start, hand: "JsJd", board: ["2c", "7d", "Jh", "3s", "4h"], moves: [["r5", "c"], ["k", "b6", "c"], ["k", "k"], ["b17"]] });
    expect([street, betsTo]).toEqual([3, 3]);
    expect(moves.map((each) => each.move[0])).toEqual(["f", "c", "r"]);
    expect(moves[0]).toMatchObject({ worth: 0 });
    expect(moves[0]!.often).toBeLessThan(0.01);
    expect(moves[1]!.worth).toBeGreaterThan(20);
    for (const key of ["all", "often"] as const) expect(moves.reduce((sum, each) => sum + each[key], 0)).toBeCloseTo(1, 3);
  }, 30_000);

  test("knows what to do after a bet that good players hardly ever make", async () => {
    // The big blind called the flop and now bets into the button. Left to itself the solver makes that bet once in 100,000 hands, and
    // had one of two moves it mixed worth 1 and the other 38.
    const { rare, moves } = await ask({ ...start, hand: "KhQh", board: ["2h", "7h", "Js", "9s"], moves: [["r6", "c"], ["k", "b6", "c"], ["b20"]] });
    expect(rare).toBeLessThan(0.1);
    const best = Math.max(...moves.map((each) => each.worth!));
    for (const each of moves) if (each.often > 0.1) expect(best - each.worth!, each.move).toBeLessThan(4);
    // All-in for 100 big blinds, before anyone has bet: called by the best hands, and close for eights.
    const facing = async (hand: string) => (await ask({ ...start, hand, board: [], moves: [["r200"]] })).moves[1]!;
    expect(await facing("AsAd")).toMatchObject({ move: "c", worth: expect.closeTo(115, -1) });
    expect(Math.abs((await facing("8s8d")).worth!)).toBeLessThan(10);
    expect((await facing("9s9d")).worth).toBeGreaterThan(12);
    expect((await facing("7s2d")).worth).toBeLessThan(-80);
    // Here the hands assumed to raise were once the wrong ones: sixes folded, and calling with jacks was worth 10.
    expect(await often({ ...start, hand: "6s6d", board: [], moves: [["r60"]] }, "f")).toBeLessThan(0.2);
    expect((await ask({ ...start, hand: "JsJd", board: [], moves: [["r5", "r15", "r35", "r70"]] })).moves[1]!.worth).toBeGreaterThan(20);
  }, 30_000);

  test("keeps to the chips and the rules, and to whose hands are whose", async () => {
    const boards = { flop: ["2c", "7d", "Jh"], river: ["2c", "7d", "Jh", "3s", "4h"] };
    for (const [pot, question] of [
      [140, { hand: "AsAd", board: boards.flop, moves: [["r5", "r15", "r35", "r70", "c"], []] }],
      [4, { hand: "Js8d", board: boards.flop, moves: [["c", "k"], []] }],
      [36, { hand: "JsJd", board: boards.flop, moves: [["r5", "c"], ["k", "b6", "r20"]] }],
      [57, { hand: "AsAd", board: [], moves: [["r5", "r15", "r42"]] }],
    ] as const) {
      const found = await ask({ ...start, ...question });
      expect(found.pot).toBeCloseTo(pot, 5);
      const state = played({ game: "holdem", isButton: true, cards: ["As", "Ad", "Ks", "Kd", ...boards.river], log: question.moves.flat() })!;
      const { call, raise } = legal(state)!;
      expect(found.moves.map((each) => each.move[0])).toEqual(expect.arrayContaining(call ? ["f", "c", "r"] : ["k", "b"]));
      for (const { move } of found.moves) {
        if (!/^[br]/.test(move)) continue;
        expect(Number(move.slice(1)), move).toBeGreaterThanOrEqual(raise!.min);
        expect(Number(move.slice(1)), move).toBeLessThanOrEqual(raise!.max);
      }
    }
    expect((await ask({ ...start, ante: 1, hand: "Js8d", board: [], moves: [["c"]] })).pot).toBeCloseTo(6, 5);
    // The big blind raised and bets. With the two players' hands mixed up, calling would be worth 9.
    const { moves } = await ask({ ...start, hand: "QsQd", board: ["Ah", "7d", "2c"], moves: [["r5", "r18", "c"], ["b12"]] });
    expect(moves[1]!.worth).toBeGreaterThan(20);
  }, 180_000);

  test("answers in the time a tutor's tool has", async () => {
    const before = performance.now();
    expect(await solve({ ...start, hand: "9s8s", board: [], moves: [["r5"]] }, 1600)).toMatchObject({ street: 0 });
    expect(await solve({ big: 2, stack: 90, pot: 20, ranges: RANGES, hand: "AsJd", board: ["Qs", "Jh", "2h", "8c", "4d"], moves: [[]] }, 1600)).toMatchObject({ street: 3 });
    // Through a flop it takes longer: nothing is said rather than something wrong.
    await solve({ ...start, hand: "9s8s", board: ["2c", "7d", "Jh", "3s"], moves: [["r5", "c"], ["k", "b6", "c"], ["k"]] }, 1000);
    expect(performance.now() - before).toBeLessThan(5000);
    expect(await solve({ ...start, hand: "9s8s", board: ["2c", "7d", "Jh"], moves: [["r5", "c"], ["k"]] }, 300)).toBeUndefined();
    // With no time at all it is stopped.
    expect(await solve({ ...start, hand: "AsAd", board: [], moves: [[]] }, 1)).toBeUndefined();
  });

  test("has nothing to say where there is no decision", async () => {
    for (const wrong of [
      { hand: "zz" }, { hand: "" }, { moves: [] }, { moves: [["f"]] }, { stack: 0 },
      { board: ["Qq"], moves: [["c", "k"], []] }, { hand: "AsAd", board: ["As", "2d", "3c"], moves: [["c", "k"], []] },
      { stack: 100, board: ["Qs", "2d", "3c"], moves: [["r100", "c"], []] },
      // A street that isn’t over, or is missing.
      { board: ["Qs", "2d", "3c"], moves: [["r4", "r6"], ["k"]] }, { board: ["Qs", "2d", "3c", "4c", "5c"], moves: [["r5", "c"], ["k", "k"]] },
    ]) expect(await solve({ ...start, hand: "KsKd", board: [], moves: [[]], ...wrong }, 1500), JSON.stringify(wrong)).toBeUndefined();
  }, 15_000);
});
