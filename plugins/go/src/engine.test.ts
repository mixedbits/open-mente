import { test, expect } from "vitest";
import { analyse, installed, query, candidates } from "./engine.ts";
import { standingOf } from "./board.ts";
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
test("the facts hold the position itself, which stands for the same board as the game's moves, and stay short enough to be told", async () => {
  const facts = async (block: string) => (await answer({ method: "facts", id: 1, place: "tutor", text: block, subject: "play go" })) as { position?: string };
  const game = "kind: go.board\nsize: 9\nmoves: A2 A1 B1 E5";
  const { position } = await facts(game);
  expect(position).toContain("black: A2 B1");
  expect(position).not.toContain("moves");
  expect(standingOf(read(position!.replaceAll("|", "\n")))).toBe(standingOf(read(game)));
  // A 19×19 board with 266 stones on it.
  const letters = [..."ABCDEFGHJKLMNOPQRST"];
  const every = (from: number) => letters.flatMap((l, x) => Array.from({ length: 19 }, (_, y) => ((x + 2 * y) % 5 === from || (x + 2 * y) % 5 === from + 2 ? [`${l}${y + 1}`] : [])).flat()).slice(0, 133).join(" ");
  const full = await facts(`kind: go.board\nsize: 19\nblack: ${every(0)}\nwhite: ${every(1)}`);
  expect(full).not.toBeNull();
  expect(JSON.stringify(full).length).toBeLessThanOrEqual(2000);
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
