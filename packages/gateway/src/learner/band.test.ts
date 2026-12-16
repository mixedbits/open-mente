import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { mathUserPrompt } from "../packs/math/prompt.ts";
import { gradeOpenAnswer, tutorSystemPrompt } from "../session/grading.ts";
import { DRAWINGS_HELP } from "../draw/drawings.ts";
import { generateLesson } from "../session/lesson.ts";
import { statePath } from "../state/db.ts";
import { Store, type ConceptView, type Goal } from "../state/store.ts";
import { historyPack } from "../packs/history/pack.ts";
import { sciencePack } from "../packs/science/pack.ts";
import { writingPack, type WritingItem } from "../packs/writing/pack.ts";
import { audienceLines, BANDS, bandOf, gradeLabel, offersTeachBack, readingLevel, tooHard, youngChecksLine, youngPracticeLine } from "./band.ts";

const EASY = "We have a pizza. We cut it in two. Each part is one half. Two halves make one whole. Now cut each half in two. We get four parts. Each part is one quarter. Four quarters make one whole. You can eat one part.";
const HARD =
  "Equivalent fractions represent identical proportional quantities notwithstanding their differing numerators and denominators, a relationship established by multiplying or dividing both components by an identical nonzero integer. Consequently, the transformation preserves the underlying rational magnitude while altering its symbolic representation, which facilitates subsequent arithmetic manipulation involving dissimilar denominators. Understanding this invariance constitutes a foundational prerequisite for proportional reasoning.";

describe("age bands (D100)", () => {
  it("maps a grade to its band; no grade, no band", () => {
    expect([bandOf("K")!.id, bandOf("2")!.id, bandOf("3")!.id, bandOf("5")!.id, bandOf("6")!.id, bandOf("8")!.id, bandOf("9")!.id, bandOf("12")!.id]).toEqual(["k2", "k2", "35", "35", "68", "68", "912", "912"]);
    expect(bandOf(null)).toBeNull();
    expect(BANDS.k2.choiceOptions).toBe(3);
  });

  it("tells writers who they write for, only when there is a grade", () => {
    expect(audienceLines({ audienceGrade: null })).toEqual([]);
    expect(audienceLines({})).toEqual([]);
    const [line] = audienceLines({ audienceGrade: "4" });
    expect(line).toContain("a student in grade 4 (about 9–10 years old)");
    expect(line).toContain("Short, plain sentences.");
    expect(line).toContain("A multiple-choice question has 4 options.");
    expect(audienceLines({ audienceGrade: "K" })[0]).toContain("kindergarten (about 5–6 years old)");
    expect(audienceLines({ audienceGrade: "1" })[0]).toContain("has 3 options");
  });

  it("measures how hard a text reads: English by its reading grade, any language by its sentences", () => {
    const easy = readingLevel(EASY, "en")!;
    const hard = readingLevel(HARD, "en")!;
    expect(easy.grade).toBeLessThan(3);
    expect(hard.grade).toBeGreaterThan(14);
    expect(tooHard(easy, BANDS["35"])).toBe(false);
    expect(tooHard(hard, BANDS["35"])).toBe(true);
    expect(tooHard(hard, BANDS["912"])).toBe(true);
    // Formulas, code and markup aren't prose: they don't make a text read harder.
    const marked = readingLevel(`${EASY}\n\n$$\\frac{1}{2} + \\frac{1}{4} = \\frac{3}{4}$$\n\n- **One half** is $\\frac{1}{2}$.\n\n\`\`\`python\nprint(1/2)\n\`\`\``, "en")!;
    expect(marked.grade).toBeLessThan(3.5);
    // Another language: no reading grade, sentence length only.
    const spanish = readingLevel("Tenemos una pizza. La cortamos en dos. Cada parte es una mitad. Dos mitades hacen un entero. Ahora cortamos cada mitad en dos. Hay cuatro partes. Cada parte es un cuarto.", "es")!;
    expect(spanish.grade).toBeNull();
    expect(tooHard(spanish, BANDS.k2)).toBe(false);
    expect(tooHard({ grade: null, sentenceWords: 30, words: 300 }, BANDS["35"])).toBe(true);
    // Numerals are short words, not free ones: a text full of them isn't measured as easier than it reads.
    const counting = "Count three cats and four dogs. Three and four make seven. Now take two away from seven. Five are left to play. Seven is more than five. Two is less than four.";
    const digits = counting.replace(/three/gi, "3").replace(/four/gi, "4").replace(/seven/gi, "7").replace(/two/gi, "2").replace(/five/gi, "5");
    expect(Math.abs(readingLevel(digits, "en")!.grade! - readingLevel(counting, "en")!.grade!)).toBeLessThan(1.5);
    // A full stop inside a closing quote ends a sentence.
    expect(readingLevel('She said "stop." Then he said "go." We all ran home fast. The dog ran too. It was a fun day for us. We ate a big lunch after. Then we took a long nap.', "en")!.sentenceWords).toBeLessThan(7);
    // Written without spaces between words: not measured, rather than measured wrongly.
    expect(readingLevel("我们有一个比萨。我们把它切成两半。每一半是二分之一。两个一半合成一个整体。现在把每一半再切成两半。我们得到四块。每一块是四分之一。", "zh")).toBeNull();
    // Too little to measure.
    expect(readingLevel("Two halves make a whole.", "en")).toBeNull();
  });
});

