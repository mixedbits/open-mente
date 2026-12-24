import { test, expect } from "vitest";
import { facts, strategy, count } from "./strategy.ts";
import { table, draw } from "./table.ts";
import { answer } from "./answer.ts";
const block = (player: string, dealer: string, moves = "") =>
  "kind: blackjack.table\nplayer: " + player + "\ndealer: " + dealer + (moves ? "\nmoves: " + moves : "");
test.each([
  ["AsAd", "6h", "split"],
  ["9s9h", "7h", "stand"],
  ["8s8d", "6h", "split"],
  ["5s6d", "6h", "double"],
  ["Ks6d", "Th", "surrender"],
  ["Ks6d", "7h", "hit"],
  ["As7d", "6h", "double"],
  ["As7d", "9h", "hit"],
  ["As7d", "7h", "stand"],
])("basic strategy %s against %s", (p, d, action) => {
  const frame = table(block(p, d)).frames[0]!;
  expect(strategy(frame)).toEqual([action]);
});
test("split hand count includes each exposed card exactly once", () => {
  const t = table(block("8c8s", "6h", "p3c2c dTs s / 9s 7d"));
  expect(t.frames.map(count)).toEqual([1, 3, 2, 2, 2, 2]);
  expect(facts(t.frames[2]!).activeHand).toBe(2);
  expect(facts(t.frames[3]!).basicStrategy).toEqual([]);
});
test("a different unseen hand cannot affect table, facts or tool", () => {
  const images = ["dTh / Ts 9c", "h2c s / 8h 3c"].map((m) => {
    const text = block("5s6d", "6c", m);
    const t = table(text);
    return [
      draw(t, 0),
      facts(t.frames[0]!),
      answer({ method: "tool", name: "inspect", id: 2, args: { block: text, step: 0 } }),
    ];
  });
  expect(images[0]).toEqual(images[1]);
  expect(images[0]![2]).toMatchObject({ basicStrategy: ["double"], hiLoFromZero: 3 });
});
test("check only numbered claims for a single recorded deal", () => {
  const text = "```interactive\n" + block("5s6d", "6c") + "\n```\n";
  const check = (body: string) => answer({ method: "check", text: text + body, id: 1, place: "lesson" });
  expect(check("Player total: 11\nHi-Lo: +3\nBasic strategy: double")).toEqual({ ok: true });
  expect(check("Player total: 12\nHi-Lo: +2\nBasic strategy: hit")).toMatchObject({ ok: false, notes: expect.any(Array) });
  expect(check(text + "Player total: 12")).toEqual({ ok: true });
});
test("the tutor receives the last visible replay step", () => {
  const text = "Blackjack[kind: blackjack.table|player: 5s6d|dealer: 6c|moves: dTh]";
  expect(answer({ id: 1, method: "facts", place: "tutor", subject: "Blackjack", text })).toMatchObject({
    dealer: ["6c"],
    hiLoFromZero: 2,
    actions: [],
  });
});
test("raw tutor replays start at the initial visible deal", () => {
  const tutor = (moves: string) =>
    answer({ id: 1, method: "facts", place: "tutor", subject: "blackjack", text: block("5s6c", "6d", moves) });
  expect(tutor("dTh / Ts 9c")).toEqual(tutor("h3s s / Jc 8h"));
  expect(facts(table(block("5s6c", "6d", "r")).frames[1]!)).toMatchObject({ hands: [{ surrendered: true, net: -5 }] });
  expect(facts(table(block("5s6c", "6d", "s")).frames[1]!)).toMatchObject({ hands: [{ surrendered: false, net: null }] });
});
