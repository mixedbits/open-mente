import { describe, expect, test } from "vitest";
import { answer } from "./answer.ts";
import { chipsIn, placeOf } from "./build-table.ts";
import { build, type Draft } from "./build.ts";
import { readTable } from "./table.ts";

const draft = (more: Partial<Draft>): Draft => ({ title: "", game: "holdem", seats: [{ name: "A", stack: 100 }, { name: "B", stack: 100 }], blinds: [1, 2], ante: 0, log: [], ...more });
function built(hand: Draft) {
  const reply = build(hand);
  if (!("draft" in reply)) throw Error(reply.error);
  const table = readTable(reply.block!);
  if (table.drill) throw Error("no hand");
  return { ...reply, frames: table.hand.frames, end: Object.fromEntries(table.hand.frames.at(-1)!.seats.map(({ id, stack }) => [id, stack])) };
}
const seats = (...list: [name: string, stack: number, cards?: string][]) => list.map(([name, stack, cards]) => ({ name, stack, ...(cards ? { cards } : {}) }));

describe("a hand the learner builds", () => {
  test("the last hand of 1988, move by move", () => {
    const hand = draft({ seats: seats(["Chan", 1_375_000, "Jc9c"], ["Seidel", 295_000, "Qc7h"]), blinds: [10_000, 20_000] });
    const steps: [string, object][] = [
      ["c", { does: "move", seat: 0, call: 10_000 }],
      ["k", { does: "move", seat: 1, call: 0 }],
      ["=QsTh8d", { does: "board", street: "flop", count: 3 }],
      ["k", { does: "move", seat: 1 }],
      ["r40000", { does: "move", seat: 0, raise: { min: 20_000, isBet: true } }],
      ["r90000", { does: "move", seat: 1, call: 40_000, raise: { min: 80_000, max: 275_000 } }],
      ["c", { does: "move", seat: 0, call: 50_000 }],
      ["=2s", { does: "board", street: "turn", count: 1 }],
      ["k", { does: "move", seat: 1 }],
      ["k", { does: "move", seat: 0 }],
      ["=6d", { does: "board", street: "river" }],
      ["r185000", { does: "move", seat: 1, pot: 220_000, raise: { max: 185_000, all: 185_000 } }],
      ["c", { does: "move", seat: 0, call: 185_000 }],
    ];
    for (const [move, next] of steps) {
      expect(built(hand).next).toMatchObject(next);
      hand.log.push(move);
    }
    const { next, end } = built(hand);
    expect(next).toEqual({ does: "done", result: "Chan wins 590,000 with a straight." });
    expect(end).toEqual({ Chan: 1_670_000, Seidel: 0 });
  });

  test("three players, antes, and what nobody could call goes back", () => {
    const { next, end, frames } = built(draft({
      seats: seats(["Dwan", 553_500, "7h6h"], ["Ivey", 1_125_600, "Ac2d"], ["Antonius", 2_000_000]),
      blinds: [1000, 2000],
      ante: 500,
      log: ["r7000", "r23000", "f", "c", "=Jc3d5c", "r35000", "c", "=4h", "r90000", "r232600", "r1067100", "c", "=Jh"],
    }));
    expect(next).toEqual({ does: "done", result: "Dwan wins 1,109,500 with a straight." });
    expect(end).toEqual({ Dwan: 1_109_500, Ivey: 572_100, Antonius: 1_997_500 });
    expect(frames.some(({ action }) => action === "Ivey · Takes back 572100")).toBe(true);
  });

  test("a side pot goes to the best of those in it", () => {
    const { end, next } = built(draft({ seats: seats(["A", 50, "AsAd"], ["B", 200, "KsKd"], ["C", 300, "QsQd"]), log: ["r50", "r200", "c", "=2c7h9d", "=3c", "=4h"] }));
    expect(end).toEqual({ A: 150, B: 300, C: 100 });
    expect(next).toMatchObject({ result: expect.stringMatching(/^A wins 150 with .*B wins 300 with /) });
  });

  test("high and low share a pot", () => {
    const { end } = built(draft({ game: "omaha8", seats: seats(["A", 100, "As2sQdJd"], ["B", 100, "KsKdTc9c"]), blinds: [5, 10], log: ["r20", "c", "=Kc3h4d", "k", "k", "=8h", "k", "k", "=Jh", "k", "k"] }));
    expect(end).toEqual({ A: 100, B: 100 });
  });

  test("cards nobody saw: asked for at the end, thrown away, or the winner told", () => {
    const hand = draft({ log: ["c", "k", "=2c7dJh", "k", "k", "=3s", "k", "k", "=9c", "k", "k"] });
    expect(built(hand).next).toEqual({ does: "show", seat: 0 });
    hand.seats[0]!.shown = "JsTs";
    expect(built(hand).next).toEqual({ does: "show", seat: 1 });
    hand.seats[1]!.shown = "-";
    const { block, end } = built(hand);
    expect(end).toEqual({ A: 102, B: 98 });
    // They are seen at the end only.
    expect(block).toMatch(/seat A 100\n[\s\S]*deal="A:JsTs"$/);
    hand.seats[0]!.shown = "-";
    expect(built(hand).next).toEqual({ does: "winner", seats: [0, 1], chips: 4 });
    expect(built({ ...hand, won: [1] }).end).toEqual({ A: 98, B: 102 });
  });

  test("a move that can't be made isn't, nor what came after it", () => {
    const { draft: kept, next } = built(draft({ log: ["r6", "r7", "c"] }));
    expect(kept!.log).toEqual(["r6"]);
    expect(next).toMatchObject({ does: "move", seat: 1, raise: { min: 10 } });
    // Changed stacks: the hand goes as far as it still can.
    expect(built(draft({ seats: seats(["A", 5], ["B", 100]), log: ["r50", "c"] })).draft!.log).toEqual([]);
    expect(built(draft({ log: ["c", "k", "=2c7d7d"] })).draft!.log).toEqual(["c", "k"]);
  });

  test("the pot limits a raise in Omaha, and Hi/Lo has fixed bets", () => {
    expect(built(draft({ game: "omaha" })).next).toMatchObject({ raise: { min: 4, max: 6 } });
    expect(built(draft({ game: "omaha8", blinds: [5, 10] })).next).toMatchObject({ raise: { min: 20, max: 20 } });
  });

  test("the big blind's ante, and nine players of whom those who folded at once are left out", () => {
    const nine = Array.from({ length: 9 }, (_, i): [string, number] => [`P${i}`, 1000]);
    const hand = draft({ seats: seats(...nine), blinds: [10, 20], ante: 20, isBigAnte: true, log: ["f", "f", "f", "f", "f", "r60", "f", "f", "f"] });
    const { end, out, next } = built(hand);
    expect(out).toBe(5);
    expect(next).toMatchObject({ does: "done", result: "P8 wins 70." });
    expect(end).toEqual({ P0: 1000, P1: 990, P2: 960, P8: 1050 });
  });

  test("nine players from the first card on", () => {
    const nine = draft({ seats: seats(...Array.from({ length: 9 }, (_, i): [string, number] => [`P${i}`, 1000])), blinds: [10, 20], ante: 5 });
    expect(built(nine)).toMatchObject({ out: 1, next: { does: "move", seat: 3 } });
    expect(built({ ...nine, log: ["r60", "c", "f"] })).toMatchObject({ out: 1, next: { seat: 6 } });
  });

  test("all in for the ante, or for less than it", () => {
    const checked = ["c", "k", "=2c7d9h", "k", "k", "=3c", "k", "k", "=Jh", "k", "k"];
    // B and C put in the blinds and play on; A can win the antes only.
    expect(built(draft({ seats: seats(["A", 5, "AsAd"], ["B", 100, "KsKd"], ["C", 100, "QsQd"]), ante: 5, log: checked })).end).toEqual({ A: 15, B: 97, C: 93 });
    expect(built(draft({ seats: seats(["A", 5, "AsAd"], ["B", 100, "KsKd"], ["C", 100, "QsQd"]), ante: 10, log: checked })).end).toEqual({ A: 15, B: 102, C: 88 });
  });

  test("nobody is asked where there is nothing to decide", () => {
    const { next } = built(draft({ seats: seats(["A", 3], ["B", 5], ["C", 1000]), blinds: [5, 10], log: ["c"] }));
    expect(next).toMatchObject({ does: "board" });
  });

  test("an all-in for less than a raise doesn't let those who acted raise again", () => {
    const hand = draft({ seats: seats(["A", 1000], ["B", 1000], ["C", 152]), log: ["c", "c", "k", "=2c7d9h", "r100", "r150", "c"] });
    const { next } = built(hand);
    expect(next).toMatchObject({ does: "move", seat: 1, call: 50 });
    expect(next).not.toHaveProperty("raise");
    // Someone who hadn't acted may.
    expect(built({ ...hand, log: hand.log.slice(0, -1) }).next).toMatchObject({ seat: 0, raise: { min: 250 } });
  });

  test("a short big blind is called at the whole blind", () => {
    const hand = draft({ seats: seats(["A", 1000, "4c5d"], ["B", 1000, "KsKd"], ["C", 5, "AsAd"]), blinds: [10, 20] });
    expect(built(hand).next).toMatchObject({ seat: 0, call: 20, raise: { min: 40 } });
    expect(built({ ...hand, log: ["c", "c", "=2h7d9h", "k", "k", "=3c", "k", "k", "=Jh", "k", "k"] }).end).toEqual({ A: 980, B: 1010, C: 15 });
  });

  test("a fixed-limit street has five bets", () => {
    const hand = draft({ game: "omaha8", seats: seats(["A", 1000], ["B", 1000]), blinds: [5, 10], log: ["r20", "r30", "r40"] });
    expect(built(hand).next).toMatchObject({ raise: { min: 50, max: 50 } });
    expect(built({ ...hand, log: [...hand.log, "r50"] }).next).not.toHaveProperty("raise");
  });

  test("a winner is told for each pot", () => {
    const hand = draft({ seats: seats(["A", 10], ["B", 50], ["C", 50]).map((seat) => ({ ...seat, shown: "-" })), log: ["r10", "r50", "c", "=2c7d9h", "=3c", "=Jh"] });
    expect(built(hand).next).toEqual({ does: "winner", seats: [0, 1, 2], chips: 30 });
    expect(built({ ...hand, won: [0] }).next).toEqual({ does: "winner", seats: [1, 2], chips: 80 });
    expect(built({ ...hand, won: [0, 1] }).end).toEqual({ A: 30, B: 80, C: 0 });
  });

  test("a long hand still fits, or says that it doesn't", () => {
    const wars = draft({ seats: seats(["A", 1e6], ["B", 1e6]), log: ["c", "k", ..."2c7dJh 3s 9c".split(" ").flatMap((cards) => [`=${cards}`, "k", ...Array.from({ length: 12 }, (_, i) => `r${4 ** 1 * (i + 1) * 10}`), "c"])] });
    expect(build(wars)).toMatchObject({ error: expect.stringContaining("too long") });
  });

  test("says what is wrong with the players", () => {
    for (const [more, error] of [
      [{ seats: seats(["A", 100, "AsAs"], ["B", 100]) }, "As is there twice."],
      [{ seats: seats(["A", 100, "As"], ["B", 100]) }, "A needs 2 cards"],
      [{ seats: seats(["A", 100], ["a", 100]) }, "Two players are called a."],
      [{ seats: seats(["Moneymaker", 100], ["B", 100]) }, "Player 1 needs a name"],
      [{ seats: seats(["A", NaN], ["B", 100]) }, "A needs a stack"],
      [{ blinds: [3, 2] }, "The blinds"],
      [{ ante: -1 }, "The ante"],
      [{ seats: seats(["A", 100]) }, "two to 9"],
    ] as [Partial<Draft>, string][]) expect(build(draft(more))).toMatchObject({ error: expect.stringContaining(error) });
    for (const junk of [null, 3, {}, { game: "stud" }, { ...draft({}), log: [7] }]) expect(build(junk)).toMatchObject({ error: expect.any(String) });
  });

  test("is asked for by the frame", () => {
    expect(answer({ method: "ask", kind: "table", data: { action: "build", hand: draft({}) } } as never)).toMatchObject({ next: { does: "move", seat: 0 } });
  });

  test("reads chips as they are said on TV", () => {
    expect(["40000", "40,000", "40k", "1.25m", ".5M", "x", ""].map(chipsIn)).toEqual([40_000, 40_000, 40_000, 1_250_000, 500_000, NaN, NaN]);
    expect([0, 1, 2, 3, 4, 5].map((seat) => placeOf(seat, 6))).toEqual(["Button", "Small blind", "Big blind", "Under the gun", "Under the gun +1", "Cutoff"]);
  });
});
