import { test, expect } from "vitest";
import { analyse, installed, query, candidates } from "./engine.ts";
import { read } from "./rules.ts";
import { answer } from "./answer.ts";
const g = read("kind: go.board\nsize: 13\nhandicap: 2\nblack: D4 K10\nmoves: PASS C5");
test("KataGo gets exact setup, player, rules and history", () => {
  expect(query(g, 999)).toMatchObject({
    initialPlayer: "W",
    initialStones: [
      ["B", "D4"],
      ["B", "K10"],
    ],
    moves: [
      ["W", "PASS"],
      ["B", "C5"],
    ],
    maxVisits: 64,
    komi: 0.5,
    rules: { ko: "POSITIONAL", suicide: false },
  });
});
test("reject stale, illegal and incomplete analysis", async () => {
  const reply = {
    id: "go",
    turnNumber: 2,
    isDuringSearch: false,
    moveInfos: [{ move: "A1", pv: ["A1", "C5"], scoreLead: 2, visits: 20 }],
  };
  expect(candidates(g, JSON.stringify(reply))).toEqual([]);
  expect(candidates(g, JSON.stringify({ ...reply, turnNumber: 1 }))).toEqual([]);
  expect(await analyse(g, 48, 0)).toEqual([]);
});
test("flattened learner context still reports atari", async () => {
  const text = "9×9 Go[kind: go.board|black: A1|white: A2|moves: PASS PASS]";
  expect(await answer({ method: "facts", id: 1, place: "tutor", text, subject: "play go" })).toMatchObject({
    groups: expect.arrayContaining(["black A1 liberties B1"]),
    finished: true,
  });
});
test.runIf(installed)("local CPU search gives replayable candidates", async () => {
  expect((await analyse(g, 12, performance.now() + 1650)).length).toBeGreaterThan(0);
});
test("keep a final pass when KataGo continues beyond game end", () => {
  const reply = {
    id: "go",
    turnNumber: 1,
    isDuringSearch: false,
    moveInfos: [{ move: "pass", pv: ["pass", "pass"], scoreLead: 2, visits: 20 }],
  };
  expect(candidates(read("kind: go.board\nmoves: PASS"), JSON.stringify(reply))[0]?.line).toBe("PASS");
});
