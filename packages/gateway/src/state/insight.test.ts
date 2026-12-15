import { describe, expect, it } from "vitest";
import { ANSWERS_SHOWN, conceptHistory, nextStep, recallFrom, recurringMixUps, scoreWorking, type InsightEvidence } from "./insight.ts";
import { computeMastery, conceptLevel, type Grader } from "./mastery.ts";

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

describe("what is left to the next level (GI2, D126)", () => {
  const DAY = 24 * 60 * MINUTE;
  const check = (session: string, scores: number[], at = DAY0): InsightEvidence[] =>
    scores.map((score, i) => answer(score, at + i * MINUTE, "llm", { kind: "explain", artifactRef: `check:${session}:${i}` }));
  const practice = (score: number, at: number) => answer(score, at, "deterministic", { artifactRef: `item:p${at}` });
  const sizes = new Map([["s1", 3]]);
  const stepOf = (evidence: InsightEvidence[], now: number) => nextStep(evidence, conceptLevel(evidence, { checkSizes: sizes }), sizes, new Date(now));

  it("to Proficient: the score, whether there is enough work behind it, and a lesson's check begun and not finished", () => {
    expect(stepOf([], DAY0)).toBeNull();
    const begun = check("s1", [0.9, 0.6]);
    expect(stepOf(begun, DAY0 + DAY)).toMatchObject({ to: "proficient", enoughEvidence: false, openCheck: { answered: 2, total: 3, passable: true } });
    // Answers so far that keep a finished check under 80% whatever comes next.
    expect(stepOf(check("s1", [0.3, 0.3]), DAY0 + DAY)).toMatchObject({ openCheck: { answered: 2, passable: false } });
    // A lesson no longer open (not among the open checks) has no check to finish.
    expect(nextStep(begun, conceptLevel(begun), new Map(), new Date(DAY0 + DAY))).toMatchObject({ openCheck: null });
    // Finished under 80%: no check left open; the score falls short.
    const low = check("s1", [0.9, 0.5, 0.6]);
    const step = stepOf(low, DAY0 + DAY);
    expect(step).toMatchObject({ to: "proficient", openCheck: null });
    expect(step!.to === "proficient" && step!.estimate).toBeLessThan(0.8);
  });

  it("to Mastered: practise it, then two good answers from the second calendar day after it became proficient", () => {
    const passed = check("s1", [0.9, 0.9, 0.9]);
    const proficientAt = new Date(DAY0 + 2 * MINUTE).toISOString();
    expect(stepOf(passed, DAY0 + DAY)).toEqual({ to: "mastered", since: proficientAt, practised: false, recallFrom: recallFrom(proficientAt).toISOString(), laterAnswers: 0, laterAverage: null });
    // Two calendar days later, at local midnight.
    const from = recallFrom(proficientAt);
    expect(from.getHours()).toBe(0);
    expect(Math.round((from.getTime() - new Date(new Date(proficientAt).setHours(0, 0, 0, 0)).getTime()) / DAY)).toBe(2);
    const practised = [...passed, practice(1, DAY0 + 60 * MINUTE)];
    expect(stepOf(practised, DAY0 + DAY)).toMatchObject({ practised: true, laterAnswers: 0 });
    // One answer since that day, then a second that falls short: the latest two's average says how far.
    const one = [...practised, practice(0.9, from.getTime() + 60 * MINUTE)];
    expect(stepOf(one, from.getTime() + DAY)).toMatchObject({ practised: true, laterAnswers: 1, laterAverage: 0.9 });
    const short = [...one, answer(0.5, from.getTime() + 2 * 60 * MINUTE, "llm")];
    expect(stepOf(short, from.getTime() + DAY)).toMatchObject({ laterAnswers: 2, laterAverage: 0.7 });
    // Self-rated flashcards and reveals don't count as later recall.
    const cards = [...practised, answer(1, from.getTime() + MINUTE, "self", { kind: "review" }), answer(0, from.getTime() + 2 * MINUTE, "deterministic", { kind: "revealed", artifactRef: "item:r" })];
    expect(stepOf(cards, from.getTime() + DAY)).toMatchObject({ laterAnswers: 0 });
  });

  it("mastered: nothing left", () => {
    const passed = check("s1", [0.9, 0.9, 0.9]);
    const from = recallFrom(new Date(DAY0 + 2 * MINUTE).toISOString()).getTime();
    const done = [...passed, practice(1, DAY0 + 60 * MINUTE), answer(0.9, from + 60 * MINUTE), answer(1, from + 61 * MINUTE)];
    expect(stepOf(done, from + DAY)).toEqual({ to: null, since: new Date(from + 61 * MINUTE).toISOString() });
  });
});

