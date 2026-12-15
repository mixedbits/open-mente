import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import type { ConceptView, Goal } from "../state/store.ts";
import { generateLesson, LessonSchema, uncoveredObjectives } from "./lesson.ts";
import { MORE_SYSTEM } from "./lesson-prompt.ts";

const lesson = {
  title: "Photosynthesis",
  objectives: ["You will be able to name what a plant takes in.", "You will be able to explain why leaves are green.", "You will be able to predict what happens in the dark."],
  intro: "Plants make their own food from light.",
  sections: [{ heading: "Inputs", body: "Water, carbon dioxide and light go in." }],
  workedExamples: [{ objective: "O1", problem: "What goes into a leaf?", steps: "Water, carbon dioxide and light." }],
  keyIdeas: ["Light drives it"],
  cards: [{ front: "What gas goes in?", back: "Carbon dioxide" }],
  checkQuestions: [
    { objective: "O1", question: "Name what a plant takes in to make food.", rubric: ["water, carbon dioxide, light"] },
    { objective: "o3", question: "What happens to a plant kept in the dark for a week?", rubric: ["no food made"] },
  ],
};

/** The writer's replies: the lesson as written, then (asked for more checks) `more`; every request is kept. */
function writer(written: unknown, more: unknown) {
  const asked: { system: string; user: string }[] = [];
  const streamer: Streamer = {
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const system = c.systemPrompt ?? "";
        asked.push({ system, user: String(c.messages[0]!.content) });
        const reply = system === MORE_SYSTEM ? more : written;
        yield { type: "text_delta", delta: "```json\n" + JSON.stringify(reply) + "\n```" };
        yield { type: "done", reason: "stop" };
      })(),
  };
  return { streamer, asked };
}

const goal = { statement: "Learn biology", targetLevel: "working", targetNote: null, language: "en" } as Goal;
const concept = { title: "Photosynthesis", pack: "general", masteryCriteria: "Explain photosynthesis", prereqs: [], mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0 } as unknown as ConceptView;

async function write(more: unknown, changes: Record<string, unknown> = {}) {
  const w = writer({ ...lesson, ...changes }, more);
  const deps = { streamer: w.streamer, config: ConfigSchema.parse({ models: { primary: "ollama/test" } }), resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) };
  const made = await generateLesson(deps, goal, concept, { minutes: 20, remediation: [], prereqTitles: [] });
  return { made: made.lesson, asked: w.asked };
}

describe("checks tied to objectives (LQ1)", () => {
  it("reads which objective a check question or worked example serves, leniently; anything else is none", () => {
    const parsed = LessonSchema.parse({
      ...lesson,
      checkQuestions: [
        { question: "One question here.", rubric: ["a"], objective: "o2" },
        { question: "Two questions here.", rubric: ["a"], objective: 3 },
        { question: "Three questions here.", rubric: ["a"], objective: "O9" },
      ],
    });
    expect(parsed.checkQuestions.map((q) => q.objective)).toEqual(["O2", "O3", undefined]);
    expect(parsed.workedExamples[0]!.objective).toBe("O1");
  });

  it("knows which objectives no check serves; a lesson written before has no objectives, so none are missing", () => {
    expect(uncoveredObjectives(["a", "b", "c"], [{ objective: "O1" }, { objective: undefined }, { objective: "O3" }])).toEqual([{ id: "O2", text: "b" }]);
    expect(uncoveredObjectives(undefined, [{ objective: undefined }])).toEqual([]);
  });

  it("tells the writer to name the objective each worked example and check serves", async () => {
    const { asked } = await write({ checkQuestions: [] }, { checkQuestions: lesson.checkQuestions.concat({ objective: "O2", question: "Why are leaves green?", rubric: ["chlorophyll"] }) });
    expect(asked[0]!.system).toMatch(/"objective": "O1"/);
    expect(asked[0]!.system).toMatch(/every objective has at least one check question/);
  });

  it("covers an objective with no check by one more-checks call aimed at it, part of the lesson's own check", async () => {
    const more = { checkQuestions: [{ objective: "O2", question: "Explain why most leaves look green.", rubric: ["chlorophyll reflects green"] }] };
    const { made, asked } = await write(more, { checkQuestions: lesson.checkQuestions.slice(0, 2) });
    expect(asked.map((a) => a.system === MORE_SYSTEM)).toEqual([false, true]);
    expect(asked[1]!.user).toContain("O2: You will be able to explain why leaves are green.");
    expect(asked[1]!.user).toContain("Write 1 new check question");
    expect(made.checkQuestions.map((q) => q.objective)).toEqual(["O1", "O3", "O2"]);
    expect(made.checkQuestions.some((q) => q.extra)).toBe(false);
  });

  it("asks once: what that call doesn't cover stays uncovered, and a failed call leaves the lesson as written", async () => {
    // Aimed at another objective than the one missing: not kept, and not asked again.
    const off = await write({ checkQuestions: [{ objective: "O1", question: "Name the inputs again, differently.", rubric: ["water"] }] }, { checkQuestions: lesson.checkQuestions.slice(0, 2) });
    expect(off.asked.length).toBe(2);
    expect(off.made.checkQuestions.map((q) => q.objective)).toEqual(["O1", "O3"]);
    const broken = await write("not a lesson part", { checkQuestions: lesson.checkQuestions.slice(0, 2) });
    expect(broken.made.checkQuestions.length).toBe(2);
  });

  it("asks nothing more when every objective has a check, or the lesson has no objectives", async () => {
    const covered = await write({ checkQuestions: [] }, { checkQuestions: [...lesson.checkQuestions.slice(0, 2), { objective: "O2", question: "Why are leaves green?", rubric: ["chlorophyll"] }] });
    expect(covered.asked.length).toBe(1);
    const none = await write({ checkQuestions: [] }, { objectives: undefined, checkQuestions: [{ question: "Why do plants need light?", rubric: ["energy"] }] });
    expect(none.asked.length).toBe(1);
  });
});
