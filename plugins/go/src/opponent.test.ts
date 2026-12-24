import { describe, expect, it } from "vitest";
import { answer } from "./answer.ts";
import { pack, type Match } from "./match.ts";
import { deadIn, hasOpponent, moveAt, MOST_TIME, told } from "./opponent.ts";
import { play, read } from "./rules.ts";

const until = () => performance.now() + MOST_TIME;
const match: Match = { id: `go-${"1".repeat(24)}`, side: "black", rank: "15k", from: 0, help: { asked: 0, back: 0 } };
const ask = (data: object) => answer({ method: "ask", id: 1, kind: "board", data: data as never });

describe("KataGo as an opponent", () => {
  it("is told the game as it was: its stones, who began, and the rules", () => {
    const lines = told(read("kind: go.board\nsize: 13\nhandicap: 2\nblack: D4 K10\nmoves: C5 PASS"));
    expect(lines).toEqual(["boardsize 13", expect.stringContaining('"ko":"POSITIONAL"'), "komi 0.5", "set_position B D4 B K10", "play W C5", "play B PASS"]);
    expect(told(read("kind: go.board\nrules: simple"))).toEqual(["boardsize 9", expect.stringContaining('"ko":"SIMPLE"'), "komi 7.5"]);
  });

  it.runIf(hasOpponent)("answers in time with a move that can be played, at any size and rank", async () => {
    for (const [block, rank] of [["size: 9\nmoves: E5", "20k"], ["size: 13\nhandicap: 2\nblack: D4 K10", "5k"], ["size: 19\nmoves: Q16 D4", "9d"]] as const) {
      const game = read(`kind: go.board\n${block}`);
      const started = performance.now();
      const move = (await ask({ ...pack(game, match), rank })) as string;
      expect(() => play(game, move), move).not.toThrow();
      expect(performance.now() - started).toBeLessThan(MOST_TIME);
    }
  }, 20_000);

  it("has nothing to say of a rank there isn't, a game that is over, or one that can't be read", async () => {
    const game = read("kind: go.board\nmoves: E5");
    expect(await moveAt(game, "30k", until())).toBeUndefined();
    expect(await moveAt(read("kind: go.board\nmoves: PASS PASS"), "9k", until())).toBeUndefined();
    expect(await ask({ setup: "nothing", moves: [], rank: "9k" })).toBeNull();
  });
});

describe("dead stones", () => {
  const wall = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const over = read(`kind: go.board\nblack: ${wall.map((n) => `D${n}`).join(" ")} H3\nwhite: ${wall.map((n) => `F${n}`).join(" ")} B5\nmoves: PASS PASS`);
  it.runIf(hasOpponent)("are those that can't be saved", async () => {
    expect([...((await ask({ ...pack(over, match), count: true })) as string[])].sort()).toEqual(["B5", "H3"]);
  }, 10_000);
  it("are asked for only once both have passed", async () => {
    expect(await deadIn(read("kind: go.board\nmoves: E5 PASS"), until())).toBeUndefined();
  });
});
