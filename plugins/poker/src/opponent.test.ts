import { expect, test } from "vitest";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck, holdemBoard, rank } from "./equity.ts";
import { DEPTHS, TIMES } from "./games.ts";
import heads from "./heads.json" with { type: "json" };
import { decide, values } from "./opponent.ts";
import { spotAt } from "./spot.ts";
import { readTable } from "./table.ts";
import { practice } from "./practice.ts";
import { handOf, played, type Deal } from "./rules.ts";

const deal = (log: string[], cards = "7c 2d Ah Ad Ac 3s 4h Jd As"): Deal => ({
  game: "holdem",
  cards: cards.split(" "),
  log,
  isButton: true,
});
function view(d: Deal) {
  const state = played(d)!;
  const seat = state.toAct!;
  return { seat, hand: handOf(d, state, seat), state, thrown: [] };
}

test("the real practice path re-raises with aces using the heads-up tree", async () => {
  const game = { deal: deal([]), game: "holdem", session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] };
  const reply = (await practice({ action: "r5", state: game }))!;
  expect(reply.game.deal.log[0]).toBe("r5");
  expect(["r20", "r35"]).toContain(reply.game.deal.log[1]);
  expect(reply.words).not.toContain("Ah Ad");
  expect(reply.block).not.toContain("AhAd");
  expect((await practice({ action: "resume", state: reply.game }))?.block).toEqual(reply.block);
});

test("a lesson without posted blinds opens with a bet instead of a raise", () => {
  const table = readTable('kind: poker.table\nseat A 200\nseat B 200 AsKd\nstreet pre "A:b5 B:c"');
  if (table.drill) throw Error();
  const { start, isButton } = spotAt(table.hand, 1)!;
  const d = { ...deal([], "As Kd Ah Ac 7d 3s 4h Jd 5s"), start, isButton };
  const move = decide(view(d), () => 0.98);
  expect(move).toBe("b1");
  expect(played({ ...d, log: [move] })).toBeDefined();
});

test("the short-stack chart can call a shove with a small pair", () => {
  const d = { ...deal(["r40"], "7c 2d 3h 3d Ac 3s 4h Jd As"), stakes: { depth: 0.2, times: 1 } };
  expect(decide(view(d), () => 0.5)).toBe("c");
});

test("each depth has a usable distribution for all 169 classes at every decision", () => {
  expect(new Set(heads.hands).size).toBe(169);
  for (const table of Object.values(heads.tables)) {
    for (const node of Object.values(table) as { moves: string[]; rows: number[][] }[]) {
      expect(node.rows).toHaveLength(169);
      expect(
        node.rows.every(
          (row) =>
            row.length === node.moves.length &&
            row.every((v) => v >= 0 && v <= 1000) &&
            Math.abs(row.reduce((a, b) => a + b) - 1000) <= 2,
        ),
      ).toBe(true);
    }
  }
});

test("preflop branches, jam responses and nonstandard sizes remain legal at every stake", () => {
  for (const depth of DEPTHS)
    for (const times of TIMES) {
      for (const log of [[], ["c"], ["r" + 5 * times], ["r" + 7 * times], ["r" + 200 * times * depth]]) {
        const d = { ...deal(log), stakes: { depth, times } };
        for (const roll of [0, 0.5, 0.99999]) {
          const move = decide(view(d), () => roll);
          expect(played({ ...d, log: [...log, move] }), move).toBeDefined();
        }
      }
    }
});

test("unseen hole cards and runouts cannot change a decision or its estimated values", () => {
  for (const log of [["r5"], ["r5", "c"], ["r5", "c", "k", "k"]]) {
    const a = view(deal(log));
    const b = view(deal(log, "Ks Qs Ah Ad Ac 3s 4h Jd 9d"));
    expect(a.seat).toBe(1);
    expect(decide(a, () => 0.33)).toEqual(decide(b, () => 0.33));
    if (a.state.street) expect(values(a)).toEqual(values(b));
  }
});

test("river values use the cost of a call, ties, and effective stacks", () => {
  const log = ["c", "k", "k", "k", "k", "k", "k", "b4"];
  const nuts = view(deal(log));
  const tie = view(deal(log, "7c 2d Ah Ad Tc Jc Qc Kc Ac"));
  expect(values(nuts).find((m) => m.move === "c")!.ev).toBeCloseTo(8);
  expect(values(tie).find((m) => m.move === "c")!.ev).toBeCloseTo(2);
  expect(decide(nuts, () => 0.5)).toMatch(/^r/);
  expect(decide(nuts, () => 0.5, true)).toBe("c");
  const all = view(deal([...log.slice(0, -1), "b198"]));
  expect(values(all).map((m) => m.move)).toEqual(["f", "c"]);
  expect(decide(all, () => 0.5)).toBe("c");
});

test("cached board scores match full Hold’em evaluation across all streets and flushes", () => {
  const { next } = randomStream(8329);
  for (let i = 0; i < 500; i++) {
    const cards = sample(
      next,
      deck.map((_, i) => i),
      7,
    );
    for (const n of [3, 4, 5]) {
      const board = cards.slice(2, 2 + n);
      const score = holdemBoard(board);
      expect(score(cards[0]!, cards[1]!)).toBe(rank(cards.slice(0, n + 2), "holdem").best);
    }
  }
  for (const text of ["As Ks Qh Jh Td", "As Ks Qs Js Ts", "As Ks Qs Js 2s"]) {
    const cards = text.split(" ").map((c) => deck.indexOf(c));
    expect(holdemBoard(cards.slice(2))(cards[0]!, cards[1]!)).toBe(rank(cards, "holdem").best);
  }
});
