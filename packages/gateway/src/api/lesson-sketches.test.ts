import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@openclaw/ai";
import { SKETCH_BRIEF, SKETCH_HELP } from "@openmente/sketch";
import { FIGURES_BRIEF, FIGURES_HELP } from "figurefactory";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { FIGURE_HELP_TOKENS, FIGURE_OUTPUT_TOKENS, FIGURE_RULE, FIGURE_RULE_TOKENS } from "../draw/figure-rule.ts";
import { FIGURE_RETRY_INPUT_TOKENS } from "../draw/figure-revise.ts";
import type { SketchbookEntry } from "../draw/sketchbook.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { CHANGE_TOKENS, LESSON_TEXT_TOKENS } from "../session/lesson-change.ts";
import { NO_FIGURE_OF_THE_PROBLEM } from "../session/integrity.ts";
import { lessonVersions } from "../session/lesson-versions.ts";
import type { VerifiedLesson } from "../session/lesson.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { estimateCalls, type Part } from "../usage/estimate.ts";
import { estimateActions } from "../usage/features.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import type { Verifier } from "../verify/verifier.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// SK13: the lesson's tutor draws when a picture helps, its sketches are the lesson's own Sketchbook, and it can put one in the lesson.

let home: string;
let store: Store;
let server: Server;
let base: string;
/** The tutor's next replies, in order; a plain answer once they run out. */
let replies: string[];
/** The instructions each call was given, and its message. */
let systems: string[];
let messages: string[];

const streamer: Streamer = {
  streamSimple: (_m, c: Context) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      systems.push(c.systemPrompt ?? "");
      const content = c.messages[0]!.content;
      messages.push(typeof content === "string" ? content : "");
      yield { type: "text_delta", delta: replies.shift() ?? "A plain answer." };
      yield { type: "done", reason: "stop" };
    })(),
};
const verifier = { call: async () => ({ ok: true }) } as unknown as Verifier;

const LESSON: VerifiedLesson = {
  title: "The water cycle",
  objectives: ["You will be able to describe the water cycle."],
  intro: "Water moves between the sea, the air and the land.",
  explore: [],
  sections: [
    { heading: "Evaporation", body: "The sun warms the sea, and water rises as vapour." },
    { heading: "Rain", body: "Vapour cools into clouds, and falls as rain." },
  ],
  workedExamples: [],
  keyIdeas: ["Water goes round: up as vapour, down as rain."],
  commonMistakes: ["Thinking clouds are vapour: they are droplets."],
  cards: [{ front: "Evaporation?", back: "Water turning to vapour." }],
  tooBig: null,
  checkQuestions: [{ kind: "explain", question: "Why does rain fall?", rubric: ["droplets grow heavy"] }],
};

const CYCLE = 'title: The water cycle\nsea = rect "Sea"\ncloud = rect "Cloud"\nsea -> cloud "evaporation"\ncloud -> sea "rain"';
const ORBIT = 'title: An orbit\nsun = circle "Sun"\nearth = circle "Earth"\nearth right of sun';
const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
const fence = (change: unknown) => `\`\`\`lesson-change\n${JSON.stringify(change)}\n\`\`\``;

