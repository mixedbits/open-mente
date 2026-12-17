import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import { withBuildRecord } from "../models/build-record.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import type { ConceptView, Goal } from "../state/store.ts";
import { generateLesson, type Lesson } from "./lesson.ts";
import { checkLessonFigures } from "./lesson-figures.ts";

const fence = (lines: string[]) => "```geometry\n" + lines.join("\n") + "\n```";
const RECTANGLE = ["A = (0, 0)", "B = (8, 0)", "C = (8, 4)", "D = (0, 4)", "polygon A B C D", "side A B: 8 cm"];
const GOOD = fence([...RECTANGLE, "side B C: 4 cm"]);
/** Drawn 8 by 4 and labelled 8 by 2. */
const WRONG = fence([...RECTANGLE, "side B C: 2 cm"]);
const FIXED = [...RECTANGLE.slice(0, 2), "C = (8, 2)", "D = (0, 2)", ...RECTANGLE.slice(4), "side B C: 2 cm"].join("\n");

/** A model that answers each call with the next reply, and keeps what it was asked. */
function model(replies: unknown[]) {
  const asked: string[] = [];
  const streamer: Streamer = {
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        asked.push(`${c.systemPrompt ?? ""}\n${String(c.messages[0]!.content)}`);
        const reply = replies.shift();
        if (reply instanceof Error) throw reply;
        yield { type: "text_delta", delta: "```json\n" + JSON.stringify(reply) + "\n```" };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const deps = { streamer, config: ConfigSchema.parse({ models: { primary: "a/b" } }), resolve: async () => ({ provider: {} as never, modelId: "m", apiKey: "k" }) };
  return { deps, asked };
}

const lesson = (sections: string[], steps = "Multiply the sides."): Lesson =>
  ({
    title: "Area of a rectangle",
    intro: "A rectangle's area is its length times its width.",
    sections: sections.map((body, i) => ({ heading: `Part ${i + 1}`, body })),
    workedExamples: [{ problem: "Find the area of the rectangle.", steps, answer: "16", check: "8*2" }],
    keyIdeas: ["Area is length times width."],
    commonMistakes: [],
    cards: [{ front: "Area of a rectangle?", back: "length × width" }],
    checkQuestions: [{ kind: "explain", question: "Why is area length times width?", rubric: ["rows of squares"] }],
  }) as unknown as Lesson;

describe("a lesson's figures agree with what they state (GM3)", () => {
  it("are checked by code, and no one is asked when they all agree", async () => {
    const { deps, asked } = model([]);
    const written = lesson([`Here it is:\n${GOOD}\nIts area is 32 cm².`]);
    const { value, steps } = await withBuildRecord(() => checkLessonFigures(deps, written));
    expect(value).toBe(written);
    expect(asked).toEqual([]);
    expect(steps).toEqual([{ kind: "code", label: "Check the figures", found: "Figures checked: 1 of 1 agreed." }]);
  });

  it("are left alone, with nothing recorded, in a lesson without any", async () => {
    const { deps } = model([]);
    const { value, steps } = await withBuildRecord(() => checkLessonFigures(deps, lesson(["No figures here, only words."])));
    expect(value.sections[0]!.body).toBe("No figures here, only words.");
    expect(steps).toEqual([]);
  });

  it("that disagree are sent to the writer once, with what is wrong, and replaced by the figures it fixes", async () => {
    const { deps, asked } = model([{ figures: [{ figure: 2, block: "```geometry\n" + FIXED + "\n```" }] }]);
    const written = lesson([`First:\n${GOOD}\nThen:`], `Draw it:\n${WRONG}\nMultiply 8 by 2.`);
    const { value, steps } = await withBuildRecord(() => checkLessonFigures(deps, written));
    expect(asked).toHaveLength(1);
    // Only the figure that disagrees is sent, by its number in the lesson, with what code found.
    expect(asked[0]).toContain("Figure 2:");
    expect(asked[0]).not.toContain("Figure 1:");
    expect(asked[0]).toContain("side AB is labelled 8 cm and drawn 2× as long as side BC, labelled 2 cm (it should be 4×)");
    expect(value.sections[0]!.body).toBe(written.sections[0]!.body);
    expect(value.workedExamples[0]!.steps).toBe(`Draw it:\n${fence([FIXED])}\nMultiply 8 by 2.`);
    expect(steps.filter((s) => s.kind === "code")).toEqual([{ kind: "code", label: "Check the figures", found: "Figures checked: 1 of 2 agreed; 1 fixed." }]);
  });

  it("that still disagree, or can't be drawn, are taken out, leaving the text", async () => {
    const unreadable = fence(["title: nothing to draw"]);
    // The fix still disagrees, and the one that can't be drawn comes back empty.
    const { deps } = model([{ figures: [{ figure: 1, block: WRONG }, { figure: 2, block: "" }] }]);
    const written = lesson([`Look:\n\n${WRONG}\n\nIts area is 16 cm².`, `And:\n${unreadable}\nThat's all.`]);
    const { value, steps } = await withBuildRecord(() => checkLessonFigures(deps, written));
    expect(value.sections.map((s) => s.body)).toEqual(["Look:\n\nIts area is 16 cm².", "And:\n\nThat's all."]);
    expect(steps.filter((s) => s.kind === "code")).toEqual([{ kind: "code", label: "Check the figures", found: "Figures checked: 0 of 2 agreed; 2 taken out." }]);
  });

  it("are taken out when the writer can't be asked, and a fix that breaks out of its fence isn't used", async () => {
    const failing = model([new Error("down"), new Error("down")]);
    const out = await checkLessonFigures(failing.deps, lesson([`Look:\n${WRONG}\nDone.`]));
    expect(out.sections[0]!.body).toBe("Look:\n\nDone.");
    const breaking = model([{ figures: [{ figure: 1, block: `${FIXED}\n\`\`\`\n# Not a figure` }] }]);
    const kept = await checkLessonFigures(breaking.deps, lesson([`Look:\n${WRONG}\nDone.`]));
    expect(kept.sections[0]!.body).toBe("Look:\n\nDone.");
  });

  it("aren't replaced by a fix that changes a label to match the drawing: the text says the label", async () => {
    const relabelled = model([{ figures: [{ figure: 1, block: [...RECTANGLE, "side B C: 4 cm"].join("\n") }] }]);
    const out = await checkLessonFigures(relabelled.deps, lesson([`Look:\n${WRONG}\nIt is 2 cm wide.`]));
    expect(out.sections[0]!.body).toBe("Look:\n\nIt is 2 cm wide.");
  });

  it("aren't replaced by a fix that drops a mark: it would agree by saying less", async () => {
    const triangle = ["A = (0, 0)", "B = (4, 0)", "C = (5, 4)", "polygon A B C", "side A B: 4 cm"];
    const dropped = model([{ figures: [{ figure: 1, block: triangle.join("\n") }] }]);
    const out = await checkLessonFigures(dropped.deps, lesson([`Look:\n${fence([...triangle, "right angle A B C"])}\nA right triangle.`]));
    expect(out.sections[0]!.body).toBe("Look:\n\nA right triangle.");
    // Moving the point, with every statement kept (its spaces aside), is a fix.
    const moved = model([{ figures: [{ figure: 1, block: ["A = (0, 0)", "B = (4, 0)", "C = (4, 3)", "polygon  A B C", "side A B: 4 cm", "right angle A B C"].join("\n") }] }]);
    const fixed = await checkLessonFigures(moved.deps, lesson([`Look:\n${fence([...triangle, "right angle A B C"])}\nA right triangle.`]));
    expect(fixed.sections[0]!.body).toContain("C = (4, 3)");
  });

  it("taken out drop a part they would leave too short, but never the lesson's last section", async () => {
    const { deps } = model([{ figures: [] }]);
    const written = { ...lesson([WRONG, "The area of a rectangle is its length times its width."], WRONG), keyIdeas: ["Area is length times width.", WRONG] };
    const { value, steps } = await withBuildRecord(() => checkLessonFigures(deps, written));
    expect(value.sections.map((s) => s.body)).toEqual(["The area of a rectangle is its length times its width."]);
    expect(value.workedExamples).toEqual([]);
    expect(value.keyIdeas).toEqual(["Area is length times width."]);
    expect(steps.filter((s) => s.kind === "code")).toEqual([{ kind: "code", label: "Check the figures", found: "Figures checked: 0 of 1 agreed; 1 taken out." }]);
    const alone = model([{ figures: [] }]);
    const { value: kept, steps: keptSteps } = await withBuildRecord(() => checkLessonFigures(alone.deps, lesson([WRONG])));
    expect(kept.sections[0]!.body).toBe(WRONG);
    expect(keptSteps.filter((s) => s.kind === "code")).toEqual([{ kind: "code", label: "Check the figures", found: "Figures checked: 0 of 1 agreed; 1 left in, as taking it out would empty the lesson." }]);
  });

  it("taken out close up only the blank lines where they were", async () => {
    const { deps } = model([{ figures: [] }]);
    const out = await checkLessonFigures(deps, lesson([`One.\n\n\n\nTwo.\n${WRONG}\nThree.`]));
    expect(out.sections[0]!.body).toBe("One.\n\n\n\nTwo.\n\nThree.");
  });

  it("are fixed by a call of their own, named as such in the record", async () => {
    const { deps } = model([{ figures: [{ figure: 1, block: FIXED }] }]);
    const { steps } = await withBuildRecord(() => checkLessonFigures(deps, lesson([`Look:\n${WRONG}\nDone.`])));
    expect(steps.find((s) => s.kind === "model")).toMatchObject({ label: "Fix the figures", purpose: "figures" });
  });

  it("are checked when a lesson is written, before the rest of it", async () => {
    const written = { ...lesson([`Here:\n${WRONG}\nIts area is 16 cm².`]), workedExamples: [] };
    const { deps, asked } = model([written, { figures: [{ figure: 1, block: FIXED }] }]);
    const goal = { statement: "Learn geometry", targetLevel: "working", targetNote: null, language: "en" } as Goal;
    const concept = { title: "Area of a rectangle", pack: "math", masteryCriteria: "Find areas", prereqs: [], mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0 } as unknown as ConceptView;
    const { value } = await withBuildRecord(() => generateLesson(deps, goal, concept, { minutes: 20, remediation: [], prereqTitles: [] }));
    expect(asked).toHaveLength(2);
    expect(value.lesson.sections[0]!.body).toBe(`Here:\n${fence([FIXED])}\nIts area is 16 cm².`);
  });
});