describe("a goal's grade", () => {
  let home: string;
  let store: Store;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-band-"));
    store = new Store(statePath(home));
  });
  afterEach(async () => {
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const input = { kind: "competence" as const, statement: "Fractions", weeklyHours: 2, targetLevel: "working" as const, mode: "relaxed" as const, language: "en" };

  it("is its own, else its learner's; the roadmaps made from it keep it", () => {
    store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: "4" });
    const hers = store.createGoal(input);
    expect([hers.grade, hers.audienceGrade]).toEqual([null, "4"]);
    const ahead = store.createGoal({ ...input, statement: "Ratios", grade: "6" });
    expect([ahead.grade, ahead.audienceGrade]).toEqual(["6", "6"]);
    const topic = store.addConcept(ahead.id, { title: "Unit rates", pack: "math", masteryCriteria: "Find a unit rate" });
    expect(store.createSubgoal(topic, null).audienceGrade).toBe("6");
    // The learner moves up a grade: goals without their own follow.
    store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: "5" });
    expect(store.getGoal(hers.id).audienceGrade).toBe("5");
    expect(store.listGoals().map((g) => g.audienceGrade)).toEqual(["5", "6", "6"]);
    // A change to a goal's grade reaches the roadmaps made from it, unless one has a grade of its own.
    const sub = store.listGoals().find((g) => g.statement === "Unit rates")!;
    expect(store.updateGoal(ahead.id, { grade: "7" }).audienceGrade).toBe("7");
    expect(store.getGoal(sub.id).audienceGrade).toBe("7");
    store.updateGoal(sub.id, { grade: "8" });
    store.updateGoal(ahead.id, { grade: "6" });
    expect(store.getGoal(sub.id).audienceGrade).toBe("8");
    store.updateGoal(sub.id, { grade: "6" });
    // It can be set and cleared on the goal.
    expect(store.updateGoal(hers.id, { grade: "3" }).audienceGrade).toBe("3");
    expect(store.updateGoal(hers.id, { grade: null }).audienceGrade).toBe("5");
    // No grade anywhere: nothing is said, as before.
    store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: null });
    expect(store.getGoal(hers.id).audienceGrade).toBeNull();
  });

  it("can be a level past school, kept beside the grade: a college, graduate or adult learner has no age band (D127)", () => {
    const maya = store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: "graduate" });
    expect(maya.grade).toBe("graduate");
    const hers = store.createGoal(input);
    expect([hers.grade, hers.audienceGrade]).toEqual([null, "graduate"]);
    // A goal's own grade or level comes first, either way round.
    expect(store.createGoal({ ...input, statement: "Algebra", grade: "9" }).audienceGrade).toBe("9");
    const course = store.createGoal({ ...input, statement: "Real analysis", grade: "college" });
    expect([course.grade, course.audienceGrade]).toEqual(["college", "college"]);
    // Changing it from a level to a grade and back clears the other.
    expect(store.updateGoal(course.id, { grade: "11" }).grade).toBe("11");
    expect(store.updateGoal(course.id, { grade: "adult" }).grade).toBe("adult");
    expect(store.updateGoal(course.id, { grade: null }).audienceGrade).toBe("graduate");
    store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: "4" });
    expect(store.getGoal(hers.id).audienceGrade).toBe("4");
    // A level has no band: everything banded is written as for no grade; it is said who the lesson is for.
    expect([bandOf("college"), bandOf("graduate"), bandOf("adult")]).toEqual([null, null, null]);
    expect([gradeLabel("college"), gradeLabel("graduate"), gradeLabel("adult"), gradeLabel("7")]).toEqual(["college", "graduate school", "adult learning", "grade 7"]);
    expect(audienceLines({ audienceGrade: "college" })).toEqual(["Who it is for: a college (undergraduate) student."]);
    expect(youngChecksLine({ audienceGrade: "adult" })).toBeNull();
    expect(offersTeachBack({ audienceGrade: "graduate" })).toBe(true);
  });

  it("reaches the problem writers and the tutor", () => {
    store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [], grade: "2" });
    const goal = store.createGoal(input);
    const concept = { title: "Halves", masteryCriteria: "Name a half", openMisconceptions: [] } as unknown as ConceptView;
    expect(mathUserPrompt({ goal, concept, count: 3, difficulty: 1, types: ["numeric"], avoid: [] })).toContain("Who it is for: a student in grade 2");
    expect(tutorSystemPrompt(goal, "Halves", null)).toContain("Who it is for: a student in grade 2");
    expect(tutorSystemPrompt({ ...goal, audienceGrade: null }, "Halves", null)).not.toContain("Who it is for");
    // The worksheet skill (WS5) is the tutor's only where it is given: math and science lessons.
    expect(tutorSystemPrompt(goal, "Halves", null, null, { worksheet: true })).toContain("WORKSHEET: <5, 10, 15 or 20>");
    expect(tutorSystemPrompt(goal, "Halves", null)).not.toContain("WORKSHEET");
    // Every tutor can graph functions: it is told how, and told not to plot them point by point.
    expect(tutorSystemPrompt(goal, "Halves", null)).toContain("```graph");
    // A lesson's tutor keeps to the course, and offers what's far from it as a goal of its own.
    expect(tutorSystemPrompt(goal, "Halves", null)).toContain("Stay on this goal's subject.");
    expect(tutorSystemPrompt(goal, "Halves", null)).toContain("offer it as a GOAL line");
    // What another field shows of the subject is near it (TU3).
    expect(tutorSystemPrompt(goal, "Halves", null)).toContain("is on topic when the question is about how it shows or uses this subject");
  });
});

