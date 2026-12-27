import { expect, test } from "vitest";
import { prepared } from "./prepared.ts";
import { solve } from "./solver.ts";
import { advice } from "./tutor.ts";

const spot = { small: 1, big: 2, stack: 100, hand: "AsKd", board: ["2c", "7d", "Jh"], moves: [["c", "k"], ["b4"]] };

test("river betting is included in the writing guide example even without time for a live solve", async () => {
  const base = await solve(spot, 1);
  expect(base).toMatchObject({ street: 1, betsTo: 3, pot: 8 });
  const block =
    'kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop B:b4 cards=2c7dJh';
  expect(await advice(block, -1, 1)).toContain("river betting");
  expect(prepared({ ...spot, hand: "KcAs", board: ["7c", "Jh", "2d"] })).toEqual(base);
  const larger = prepared({ ...spot, small: 2, big: 4, stack: 200, moves: [["c", "k"], ["b8"]] });
  const ten = prepared({ ...spot, small: 10, big: 20, stack: 1000, moves: [["c", "k"], ["b40"]] });
  expect(ten?.moves.map((m) => m.move)).toContain("r124");
  expect(larger?.pot).toBe(16);
  expect(larger?.moves.map((m) => m.worth)).toEqual(base!.moves.map((m) => m.worth! * 2));
});

test("different texture, betting, depth and starting assumptions bypass prepared results", () => {
  expect(prepared({ ...spot, board: ["2d", "7d", "Jh"] })).toBeUndefined();
  expect(prepared({ ...spot, hand: "2cKd" })).toBeUndefined();
  expect(prepared({ ...spot, stack: 99 })).toBeUndefined();
  expect(prepared({ ...spot, moves: [["c", "k"], ["b2"]] })).toBeUndefined();
  expect(prepared({ ...spot, ante: 1 })).toBeUndefined();
});

test("the dry and two-tone tables are available only for their own betting line", async () => {
  for (const board of [
    ["As", "7d", "2c"],
    ["Qs", "Jh", "2h"],
  ]) {
    const q = { ...spot, hand: "KsKd", board, stack: 200, moves: [["r5", "c"], ["k"]] };
    expect(await solve(q, 1)).toMatchObject({ betsTo: 3, pot: 10 });
    expect(prepared({ ...q, moves: [["r6", "c"], ["k"]] })).toBeUndefined();
  }
});

test("all stored holdings have complete action probabilities and bounded regret", async () => {
  const { default: tables } = await import("./flops.json", { with: { type: "json" } });
  for (const { spot, hands } of tables) {
    for (const hand of Object.keys(hands)) {
      const result = prepared({ ...spot, hand });
      if (!result || !result.moves.every(m => Number.isFinite(m.worth) && m.often >= 0 && m.often <= 1))
        throw Error("Invalid prepared holding " + hand);
      const played = result.moves.reduce((sum, m) => sum + m.often * m.worth!, 0);
      const best = Math.max(...result.moves.map(m => m.worth!));
      if (best - played >= 0.05 * result.pot) throw Error("Unreliable prepared mix " + hand);
    }
  }
});
