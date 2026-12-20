import { describe, expect, it } from "vitest";
import type { ConceptView, NextStep } from "../api.ts";
import { conceptProgress } from "./conceptText.ts";
import { dayWithWeekday, nextStepText, pageNextStep } from "./nextStep.ts";

const NOW = new Date("2026-12-15T12:00:00Z");
const THURSDAY = new Date(2026, 11, 17).toISOString();
const SUNDAY = new Date(2026, 11, 13).toISOString();
const mastered = (over: Partial<Extract<NextStep, { to: "mastered" }>>): NextStep => ({ to: "mastered", since: SUNDAY, practised: true, recallFrom: THURSDAY, laterAnswers: 0, laterAverage: null, ...over });

const concept = (status: ConceptView["status"], nextStep: NextStep | null, more: Partial<ConceptView> = {}): ConceptView => ({
  id: "c",
  title: "c",
  masteryCriteria: "x",
  prereqs: [],
  status,
  mastery: { estimate: 0.71, confidence: 0.4, evidenceCount: 4 },
  lessons: 1,
  nextStep,
  ...more,
});

describe("what is left to the next level (GI2)", () => {
  it("to Proficient: finish the lesson's check, raise the score, or back it with more graded work", () => {
    const open = { answered: 2, total: 3, passable: true };
    expect(nextStepText({ to: "proficient", estimate: 0.84, enoughEvidence: false, openCheck: open })).toBe("Your score is 84%: finish this lesson's check (2 of 3 answered) at 80% or more");
    expect(nextStepText({ to: "proficient", estimate: 0.71, enoughEvidence: false, openCheck: open })).toBe("Your score is 71% (80% for proficient): finish this lesson's check (2 of 3 answered), answering well");
    // A check that can't reach 80% any more isn't offered as the way.
    expect(nextStepText({ to: "proficient", estimate: 0.71, enoughEvidence: false, openCheck: { ...open, passable: false } })).toBe("Your score is 71% (80% for proficient): answer well in a lesson's check or in practice");
    expect(nextStepText({ to: "proficient", estimate: 0.84, enoughEvidence: true, openCheck: null })).toBe("Your score is 84%: one more good answer makes it proficient");
    expect(nextStepText({ to: "proficient", estimate: 0.71, enoughEvidence: false, openCheck: null })).toBe("Your score is 71% (80% for proficient): answer well in a lesson's check or in practice");
    expect(nextStepText({ to: "proficient", estimate: 0.84, enoughEvidence: false, openCheck: null })).toBe("Your score is 84% on little graded work: finish a lesson's check at 80% or more, or keep practising");
  });

  it("to Mastered: practise it, then two good answers on or after the day later recall counts", () => {
    expect(nextStepText(mastered({ practised: false }), NOW)).toBe(`To master it: practise it, then two good answers on or after ${dayWithWeekday(THURSDAY)}`);
    expect(nextStepText(mastered({}), NOW)).toBe(`Practised: now two good answers on or after ${dayWithWeekday(THURSDAY)}`);
    const later = new Date("2026-12-18T12:00:00Z");
    expect(nextStepText(mastered({}), later)).toBe("Practised: now two good answers (80% on average)");
    expect(nextStepText(mastered({ laterAnswers: 1, laterAverage: 0.9 }), later)).toBe("Practised: one more good answer makes it mastered");
    expect(nextStepText(mastered({ laterAnswers: 1, laterAverage: 0.5 }), later)).toBe("Practised: now two good answers in a row (80% on average)");
    expect(nextStepText(mastered({ laterAnswers: 3, laterAverage: 0.65 }), later)).toBe("Practised: your latest two answers average 65%; two good ones in a row make it mastered");
    expect(nextStepText(mastered({ practised: false }), later)).toContain("practise it; two good answers in a row");
  });

  it("to Mastered with the score under 80%: that comes first, whatever the later answers (D164)", () => {
    const later = new Date("2026-12-18T12:00:00Z");
    expect(nextStepText(mastered({ laterAnswers: 2, laterAverage: 0.875, estimate: 0.69 }), later)).toBe("Your score is 69%: Mastered needs 80%. Keep answering well to bring it up");
    expect(nextStepText(mastered({ practised: false, estimate: 0.72 }), later)).toBe("Your score is 72%: Mastered needs 80%. Practise it, answering well, to bring it up");
    // Shown as 80%: the later answers are what's left.
    expect(nextStepText(mastered({ laterAnswers: 1, laterAverage: 0.9, estimate: 0.796 }), later)).toBe("Practised: one more good answer makes it mastered");
  });

  it("mastered: nothing left on the row; its page says since when", () => {
    expect(nextStepText({ to: null, since: SUNDAY })).toBeNull();
    expect(pageNextStep({ to: null, since: SUNDAY })).toContain(`Mastered since ${dayWithWeekday(SUNDAY)}`);
    expect(nextStepText(null)).toBeNull();
  });

  it("says it on the concept's row in place of the same sentence for every concept", () => {
    const begun = concept("in_progress", { to: "proficient", estimate: 0.71, enoughEvidence: false, openCheck: { answered: 2, total: 3, passable: true } });
    expect(conceptProgress(begun)).toEqual({ text: "1 lesson done · Your score is 71% (80% for proficient): finish this lesson's check (2 of 3 answered), answering well", percent: 71 });
    // Without a next step, as before.
    expect(conceptProgress(concept("in_progress", null))!.text).toBe("1 lesson done · your work so far: 71% (80% for proficient)");
    // A proficient row says what is left to master it; a mastered row says nothing (its label does).
    expect(conceptProgress(concept("proficient", mastered({ practised: false })))).toMatchObject({ text: expect.stringMatching(/^To master it: practise it/), percent: null });
    expect(conceptProgress(concept("mastered", { to: null, since: SUNDAY }))).toBeNull();
  });
});
