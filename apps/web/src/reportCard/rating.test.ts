import { describe, expect, it } from "vitest";
import type { ConceptReport, ReportCard } from "../api.ts";
import { cardCounts, cardRating, directionOf, directionText, nextText, trendOf, warningOf } from "./rating.ts";

const PASSED = "2026-12-19T12:00:00Z";
const DAY = 24 * 60 * 60 * 1000;

/** Scored moments, oldest first, each `daysBefore` the pass. */
const moments = (...m: [daysBefore: number, estimate: number][]) => ({
  points: m.map(([daysBefore, estimate]) => ({ ts: new Date(new Date(PASSED).getTime() - daysBefore * DAY).toISOString(), estimate, level: null, scores: [estimate] })),
  changes: [],
});

const concept = (more: Partial<ConceptReport>): ConceptReport => ({
  id: "c",
  title: "Limits",
  level: "proficient",
  score: 0.84,
  next: null,
  placed: false,
  objectives: [],
  mixUpsFixed: [],
  mixUpsOpen: [],
  slips: 0,
  lessons: 1,
  practice: 4,
  minutes: 25,
  history: { points: [], changes: [] },
  ...more,
});
const card = (concepts: ConceptReport[], more: Partial<ReportCard> = {}): ReportCard => ({
  milestoneTitle: "Derivatives",
  goalStatement: "Calculus",
  learnerName: "Maya",
  passedAt: PASSED,
  passedBy: "checkpoint",
  checkpoint: { score: 0.83, concepts: [], missed: [] },
  concepts,
  ...more,
});

