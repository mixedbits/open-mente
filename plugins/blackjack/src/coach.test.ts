import { expect, test } from "vitest";
import { cardsFor, dealerBusts, facts, judge, learn, nextSpot, NOTHING, reason, say, SPOTS, spotOf, told } from "./coach.ts";
import { actions, type Frame } from "./rules.ts";

const at = (cards: string, up: string): Frame => ({ dealer: [up + "h"], hands: [{ cards: cards.split(" ").map((r, i) => r + "cdsh"[i % 4]), bet: 10, done: false, surrendered: false }], action: "" });

test("a move is judged with the reason and what it gives away", () => {
  const right = judge(at("T 6", "T"), "hit");
  expect(right).toMatchObject({ isRight: true, cost: 0, spot: "hard 16 v T" });
  const wrong = judge(at("T 6", "6"), "hit");
  expect(wrong).toMatchObject({ isRight: false, best: "stand", spot: "hard 16 v 6" });
  expect(say(wrong, 10)).toMatch(/^Basic strategy: stand\. The dealer goes over 42% of the time from a 6, and a card takes you over 62%\. .* Hitting costs about \d\.\d chips on average\.$/);
  // Where the sums put another move ahead, the strategy's is still the right one, and the other isn't said to cost anything.
  const sixes = "That is the strategy's rule here. By this table's own sums hitting comes to a little more: 0.04 of a bet on average.";
  expect(say(judge(at("6 6", "7"), "split"), 10)).toBe("Right. " + sixes);
  expect(judge(at("6 6", "7"), "hit")).toMatchObject({ isRight: false, cost: 0 });
  expect(say(judge(at("6 6", "7"), "hit"), 10)).toBe("Basic strategy: split. " + sixes);
  expect(say(judge(at("T 6", "T"), "surrender"), 10)).toMatch(/^Basic strategy: hit\. .* surrendering comes to a little more: 0\.04 of a bet on average\.$/);
  expect(reason(at("A 4", "4"))).toContain("doubling comes to a little more: less than 0.01 of a bet");
});
test("surrender is open and is never what the strategy says, at any level", () => {
  for (const spot of SPOTS) {
    const { player, dealer } = cardsFor(spot, () => 0)!;
    const frame = at(player.join(" "), dealer);
    expect(actions(frame)).toContain("surrender");
    for (const level of [undefined, "simple", "count"] as const) for (const running of [-60, 0, 60]) expect(judge(frame, "surrender", { level, running, decks: 6 }).isRight, spot).toBe(false);
  }
});
test("the dealer goes over as often as the published figures say, once there is no blackjack", () => {
  for (const [up, part] of [["2", 0.354], ["6", 0.42], ["T", 0.23], ["A", 0.167]] as const) expect(dealerBusts(up + "h")).toBeCloseTo(part, 2);
});
test("every kind of hand has a reason for its move, and cards that make it", () => {
  for (const spot of SPOTS) {
    const { player, dealer } = cardsFor(spot, Math.random)!;
    const frame = at(player.join(" "), dealer);
    expect(spotOf(frame)).toBe(spot);
    expect(reason(frame)).toMatch(/^[A-Z1].{15,170}\.$/);
    expect(reason(frame)).not.toMatch(/NaN|undefined|a 8|an 9/);
    for (const action of actions(frame)) expect(judge(frame, action).cost).toBeGreaterThanOrEqual(0);
  }
  for (const spot of ["hard 21 v 5", "hard 4 v 5", "soft 13+ v 5", "soft 21 v 5", "8,9 v 5", "hard 12", ""]) expect(cardsFor(spot, () => 0)).toBeUndefined();
});
test("what is missed is owed twice, and dealt before anything new", () => {
  const miss = judge(at("A 7", "9"), "stand");
  let record = learn(NOTHING, miss, false);
  expect(record).toEqual({ right: 0, decided: 1, owed: { "soft 18 v 9": 2 } });
  expect(nextSpot(record, () => 0)).toBe("soft 18 v 9");
  expect(told(record)).toBe(" Alone they made 0 of 1 decisions right, and still miss soft 18 v 9.");
  const right = judge(at("A 7", "9"), "hit");
  expect(learn(record, right, true)).toEqual(record);
  record = learn(learn(record, right, false), right, false);
  expect(record).toEqual({ right: 2, decided: 3, owed: {} });
});
test("the tutor is told what it needs in few words", () => {
  const known = facts(at("T 6", "T"));
  expect(known).toMatchObject({ dealer: "Th", hands: ["Tc 6d = 16"], basicStrategy: "hit", worth: { surrender: -0.5, hit: -0.54 } });
  expect(JSON.stringify(known).length).toBeLessThan(420);
});
test("a hand that was drawn to, or came from a split, is owed as what it was", () => {
  const drawn = judge(at("T 2 4", "T"), "stand");
  expect(drawn).toMatchObject({ best: "hit", spot: "hard 16+ v T" });
  const { owed } = learn(NOTHING, drawn, false);
  expect(Object.keys(owed)).toEqual(["hard 16+ v T"]);
  expect(told({ right: 0, decided: 1, owed })).toContain("hard 16 drawn to v T");
  for (const spot of ["hard 16+ v T", "soft 18+ v 6", "soft 14+ v 6", "hard 20 v 6", "hard 9+ v 3"]) for (let n = 0; n < 1; n += 0.1) {
    const { player, dealer } = cardsFor(spot, () => n)!;
    expect(spotOf(at(player.join(" "), dealer))).toBe(spot);
  }
  const split: Frame = { dealer: ["Th"], hands: [{ cards: ["8c", "8d"], bet: 10, done: false, surrendered: false }, { cards: ["8s", "3d"], bet: 10, done: false, surrendered: false }], action: "" };
  expect(learn(NOTHING, judge(split, "stand"), false).owed).toEqual({ "hard 16 v T": 2 });
});
