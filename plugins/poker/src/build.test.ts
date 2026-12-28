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

  const stud = (more: Partial<Draft>): Draft => ({ ...draft({ game: "stud", ante: 2, bringIn: 4, bets: [10, 20] }), blinds: undefined, ...more });
  const twentySeven = (more: Partial<Draft>): Draft => draft({ game: "27", blinds: [5, 10], ante: 0, ...more });

  test("Stud: the lowest upcard brings it in, and the cards showing decide who acts", () => {
    const hand = stud({ seats: seats(["A", 500, "AsAd7c"], ["B", 500, "KsKh3h"], ["C", 500, "QsQd9c"]) });
    // B's three brings it in; C acts first.
    expect(built(hand).next).toMatchObject({ does: "move", seat: 2, call: 4, pot: 10, raise: { min: 10, max: 10, isBet: false } });
    hand.log.push("c");
    expect(built(hand).next).toMatchObject({ does: "move", seat: 0, call: 4, pot: 14 });
    hand.log.push("c");
    // Everyone called the bring-in, so the bring-in player has no further action.
    expect(built(hand).next).toEqual({ does: "deal", street: "fourth", seats: [0, 1, 2] });
    hand.log.push("+5dKc9d");
    // C shows a pair of nines, which opens ahead of B's king high.
    expect(built(hand).next).toMatchObject({ does: "move", seat: 2, call: 0, pot: 18, raise: { min: 10, max: 10, isBet: true } });
    hand.log.push("r10", "c", "c");
    expect(built(hand).next).toEqual({ does: "deal", street: "fifth", seats: [0, 1, 2] });
  });

  test("Stud Hi/Lo: high and low share the pot, and the table can be read back", () => {
    const hand = stud({
      game: "stud8",
      seats: seats(["A", 500, "As2c3d"], ["B", 500, "KhKdKs"]),
      // A brings it in, B calls; B pairs on fourth and keeps betting; A makes a low.
      log: ["c", "+4sKc", "r10", "c", "+5hQh", "r20", "c", "+7cQs", "r20", "c", "+8d2s", "r20", "c"],
    });
    const { next, end, block, frames } = built(hand);
    expect(next).toEqual({ does: "done", result: expect.stringMatching(/^B wins 76 for the high hand with four of a kind\. A wins 76 for the low hand with .*5-4-3-2-A\.$/) });
    expect(end).toEqual({ A: 500, B: 500 });
    expect(block).toContain("game stud8");
    expect(block).toContain('street show "B:h76 A:l76"');
    expect(frames.at(-1)!.pot).toBe(0);
    // The same cards without a low: B takes the whole pot.
    expect(built({ ...hand, game: "stud" }).end).toEqual({ A: 424, B: 576 });
  });

  test("Stud: unknown later cards are asked for, and who acts first when an upcard is unknown", () => {
    const hand = stud({ seats: seats(["A", 500, "AsKd4c"], ["B", 500, "????9s"]) });
    expect(built(hand).next).toMatchObject({ does: "move", seat: 1, call: 4 });
    hand.log.push("c");
    expect(built(hand).next).toEqual({ does: "deal", street: "fourth", seats: [0, 1] });
    hand.log.push("+5d??");
    // B's unknown upcard could be the best showing hand, so the builder asks.
    expect(built(hand).next).toEqual({ does: "first", seats: [0, 1] });
    hand.log.push("~1", "k", "k");
    expect(built(hand).next).toEqual({ does: "deal", street: "fifth", seats: [0, 1] });
    hand.log.push("+6h7h");
    expect(built(hand).next).toEqual({ does: "first", seats: [0, 1] });
    hand.log.push("~1", "k", "k");
    expect(built(hand).next).toEqual({ does: "deal", street: "sixth", seats: [0, 1] });
    hand.log.push("+2c3d");
    expect(built(hand).next).toEqual({ does: "first", seats: [0, 1] });
    hand.log.push("~1", "k", "k");
    expect(built(hand).next).toEqual({ does: "deal", street: "seventh", seats: [0, 1] });
    hand.log.push("+8s??");
    expect(built(hand).next).toEqual({ does: "first", seats: [0, 1] });
    hand.log.push("~1", "k", "k");
    expect(built(hand).next).toEqual({ does: "show", seat: 1, missing: [0, 1, 3, 6] });
    const before = built(hand);
    expect(before.block).toContain("????9s");
    expect(before.block).not.toContain("AcAd");
    hand.seats[1]!.shown = "AcAd9sQd7h3d5c";
    const after = built(hand);
    expect(after.next).toEqual({ does: "done", result: expect.stringContaining("B wins 12") });
    expect(after.end).toEqual({ A: 494, B: 506 });
    expect(after.block).toContain('deal="B:AcAd9sQd7h3d5c"');
  });

  test("Stud: an unknown seventh card doesn't change who acts, and only the missing card is asked for", () => {
    const hand = stud({
      seats: seats(["A", 500, "AsKd4c"], ["B", 500, "QhJd9s"]),
      log: ["c", "+5d6h", "k", "k", "+7c2s", "k", "k", "+8d3h", "k", "k", "+Th??"],
    });
    expect(built(hand).next).toMatchObject({ does: "move", seat: 1 });
    hand.log.push("k", "k");
    expect(built(hand).next).toEqual({ does: "show", seat: 1, missing: [6] });
    hand.seats[1]!.shown = "QhJd9s6h2s3h4h";
    const { next, block } = built(hand);
    expect(next).toMatchObject({ does: "done" });
    expect(block).toContain('street show');
    expect(block).toContain('deal="B:QhJd9s6h2s3h4h"');
  });

  test("Stud: eight players play to the end, with the antes, a fold and hidden cards kept", () => {
    const hiddenCard = "2h";
    const cards = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit)).filter((card) => card !== hiddenCard);
    let at = 0;
    const take = () => cards[at++]!;
    const hands: string[][] = [];
    const players = Array.from({ length: 8 }, (_, i) => {
      const own = i === 6 ? ["??", take(), take()] : [take(), take(), take()];
      hands.push(own);
      return { name: `P${i + 1}`, stack: 500, cards: own.join("") };
    });
    const hand = stud({ seats: players });
    let street = 0;
    for (let i = 0; i < 80; i++) {
      const reply = built(hand);
      const { next } = reply;
      if (next.does === "done") {
        expect(reply.out).toBe(0);
        expect(reply.block).toContain("street show");
        expect(reply.block).toMatch(/^ante 2$/m);
        expect(reply.block).toMatch(/street third "P\d:a16 /);
        expect(reply.block).not.toContain(":a2 ");
        expect(reply.block).toMatch(/^seat P1 500 /m);
        expect(reply.frames[0]!.seats.map(({ stack }) => stack)).toEqual(Array(8).fill(500));
        expect(reply.block).toContain(hiddenCard);
        expect(Object.values(reply.end).reduce((all, chips) => all + chips, 0)).toBe(4000);
        return;
      }
      if (next.does === "show") {
        expect(next.seat).toBe(6);
        expect(reply.block).not.toContain(hiddenCard);
        hand.seats[6]!.shown = hands[6]!.map((card) => (card === "??" ? hiddenCard : card)).join("");
      } else if (next.does === "move") {
        // Four players fold on fourth street; the four left check to the end.
        if (street === 1 && next.seat >= 1 && next.seat <= 4) hand.log.push("f");
        else hand.log.push(next.call ? "c" : "k");
      } else if (next.does === "deal") {
        street++;
        const dealt = next.seats.map(() => take());
        next.seats.forEach((seat, j) => hands[seat]!.push(dealt[j]!));
        hand.log.push("+" + dealt.join(""));
      } else throw Error(`unexpected ${next.does}`);
    }
    throw Error("the hand did not finish");
  });

  test("Stud: five players betting every street fit as eight players began the hand", () => {
    const cards = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit));
    let at = 0;
    const take = () => cards[at++]!;
    const players = Array.from({ length: 8 }, (_, i) => ({ name: `P${i + 1}`, stack: 500, cards: [take(), take(), take()].join("") }));
    const hand = stud({ seats: players });
    let street = 0;
    const bet = new Set<number>();
    for (let i = 0; i < 80; i++) {
      const reply = built(hand);
      const { next } = reply;
      if (next.does === "done") {
        expect(reply.out).toBe(0);
        expect(reply.block).toMatch(/^ante 2$/m);
        expect(reply.block).toMatch(/street third "P\d:a16 /);
        expect(reply.block).toMatch(/^seat P1 500 /m);
        expect(reply.frames[0]!.seats.map(({ stack }) => stack)).toEqual(Array(8).fill(500));
        expect(reply.block).toContain("street show");
        expect(Object.values(reply.end).reduce((all, chips) => all + chips, 0)).toBe(4000);
        return;
      }
      if (next.does === "move") {
        if (street === 1 && next.seat >= 1 && next.seat <= 3) hand.log.push("f");
        else if (street >= 1 && next.raise && !bet.has(street)) {
          bet.add(street);
          hand.log.push(`r${next.raise.min}`);
        } else hand.log.push(next.call ? "c" : "k");
      } else if (next.does === "deal") {
        street++;
        hand.log.push("+" + next.seats.map(() => take()).join(""));
      } else throw Error(`unexpected ${next.does}`);
    }
    throw Error("the hand did not finish");
  });

  test("Stud: a long hand with a player all in for the ante still fits", () => {
    const deck = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit)).filter((card) => card !== "2c" && card !== "Ac");
    let at = 0;
    const take = () => deck[at++]!;
    const players = Array.from({ length: 8 }, (_, i) => ({
      name: `P${i + 1}`,
      stack: i === 7 ? 2 : 500,
      cards: i === 2 ? `${take()}${take()}2c` : i === 7 ? `${take()}${take()}Ac` : `${take()}${take()}${take()}`,
    }));
    const hand = stud({ seats: players });
    const folded = new Set<number>();
    for (let i = 0; i < 120; i++) {
      const reply = built(hand);
      const { next } = reply;
      if (next.does === "done") {
        expect(reply.out).toBe(5);
        expect(reply.block).toMatch(/^ante 2$/m);
        expect(reply.block).toMatch(/^seat P8 2 /m);
        expect(reply.block).toMatch(/street third "P\d+:a14 P8:a2 /);
        expect(reply.frames[0]!.seats.map(({ stack }) => stack)).toEqual([500, 500, 2]);
        expect(Object.values(reply.end).reduce((all, chips) => all + chips, 0)).toBe(1012);
        return;
      }
      if (next.does === "move") {
        const street = hand.log.filter((move) => move.startsWith("+")).length;
        if (street === 0 && folded.size < 5 && next.seat !== 1 && next.seat !== 2 && next.seat !== 7) {
          folded.add(next.seat);
          hand.log.push("f");
        } else if (street >= 1 && next.raise) hand.log.push(`r${next.raise.min}`);
        else hand.log.push(next.call ? "c" : "k");
      } else if (next.does === "deal") {
        hand.log.push("+" + next.seats.map(() => take()).join(""));
      } else throw Error(`unexpected ${next.does}`);
    }
    throw Error("the hand did not finish");
  });

  test("Stud: large stacks with a collapsed ante fit the table", () => {
    const cards = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit));
    let at = 0;
    const take = () => cards[at++]!;
    const players = Array.from({ length: 8 }, (_, i) => ({ name: `P${i + 1}`, stack: 100_000_000, cards: [take(), take(), take()].join("") }));
    const hand = stud({ seats: players, ante: 1_000_000 });
    let street = 0;
    const bet = new Set<number>();
    for (let i = 0; i < 80; i++) {
      const reply = built(hand);
      const { next } = reply;
      if (next.does === "done") {
        expect(reply.out).toBe(0);
        expect(reply.block).toMatch(/^ante 1000000$/m);
        expect(reply.block).toMatch(/^seat P1 100000000 /m);
        expect(reply.block).toMatch(/street third "P1:a8000000 /);
        expect(reply.frames[0]!.seats.map(({ stack }) => stack)).toEqual(Array(8).fill(100_000_000));
        expect(Object.values(reply.end).reduce((all, chips) => all + chips, 0)).toBe(800_000_000);
        return;
      }
      if (next.does === "move") {
        if (street === 1 && next.seat >= 1 && next.seat <= 3) hand.log.push("f");
        else if (street >= 1 && next.raise && !bet.has(street)) {
          bet.add(street);
          hand.log.push(`r${next.raise.min}`);
        } else hand.log.push(next.call ? "c" : "k");
      } else if (next.does === "deal") {
        street++;
        hand.log.push("+" + next.seats.map(() => take()).join(""));
      } else throw Error(`unexpected ${next.does}`);
    }
    throw Error("the hand did not finish");
  });

  test("2–7: eight players play to the end, leaving out check-only streets to fit", () => {
    const cards = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit));
    let at = 0;
    const take = () => cards[at++]!;
    const players = Array.from({ length: 8 }, (_, i) => ({ name: `P${i + 1}`, stack: 500, cards: Array.from({ length: 5 }, () => take()).join("") }));
    const hand = twentySeven({ seats: players });
    for (let i = 0; i < 80; i++) {
      const reply = built(hand);
      const { next } = reply;
      if (next.does === "done") {
        expect(reply.out).toBe(0);
        expect(reply.block).toContain("street show");
        expect(reply.block).toMatch(/street draw1 deal=/);
        expect(Object.values(reply.end).reduce((all, chips) => all + chips, 0)).toBe(4000);
        return;
      }
      if (next.does === "move") hand.log.push(next.call ? "c" : "k");
      else if (next.does === "draw") hand.log.push("d");
      else throw Error(`unexpected ${next.does}`);
    }
    throw Error("the hand did not finish");
  });

  test("2–7: draws go round from the left of the button, replacements make the hand", () => {
    const hand = twentySeven({ seats: seats(["A", 500, "2c3d4h5s9c"], ["B", 500, "2h3c4d6s8c"]) });
    expect(built(hand).next).toMatchObject({ does: "move", seat: 0, call: 5, pot: 15, raise: { min: 20, max: 20, isBet: false } });
    hand.log.push("c");
    expect(built(hand).next).toMatchObject({ does: "move", seat: 1, call: 0, pot: 20 });
    hand.log.push("k");
    expect(built(hand).next).toEqual({ does: "draw", seat: 1, street: "draw1", cards: ["2h", "3c", "4d", "6s", "8c"] });
    hand.log.push("d");
    expect(built(hand).next).toEqual({ does: "draw", seat: 0, street: "draw1", cards: ["2c", "3d", "4h", "5s", "9c"] });
    hand.log.push("d5:7c");
    expect(built(hand).next).toMatchObject({ does: "move", seat: 1, call: 0, pot: 20, raise: { min: 10, max: 10, isBet: true } });
    expect(built(hand).block).toContain('street draw1');
    expect(built(hand).block).toContain('deal="A:5:7c B:0"');
    hand.log.push("k", "k", "d", "d", "k", "k", "d", "d", "k", "k");
    const { next, end, block } = built(hand);
    expect(next).toEqual({ does: "done", result: "A wins 20 with 7-5-4-3-2." });
    expect(end).toEqual({ A: 510, B: 490 });
    expect(block).toContain('street draw3');
    expect(block).toContain('deal="A:0 B:0"');
  });

  test("2–7: three players draw in order, and a full draw with unknown cards is asked for", () => {
    const three = twentySeven({ seats: seats(["A", 500, "2c3d4h5s9c"], ["B", 500, "2h3c4d6s8c"], ["C", 500, "2s3h4s6c8d"]) });
    for (const move of ["c", "c", "k"]) three.log.push(move);
    expect(built(three).next).toMatchObject({ does: "draw", seat: 1, street: "draw1" });
    three.log.push("d", "d", "d");
    expect(built(three).next).toMatchObject({ does: "move", seat: 1, call: 0 });

    const hand = twentySeven({ seats: seats(["A", 500, "2c3d4h5s??"], ["B", 500]), log: ["c", "k", "d", "d"] });
    // Both check every street and stand pat, until the unknown cards are asked for.
    for (let i = 0; i < 40; i++) {
      const { next } = built(hand);
      if (next.does === "move") hand.log.push(next.call ? "c" : "k");
      else if (next.does === "draw") hand.log.push("d");
      else break;
    }
    expect(built(hand).next).toEqual({ does: "show", seat: 0, missing: [4] });
    hand.seats[0]!.shown = "2c3d4h5s7c";
    expect(built(hand).next).toEqual({ does: "show", seat: 1, missing: [0, 1, 2, 3, 4] });
    hand.seats[1]!.shown = "2h3c4d6s8c";
    const { next, end, block } = built(hand);
    expect(next).toEqual({ does: "done", result: "A wins 20 with 7-5-4-3-2." });
    expect(end).toEqual({ A: 510, B: 490 });
    expect(block).toContain('deal="A:2c3d4h5s7c B:2h3c4d6s8c"');
  });

  test("2–7: a side pot goes to the best of those in it", () => {
    const hand = twentySeven({
      seats: seats(["A", 100, "2c3d4h6s8c"], ["B", 100, "2h3c4d6h9c"], ["C", 15, "2s3h4s5h7c"]),
      log: ["r20", "c", "c", "d", "d", "d", "k", "k", "d", "d", "d", "k", "k", "d", "d", "d", "k", "k"],
    });
    const { next, end } = built(hand);
    expect(next).toEqual({ does: "done", result: "C wins 45 with 7-5-4-3-2. A wins 10 with 8-6-4-3-2." });
    expect(end).toEqual({ A: 90, B: 80, C: 45 });
  });

  test("Stud and 2–7: what the rules don't allow isn't taken, and wrong setups are refused", () => {
    const studHand = stud({ seats: seats(["A", 500, "AsKd4c"], ["B", 500, "????9s"]), log: ["c", "+5d??", "k"] });
    const kept = built(studHand);
    // The unknown upcard needs who acts first before any move.
    expect(kept.draft!.log).toEqual(["c", "+5d??"]);
    expect(kept.next).toEqual({ does: "first", seats: [0, 1] });
    // A duplicate card or the wrong number of cards ends the deal there.
    expect(built({ ...studHand, log: ["c", "+5d5d"] }).draft!.log).toEqual(["c"]);
    expect(built({ ...studHand, log: ["c", "+5d"] }).draft!.log).toEqual(["c"]);

    const draw = twentySeven({ seats: seats(["A", 500, "2c3d4h5s7c"], ["B", 500, "2h3c4d6s8c"]), log: ["c", "k", "d", "d5:2c"] });
    expect(built(draw).draft!.log).toEqual(["c", "k", "d"]);
    expect(built(draw).next).toMatchObject({ does: "draw", seat: 0 });
    for (const bad of ["d11:3h", "d6:3h", "d5:3h3h", "d4:3d"]) {
      expect(built({ ...draw, log: ["c", "k", "d", bad] }).draft!.log).toEqual(["c", "k", "d"]);
    }
  });

  test("says what is wrong with a Stud or 2–7 setup", () => {
    const okSeats = seats(["A", 500, "AsAd4c"], ["B", 500, "KsKh3h"]);
    for (const [hand, error] of [
      [stud({ seats: seats(["A", 500], ["B", 500, "KsKh3h"]) }), "3 cards"],
      [stud({ seats: seats(["A", 500, "AsAd??"], ["B", 500, "KsKh3h"]) }), "third one face up"],
      [stud({ seats: okSeats, bringIn: 0 }), "bring-in"],
      [stud({ seats: okSeats, bringIn: 20 }), "bring-in"],
      [stud({ seats: okSeats, bets: [20, 10] }), "bets"],
      [stud({ seats: seats(...Array.from({ length: 9 }, (_, i): [string, number, string] => [`P${i}`, 500, "AsKd4c"])) }), "two to 8"],
      [twentySeven({ seats: seats(...Array.from({ length: 9 }, (_, i): [string, number] => [`P${i}`, 500])) }), "two to 8"],
      [twentySeven({ blinds: [20, 10] }), "blinds"],
      [draft({ seats: seats(["A", 100, "As"], ["B", 100]) }), "needs 2 cards"],
    ] as [Partial<Draft>, string][]) expect(build(hand)).toMatchObject({ error: expect.stringContaining(error) });
  });

  test("is asked for by the frame", () => {
    expect(answer({ method: "ask", kind: "table", data: { action: "build", hand: draft({}) } } as never)).toMatchObject({ next: { does: "move", seat: 0 } });
  });

  test("reads chips as they are said on TV", () => {
    expect(["40000", "40,000", "40k", "1.25m", ".5M", "x", ""].map(chipsIn)).toEqual([40_000, 40_000, 40_000, 1_250_000, 500_000, NaN, NaN]);
    expect([0, 1, 2, 3, 4, 5].map((seat) => placeOf(seat, 6))).toEqual(["Button", "Small blind", "Big blind", "Under the gun", "Under the gun +1", "Cutoff"]);
  });
});
