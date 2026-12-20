import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import type { ConceptView, Goal } from "../state/store.ts";
import { generateLesson } from "./lesson.ts";

// FE4: a lesson's drawn figures are written as section fields, put at the top of their sections by code, checked as a
// tutor's are, and the first one the engine flags is asked for once more.

const GOOD = JSON.stringify({ type: "flow", title: "A pathway", nodes: [{ id: "a", label: "Start" }, { id: "b", label: "Product" }], edges: [{ from: "a", to: "b", label: "step one" }] });
const GOOD_TOO = JSON.stringify({ type: "flow", title: "Another", nodes: [{ id: "c", label: "In" }, { id: "d", label: "Out" }], edges: [{ from: "c", to: "d" }] });
/** Refused by the engine: a flow with no nodes. */
const BROKEN = JSON.stringify({ type: "flow", nodes: "none" });
const fenced = (spec: string) => "```figure\n" + spec + "\n```";

const RETRY = "You correct one figure";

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

/** A fake model: the lesson for the writer, `fixes` in order for the figure retries; records the retries. */
function fakeModel(lesson: unknown, ...fixes: string[]): Streamer & { retries: string[] } {
  const retries: string[] = [];
  return {
    retries,
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const retry = (c.systemPrompt ?? "").startsWith(RETRY);
        if (retry) retries.push(String(c.messages[0]!.content));
        const text = retry ? (fixes.shift() ?? "") : "```json\n" + JSON.stringify(lesson) + "\n```";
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
  it("are put at the top of their sections, with no retry when the engine flags none", async () => {
    const model = fakeModel(lessonWith(GOOD, GOOD_TOO));
    const lesson = await written(model);
    expect(model.retries).toEqual([]);
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO)]);
    expect(lesson.sections[0]).not.toHaveProperty("figure");
  });

  it("survive a label with a quote in it: the spec is JSON in the lesson's JSON, not a string", async () => {
    const quoted = JSON.stringify({ type: "flow", title: 'The "fast" path', nodes: [{ id: "a", label: 'Say "go"' }, { id: "b", label: "Done" }], edges: [{ from: "a", to: "b" }] });
    const lesson = await written(fakeModel(lessonWith(quoted)));
    expect(lesson.sections[0]!.body).toBe(placed(quoted));
  });

  it("retry a flagged figure once, keeping only the corrected spec as code writes it again", async () => {
    const model = fakeModel(lessonWith(GOOD, BROKEN), `Here it is:\n${fenced(GOOD_TOO)}\nAnd the answer is 42.`);
    const lesson = await written(model);
    expect(model.retries).toHaveLength(1);
    expect(model.retries[0]).toContain(BROKEN);
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO)]);
  });

  it("keep the original when the retry is still flagged, and retry only one figure a lesson", async () => {
    const model = fakeModel(lessonWith(BROKEN, BROKEN), "I can't.", fenced(GOOD));
    const lesson = await written(model);
    expect(model.retries).toHaveLength(1);
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(BROKEN), placed(BROKEN)]);
  });

  it("are two a lesson at most", async () => {
    const lesson = await written(fakeModel(lessonWith(GOOD, GOOD_TOO, GOOD)));
    expect(lesson.sections.map((s) => s.body)).toEqual([placed(GOOD), placed(GOOD_TOO), BODY]);
  });
});
