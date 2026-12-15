import { describe, expect, it } from "vitest";
import { ANSWERS_SHOWN, scoreWorking, type InsightEvidence } from "./insight.ts";
import { computeMastery, type Grader } from "./mastery.ts";

const DAY0 = new Date("2026-12-01T12:00:00Z").getTime();
const MINUTE = 60_000;
const ts = (at: number) => new Date(at).toISOString();
const answer = (score: number, at: number, grader: Grader = "llm", extra: Partial<InsightEvidence> = {}): InsightEvidence => ({ score, grader, kind: "problem", artifactRef: null, ts: ts(at), ...extra });

describe("why a concept's score is what it is (GI1)", () => {
  it("lists its answers newest first, each with its share of the score; recent work counts most", () => {
    const evidence = [answer(0.2, DAY0), answer(0.4, DAY0 + MINUTE), answer(1, DAY0 + 2 * MINUTE, "llm", { note: "Why is the sky blue?", artifactRef: "check:s1:0" })];
    const w = scoreWorking(evidence, new Date(DAY0 + 3 * MINUTE));
    expect(w.estimate).toBeCloseTo(computeMastery(evidence, new Date(DAY0 + 3 * MINUTE)).estimate!, 10);
    expect(w.answers.map((a) => a.score)).toEqual([1, 0.4, 0.2]);
    expect(w.answers[0]).toMatchObject({ note: "Why is the sky blue?", artifactRef: "check:s1:0", grader: "llm" });
    // Each later answer leaves an earlier one 70% of its weight (D92).
    expect(w.answers[1]!.share / w.answers[0]!.share).toBeCloseTo(0.7, 4);
    expect(w.answers.reduce((s, a) => s + a.share, 0)).toBeCloseTo(1, 10);
    // The shares weigh the scores into the estimate.
    expect(w.answers.reduce((s, a) => s + a.share * a.score, 0)).toBeCloseTo(w.estimate!, 10);
  });

  it("says which answer moved it last, and from what to what", () => {
    const evidence = [answer(0.5, DAY0), answer(1, DAY0 + MINUTE)];
    const w = scoreWorking(evidence, new Date(DAY0 + 2 * MINUTE));
    expect(w.lastMove).toEqual({ ts: ts(DAY0 + MINUTE), before: 0.5, after: w.estimate });
    expect(w.lastMove!.after).toBeGreaterThan(0.5);
    // The first answer moves it from nothing.
    expect(scoreWorking([answer(0.5, DAY0)], new Date(DAY0)).lastMove).toEqual({ ts: ts(DAY0), before: null, after: 0.5 });
    expect(scoreWorking([], new Date(DAY0))).toEqual({ estimate: null, answers: [], rest: { count: 0, share: 0 }, lastMove: null });
  });

  it("sums up the older answers beyond the ones listed", () => {
    const evidence = Array.from({ length: ANSWERS_SHOWN + 5 }, (_, i) => answer(i % 2, DAY0 + i * MINUTE, "deterministic"));
    const w = scoreWorking(evidence, new Date(DAY0 + 100 * MINUTE));
    expect(w.answers.length).toBe(ANSWERS_SHOWN);
    expect(w.rest.count).toBe(5);
    expect(w.rest.share).toBeGreaterThan(0);
    expect(w.rest.share).toBeLessThan(0.05);
    expect(w.answers.reduce((s, a) => s + a.share, 0) + w.rest.share).toBeCloseTo(1, 10);
  });
});
