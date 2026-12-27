import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { decision } from "./decision.ts";
import type { Exercise } from "@openmente/plugin-sdk";

test.each(["poker call cost", "poker hand rankings", "omaha hi lo split pots"])(
  "%s has replayable private keys",
  (topic) => {
    const req = {
      id: 1,
      kind: "table",
      task: "river-decision",
      method: "exercises" as const,
      topics: [topic],
      count: 4,
      difficulty: 2,
      avoid: [],
    };
    const set = answer(req) as Exercise[];
    expect(set).toHaveLength(4);
    expect(answer({ ...req, avoid: set.map((q) => q.block) })).toEqual([]);
    for (const q of set) {
      const view = decision(q.block, -1)!;
      expect(view.seats).toHaveLength(2);
      if (topic === "poker call cost") expect(view.seats[1]!.toMatch).toBe(Number(q.answer));
      const grade = (value: string) =>
        answer({ id: 1, kind: req.kind, task: req.task, method: "grade", description: q.key, answer: value });
      expect(grade(q.answer)).toEqual({ score: 1, feedback: q.solution });
      expect(grade(topic === "poker hand rankings" ? (q.answer === "A" ? "B" : "A") : "0")).toMatchObject({ score: 0 });
      expect(grade("constructor")).toBeNull();
    }
  },
);