describe("a lesson written for a grade", () => {
  const lessonWith = (body: string) => ({
    title: "Halves and quarters",
    intro: body,
    sections: [{ heading: "Cutting a pizza", body }],
    workedExamples: [],
    keyIdeas: ["Two halves make a whole."],
    cards: [{ front: "How many halves make a whole?", back: "Two" }],
    checkQuestions: [{ question: "What is a half?", rubric: ["one of two equal parts"] }],
  });
  const prompts: string[] = [];
  let replies: unknown[] = [];
  const streamer: Streamer = {
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        prompts.push(String(c.messages[0]!.content));
        yield { type: "text_delta", delta: "```json\n" + JSON.stringify(replies[Math.min(prompts.length - 1, replies.length - 1)]) + "\n```" };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const deps = { streamer, config: ConfigSchema.parse({ models: { primary: "ollama/test" } }), resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) };
  const goal = (audienceGrade: Goal["audienceGrade"]) => ({ statement: "Fractions", targetLevel: "working", language: "en", audienceGrade }) as Goal;
  const concept = { title: "Halves and quarters", pack: "general", masteryCriteria: "Name halves and quarters", prereqs: [], mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0 } as unknown as ConceptView;
  const make = (g: Goal, minutes = 40) => generateLesson(deps, g, concept, { minutes, remediation: [], prereqTitles: [] });
  beforeEach(() => {
    prompts.length = 0;
  });

  it("is told the grade, kept short, measured, and kept when it reads at the grade", async () => {
    replies = [lessonWith(EASY)];
    const { lesson } = await make(goal("4"));
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Who it is for: a student in grade 4");
    expect(prompts[0]).toContain("about 15 minutes"); // the band's lesson, not the study time's 40
    expect(lesson.reading).toMatchObject({ for: "4", rewritten: false });
    expect(lesson.reading!.grade).toBeLessThan(3);
  });

  it("asks a student in kindergarten to grade 2 for an answer, never for steps or an explanation (LR5)", async () => {
    const checks = [
      { kind: "problem", question: "What is 8 + 4?", rubric: ["12"] },
      { kind: "explain", question: "Why is making a ten a good way to add?", rubric: ["ten is easy to add to"] },
    ];
    replies = [{ ...lessonWith(EASY), checkQuestions: checks }];
    const young = await make(goal("1"));
    expect(prompts[0]).toContain("Check questions for this young student");
    expect(prompts[0]).toContain("or by picking an option");
    expect(young.lesson.checkQuestions.map((q) => q.kind)).toEqual(["problem"]);
    // When the writer wrote only explanations anyway, they are kept: a lesson has something to check.
    prompts.length = 0;
    replies = [{ ...lessonWith(EASY), checkQuestions: [checks[1]] }];
    expect((await make(goal("2"))).lesson.checkQuestions.map((q) => q.kind)).toEqual(["explain"]);
    // An older student is asked as before.
    prompts.length = 0;
    replies = [{ ...lessonWith(EASY), checkQuestions: checks }];
    const older = await make(goal("4"));
    expect(prompts[0]).not.toContain("young student");
    expect(older.lesson.checkQuestions.map((q) => q.kind)).toEqual(["problem", "explain"]);
    expect(youngChecksLine({ audienceGrade: "K" }, false)).not.toContain("picking");
    expect(youngChecksLine({ audienceGrade: "3" })).toBeNull();
    expect(youngChecksLine({ audienceGrade: null })).toBeNull();

    // Its answer is graded as an answer: no working is expected of a young child.
    prompts.length = 0;
    replies = [{ score: 1, feedback: "Yes!", misconceptions: [] }];
    await gradeOpenAnswer(deps, goal("1"), { question: "What is 8 + 4?", rubric: ["12"], kind: "problem", answer: "12", verified: true }, "12", []);
    expect(prompts[0]).toContain("for a young child, who is asked for the answer only");
    expect(prompts[0]).not.toContain("Grade the working");
    expect(prompts[0]).not.toContain("the step that went wrong");
    expect(prompts[0]).toContain("The correct answer (computed independently and checked): 12.");
    prompts.length = 0;
    await gradeOpenAnswer(deps, goal("6"), { question: "What is 8 + 4?", rubric: ["12"], kind: "problem", answer: "12", verified: true }, "12", []);
    expect(prompts[0]).toContain("Grade the working");
  });

  it("tells the writers how each drawing is laid out, so the words match the picture (LR5)", () => {
    expect(DRAWINGS_HELP).toContain("two rows of five, filled along the top row first");
    expect(DRAWINGS_HELP).toContain("show it before and after");
  });

  it("is asked for once more, simpler, when it reads above the grade; the second is kept either way", async () => {
    replies = [lessonWith(HARD), lessonWith(EASY)];
    const { lesson } = await make(goal("4"));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/A first version of this lesson read at about grade \d+: too hard for grade 4/);
    expect(lesson.intro).toBe(EASY);
    expect(lesson.reading).toMatchObject({ rewritten: true });
    expect(lesson.reading!.grade).toBeLessThan(3);
    // Still too hard the second time: kept, and what it measures is said.
    prompts.length = 0;
    replies = [lessonWith(HARD), lessonWith(HARD)];
    const again = await make(goal("4"));
    expect(prompts).toHaveLength(2);
    expect(again.lesson.reading).toMatchObject({ rewritten: true });
    expect(again.lesson.reading!.grade).toBeGreaterThan(14);
  });

  it("keeps the first lesson when the simpler one can't be written", async () => {
    replies = [lessonWith(HARD), "not a lesson", "still not a lesson"];
    const { lesson } = await make(goal("4"));
    expect(lesson.intro).toBe(HARD);
    expect(lesson.reading).toMatchObject({ rewritten: false });
    expect(lesson.reading!.grade).toBeGreaterThan(14);
  });

  it("without a grade is written as before: no audience line, the study time's length, nothing measured", async () => {
    replies = [lessonWith(HARD)];
    const { lesson } = await make(goal(null));
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain("Who it is for");
    expect(prompts[0]).toContain("about 40 minutes");
    expect(lesson.reading).toBeUndefined();
  });

  it("asks a K–2 student for a number, a word or a pick in science and history practice, and one short sentence in writing (LR5)", async () => {
    const goal = (audienceGrade: Goal["audienceGrade"]) => ({ statement: "Nature", targetLevel: "working", language: "en", audienceGrade }) as Goal;
    const concept = { title: "Living things", masteryCriteria: "Tells living from non-living", openMisconceptions: [] } as unknown as ConceptView;
    const prompt = (pack: { userPrompt: (a: never) => string }, g: Goal) => pack.userPrompt({ goal: g, concept, count: 3, difficulty: 1, types: ["short"], avoid: [] } as never);
    for (const pack of [sciencePack, historyPack]) {
      expect(prompt(pack, goal("1"))).toContain(youngPracticeLine(goal("1"))!);
      expect(prompt(pack, goal("3"))).not.toContain("young student");
    }
    expect(prompt(writingPack, goal("K"))).toContain(youngPracticeLine(goal("K"), true)!);
    expect(prompt(writingPack, goal(null))).not.toContain("young student");
    expect(youngPracticeLine(goal("K"))).toContain("never ask them to explain");
    // The rubric and solution it asks for pass each pack's schema (two rubric lines; a solution of five characters or more).
    const short = { type: "short", prompt: "What comes after 7?", rubric: ["Answer: 8", "Also right: eight"], solution: "The answer is 8.", hints: [], difficulty: 1 };
    expect(sciencePack.schema.safeParse(short).success).toBe(true);
    expect(historyPack.schema.safeParse(short).success).toBe(true);

    // A young student's writing exercise is one short sentence, and there is no passage to revise.
    const young = { goal: goal("2") } as never;
    const older = { goal: goal("6") } as never;
    const sentence = { type: "essay", prompt: "Write one sentence about your pet.", minWords: 1, maxWords: 12, rubric: ["names the pet", "a full stop"], solution: "My cat is soft.", hints: [], difficulty: 1 } as WritingItem;
    expect(await writingPack.verify(sentence, young)).toEqual({ item: sentence });
    expect(await writingPack.verify({ ...sentence, minWords: 40, maxWords: 80 } as WritingItem, young)).toMatchObject({ reason: expect.stringMatching(/one short sentence/) });
    expect(await writingPack.verify(sentence, older)).toMatchObject({ reason: expect.stringMatching(/too short/) });
    const revise = { type: "revise", prompt: "Fix it.", passage: "a ".repeat(40), rubric: ["one", "two"], solution: "Fixed.", hints: [], difficulty: 1 } as WritingItem;
    expect(await writingPack.verify(revise, young)).toMatchObject({ reason: expect.stringMatching(/young student/) });
    expect(await writingPack.verify(revise, older)).toEqual({ item: revise });
  });

  it("offers a teach-back from grade 3, or with no grade (LR5)", () => {
    expect([offersTeachBack({ audienceGrade: "K" }), offersTeachBack({ audienceGrade: "2" }), offersTeachBack({ audienceGrade: "3" }), offersTeachBack({ audienceGrade: null })]).toEqual([false, false, true, true]);
  });
});
