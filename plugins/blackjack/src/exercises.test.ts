import { test, expect } from "vitest";
import { exercise, exercises, grade } from "./exercises.ts";
import { answer } from "./answer.ts";
import { spotOf } from "./coach.ts";
import { table } from "./table.ts";
const deal = "kind: blackjack.table\ndealer: 6h\nplayer: 5s6d\nask: ";
test.each([
  ["total", "11", "011"],
  ["count", "3", "+3"],
  ["action", "double", "Double down"],
])("private key for %s", (q, value, equivalent) => {
  const item = exercise(deal + q);
  expect(item.answer).toBe(value);
  expect(grade(item.key, equivalent)?.score).toBe(1);
  expect(grade(item.key, "constructor")).toBeNull();
  expect(grade(item.key, "")).toBeNull();
  expect(grade(item.key, q === "action" ? "stand" : "0")?.score).toBe(0);
  const read = answer({ id: 1, kind: "table", method: "read", text: item.block });
  expect(read).toEqual({ block: item.block });
  expect(answer({ id: 1, kind: "table", method: "ask", data: { question: item.block, given: equivalent } })).toMatchObject({
    score: 1,
  });
});
test("private keys remain usable without the current strategy", () => {
  expect(grade({ version: 1, q: "action", answers: ["double", "hit"], solution: "Both moves." }, "H")?.score).toBe(1);
  expect(grade({ version: 1, q: "action", answers: ["double", "hit"], solution: "Both moves." }, "D")?.score).toBe(1);
  expect(grade(null, "h")).toBeNull();
});
test.each(["blackjack totals", "hi-lo counting", "blackjack basic strategy"])("supply and avoid %s", (topic) => {
  const req = {
    id: 1,
    kind: "table",
    task: "decision",
    method: "exercises" as const,
    count: 10,
    difficulty: 3,
    topics: [topic],
    avoid: [],
  };
  const items = exercises(req);
  expect(items.length).toBe(10);
  for (const item of items) expect(grade(item.key, item.answer)?.score).toBe(1);
  const avoid = items.map((item) => item.block);
  expect(exercises({ ...req, avoid }).some((item) => avoid.includes(item.block))).toBe(false);
});
test.each(["total\nmoves: s / 2c 9d", "count\nanswer: +3", "constructor", "action\nask: count"])(
  "invalid exercise %#",
  (q) => {
    expect(() => table(deal + q)).toThrow();
  },
);

test.each([1, 2, 3])("level %i asks about many kinds of hand, each once", (difficulty) => {
  const ask = (topic: string, avoid: string[] = []) => exercises({ id: 1, kind: "table", task: "decision", method: "exercises", count: 32, difficulty, topics: [topic], avoid });
  const first = ask("blackjack basic strategy");
  const second = ask("blackjack basic strategy", first.map((e) => e.block));
  const spots = [...first, ...second].map((e) => spotOf(table(e.block).frames.at(-1)!));
  expect(spots.length).toBeGreaterThan(40);
  expect(new Set(spots).size).toBe(spots.length);
  expect(new Set(first.map((e) => e.answer)).size).toBeGreaterThan(2);
  for (const topic of ["hi-lo counting", "blackjack totals"]) {
    const items = ask(topic);
    expect(items).toHaveLength(32);
    for (const item of items) expect(table(item.block).frames.at(-1)!.hands[0]!.cards.length).toBeGreaterThanOrEqual([2, 4, 5][difficulty - 1]!);
  }
});
