import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { play } from "figurefactory-chess/rules";
import { namedIn } from "../../../packages/gateway/src/plugins/host.ts";
import { answer } from "./answer.ts";
import { readBoard } from "./figure.ts";
import { bandOf, exerciseOf, gradeMove, pose, readPuzzles, themesOf, TOPICS } from "./puzzles.ts";

const all = readPuzzles(readFileSync("puzzles.csv", "utf8"));
const topics = (JSON.parse(readFileSync("plugin.json", "utf8")) as { manifest: { exercises: { topics: string[] } } }).manifest.exercises.topics;
const about = (title: string) => [...themesOf(namedIn(topics, title))].sort();

describe("the puzzles", () => {
  it("can all be played out, ask for one move, and don't say it", () => {
    expect(all.length).toBeGreaterThan(3000);
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    for (const puzzle of all) {
      const exercise = exerciseOf(puzzle, new Set());
      expect(exercise, puzzle.id).toBeDefined();
      const { ask, block, key, answer: right } = exercise!;
      expect(gradeMove(key, right), puzzle.id).toMatchObject({ score: 1 });
      expect(block).not.toMatch(/moves|arrow|mark|answer/);
      expect(ask).toMatch(/^(White|Black) has just played \S+ (White|Black) to move: find /);
    }
  });

  it("are drawn as boards, with the learner's side below, and the solution played on one", () => {
    for (const puzzle of all.filter((_, k) => k % 200 === 0)) {
      const { block, solved, key } = exerciseOf(puzzle, new Set())!;
      const [asked, shown] = [readBoard(block), readBoard(solved)];
      if (!("script" in asked) || !("script" in shown)) throw new Error(puzzle.id);
      expect([asked.wrong, shown.wrong]).toEqual([[], []]);
      expect(asked.view).toBe(asked.positions[0]!.turn);
      expect(shown.sans).toHaveLength(key.moves.length);
    }
  });

  it("are there for every topic, at every difficulty or the nearest", () => {
    for (const topic of Object.keys(TOPICS)) for (const difficulty of [1, 2, 3]) expect(pose(all, { topics: [topic], count: 5, difficulty, avoid: [] }), topic).toHaveLength(5);
  });
});

describe("what a concept's puzzles are about", () => {
  it("goes by its title, the narrower words first", () => {
    expect([...topics].sort()).toEqual(Object.keys(TOPICS).sort());
    expect(about("Forks and double attacks")).toEqual(["fork"]);
    expect(about("Basic rook endgames")).toEqual(["rookEndgame"]);
    expect(about("Rook and pawn endgames")).toEqual(["rookEndgame"]);
    expect(about("The Lucena position and rook endgame technique")).toEqual(["rookEndgame"]);
    expect(about("King and pawn endgames")).toEqual(["pawnEndgame"]);
    expect(about("Removing the defender, deflection and decoy")).toEqual(["attraction", "capturingDefender", "deflection"]);
    expect(about("Common mating patterns: back rank and smothered mate")).toContain("backRankMate");
    for (const title of ["Opening repertoire: the Sicilian Defense", "Clock management", "Pinpointing a plan", "Opening principles: development, early castling and king safety", "Pawn structure basics: weak pawns, passed pawns"]) expect(about(title), title).toEqual([]);
  });
});

describe("setting some", () => {
  it("keeps to the topic and how hard was asked, and never repeats one", async () => {
    const wanted = { topics: ["fork"], count: 10, difficulty: 1, avoid: [] as string[] };
    const first = pose(all, wanted);
    expect(first.every(({ difficulty }) => difficulty === 1)).toBe(true);
    expect(first.every(({ hints }) => hints[0]!.includes("a fork"))).toBe(true);
    const again = pose(all, { ...wanted, avoid: first.map(({ block }) => block) }, () => 0);
    expect(again.map(({ key }) => key.fen).filter((fen) => first.some(({ key }) => key.fen === fen))).toEqual([]);
    expect(pose(all, { ...wanted, topics: ["cooking"] })).toEqual([]);
    expect(await answer({ method: "exercises", ...wanted, count: 2 })).toHaveLength(2);
    expect([bandOf(600), bandOf(1100), bandOf(1700)]).toEqual([1, 2, 3]);
  });
});

describe("grading a move", () => {
  const BACK_RANK = { fen: "6k1/5ppp/8/8/8/8/8/R3R2K w - - 0 1", moves: ["a1a8"] };
  it("takes the one that is right, and any mate", async () => {
    expect(await answer({ method: "grade", description: BACK_RANK, answer: "Ra8#" })).toEqual({ score: 1, feedback: "Ra8# is the move." });
    expect(gradeMove(BACK_RANK, "Re8#")).toEqual({ score: 1, feedback: "Re8# is mate." });
    expect(gradeMove(BACK_RANK, "Kg2")).toEqual({ score: 0, feedback: "Not Kg2. The move was Ra8#." });
    for (const wrong of ["Qh5", "", 7, null]) expect(gradeMove(BACK_RANK, wrong)).toBeNull();
    for (const key of [null, {}, { fen: "x", moves: ["a1a8"] }, { ...BACK_RANK, moves: [] }]) expect(gradeMove(key, "Ra8#")).toBeNull();
  });

  it("knows a pawn by what it becomes", () => {
    const key = { fen: "8/P6k/8/8/8/8/8/K7 w - - 0 1", moves: ["a7a8q"] };
    expect(play(key.fen, "a8=Q")).toMatchObject({ ok: true });
    expect(gradeMove(key, "a8=Q")?.score).toBe(1);
    expect(gradeMove(key, "a8=N")?.score).toBe(0);
  });
});
