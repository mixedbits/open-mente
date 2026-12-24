import { test, expect } from "vitest";
import { practice, restore } from "./practice.ts";
import { actions, net } from "./rules.ts";
import { table } from "./table.ts";
const block = "kind: blackjack.table\ndealer: 6d\nplayer: 8h8s";
test("branch uses the visible position and resumes mid-split", () => {
  const { game } = practice({ action: "branch", block });
  expect(game.shoe.length).toBe(309);
  const split = practice({ action: "split", state: game });
  const saved = JSON.parse(JSON.stringify(split.game));
  expect(restore(saved)).toEqual(split.game);
  expect(practice({ action: "resume", state: saved })).toEqual(split);
  expect(practice({ action: "stand", state: saved })).toEqual(practice({ action: "stand", state: split.game }));
  expect(game.block).not.toContain("moves:");
});
test("hints never consume cards or change the reserved hole card", () => {
  const { game } = practice({ action: "branch", block });
  const help = practice({ state: game, action: "hints" });
  expect(help.hint).toBe("split");
  expect(help.game.shoe).toEqual(game.shoe);
  const finish = practice({ state: help.game, action: "stand" });
  expect(table(finish.game.block).frames.at(-1)!.dealer[1]).toBe(game.shoe[0]);
  expect(practice({ state: finish.game, action: "next" }).game.prior).toBe(finish.running);
});
test("play through shuffle points without losing or duplicating cards", () => {
  let { game } = practice({ action: "deal" });
  for (let n = 0; n < 90; n++) {
    const frame = table(game.block).frames.at(-1)!;
    const action = actions(frame).length ? "stand" : "next";
    if (action === "next") expect(frame.hands.every((h) => net(frame, h) !== null)).toBe(true);
    game = practice({ action, state: game }).game;
    expect(restore(game)).toEqual(game);
  }
});
test("reject injected actions, corrupt cards and an impossible shoe", () => {
  const { game } = practice({ action: "branch", block });
  for (const action of ["__proto__", "next", "dTs"]) expect(() => practice({ action, state: game })).toThrow();
  for (const shoe of [["<img>"], Array(50).fill("Ah"), [], [...game.shoe, "Ac"]])
    expect(() => restore({ ...game, shoe })).toThrow();
});
test("late split after a long first hand remains resumable", () => {
  const state = {
    block:
      "kind: blackjack.table\ndealer: 6s\nplayer: 2s2d\nmoves: pAs3d hAs hAs hAs hAs hAs hAd hAd h2c hAd hAd hAd hAd hAh hAh hAh hAh",
    shoe: Array.from({ length: 31 }, (_, i) => 3 + Math.floor(i / 6) + "h"),
    hints: false,
    prior: 0,
  };
  expect(restore(state)).toEqual(state);
  expect(practice({ state, action: "stand" }).game.block).toMatch(/ s$/);
});
