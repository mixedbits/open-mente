import { test, expect } from "vitest";
import { pack, unpack, score, undo, outcome, matchOf } from "./match.ts";
import { read, play } from "./rules.ts";
const g = read("kind: go.board\nsize: 9\nblack: A2 B1\nwhite: H9 J8\nmoves: PASS PASS");
const m = { id: "go-" + "1".repeat(24), side: "black" as const, level: 24, from: 0, resigned: false, helped: false };
test("two passes count stones, territory and komi but not neutral points", () => {
  expect(score(g)).toEqual({ black: 3, white: 10.5 });
  expect(outcome(g, m)).toContain("White wins by 7.5");
  expect(outcome(g, { ...m, resigned: true })).toContain("resigned");
  expect(() => score(undo(g, m)!)).toThrow();
});
test("takeback rewinds a decision including the reply", () => {
  const game = read("kind: go.board\nmoves: A1 B2 C3 D4");
  expect(undo(game, m)?.moves).toEqual(["A1", "B2"]);
  expect(undo(game, { ...m, from: 3 })).toBeNull();
  expect(undo(play(game, "E5"), m)?.moves).toEqual(game.moves);
});
test("resume rebuilds ko history and rejects corrupted saves", () => {
  const game = read("kind: go.board\nblack: B3 C2 D3\nwhite: C3 B4 D4 C5\nmoves: C4");
  expect(() => play(unpack(pack(game)), "C3")).toThrow(/Ko/);
  expect(() => unpack({ ...pack(game), moves: ["C4", "C3"] })).toThrow();
  expect(matchOf({ ...m, level: 800 }, g)).toBeNull();
  expect(matchOf(m, g)).toEqual(m);
});
