import { describe, expect, it } from "vitest";
import type { Goal } from "../state/store.ts";
import { COURSE_DESCRIPTION, isRefresher, listsUnits, PLANNER_SYSTEM, plannerUserPrompt, REFRESHER, UNKNOWN_START } from "./prompt.ts";

const BASE: Goal = {
  id: "g", learnerId: "l", slug: "g", kind: "course", statement: "Give me a refresher on Biochemistry", why: "I want pass a quck review course.", deadline: null, weeklyHours: 2,
  selfEstimate: null, selfEstimateNote: null, targetLevel: "working", targetNote: null, mode: "relaxed",
  integrity: "feedback", language: "en", status: "active", createdAt: "", updatedAt: "",
};

/** The syllabus of the biochemistry course the planner was given, as it was pasted: a description, not units. */
const DESCRIPTION = `Course Description
This course focuses on contributions of biochemistry toward an understanding of the structure and functioning of organisms, tissues, and cells. Topics include:

Chemistry and functions of constituents of cells and tissues and the chemical and physical-chemical basis for the structures of nucleic acids, proteins, and carbohydrates.
Basic enzymology and biochemical reaction mechanisms involved in macromolecular synthesis and degradation, signaling, transport, and movement. General metabolism of carbohydrates, fats, and nitrogen-containing materials such as amino acids, proteins, and related compounds.`;

const UNITS = `Unit 1: Amino acids and proteins
Unit 2: Enzymes
Unit 3: Carbohydrates
Unit 4: Lipids and membranes`;

const promptFor = (goal: Partial<Goal>, syllabus: string | null = DESCRIPTION) =>
  plannerUserPrompt({ goal: { ...BASE, ...goal }, profile: { name: null, language: "en", timezone: "America/Los_Angeles", slots: [] } as never, sources: syllabus ? [{ kind: "syllabus", title: "Course syllabus", text: syllabus }] : [] });

describe("rules that fit the goal (PO2)", () => {
  it("plans the biochemistry refresher as a refresher, from a course description, with no time zone", () => {
    const prompt = promptFor({});
    expect(prompt).toContain(REFRESHER);
    expect(prompt).not.toContain(UNKNOWN_START);
    expect(prompt).toContain(COURSE_DESCRIPTION);
    expect(prompt).not.toMatch(/time zone|Los_Angeles/);
  });

  it("knows a refresher by the learner's words", () => {
    const asks = (statement: string, extra: Partial<Goal> = {}) => isRefresher({ ...BASE, why: null, statement, ...extra });
    for (const s of ["Brush up on organic chemistry", "Review calculus before my exam", "Revisit linear algebra", "I need to relearn statistics", "Refreshing my Spanish"]) expect(asks(s)).toBe(true);
    for (const s of ["Refresh calculus", "A quick review of statistics", "Take a review course in chemistry", "Prepare by reviewing for my exam in physics"]) expect(asks(s)).toBe(true);
    for (const s of [
      "Learn biochemistry", "Write a literature review", "Pass peer review for my paper", "Pass peer-review for my paper", "Learn code review practices", "Learn how to do a code-review",
      "Learn to review contracts as a paralegal", "Be able to review ML papers", "Pass a design review", "Get ready for my annual review at work", "Publish in the Review of Economic Studies",
    ]) expect(asks(s)).toBe(false);
    // Said to be new to it: not a refresher, whatever the words.
    expect(asks("Review calculus", { selfEstimate: "new" })).toBe(false);
  });

  it("keeps the unknown start for a first course, and no line for a starting point given", () => {
    expect(promptFor({ statement: "Learn biochemistry", why: null })).toContain(UNKNOWN_START);
    const given = promptFor({ statement: "Learn biochemistry", why: null, selfEstimate: "some" });
    expect(given).not.toContain(UNKNOWN_START);
    expect(given).not.toContain(REFRESHER);
  });

  it("holds a syllabus that lists its units to them, without the course-description line", () => {
    expect(listsUnits(UNITS)).toBe(true);
    expect(listsUnits("1. Proteins\n2. Enzymes\n3. Metabolism")).toBe(true);
    expect(listsUnits("- Proteins\n- Enzymes\n- Metabolism")).toBe(true);
    for (const list of ["I. Proteins\nII. Enzymes\nIII. Metabolism", "1 Introduction\n2 Proteins\n3 Enzymes", "1.1 Proteins\n1.2 Enzymes\n2.1 Glycolysis", "| 1 | Proteins |\n| 2 | Enzymes |\n| 3 | Lipids |", "Sept 5  Proteins (Ch 1)\nSept 12  Enzymes (Ch 2)\nSept 19  Lipids (Ch 3)", "Proteins\nEnzymes\nMetabolism"]) {
      expect(listsUnits(list)).toBe(true);
    }
    expect(listsUnits(DESCRIPTION)).toBe(false);
    expect(promptFor({}, UNITS)).not.toContain(COURSE_DESCRIPTION);
    expect(promptFor({}, null)).not.toContain(COURSE_DESCRIPTION);
    expect(promptFor({ kind: "competence" })).not.toContain(COURSE_DESCRIPTION);
  });

  it("asks for as few concepts as cover the goal", () => {
    expect(PLANNER_SYSTEM).toContain("Use as few as cover the goal at its target level");
  });
});