describe("mix-ups that come back across concepts (GI4)", () => {
  const row = (description: string, conceptId: string) => ({ description, conceptId, concept: `Concept ${conceptId}`, goal: "Calculus", goalSlug: "calculus" });

  it("groups mix-ups worded alike on two or more concepts; one concept's alone isn't recurring", () => {
    const groups = recurringMixUps([
      row("forgets to multiply by the inner derivative", "a"),
      row("thinks a limit is the value at the point", "a"),
      row("Forgets to multiply by the derivative of the inner function", "b"),
      row("treats the limit as the value at the point", "c"),
      row("drops units in the answer", "c"),
      row("forgets to multiply by the inner derivative again", "a"),
    ]);
    expect(groups.map((g) => g.concepts.map((c) => c.id))).toEqual([["a", "b"], ["a", "c"]]);
    expect(groups[0]!.description).toBe("forgets to multiply by the inner derivative");
    expect(groups[1]!.concepts[1]!.description).toBe("treats the limit as the value at the point");
  });

  it("doesn't group mix-ups that share only a word or two of many", () => {
    expect(recurringMixUps([row("confuses the mean with the median of a skewed sample", "a"), row("confuses velocity with acceleration on a graph", "b")])).toEqual([]);
  });
});

describe("mix-ups worded the same (GI4)", () => {
  it("group even when short", () => {
    const row = (description: string, conceptId: string) => ({ description, conceptId, concept: conceptId, goal: "g", goalSlug: "g" });
    expect(recurringMixUps([row("Sign errors", "a"), row("sign errors", "b")]).map((g) => g.concepts.length)).toEqual([2]);
  });
});

describe("a concept's history (GI5)", () => {
  const DAY = 24 * 60 * MINUTE;
  const check = (scores: number[], at: number): InsightEvidence[] => scores.map((score, i) => answer(score, at + i * MINUTE, "llm", { kind: "explain", artifactRef: `check:s1:${i}` }));
  const practice = (score: number, at: number) => answer(score, at, "deterministic", { artifactRef: `item:p${at}` });
  const sizes = { checkSizes: new Map([["s1", 2]]) };

  it("gives its score at each moment and the moments it became Proficient, Mastered, and dropped a level", () => {
    const from = recallFrom(new Date(DAY0 + MINUTE).toISOString()).getTime();
    const evidence = [
      ...check([0.9, 0.9], DAY0),
      practice(1, DAY0 + 60 * MINUTE),
      answer(0.9, from + 60 * MINUTE, "deterministic"),
      answer(1, from + 61 * MINUTE, "deterministic"),
      // Then it falls apart: checked problems wrong, again and again.
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => answer(0, from + DAY + k * MINUTE, "deterministic")),
    ];
    const h = conceptHistory(evidence, sizes);
    expect(h.points.length).toBe(evidence.length);
    expect(h.points[0]).toMatchObject({ estimate: expect.closeTo(0.9, 10), level: null, scores: [0.9] });
    expect(h.changes.map((c) => [c.from, c.to])).toEqual([[null, "proficient"], ["proficient", "mastered"], ["mastered", "proficient"], ["proficient", null]]);
    expect(h.changes[0]!.ts).toBe(new Date(DAY0 + MINUTE).toISOString());
    // The level at the end is the one the concept has.
    expect(h.points.at(-1)!.level).toBe(conceptLevel(evidence, sizes).level);
  });

  it("marks a placement by the starting-point check, a moment with no answer", () => {
    const placedAt = new Date(DAY0).toISOString();
    const h = conceptHistory([answer(1, DAY0 + DAY)], { placedAt });
    expect(h.points[0]).toMatchObject({ ts: placedAt, estimate: null, level: "proficient", scores: [] });
    expect(h.changes).toEqual([{ ts: placedAt, from: null, to: "proficient" }]);
  });
});
