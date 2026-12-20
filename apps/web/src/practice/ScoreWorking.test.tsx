import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CountedAnswer, ScoreWorking } from "../api.ts";
import { ScoreWorkingPanel } from "./ScoreWorking.tsx";
import { answerLabel, lastMoveText, restText, shareText, shortDay } from "./scoreWorking.ts";

const answer = (over: Partial<CountedAnswer>): CountedAnswer => ({ ts: "2026-12-14T12:00:00.000Z", kind: "problem", score: 1, grader: "deterministic", artifactRef: null, note: null, share: 0.5, ...over });

const working: ScoreWorking = {
  estimate: 0.71,
  answers: [
    answer({ ts: "2026-12-14T12:00:00.000Z", artifactRef: "check:s1:0", kind: "explain", grader: "llm", note: "Why does $x^2$ grow?", score: 0.9, share: 0.42 }),
    answer({ ts: "2026-12-12T12:00:00.000Z", artifactRef: "item:i1", score: 0.5, share: 0.3 }),
    answer({ ts: "2026-12-10T12:00:00.000Z", kind: "review", grader: "self", score: 0.6, share: 0.001 }),
  ],
  rest: { count: 4, share: 0.08 },
  lastMove: { ts: "2026-12-14T12:00:00.000Z", before: 0.64, after: 0.71 },
};

describe("why a concept's score is what it is (GI1)", () => {
  it("names each kind of answer", () => {
    expect(answerLabel({ kind: "explain", artifactRef: "check:s:1", note: "q" })).toBe("Lesson check");
    expect(answerLabel({ kind: "problem", artifactRef: "item:x", note: null })).toBe("Practice");
    expect(answerLabel({ kind: "problem", artifactRef: "item:x", note: "marked by hand" })).toBe("Worksheet, marked by hand");
    expect(answerLabel({ kind: "review", artifactRef: null, note: null })).toBe("Flashcard, rated by you");
    expect(answerLabel({ kind: "assessment", artifactRef: "item:y", note: null })).toBe("Checkpoint");
    expect(answerLabel({ kind: "explain", artifactRef: "teach:s", note: "teach-back" })).toBe("Teach-back");
  });

  it("says what moved it last, how much each answer counts and what the older ones count together", () => {
    expect(lastMoveText(working)).toBe(`Last moved on ${shortDay(working.lastMove!.ts)} (Lesson check): 64% → 71%.`);
    expect(lastMoveText({ ...working, lastMove: { ...working.lastMove!, before: null } })).toBe(`Your first answer, on ${shortDay(working.lastMove!.ts)}, set it at 71%.`);
    expect(lastMoveText({ ...working, answers: [working.answers[0]!, { ...working.answers[1]!, ts: working.lastMove!.ts }] })).toContain("(2 answers given together)");
    expect(shareText(0.42)).toBe("counts 42%");
    expect(shareText(0.001)).toBe("counts little");
    expect(shareText(0)).toBe("doesn't count");
    expect(restText(working.rest)).toBe("4 older answers: together they count 8%.");
    expect(restText({ count: 0, share: 0 })).toBeNull();
  });

  it("lists the answers under the score, the one that moved it marked, a check's question shown", () => {
    const html = renderToStaticMarkup(<ScoreWorkingPanel working={working} />);
    expect(html).toContain("Why 71%?");
    expect(html).toContain("the average of all your graded answers");
    expect(html).toContain('class="moved"');
    expect(html).toContain("katex");
    expect(html).toContain("counts 42%");
    expect(html).toContain("4 older answers");
    expect(renderToStaticMarkup(<ScoreWorkingPanel working={{ ...working, estimate: null, answers: [] }} />)).toBe("");
  });
});
