import { expect, test } from "vitest";
import { answer, grade } from "./answer.ts";
import { BLOCK, readTable } from "./table.ts";

test("the still shows the learner's cards, pot and call only", () => {
  const result = answer({ id: 1, method: "still", kind: "table", description: { spot: "river-call-v1" } })! as {
    svg: string;
    words: string;
  };
  expect(result.svg).toContain("Pot 100");
  expect(result.svg).toContain("Kc Qc");
  expect(result.svg).toContain("?? ??");
  expect(result.svg).not.toMatch(/AsJs|AcJc|NashConv/);
  expect(result.words).toContain("costs 50 to call");
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(64 * 1024);
});
test.each(["call / 33.3", "fold / 33.333%", "CALL / 33.33"])("equivalent answers score full credit: %s", (given) => {
  expect(grade(given)?.score).toBe(1);
});
test("incorrect equity scores zero, unreadable responses are left ungraded", () => {
  expect(grade("call / 50")?.score).toBe(0);
  for (const given of ["", "constructor", "raise / 33.3", "fold / NaN", "fold / 101"]) expect(grade(given)).toBeNull();
});
test("only a completed practice response reveals the bounded strategy", () => {
  const ask = (given: string) => answer({ id: 1, method: "ask", kind: "table", data: { spot: "river-call-v1", given } });
  expect(ask("")).toBeNull();
  expect(ask("fold / 33.33")).toMatchObject({
    score: 1,
    strategy: { combos: expect.arrayContaining([expect.objectContaining({ heroShare: 1 })]) },
  });
});
test("a single exercise is supplied once and checked with the private key", () => {
  const req = {
    id: 1,
    method: "exercises" as const,
    kind: "table",
    task: "river-decision",
    count: 1,
    difficulty: 2,
    topics: ["poker pot odds"],
    avoid: [],
  };
  const question = (answer(req) as { block: string; key: string }[])[0]!;
  expect(question.block).toBe(BLOCK);
  expect(answer({ ...req, avoid: [BLOCK] })).toEqual([]);
  expect(
    answer({
      id: 1,
      method: "grade",
      kind: "table",
      task: "river-decision",
      description: "elsewhere",
      answer: "call / 33.3",
    }),
  ).toBeNull();
});
test.each(["\nspot: other", "\nconstructor: a", "\nfigure: <img>", "\nboard: " + "X".repeat(4000)])(
  "malformed block %# is rejected",
  (tail) => {
    expect(readTable(BLOCK + tail)).toBe(false);
  },
);
