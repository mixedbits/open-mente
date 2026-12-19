import { describe, expect, it } from "vitest";
import type { ConceptReport, ReportCard } from "../api.ts";
import { effortText, objectivesText, passedByText, questionLine } from "./cardText.ts";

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
  it("counts the objectives shown, and says nothing for lessons that named none", () => {
    expect(objectivesText(concept({ objectives: [{ text: "a", shown: true }, { text: "b", shown: false }] }))).toBe("1 of 2 objectives shown");
    expect(objectivesText(concept({}))).toBeNull();
  });

  it("adds up the effort over the milestone", () => {
    expect(effortText(card([concept({}), concept({ lessons: 2, practice: 6, minutes: 50 })]))).toBe("3 lessons (about 75 minutes in them) and 10 practice answers");
    expect(effortText(card([concept({ minutes: 100 })]))).toBe("1 lesson (about 1.7 hours in them) and 4 practice answers");
  });

  it("says how it was passed", () => {
    expect(passedByText(card([]))).toMatch(/^Passed on .*: every concept was already proficient or placed out of\.$/);
    expect(passedByText(card([], { passedBy: "checkpoint", checkpoint: { score: 0.85, concepts: [], missed: [] } }))).toMatch(/^Passed on .* at its checkpoint\.$/);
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
