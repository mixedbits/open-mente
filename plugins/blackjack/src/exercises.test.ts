import { test, expect } from "vitest";
import { exercise, exercises, grade } from "./exercises.ts";
import { answer } from "./answer.ts";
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
