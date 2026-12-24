import { test, expect } from "vitest";
import { answer } from "./answer.ts";
import { judge, lesson } from "./questions.ts";

const board = "kind: go.board\nblack: B1\nwhite: A1 B2\n";
const attempt = (ask: string, move: string) =>
  answer({ method: "ask", id: 1, kind: "board", data: { lesson: board + "ask: " + ask, move } });
test("capture is determined by replay, not an answer row", async () => {
  expect(await attempt("capture A1", "A2")).toBe(true);
  expect(await attempt("capture A1", "C1")).toBe(false);
  expect(await attempt("capture A1", "A1")).toBeNull();
  expect(() => lesson(board + "answer: A2")).toThrow();
});
test("escape by extending or capturing", async () => {
  expect(await attempt("escape B1", "C1")).toBe(true);
  expect(await attempt("escape B1", "A2")).toBe(true);
  expect(await attempt("escape B1", "J9")).toBe(false);
});
test.each([
  "capture A1\nmark: A2",
  "escape A1",
  "capture B1",
  "capture B2",
  "best\nask: best",
  "escape X1",
  "capture __proto__",
  "best\nanswer: B1",
])("reject malformed and impossible questions %s", (ask) => {
  expect(() => lesson(board + "ask: " + ask)).toThrow();
});
test("ko recapture cannot be set as a puzzle", () => {
  expect(() => lesson("kind: go.board\nblack: B3 C2 D3\nwhite: C3 B4 D4 C5\nmoves: C4\nask: capture C4")).toThrow(
    /no legal/,
  );
});
test("abstain without a clear comparison and accept equivalent lines", () => {
  const lines = [
    { move: "B1", lead: 5, visits: 20, line: "B1" },
    { move: "A2", lead: 4.7, visits: 14, line: "A2" },
    { move: "C4", lead: 1, visits: 5, line: "C4" },
  ];
  expect(judge(lines, "B1")).toBe(true);
  expect(judge(lines, "A2")).toBe(true);
  expect(judge(lines, "C4")).toBe(false);
  expect(judge(lines, "D4")).toBeNull();
  expect(judge(lines.slice(0, 2), "B1")).toBeNull();
  expect(judge([], "A2")).toBeNull();
});