describe("a report card's ratings (GI6f)", () => {
  it("rates the milestone in a word: Strong, Solid or Shaky", () => {
    const mastered = concept({ level: "mastered", score: 0.95 });
    const proficient = concept({ level: "proficient", score: 0.85 });
    expect(cardRating(card([mastered, proficient]))).toBe("Strong");
    expect(cardRating(card([mastered, proficient, proficient]))).toBe("Solid");
    expect(cardRating(card([mastered, concept({ level: "mastered", score: 0.69 })]))).toBe("Shaky");
    expect(cardRating(card([mastered, concept({ level: null, score: 0.5 })]))).toBe("Shaky");
  });

  it("reads a concept's status from its score and its direction together, so they never disagree", () => {
    const trend = (more: Partial<ConceptReport>) => trendOf(concept(more), PASSED);
    // Under 80% and not climbing: slipping, falling or steady, or with nothing to compare.
    expect(trend({ level: "mastered", score: 0.69, history: moments([2, 0.92], [1, 0.69]) })).toBe("slipping");
    expect(trend({ level: "proficient", score: 0.7, history: moments([2, 0.72], [1, 0.7]) })).toBe("slipping");
    expect(trend({ level: "mastered", score: 0.79 })).toBe("slipping");
    // Under 80% and climbing: recovering.
    expect(trend({ level: "mastered", score: 0.69, history: moments([2, 0.53], [1, 0.69]) })).toBe("recovering");
    // At 80% or more but down five points or more: dipping; four, holding.
    expect(trend({ level: "proficient", score: 0.81, history: moments([2, 0.88], [1, 0.81]) })).toBe("dipping");
    expect(trend({ level: "proficient", score: 0.84, history: moments([2, 0.88], [1, 0.84]) })).toBeNull();
    expect(trend({ level: "mastered", score: 0.8 })).toBeNull();
    // Shown as 80%: not under it.
    expect(trend({ level: "proficient", score: 0.796, history: moments([2, 0.79], [1, 0.796]) })).toBeNull();
    // No level, or placed with no work since: no status.
    expect(trend({ level: null, score: 0.5 })).toBeNull();
    expect(trend({ level: "proficient", placed: true, score: 0.6 })).toBeNull();
  });

  it("is Solid, not Strong, with a concept dipping, and Shaky with one recovering", () => {
    const mastered = concept({ level: "mastered", score: 0.95 });
    expect(cardRating(card([mastered, concept({ level: "mastered", score: 0.82, history: moments([2, 0.93], [1, 0.82]) })]))).toBe("Solid");
    expect(cardRating(card([mastered, concept({ level: "mastered", score: 0.69, history: moments([2, 0.53], [1, 0.69]) })]))).toBe("Shaky");
  });

  it("gives the direction against five moments back or a week back, whichever is nearer the pass", () => {
    // Seven moments over two days: five moments back is the second.
    const recent = moments([2, 0.4], [2, 0.92], [1.5, 0.9], [1.2, 0.8], [1, 0.75], [0.5, 0.7], [0.1, 0.69]);
    expect(directionOf(concept({ score: 0.69, history: recent }), PASSED)).toEqual({ way: "down", now: 69, from: 92 });
    // A moment a week back is nearer than five moments back.
    const spread = moments([20, 0.3], [19, 0.4], [18, 0.5], [10, 0.6], [8, 0.64], [7.5, 0.66], [3, 0.75]);
    expect(directionOf(concept({ score: 0.81, history: spread }), PASSED)).toEqual({ way: "up", now: 81, from: 66 });
    // Fewer than five: the first.
    expect(directionOf(concept({ score: 0.96, history: moments([3, 0.94], [1, 0.96]) }), PASSED)).toEqual({ way: "steady", now: 96, from: 94 });
    expect(directionOf(concept({ score: 0.96, history: moments([1, 0.96]) }), PASSED)).toBeNull();
  });

  it("counts a change of five points as a move, and four as steady", () => {
    expect(directionOf(concept({ score: 0.85, history: moments([2, 0.8], [1, 0.85]) }), PASSED)?.way).toBe("up");
    expect(directionOf(concept({ score: 0.84, history: moments([2, 0.8], [1, 0.84]) }), PASSED)?.way).toBe("steady");
    expect(directionOf(concept({ score: 0.75, history: moments([2, 0.8], [1, 0.75]) }), PASSED)?.way).toBe("down");
  });

  it("writes the direction with an arrow, and the score alone when there is nothing to compare", () => {
    expect(directionText(concept({ score: 0.69, history: moments([2, 0.92], [1, 0.69]) }), PASSED)).toBe("↓ 69% (from 92%)");
    expect(directionText(concept({ score: 0.81, history: moments([2, 0.64], [1, 0.81]) }), PASSED)).toBe("↑ 81% (from 64%)");
    expect(directionText(concept({ score: 0.96, history: moments([2, 0.95], [1, 0.96]) }), PASSED)).toBe("→ 96%");
    expect(directionText(concept({ score: 0.9 }), PASSED)).toBe("90%");
    expect(directionText(concept({ score: null }), PASSED)).toBe("—");
    // A placement's score is the starting-point check's: not shown as the concept's.
    expect(directionText(concept({ placed: true, score: 0.72, history: moments([2, 0.85], [1, 0.72]) }), PASSED)).toBe("Placed out");
  });

  it("says what moves each concept up next", () => {
    expect(nextText(concept({ level: "mastered", score: 0.69 }), PASSED)).toMatch(/^Review it/);
    expect(nextText(concept({ level: "mastered", score: 0.94 }), PASSED)).toBe("Mastered: keep it fresh with your reviews");
    expect(nextText(concept({ level: "proficient", placed: true, score: null }), PASSED)).toBe("Show it holds up, in a lesson or in practice");
    const next = { to: "mastered" as const, since: "2026-12-18T10:00:00Z", practised: true, recallFrom: "2026-12-21T00:00:00Z", laterAnswers: 0, laterAverage: null };
    expect(nextText(concept({ level: "proficient", score: 0.96, next }), PASSED)).toMatch(/^Practised: now two good answers on or after /);
  });

  it("reads the Derivatives card as it was: Limits recovering from 53% to 69%, two concepts dipping, Shaky", () => {
    const derivatives = card([
      concept({ title: "Limits and continuity", level: "mastered", score: 0.69, history: moments([6, 0.53], [3, 0.6], [1, 0.69]) }),
      concept({ title: "The derivative", level: "proficient", score: 0.81, history: moments([3, 0.88], [1, 0.81]) }),
      concept({ title: "Chain rule", level: "mastered", score: 0.94, history: moments([3, 0.93], [1, 0.94]) }),
      concept({ title: "Linear approximation", level: "proficient", score: 0.82, history: moments([3, 0.93], [1, 0.82]) }),
      concept({ title: "Extrema", level: "proficient", score: 0.96, history: moments([3, 0.95], [1, 0.96]) }),
    ]);
    expect(cardRating(derivatives)).toBe("Shaky");
    expect(cardCounts(derivatives)).toBe("Checkpoint 83% · 2 mastered · 3 proficient · 1 recovering · 2 dipping");
    expect(warningOf(derivatives.concepts[0]!, PASSED)).toEqual({ trend: "recovering", text: "by the pass, your answers had climbed from 53% to 69%, still under 80%. A few more good answers bring it back." });
    expect(nextText(derivatives.concepts[0]!, PASSED)).toBe("Keep going: a few more good answers bring it back over 80%");
    // Falling to 69%: slipping, and the warning says so.
    const slipped = concept({ level: "mastered", score: 0.69, history: moments([6, 0.92], [1, 0.69]) });
    expect(warningOf(slipped, PASSED)).toEqual({ trend: "slipping", text: "by the pass, your answers had fallen from 92% to 69%. A short review keeps it mastered." });
    expect(warningOf(derivatives.concepts[1]!, PASSED)).toBeNull();
    // Nothing to compare: no claim about climbing.
    expect(warningOf(concept({ level: "proficient", score: 0.72 }), PASSED)?.text).toBe("by the pass, your recent answers were at 72%. A short review keeps it proficient.");
  });
});
