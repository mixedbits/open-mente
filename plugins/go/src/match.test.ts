import { describe, expect, it } from "vitest";
import { captured, positionBlock, standingOf } from "./board.ts";
import { headStart, mostHeadStart, pack, rebuild, score, undo, unpack, winner, type Match } from "./match.ts";
import { RANKS, rankInWords } from "./ranks.ts";
import { current, play, read } from "./rules.ts";

const over = read("kind: go.board\nsize: 9\nblack: A2 B1\nwhite: H9 J8\nmoves: PASS PASS");
const match: Match = { id: `go-${"1".repeat(24)}`, side: "black", rank: "15k", from: 0, help: { asked: 1, back: 2 } };

describe("the count", () => {
  it("is stones, what only one side surrounds, and komi; nobody's points are nobody's", () => {
    expect(score(over)).toEqual({ black: 3, white: 10.5 });
    expect(() => score(undo(over, match)!)).toThrow();
  });
  it("takes dead stones off first, and their points go to who surrounds them", () => {
    const wall = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const game = read(`kind: go.board\nblack: ${wall.map((n) => `D${n}`).join(" ")} H3\nwhite: ${wall.map((n) => `F${n}`).join(" ")} B5\nmoves: PASS PASS`);
    expect(score(game)).toEqual({ black: 10, white: 17.5 });
    expect(score(game, ["B5", "H3"])).toEqual({ black: 36, white: 43.5 });
  });
  it("says who won", () => {
    const count = (black: number, white: number) => winner({ ...match, end: { how: "count", black, white, dead: [] } });
    expect([count(40, 30.5), count(30, 40.5), count(40, 40)]).toEqual(["black", "white", "nobody"]);
    expect(winner({ ...match, end: { how: "resigned" } })).toBe("white");
    expect(winner(match)).toBeUndefined();
  });
});

describe("a game as it is kept", () => {
  const game = read("kind: go.board\nblack: B3 C2 D3\nwhite: C3 B4 D4 C5\nmoves: C4");
  it("comes back whole, with what the rules remember", () => {
    const back = unpack(JSON.parse(JSON.stringify(pack(game, match))))!;
    expect(back.match).toEqual(match);
    expect(() => play(back.game, "C3")).toThrow(/Ko/);
  });
  it("comes back with its end, and nothing that isn't one", () => {
    const end = { how: "count" as const, black: 3, white: 10.5, dead: ["A2"] };
    expect(unpack(pack(over, { ...match, end }))!.match.end).toEqual(end);
    // Not over by its moves.
    expect(unpack(pack(game, { ...match, end }))!.match.end).toBeUndefined();
  });
  it("isn't one when it couldn't have been played, or isn't as it was kept", () => {
    const saved = pack(game, match);
    for (const wrong of [null, {}, { ...saved, moves: ["C4", "C3"] }, { ...saved, match: { ...match, rank: "30k" } }, { ...saved, match: { ...match, from: 9 } }, { ...saved, match: { ...match, id: "x" } }]) expect(unpack(wrong)).toBeUndefined();
    expect(() => rebuild({ setup: saved.setup, moves: Array(900).fill("PASS") })).toThrow();
  });
  it("goes back by a decision of the learner's, and the answer to it", () => {
    const line = read("kind: go.board\nmoves: A1 B2 C3 D4");
    expect(undo(line, match)?.moves).toEqual(["A1", "B2"]);
    expect(undo(line, { ...match, from: 3 })).toBeNull();
    expect(undo(play(line, "E5"), match)?.moves).toEqual(line.moves);
  });
});

describe("a head start", () => {
  it("is as many stones as asked for, on the board, and White begins", () => {
    for (const size of [9, 13, 19])
      for (let n = 2; n <= mostHeadStart(size); n++) {
        const points = headStart(size, n);
        expect(new Set(points).size, `${size} ${n}`).toBe(n);
        expect(read(`kind: go.board\nsize: ${size}\nhandicap: ${n}\nblack: ${points.join(" ")}`)).toMatchObject({ start: "white", komi: 0.5 });
      }
  });
});

describe("a position", () => {
  it("is the same however it came about, and knows what was taken", () => {
    const game = read("kind: go.board\nblack: C4 D3 E3 F4 D5\nwhite: D4 E4\nmoves: E5 PASS");
    expect(captured(game)).toEqual({ black: 2, white: 0 });
    const alone = read(positionBlock(game));
    expect(alone.moves).toEqual([]);
    expect(standingOf(alone)).toBe(standingOf(game));
    expect(current(alone).size).toBe(6);
  });
});

it("ranks go from 20 kyu to 9 dan, each in words", () => {
  expect([RANKS.length, RANKS[0], RANKS[19], RANKS[20], RANKS[28]]).toEqual([29, "20k", "1k", "1d", "9d"]);
  for (const rank of RANKS) expect(rankInWords(rank)).toMatch(/^\d+ (kyu|dan), \w/);
});
