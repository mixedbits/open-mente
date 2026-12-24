import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { manifestSchema, namedIn } from "../../../packages/gateway/src/plugins/host.ts";
import { answer } from "./answer.ts";
import { boardOf, exerciseOf, gradePoint, pose, readProblems, themesOf, TOPICS } from "./problems.ts";
import { captures, isSnapback } from "./reading.ts";
import { current, play, read } from "./rules.ts";

const all = readProblems(readFileSync("problems.txt", "utf8"));
const { manifest } = JSON.parse(readFileSync("plugin.json", "utf8")) as { manifest: { exercises: { topics: string[] } } };
const about = (title: string) => [...themesOf(namedIn(manifest.exercises.topics, title))].sort();

describe("the problems", () => {
  it("can all be asked, answered and played out, and don't say their answer", () => {
    expect(all.length).toBeGreaterThan(500);
    for (const problem of all) {
      const exercise = exerciseOf(problem, new Set())!;
      const name = `${problem.task} ${problem.target} ${problem.black}`;
      expect(exercise, name).toBeDefined();
      const shown = read(exercise.block);
      expect(shown.mark, name).toContain(problem.target);
      for (const key of problem.keys) {
        expect(shown.mark, name).not.toContain(key);
        expect(gradePoint(exercise.key, key), name).toMatchObject({ score: 1 });
      }
      expect(exercise.block, name).not.toMatch(/moves|ask/);
      expect(read(exercise.solved).moves).toEqual(problem.line);
      // What is to be saved is still there at the end; what is taken at once is gone.
      if (problem.task === "save") expect(current(read(exercise.solved)).has(problem.target), name).toBe(true);
    }
  });

  it("have one or two moves that work, and never one that takes the stones at once and is called wrong", () => {
    for (const problem of all) {
      expect(problem.keys.length).toBeLessThanOrEqual(2);
      if (problem.task !== "capture") continue;
      const board = boardOf(problem);
      const { key } = exerciseOf(problem, new Set())!;
      const free = "ABCDEFGHJKLMNOPQRST".slice(0, board.size).split("").flatMap((file) => Array.from({ length: board.size }, (_, n) => `${file}${n + 1}`)).filter((p) => !current(board).has(p));
      for (const p of free) {
        try {
          if (!current(play(board, p)).has(problem.target)) expect(gradePoint(key, p)?.score).toBe(1);
        } catch {
          // Not a move.
        }
      }
    }
  });
});

describe("what a concept's problems are about", () => {
  it("goes by its title, the narrower words first", () => {
    expect(manifestSchema.safeParse(manifest).success).toBe(true);
    expect([...manifest.exercises.topics].sort()).toEqual(Object.keys(TOPICS).sort());
    expect(about("Atari and escaping it")).toEqual(["atari", "save"]);
    // Named in it, and the nearest there is.
    expect(about("Double atari")).toEqual(["atari"]);
    expect(about("Ladders and nets (geta)")).toEqual(["ladder", "net"]);
    expect(about("Life and death: making two eyes")).toEqual(["life"]);
    for (const title of ["Opening on 9×9", "Territory and counting", "Ko", "Connecting and cutting", "Handicap games", "Snapback"]) expect(about(title), title).toEqual([]);
  });
});

describe("every topic", () => {
  it("has enough for a few rounds of practice", () => {
    for (const topic of Object.keys(TOPICS)) expect(pose(all, { topics: [topic], count: 10, difficulty: 2, avoid: [] }).length, topic).toBe(10);
  });
});

describe("setting and grading", () => {
  it("sets as many as asked, none twice", async () => {
    const first = pose(all, { topics: ["atari"], count: 8, difficulty: 1, avoid: [] });
    expect(first).toHaveLength(8);
    const again = pose(all, { topics: ["atari"], count: 8, difficulty: 1, avoid: first.map(({ block }) => block) });
    expect(again.map(({ block }) => block).filter((block) => first.some((each) => each.block === block))).toEqual([]);
    expect(pose(all, { topics: ["cooking"], count: 3, difficulty: 1, avoid: [] })).toEqual([]);
    expect(await answer({ method: "exercises", id: 1, kind: "board", task: "point", topics: ["atari"], count: 2, difficulty: 1, avoid: [] })).toHaveLength(2);
  });
  it("tells a move that works from one that doesn't, and counts nothing that is no move", () => {
    const key = { block: "kind: go.board\nturn: black\nblack: B2 C1\nwhite: B1", target: "B1", task: "capture" as const, moves: ["A1"] };
    expect(gradePoint(key, "A1")).toEqual({ score: 1, feedback: "A1 is the move." });
    expect(gradePoint(key, "E5")).toEqual({ score: 0, feedback: "Not E5. The move was A1." });
    for (const wrong of ["B1", "PASS", "Z9", "", 4, null]) expect(gradePoint(key, wrong)).toBeNull();
    for (const none of [null, {}, { ...key, moves: [] }]) expect(gradePoint(none, "A1")).toBeNull();
  });
});

describe("reading", () => {
  it("follows a ladder to the edge, and sees the stone that breaks it", () => {
    const ladder = (more: string) => play(read(`kind: go.board\nsize: 13\nblack: C4 D3 E4\nwhite: D4${more}`), "D5");
    // Held from three sides, it is off at once.
    expect(captures(ladder(""), "D4")).toBe(0);
    const long = (more: string) => play(read(`kind: go.board\nsize: 13\nblack: D3 C4 E3\nwhite: D4${more}`), "D5");
    expect(captures(long(""), "D4")).toBeGreaterThan(3);
    expect(captures(long(" J8"), "D4")).toBeUndefined();
  });
  it("knows a snapback", () => {
    const before = read("kind: go.board\nblack: A3 B3 C2\nwhite: A2 B2");
    expect(isSnapback(play(before, "A1"), "A1", "A2")).toBe(false);
    const real = read("kind: go.board\nsize: 9\nturn: black\nblack: D1 D2 C3 B3 A3\nwhite: C1 C2 B2 A2");
    expect(isSnapback(play(real, "B1"), "B1", "C2")).toBe(true);
  });
});
