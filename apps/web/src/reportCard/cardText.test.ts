import { describe, expect, it } from "vitest";
import type { ConceptReport, ReportCard } from "../api.ts";
import { effortText, keepPractising, levelText, levelWhy, objectivesText, passedByText, questionLine, scoreText, wentWellText } from "./cardText.ts";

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

  it("says why each concept has its level, with the day from its history", () => {
    const history = {
      points: [],
      changes: [
        { ts: "2026-12-10T10:00:00Z", from: null, to: "proficient" as const },
        { ts: "2026-12-12T10:00:00Z", from: "proficient" as const, to: "mastered" as const },
      ],
    };
    const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    expect(levelWhy(concept({ level: "mastered", score: 0.9, history }))).toBe(`Since ${day("2026-12-12T10:00:00Z")} · Practised, then answered well again two or more days later`);
    expect(levelWhy(concept({ level: "proficient", score: 0.96, history: { points: [], changes: history.changes.slice(0, 1) } }))).toMatch(/^Since .* · Not mastered yet: that takes practice, then good answers two or more days later$/);
    expect(levelWhy(concept({ level: null, score: 0.5 }))).toBe("Not at 80% yet");
    // At the mark on too few answers: no level, and it isn't said to be under 80%.
    expect(levelWhy(concept({ level: null, score: 1 }))).toMatch(/^Good answers, but too few yet/);
    expect(levelWhy(concept({ placed: true }))).toBe("From your starting-point check");
  });

  it("a mastered concept whose recent answers slipped under 80% is said to have, left out of what went well, and given to review", () => {
    const slipped = concept({ title: "Limits", level: "mastered", score: 0.69 });
    expect(levelWhy(slipped)).toBe("Practised, then answered well again two or more days later. Your recent answers have slipped");
    const both = card([slipped, concept({ title: "Continuity", level: "mastered", score: 0.94 })]);
    expect(wentWellText(both)).toBe("Continuity: mastered.");
    expect(keepPractising(both)).toEqual([{ title: "Limits", text: expect.stringMatching(/^Review it: your recent answers are at 69%\./) }]);
  });

  it("puts a checkpoint question on one line: a formula shown apart drawn in it, one cut short dropped", () => {
    expect(questionLine("Use $$E = \\frac{p}{q}$$ to estimate.\n\nGive $2\\%$.")).toBe("Use $E = \\frac{p}{q}$ to estimate. Give $2\\%$.");
    expect(questionLine("At $p = 75$, use $E = \\frac{p}{q}…")).toBe("At $p = 75$, use…");
    expect(questionLine("Solve $$x^2 + 2x + 1 = 0 and then…")).toBe("Solve…");
    expect(questionLine("It costs \\$5 at $p$.")).toBe("It costs \\$5 at $p$.");
    // A price in a question not cut short stays.
    expect(questionLine("A pen costs $3. How much do 4 pens cost?")).toBe("A pen costs $3. How much do 4 pens cost?");
  });
});
