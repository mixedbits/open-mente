import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import type { ConceptView, Goal } from "../state/store.ts";
import { recipeFor } from "figurefactory";
import { generateLesson } from "./lesson.ts";

// FE4, D166: a lesson's drawn figures are written as section fields, put at the top of their sections by code, and each
// is looked at once with the subject's drawing guidance; a fix is kept only when the engine draws it without a must-fix note.

const GOOD = JSON.stringify({ type: "illustration", title: "A pathway", parts: [{ id: "a", material: "water", rect: [10, 10, 30, 12], label: "Start" }, { id: "b", material: "water", rect: [10, 45, 30, 12], label: "Product" }] });
const GOOD_TOO = JSON.stringify({ type: "illustration", title: "Another", parts: [{ id: "c", material: "water", rect: [10, 10, 30, 12], label: "In" }, { id: "d", material: "water", rect: [10, 45, 30, 12], label: "Out" }] });
/** Refused by the engine: a flow with no nodes. */
const BROKEN = JSON.stringify({ type: "flow", nodes: "none" });
const fenced = (spec: string) => "```figure\n" + spec + "\n```";

const LOOK = "You check one figure";

const BODY = "The figure shows this part. Read it from left to right.";

/** A lesson whose sections hold the given figures, one a section. */
function lessonWith(...specs: string[]) {
  return {
    title: "A pathway",
    intro: "How one molecule becomes another, step by step.",
    sections: specs.map((spec, i) => ({ heading: `Part ${i + 1}`, body: BODY, figure: JSON.parse(spec) })),
    workedExamples: [],
    keyIdeas: ["Each step changes the molecule a little"],
    cards: [{ front: "What does a step do?", back: "Changes the molecule" }],
    checkQuestions: [{ kind: "explain", question: "Why does the pathway go in steps?", rubric: ["small changes"] }],
  };
}

/** A fake model: the lesson for the writer, `answers` in order for the looks (FINE once they run out); records the looks. */
function fakeModel(lesson: unknown, ...answers: string[]): Streamer & { looks: { system: string; message: string }[] } {
  const looks: { system: string; message: string }[] = [];
  return {
    looks,
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const system = c.systemPrompt ?? "";
        const look = system.startsWith(LOOK);
        if (look) looks.push({ system, message: JSON.stringify(c.messages[0]!.content) });
        const text = look ? (answers.shift() ?? "FINE") : "```json\n" + JSON.stringify(lesson) + "\n```";
        yield { type: "text_delta", delta: text };
        yield { type: "done", reason: "stop" };
      })(),
  };
}

async function written(streamer: Streamer) {
  const { lesson } = await generateLesson(
    { streamer, config: ConfigSchema.parse({ models: { primary: "ollama/test" } }), resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) },
    { statement: "Learn biochemistry", targetLevel: "working", targetNote: null, language: "en" } as Goal,
    { title: "Glycolysis", pack: "science", masteryCriteria: "Explain the steps", prereqs: [], mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0 } as unknown as ConceptView,
    { minutes: 20, remediation: [], prereqTitles: [] },
  );
  return lesson;
}

/** A section's body with its figure put at the top. */
const placed = (spec: string) => `${fenced(spec)}\n\n${BODY}`;

describe("a lesson's drawn figures (FE4)", () => {
  it("are put at the top of their sections, each looked at once, unchanged when the look finds them fine", async () => {
    const model = fakeModel(lessonWith(GOOD, GOOD_TOO));
    const lesson = await written(model);
    expect(model.looks).toHaveLength(2);
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO)]);
    expect(lesson.sections[0]).not.toHaveProperty("figure");
  });

  it("are looked at with the subject's drawing guidance", async () => {
    const model = fakeModel(lessonWith(GOOD));
    await written(model);
    expect(model.looks[0]!.system).toContain(recipeFor("biochemistry")!);
    expect(model.looks[0]!.message).toContain("Glycolysis");
  });

  it("survive a label with a quote in it: the spec is JSON in the lesson's JSON, not a string", async () => {
    const quoted = JSON.stringify({ type: "flow", title: 'The "fast" path', nodes: [{ id: "a", label: 'Say "go"' }, { id: "b", label: "Done" }], edges: [{ from: "a", to: "b" }] });
    const lesson = await written(fakeModel(lessonWith(quoted)));
    expect(lesson.sections[0]!.body).toBe(placed(quoted));
  });

  it("keep a look's fix, only as code writes its spec again, and look only once at each figure", async () => {
    const model = fakeModel(lessonWith(GOOD, BROKEN), "FINE", `Here it is:\n${fenced(GOOD_TOO)}\nAnd the answer is 42.`);
    const lesson = await written(model);
    expect(model.looks).toHaveLength(2);
    expect(model.looks[1]!.message).toContain(JSON.stringify(BROKEN).slice(1, 20));
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO)]);
  });

  it("keep the original when a fix is still flagged", async () => {
    const model = fakeModel(lessonWith(GOOD), fenced(BROKEN));
    const lesson = await written(model);
    expect(model.looks).toHaveLength(1);
    expect(lesson.sections[0]!.body).toBe(placed(GOOD));
  });

  it("are two a lesson at most", async () => {
    const lesson = await written(fakeModel(lessonWith(GOOD, GOOD_TOO, GOOD)));
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO), BODY]);
  });
});

it("places FigureScript lines in the section and rejects embedded fences and oversized input", async () => {
  const drawing = ["flow", "node a Water", "node b Steam", "edge a b"];
  const sections = [drawing, [...drawing, "```", "injected"], ["flow", "x".repeat(20_000)]]
    .map((figure, i) => ({ heading: "Part " + i, body: BODY, figure }));
  const lesson = await written(fakeModel({ ...lessonWith(GOOD), sections }));
  expect(lesson.sections.map(s => s.body)).toEqual([placed(drawing.join("\n")), BODY, BODY]);
});
