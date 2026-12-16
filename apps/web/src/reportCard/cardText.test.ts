import { describe, expect, it } from "vitest";
import type { ConceptReport, ReportCard } from "../api.ts";
import { effortText, keepPractising, levelText, objectivesText, passedByText, scoreText, wentWellText } from "./cardText.ts";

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
  ...more,
});
const card = (concepts: ConceptReport[], more: Partial<ReportCard> = {}): ReportCard => ({
  milestoneTitle: "Foundations",
  goalStatement: "Calculus",
  learnerName: "Maya",
  passedAt: "2026-12-14T10:00:00Z",
  passedBy: "placement",
  checkpoint: null,
  concepts,
  ...more,
});

describe("what a report card says (GI6)", () => {
  it("names each concept's level and score as they stood", () => {
    expect(levelText(concept({ level: "mastered" }))).toBe("Mastered");
    expect(levelText(concept({ level: null }))).toBe("In progress");
    expect(levelText(concept({ placed: true, score: null }))).toBe("Placed out");
    expect(scoreText(concept({ score: 0.84 }))).toBe("84%");
    expect(scoreText(concept({ score: null }))).toBe("—");
  });

  it("counts the objectives shown, and says nothing for lessons that named none", () => {
    expect(objectivesText(concept({ objectives: [{ text: "a", shown: true }, { text: "b", shown: false }] }))).toBe("1 of 2 objectives shown");
    expect(objectivesText(concept({}))).toBeNull();
  });

  it("adds up the effort over the milestone", () => {
    expect(effortText(card([concept({}), concept({ lessons: 2, practice: 6, minutes: 50 })]))).toBe("3 lessons (about 75 minutes in them) and 10 practice answers");
    expect(effortText(card([concept({ minutes: 100 })]))).toBe("1 lesson (about 1.7 hours in them) and 4 practice answers");
  });

  it("says what went well, and what to keep practising with what was left to its next level", () => {
    const strong = card([concept({ title: "Limits", level: "mastered", score: 0.95 }), concept({ title: "Continuity", score: 0.82, next: { to: "mastered", since: "2026-12-14T10:00:00Z", practised: false, recallFrom: "2026-12-16T00:00:00Z", laterAnswers: 0, laterAverage: null } })]);
    expect(wentWellText(strong)).toBe("Limits: mastered.");
    const practise = keepPractising(strong);
    expect(practise.map((p) => p.title)).toEqual(["Continuity"]);
    expect(practise[0]!.text.length).toBeGreaterThan(10);
    // Nothing strong: the best score is named.
    expect(wentWellText(card([concept({ score: 0.81 }), concept({ title: "Continuity", score: 0.7 })]))).toBe("Limits, at 81%.");
  });

  it("says how it was passed", () => {
    expect(passedByText(card([]))).toMatch(/^Passed on .*: every concept was already proficient or placed out of\.$/);
    expect(passedByText(card([], { passedBy: "checkpoint", checkpoint: { score: 0.85, concepts: [], missed: [] } }))).toMatch(/with its checkpoint at 85%\.$/);
  });
});