beforeEach(async () => {
  replies = [];
  systems = [];
  messages = [];
  home = await mkdtemp(join(tmpdir(), "om-sk13-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  const ledger = new UsageLedger(store.db, { config: () => loadConfig(home) });
  setUsageRecorder(ledger.recorder);
  const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
  const preparer = new SessionPreparer({ store, streamer, home, resolve });
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, preparer, ledger, verifier });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  setUsageRecorder(null);
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ask = async (id: string, question: string, extra: Record<string, unknown> = {}) => (await post(`/api/sessions/${id}/ask`, { question, ...extra })).text();

type Book = { sketches: SketchbookEntry[]; older: number };
const book = async (goalId: string, sessionId?: string): Promise<Book> => (await fetch(`${base}/api/goals/${goalId}/sketches${sessionId ? `?session=${sessionId}` : ""}`)).json() as Promise<Book>;

/** A goal with a started lesson on each concept named. */
function lessons(...titles: string[]): { goalId: string; ids: string[] } {
  const goal = store.createGoal({ kind: "competence", statement: "Earth science", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  const ids = titles.map((title) => {
    const conceptId = store.addConcept(goal.id, { title, pack: "science", masteryCriteria: "Explain it" });
    const id = store.createSession(goal.id, "h", { goalId: goal.id, focus: { conceptId, title, pack: "science", status: "learning", masteryCriteria: "" }, remediation: [], minutes: 60, plan: {}, practiceCount: 0, mode: "relaxed", nextSlot: null });
    store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: LESSON, itemIds: [], models: {}, rejectedPractice: 0 } });
    return id;
  });
  return { goalId: goal.id, ids };
}

const lessonOf = (id: string) => (store.session(id).assets as { lesson: VerifiedLesson }).lesson;

describe("the lesson's tutor may draw", () => {
  it("is told so in its instructions, with the figures brief, without being asked; the whole help only when asked (FE4)", async () => {
    const { ids } = lessons("Water cycle");
    await ask(ids[0]!, "Why does the sea not run out?");
    expect(systems[0]).toContain(FIGURE_RULE);
    expect(systems[0]).toContain(FIGURES_BRIEF);
    expect(systems[0]).toContain("never works out, shows or hints at the answer");
    expect(messages[0]).not.toContain(FIGURES_HELP.slice(0, 60));
    // No longer the sketch language, anywhere (FE4).
    expect(systems[0]).not.toContain(SKETCH_BRIEF.slice(0, 60));
    expect(messages[0]).not.toContain(SKETCH_HELP.slice(0, 60));
    // Not drawing the graded problem is said only where there is one.
    expect(systems[0]).not.toContain(NO_FIGURE_OF_THE_PROBLEM);
    // The instructions are the same from one turn to the next, drawing asked for or not: the provider's cache holds.
    await ask(ids[0]!, "Can you draw the water cycle?");
    expect(systems[1]).toBe(systems[0]);
    expect(messages[1]).toContain(FIGURES_HELP.slice(0, 60));
    expect(messages[1]).not.toContain(SKETCH_HELP.slice(0, 60));
    expect(systems[1]).not.toContain(SKETCH_BRIEF.slice(0, 60));
  });

  it("about graded work too, under its rules, with no picture of the graded problem; the reply reviewed whole", async () => {
    const { ids } = lessons("Water cycle");
    // A long reply, a sketch and all, is reviewed whole.
    const long = `${"Think about where the heat goes. ".repeat(300)}\n\n${fenced(CYCLE)}`;
    replies = [long, '```json\n{"ghostwritten": false, "reason": "Teaches the idea."}\n```'];
    await ask(ids[0]!, "Explain this", { graded: true });
    expect(long.length).toBeGreaterThan(8000);
    expect(messages[1]).toContain(CYCLE);
    expect(systems[0]).toContain(FIGURE_RULE);
    expect(systems[0]).toContain("This question is about GRADED work");
    expect(systems[0]).toContain(NO_FIGURE_OF_THE_PROBLEM);
  });

  it("the practice tutor shares the instructions, so it may draw too", async () => {
    const { goalId } = lessons("Water cycle");
    await (await post(`/api/goals/${goalId}/practice/ask`, { question: "Where do I start?", history: [] })).text();
    expect(systems.at(-1)).toContain(FIGURE_RULE);
    expect(systems.at(-1)).not.toContain(SKETCH_BRIEF.slice(0, 60));
  });
});

describe("the lesson's Sketchbook", () => {
  it("keeps a reply's sketch for its lesson, lists only that lesson's, labels them by lesson in the goal's, and removes one", async () => {
    const { goalId, ids } = lessons("Water cycle", "Orbits");
    const [water, orbits] = ids as [string, string];
    replies = [`Here it goes round.\n\n${fenced(CYCLE)}`];
    await ask(water, "How does water get back to the sea?");
    replies = [`Like this.\n\n${fenced(ORBIT)}`];
    await ask(orbits, "What is an orbit?");

    const own = await book(goalId, water);
    expect(own.sketches.map((s) => s.name)).toEqual(["The water cycle"]);
    expect(own.sketches[0]).toMatchObject({ block: CYCLE, from: { kind: "lesson", sessionId: water, title: "Water cycle", messageId: store.tutorMessages(water).at(-1)!.id }, linked: true });
    expect(own.older).toBe(0);
    expect((await book(goalId, orbits)).sketches.map((s) => s.name)).toEqual(["An orbit"]);

    // The goal's lists both, each labelled by its lesson.
    const all = await book(goalId);
    expect(all.sketches.map((s) => [s.name, s.from])).toEqual([
      ["An orbit", { kind: "lesson", sessionId: orbits, title: "Orbits", messageId: store.tutorMessages(orbits).at(-1)!.id }],
      ["The water cycle", { kind: "lesson", sessionId: water, title: "Water cycle", messageId: store.tutorMessages(water).at(-1)!.id }],
    ]);

    // Removed from the lesson's: gone from the goal's too, and the reply keeps it.
    const removed = await fetch(`${base}/api/goals/${goalId}/sketches/${own.sketches[0]!.id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });
    expect(removed.status).toBe(200);
    expect((await book(goalId, water)).sketches).toEqual([]);
    expect((await book(goalId)).sketches.map((s) => s.name)).toEqual(["An orbit"]);
    expect(store.tutorMessages(water).at(-1)!.text).toContain(CYCLE);
  });

  it("a lesson of another goal lists nothing", async () => {
    const one = lessons("Water cycle");
    const other = lessons("Orbits");
    replies = [`Here.\n\n${fenced(CYCLE)}`];
    await ask(one.ids[0]!, "draw it");
    expect((await book(other.goalId, one.ids[0]!)).sketches).toEqual([]);
  });
});

describe("a sketch put in the lesson", () => {
  it("is a change to a section's body, kept as a version, and undone by Undo", async () => {
    const { ids } = lessons("Water cycle");
    const id = ids[0]!;
    const body = LESSON.sections[0]!.body;
    const added = { summary: "Added a diagram of the cycle", ops: [{ op: "edit", part: "s1.body", find: body, replace: `${body}\n\n${fenced(CYCLE)}` }] };
    replies = [`I added the diagram to section 1.\n\n${fence(added)}`];
    const sse = await ask(id, "add this diagram to the lesson");
    expect(systems[0]).toContain("A picture asked to go in the lesson");
    expect(sse).toContain("event: change");
    expect(lessonOf(id).sections[0]!.body).toContain(CYCLE);
    expect(lessonVersions(store.db, id).map((v) => [v.n, v.kind, v.summary])).toEqual([
      [1, "built", "As built"],
      [2, "change", "Added a diagram of the cycle"],
    ]);
    expect((await post(`/api/sessions/${id}/restore`, { n: 1, latest: 2, undo: true })).status).toBe(200);
    expect(lessonOf(id).sections).toEqual(LESSON.sections);
  });

  it("a sketch that can't be drawn refuses the change", async () => {
    const { ids } = lessons("Water cycle");
    const id = ids[0]!;
    const body = LESSON.sections[0]!.body;
    const broken = { summary: "Added a diagram", ops: [{ op: "edit", part: "s1.body", find: body, replace: `${body}\n\n${fenced("%%% not a sketch")}` }] };
    replies = [`Added.\n\n${fence(broken)}`];
    const sse = await ask(id, "add a diagram to the lesson");
    expect(sse).not.toContain("event: change");
    expect(sse).toContain("a sketch in it couldn't be drawn");
    expect(lessonOf(id)).toEqual(LESSON);
  });
});

describe("a figure put in the lesson (FE4)", () => {
  const figure = (spec: string) => "```figure\n" + spec + "\n```";
  const FLOW = JSON.stringify({ type: "flow", title: "The water cycle", nodes: [{ id: "sea", label: "Sea" }, { id: "cloud", label: "Cloud" }], edges: [{ from: "sea", to: "cloud", label: "evaporation" }] });

  it("is a change to a section's body when the engine draws it", async () => {
    const { ids } = lessons("Water cycle");
    const id = ids[0]!;
    const body = LESSON.sections[0]!.body;
    const added = { summary: "Added a figure", ops: [{ op: "edit", part: "s1.body", find: body, replace: `${body}\n\n${figure(FLOW)}` }] };
    replies = [`Added.\n\n${fence(added)}`];
    const sse = await ask(id, "add a figure to the lesson");
    expect(sse).toContain("event: change");
    expect(lessonOf(id).sections[0]!.body).toContain(FLOW);
  });

  it("one the engine refuses refuses the change: SVG as text, or JSON it can't read", async () => {
    for (const spec of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '{"type":"flow","nodes":']) {
      const { ids } = lessons("Water cycle");
      const id = ids[0]!;
      const body = LESSON.sections[0]!.body;
      const broken = { summary: "Added a figure", ops: [{ op: "edit", part: "s1.body", find: body, replace: `${body}\n\n${figure(spec)}` }] };
      replies = [`Added.\n\n${fence(broken)}`];
      const sse = await ask(id, "add a figure to the lesson");
      expect(sse).not.toContain("event: change");
      expect(sse).toContain("a figure in it couldn't be drawn");
      expect(lessonOf(id)).toEqual(LESSON);
    }
  });
});

describe("the estimate", () => {
  it("counts a figure's output at the high end of a tutor's reply and a lesson tutor's, the rule in the input, and the figure's retry (FE4)", async () => {
    const ctx = { db: store.db, config: await loadConfig(home) };
    const actions = await estimateActions(ctx);
    const one = { purpose: "tutor" as const, calls: [1, 2] as [number, number], mayAddInput: FIGURE_HELP_TOKENS };
    const others: Part[] = [{ purpose: "integrity", calls: [0, 2] }];
    // As it was before (SK2, LC1): no rule in the instructions, no figure in the reply, no retry.
    const tutorBefore = await estimateCalls(ctx, [one, ...others]);
    const lessonBefore = await estimateCalls(ctx, [{ ...one, extraInput: LESSON_TEXT_TOKENS, mayAddOutput: CHANGE_TOKENS }, ...others, { purpose: "figures", calls: [0, 1] }]);
    // Two calls at most, each with room for a figure and the rule in its input; and the retries, each a figure and its
    // notes in and a figure out: two for the lesson's tutor (a graded draft and its rewrite), one beside practice.
    const retry = FIGURE_RETRY_INPUT_TOKENS + FIGURE_OUTPUT_TOKENS;
    for (const [now, before, retries] of [[actions.tutor!, tutorBefore, 1], [actions.lessonTutor!, lessonBefore, 2]] as const) {
      expect(now.tokens[0]).toBeGreaterThan(before.tokens[0]);
      expect(now.tokens[1] - before.tokens[1]).toBeGreaterThanOrEqual(2 * (FIGURE_OUTPUT_TOKENS + FIGURE_RULE_TOKENS) + retries * retry);
    }
    const withTwo = await estimateCalls(ctx, [{ ...one, ...{ extraUntilCalibrated: FIGURE_RULE_TOKENS }, mayAddOutput: FIGURE_OUTPUT_TOKENS }, ...others, { purpose: "figure_retry", calls: [0, 2] }]);
    expect(actions.tutor!.tokens[1]).toBeLessThan(withTwo.tokens[1]);
    // The retry's input counts the largest figure checked.
    expect(FIGURE_RETRY_INPUT_TOKENS).toBeGreaterThanOrEqual(5000 + FIGURE_OUTPUT_TOKENS / 2);
    // The advisor (no rule to draw unasked): the help when asked, a figure out, and one retry.
    const advisor = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: FIGURE_OUTPUT_TOKENS }, { purpose: "figure_retry", calls: [0, 1] }]);
    expect(actions.advisor!.tokens).toEqual(advisor.tokens);
    const withoutRetry = await estimateCalls(ctx, [{ purpose: "tutor", calls: [1, 1], mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: FIGURE_OUTPUT_TOKENS }]);
    expect(actions.advisor!.tokens[0]).toBe(withoutRetry.tokens[0]);
    expect(actions.advisor!.tokens[1] - withoutRetry.tokens[1]).toBeGreaterThanOrEqual(FIGURE_RETRY_INPUT_TOKENS + FIGURE_OUTPUT_TOKENS);
  });
});
