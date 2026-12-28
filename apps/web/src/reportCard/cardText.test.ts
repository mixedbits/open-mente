import { describe, expect, it } from "vitest";
import type { ConceptReport, ReportCard } from "../api.ts";
import { effortText, objectivesText, passedByText, questionLine, tutorComment, TUTOR_COMMENT_NOTE } from "./cardText.ts";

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

  it("writes the tutor's comment from the card: what went well and what to practice, with no model call", () => {
    const next = { to: "mastered" as const, since: "2026-12-14T10:00:00Z", practised: false, recallFrom: "2026-12-16T00:00:00Z", laterAnswers: 0, laterAverage: null };
    const strong = card([concept({ title: "Limits", level: "mastered", score: 0.95 }), concept({ title: "Continuity", score: 0.82, next })]);
    const said = tutorComment(strong);
    expect(said.wentWell).toBe("Limits mastered; Continuity proficient.");
    expect(said.practice).toMatch(/^Continuity: to master it: practice it, then two good answers on or after /);
    // The same card reads the same way every time.
    expect(tutorComment(strong)).toEqual(said);
    expect(TUTOR_COMMENT_NOTE).toBe("Written from what is recorded on the card; no model is called.");

    // Fixed mix-ups and objectives shown are part of what went well.
    const withExtras = card([
      concept({
        title: "Limits",
        level: "mastered",
        score: 0.95,
        mixUpsFixed: ["sign of the limit"],
        objectives: [{ text: "a", shown: true }, { text: "b", shown: false }],
      }),
    ]);
    expect(tutorComment(withExtras).wentWell).toBe("Limits mastered; 1 mix-up fixed; 1 of 2 objectives shown.");
  });

  it("names a slipping or dipping concept to review first, and leaves it out of what went well", () => {
    const down = {
      points: [
        { ts: "2026-12-12T10:00:00Z", estimate: 0.92, level: "mastered" as const, scores: [0.92] },
        { ts: "2026-12-14T10:00:00Z", estimate: 0.69, level: "mastered" as const, scores: [0.69] },
      ],
      changes: [],
    };
    const slipped = card([concept({ title: "Limits", level: "mastered", score: 0.69, history: down }), concept({ title: "Continuity", level: "mastered", score: 0.94 })]);
    expect(tutorComment(slipped)).toEqual({
      wentWell: "Continuity mastered.",
      practice: "Limits: review it; good answers bring your score back over 80%.",
    });
    const dipping = card([
      concept({
        id: "a",
        title: "Derivatives",
        level: "mastered",
        score: 0.82,
        history: {
          points: [
            { ts: "2026-12-12T10:00:00Z", estimate: 0.93, level: "mastered", scores: [0.93] },
            { ts: "2026-12-14T10:00:00Z", estimate: 0.82, level: "mastered", scores: [0.82] },
          ],
          changes: [],
        },
      }),
    ]);
    expect(tutorComment(dipping).wentWell).toBe("Derivatives at 82%.");
    expect(tutorComment(dipping).practice).toBe("Derivatives: review it; your score fell from 93% to 82%.");
  });

  it("adds an open mix-up and slips to what to practice, and what to do when all is mastered", () => {
    const open = card([concept({ level: "mastered", score: 0.95, mixUpsOpen: ["one-sided limits"], slips: 2 })]);
    expect(tutorComment(open).practice).toBe("Clear the mix-up still open on Limits; slow down and check each step.");
    const twoOnOne = card([concept({ level: "mastered", score: 0.95, mixUpsOpen: ["one-sided limits", "limit at a point"] })]);
    expect(tutorComment(twoOnOne).practice).toBe("Clear the 2 mix-ups still open on Limits.");
    const oneOnEach = card([
      concept({ level: "mastered", score: 0.95, mixUpsOpen: ["one-sided limits"] }),
      concept({ id: "c2", title: "Continuity", level: "mastered", score: 0.9, mixUpsOpen: ["continuity means no holes"] }),
    ]);
    expect(tutorComment(oneOnEach).practice).toBe("Clear the 2 mix-ups still open on Limits and Continuity.");
    const allMastered = card([concept({ level: "mastered", score: 0.95 }), concept({ id: "c2", title: "Continuity", level: "mastered", score: 0.9 })]);
    expect(tutorComment(allMastered)).toEqual({
      wentWell: "Limits and Continuity mastered.",
      practice: "All concepts are mastered: keep them fresh with your reviews.",
    });
    const placed = card([concept({ placed: true, score: 0.9 })]);
    expect(tutorComment(placed)).toEqual({
      wentWell: "Limits placed out.",
      practice: "Limits: show it holds up, in a lesson or in practice.",
    });
  });

  it("says no concepts are recorded on an empty card, not that all are mastered", () => {
    expect(tutorComment(card([]))).toEqual({
      wentWell: "You passed the milestone.",
      practice: "No concepts are recorded for this milestone.",
    });
  });
});
