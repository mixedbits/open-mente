import { describe, expect, it } from "vitest";
import { applyChange, CHANGE_FENCE, holdBackChange, readChange, splitReply, type LessonChange } from "./lesson-change.ts";
import type { VerifiedLesson } from "./lesson.ts";

const LESSON = {
  title: "Fractions",
  intro: "A fraction is a part of a whole.",
  sections: [{ heading: "Halves", body: "Cut a pizza into two equal parts." }],
  workedExamples: [{ problem: "What is 1/2 of 8?", steps: "Split 8 into two equal parts: 4.", answer: "4", check: "8/2", variables: [], verified: true }],
  keyIdeas: ["Equal parts."],
  commonMistakes: [],
  cards: [{ front: "Half?", back: "One of two equal parts." }],
  tooBig: null,
  checkQuestions: [{ kind: "problem", question: "What is 1/2 of 10?", rubric: ["5"], answer: "5", verified: true }],
} as VerifiedLesson;

const change = (ops: unknown[]): LessonChange => readChange(JSON.stringify({ summary: "A change", ops }))!;

describe("the change block in a streamed reply", () => {
  it("is held back from the page, even when its fence comes in pieces", () => {
    const shown: string[] = [];
    const words = holdBackChange((d) => shown.push(d));
    const reply = `Done: simpler now.\n${CHANGE_FENCE}\n{"summary": "x"}\n\`\`\``;
    for (const piece of reply.match(/[\s\S]{1,3}/g)!) words.push(piece);
    words.flush();
    expect(shown.join("")).toBe("Done: simpler now.\n");
  });

  it("passes on what it held back when no block came", () => {
    const shown: string[] = [];
    const words = holdBackChange((d) => shown.push(d));
    words.push("A code fence: ``");
    words.flush();
    expect(shown.join("")).toBe("A code fence: ``");
  });

  it("splits the words from the block", () => {
    expect(splitReply(`Words.\n${CHANGE_FENCE}\n{}`)).toEqual({ prose: "Words.", block: "\n{}" });
    expect(splitReply("Only words.")).toEqual({ prose: "Only words.", block: null });
  });
});

describe("a change applied to the lesson's text", () => {
  it("never reaches the check questions: there is no operation for them", () => {
    expect(readChange(JSON.stringify({ summary: "x", ops: [{ op: "checkQuestions", items: ["easier"] }] }))).toBeNull();
    const applied = applyChange(LESSON, change([{ op: "remove", id: "q1" }]));
    expect(applied.refused).toEqual(["there is no q1 to remove"]);
    expect(applied.lesson).toBe(LESSON);
  });

  it("changes a worked example's problem only by writing the example again", () => {
    const applied = applyChange(LESSON, change([{ op: "edit", part: "e1.problem", find: "8", replace: "10" }]));
    expect(applied.refused).toEqual(["e1.problem can't be edited that way"]);
  });

  it("keeps one section at least, and puts a new one where it is asked for", () => {
    expect(applyChange(LESSON, change([{ op: "remove", id: "s1" }])).refused).toEqual(["a lesson keeps at least one section"]);
    const added = applyChange(LESSON, change([{ op: "section", after: "start", heading: "Wholes", body: "A whole is everything there is." }]));
    expect(added.lesson.sections.map((s) => s.heading)).toEqual(["Wholes", "Halves"]);
  });

  it("marks a new or changed example to be proved, and a typo fixed in place", () => {
    const applied = applyChange(LESSON, change([{ op: "edit", part: "s1.body", find: "pizza", replace: "pie" }, { op: "example", problem: "What is 1/2 of 6?", steps: "Split 6 in two: 3.", answer: "3", check: "6/2" }]));
    expect(applied.lesson.sections[0]!.body).toBe("Cut a pie into two equal parts.");
    expect([...applied.fresh.keys()].map((e) => e.problem)).toEqual(["What is 1/2 of 6?"]);
    expect(applied.lesson.checkQuestions).toBe(LESSON.checkQuestions);
  });
});
