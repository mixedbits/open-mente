import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@openclaw/ai";
import { SKETCH_HELP } from "@openmente/sketch";
import { FIGURES_HELP } from "figurefactory";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { resolveProvider } from "../models/providers.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { DraftSchema } from "../planner/draft.ts";
import { timeFit } from "../planner/timefit.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import { archiveConversation, archivedConversations, archivedMessages, askGoalTutor, goalMessages, withFigure } from "./tutor.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

const DRAFT = DraftSchema.parse({
  summary: "Vectors first, then matrices, then eigen-things.",
  capstone: { description: "Implement PCA from scratch and explain each step.", rubric: ["Correct SVD", "Clear explanation"] },
  concepts: [
    { key: "vectors", title: "Vectors", masteryCriteria: "Add, scale, dot product", estHours: 3, pack: "math" },
    { key: "matrices", title: "Matrices", masteryCriteria: "Multiply and invert", estHours: 5, pack: "math", prereqs: ["vectors"] },
    { key: "eigen", title: "Eigenvalues", masteryCriteria: "Find eigenpairs of 3x3 matrices", estHours: 6, pack: "math", prereqs: ["matrices"] },
  ],
  milestones: [
    { title: "Foundations", conceptKeys: ["vectors", "matrices"], checkpoint: "Compute with vectors and matrices" },
    { title: "Spectral", conceptKeys: ["eigen"], checkpoint: "Find and interpret eigenpairs" },
  ],
});

let home: string;
let store: Store;
let server: Server;
let base: string;
let goal: Goal;
let prompts: string[];
let systems: string[];
/** The first block of each prompt: the part a provider can cache. */
let starts: string[];
let replies: unknown[];
/** Something that happens while the tutor answers. */
let onReply: (() => void) | undefined;
const json = { "content-type": "application/json" };
const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: json, body: JSON.stringify(body) });
const titles = () => store.milestones(goal.id).map((m) => `${m.title}: ${m.conceptIds.map((c) => store.concepts(goal.id).find((x) => x.id === c)!.title).join(", ")}`);

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-goal-tutor-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  goal = store.createGoal({ kind: "competence", statement: "Become competent at linear algebra", weeklyHours: 6, targetLevel: "proficient", mode: "relaxed", language: "en" });
  const plan = store.saveDraftPlan(goal.id, { draft: DRAFT, timeFit: timeFit({ studyHours: 14, weeklyHours: 6, deadline: null, profileWeeklyHours: 6 }), model: "ollama/test", attempts: 1 });
  store.approvePlan(goal.id, plan.id);
  prompts = [];
  systems = [];
  starts = [];
  replies = [];
  const streamer: Streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        prompts.push(typeof content === "string" ? content : content.map((c) => (c as { text?: string }).text ?? "").join(""));
        starts.push(typeof content === "string" ? "" : (content[0] as { text: string }).text);
        systems.push(ctx.systemPrompt ?? "");
        // A test can queue the reply's whole text as a string.
        onReply?.();
        const reply = replies.shift() ?? { reply: "Nothing queued." };
        yield { type: "text_delta", delta: typeof reply === "string" ? reply : "```json\n" + JSON.stringify(reply) + "\n```" };
        yield { type: "done", reason: "stop" };
      })(),
  };
  server = createGateway({ token: TEST_TOKEN, home, store, streamer, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }) });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

describe("the tutor on a goal's page (D94)", () => {
  it("answers a question without proposing anything, shown the roadmap by code", async () => {
    replies.push({ reply: "Matrices come second because eigenvalues are defined for them.", changes: [] });
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Why are matrices before eigenvalues?" })).json();
    expect(messages.map((m: { role: string }) => m.role)).toEqual(["user", "tutor"]);
    expect(messages[1]).toMatchObject({ text: "Matrices come second because eigenvalues are defined for them.", proposal: null, couldNot: null });
    expect(prompts[0]).toContain('M1: "Foundations"');
    expect(prompts[0]).toContain('  C2: "Matrices" — not started; about 5 h; needs C1; mastered when: "Multiply and invert"');
    expect(prompts).toHaveLength(1);
    // It keeps to the goal's subject: far from it, even another goal's subject, it says so and doesn't answer.
    expect(systems[0]).toContain("Stay on this goal's subject.");
    expect(systems[0]).toContain("the page of the goal it belongs to");
    // What another field shows of the subject is near it (TU3).
    expect(systems[0]).toContain("is on topic when the question is about how it shows or uses this subject");
    // The roadmap starts the prompt, the same for the next question, whose conversation comes after it.
    await post(`/api/goals/${goal.slug}/tutor`, { question: "And after that?" });
    expect(starts[0]).toContain('M1: "Foundations"');
    expect(starts[1]).toBe(starts[0]);
    expect(prompts[1]!.slice(starts[1]!.length)).toContain("Why are matrices before eigenvalues?");
    const view = await (await fetch(`${base}/api/goals/${goal.slug}/tutor`)).json();
    expect(view.messages).toHaveLength(4);
    expect(view.ask.model).toBe("ollama/test");
  });

  it("is given the figures help only in a turn that asks for a picture, after the learner's words, and never the sketch help; an old sketch block is still kept (SK2, FE4)", async () => {
    const sketch = 'a = rect "Vectors"\nb = rect "Matrices"\nrow a b\na -> b';
    replies.push({ reply: "They build on each other.", changes: [] }, { reply: `Like this:\n\n\`\`\`sketch\n${sketch}\n\`\`\``, changes: [] });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "How do the milestones fit together?" });
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can you sketch how they fit together?" })).json();
    expect(systems[1]).toBe(systems[0]);
    expect(systems[0]).not.toContain(FIGURES_HELP);
    expect(prompts[0]).not.toContain(FIGURES_HELP);
    expect(prompts[1]).toMatch(/Can you sketch how they fit together\?\n>>>\n\n\(If a picture would help answer this, you can draw one:/);
    expect(prompts[1]).toContain(FIGURES_HELP);
    expect(prompts[1]).toContain("write the JSON's block first, then the figure block");
    for (const text of [...systems, ...prompts]) expect(text).not.toContain(SKETCH_HELP.slice(0, 80));
    expect(messages[1].text).toContain("```sketch\n" + sketch);
  });

  it("thinks briefly, and hard only for a picture, with room for it (D188)", async () => {
    const asked: unknown[] = [];
    const streamer: Streamer = {
      streamSimple: (_model, _context, options) =>
        (async function* (): AsyncGenerator<StreamEvent> {
          asked.push([options?.reasoning, options?.maxTokens]);
          yield { type: "text_delta", delta: '```json\n{"reply": "In words.", "changes": []}\n```' };
          yield { type: "done", reason: "stop" };
        })(),
    };
    const deps = { streamer, config: ConfigSchema.parse({ models: { primary: "anthropic/claude-opus-5-5" } }), resolve: async () => ({ provider: resolveProvider("anthropic")!, modelId: "claude-opus-5-5", apiKey: "k" }) };
    await askGoalTutor(deps, store, goal, "Why are matrices first?");
    await askGoalTutor(deps, store, goal, "Can you draw how they fit together?");
    expect(asked).toEqual([["low", 8000], ["high", 11_000]]);
  });

  it("keeps a figure block written after its JSON in its reply (FE4)", async () => {
    const spec = JSON.stringify({ type: "flow", title: "Milestones", nodes: [{ id: "a", label: "Vectors" }, { id: "b", label: "Matrices" }], edges: [{ from: "a", to: "b" }] });
    replies.push("```json\n" + JSON.stringify({ reply: "They build on each other.", changes: [] }) + "\n```\n\n```figure\n" + spec + "\n```");
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can you draw how they fit together?" })).json();
    expect(messages[1].text).toBe("They build on each other.\n\n```figure\n" + spec + "\n```");
  });

  it("looks at its figure with the request in a line, the block and its notes, and keeps the fix (D166)", async () => {
    const good = JSON.stringify({ type: "flow", title: "Milestones", nodes: [{ id: "a", label: "Vectors" }, { id: "b", label: "Matrices" }], edges: [{ from: "a", to: "b" }] });
    const broken = '{"type":"flow","nodes":';
    replies.push("```json\n" + JSON.stringify({ reply: "They build on each other.", changes: [] }) + "\n```\n\n```figure\n" + broken + "\n```", "```figure\n" + good + "\n```");
    const ledger = new UsageLedger(store.db, { config: () => loadConfig(home) });
    setUsageRecorder(ledger.recorder);
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can you draw how they fit together?" })).json();
    setUsageRecorder(null);
    await ledger.flush();
    expect(prompts).toHaveLength(2);
    expect(systems[1]).toContain("You check one figure");
    expect(prompts[1]).toContain(broken);
    expect(prompts[1]).toContain("The learner asked: Can you draw how they fit together?");
    expect(prompts[1]).not.toContain("The goal:");
    expect(messages[1].text).toBe("They build on each other.\n\n```figure\n" + good + "\n```");
    const calls = store.db.all<{ purpose: string }>("SELECT purpose FROM model_calls ORDER BY purpose DESC");
    expect(calls.map((c) => c.purpose)).toEqual(["tutor", "figure_look"]);
  });

  it("streamed, says when its figure is drawn and then checked, then the turn (D166)", async () => {
    const good = JSON.stringify({ type: "flow", title: "Milestones", nodes: [{ id: "a", label: "Vectors" }, { id: "b", label: "Matrices" }], edges: [{ from: "a", to: "b" }] });
    replies.push("```json\n" + JSON.stringify({ reply: "They build on each other.", changes: [] }) + "\n```\n\n```figure\n" + good + "\n```", "FINE");
    const sse = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can you draw how they fit together?", stream: true })).text();
    const names = [...sse.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(names.slice(0, 2)).toEqual(['figure {"stage":"drawing"}', 'figure {"stage":"checking"}']);
    expect(names[2]).toMatch(/^done /);
    expect(sse).toContain("They build on each other.");
  });

  it("asks for a figure only once: a fix that is still flagged leaves the original (FE4)", async () => {
    const broken = '{"type":"flow","nodes":';
    replies.push("```json\n" + JSON.stringify({ reply: "Here.", changes: [] }) + "\n```\n\n```figure\n" + broken + "\n```", "```figure\n{\"type\":\n```");
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Draw the plan" })).json();
    expect(prompts).toHaveLength(2);
    expect(messages[1].text).toBe("Here.\n\n```figure\n" + broken + "\n```");
  });

  it("doesn't add a figure block again when the reply has one in upper case (FE4)", () => {
    const spec = JSON.stringify({ type: "flow", title: "Milestones", nodes: [{ id: "a", label: "Vectors" }] });
    const reply = "Like this:\n\n```FIGURE\n" + spec + "\n```";
    expect(withFigure(reply, spec)).toBe(reply);
    expect(withFigure("Like this.", spec)).toBe("Like this.\n\n```figure\n" + spec + "\n```");
  });

  it("keeps a sketch block written after its JSON, as asked, in its reply (SK9)", async () => {
    const sketch = 'a = rect "Vectors"\nb = rect "Matrices"\nrow a b\na -> b';
    replies.push("```json\n" + JSON.stringify({ reply: "They build on each other.", changes: [] }) + "\n```\n\n```sketch\n" + sketch + "\n```");
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can you sketch how they fit together?" })).json();
    expect(messages[1].text).toBe("They build on each other.\n\n```sketch\n" + sketch + "\n```");
  });

  it("counts the recent turns in what a question costs, as they go with it", async () => {
    const before = (await (await fetch(`${base}/api/goals/${goal.slug}/tutor`)).json()).ask.estimate;
    replies.push({ reply: "A long answer. ".repeat(200), changes: [] });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "Tell me about the roadmap" });
    const after = (await (await fetch(`${base}/api/goals/${goal.slug}/tutor`)).json()).ask.estimate;
    // About 3,000 characters more, at four a token, times the low spread.
    expect(after.tokens[0] - before.tokens[0]).toBeGreaterThan(400);
  });

  it("proposes a change, which changes nothing until it is applied; then the roadmap and the plan file follow", async () => {
    replies.push({
      reply: "I'd add a short review of determinants before eigenvalues, and count vectors as known.",
      changes: [
        { op: "add", key: "dets", title: "Determinants", masteryCriteria: "Compute 3x3 determinants", estHours: 2, pack: "math", prereqs: ["C2"], milestone: "M1", after: "C2" },
        { op: "edit", concept: "C3", prereqs: ["C2", "dets"] },
        { op: "known", concept: "c1" },
      ],
    });
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Add determinants before eigenvalues. I already know vectors." })).json();
    const reply = messages[1];
    expect(reply.proposal).toMatchObject({ status: "proposed", lines: ['Add "Determinants" to "Foundations" (about 2 h)', '"Eigenvalues" now needs first: "Matrices", "Determinants"', 'Mark "Vectors" as already known: lessons move past it'] });
    expect(titles()).toEqual(["Foundations: Vectors, Matrices", "Spectral: Eigenvalues"]);

    const applied = (await (await post(`/api/goals/${goal.slug}/tutor/${reply.id}/apply`)).json()).message;
    expect(applied.proposal.status).toBe("applied");
    expect(titles()).toEqual(["Foundations: Vectors, Matrices, Determinants", "Spectral: Eigenvalues"]);
    expect(store.concepts(goal.id).find((c) => c.title === "Vectors")!.status).toBe("proficient");
    expect(await readFile(join(home, "workspace", "goals", goal.slug, "PLAN.md"), "utf8")).toContain("Determinants");
    // Settled once.
    expect((await post(`/api/goals/${goal.slug}/tutor/${reply.id}/apply`)).status).toBe(409);
    // The next question sees the roadmap as it is now, and what was proposed before.
    replies.push({ reply: "Done as you asked." });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "Thanks. What is next?" });
    expect(prompts.at(-1)).toContain('C3: "Determinants"');
    expect(prompts.at(-1)).toContain("— applied]");
  });

  it("sends a change the roadmap refuses back once with the reason; one that still can't be made is said so, with no proposal", async () => {
    store.recordEvidence(store.concepts(goal.id).find((c) => c.title === "Vectors")!.id, { kind: "explain", score: 0.6, grader: "llm" });
    replies.push({ reply: "I'll remove vectors.", changes: [{ op: "remove", concept: "C1" }] }, { reply: "You've already studied vectors, so I'd count it as known instead.", changes: [{ op: "known", concept: "C1" }] });
    const first = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Drop vectors." })).json()).messages[1];
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('C1: "Vectors" — in progress, 60%; studied;');
    expect(prompts[1]).toContain('refused them: "Vectors" has work recorded on it');
    expect(first).toMatchObject({ text: "You've already studied vectors, so I'd count it as known instead.", proposal: { status: "proposed" }, couldNot: null });
    // Put aside: nothing changes.
    expect((await (await post(`/api/goals/${goal.slug}/tutor/${first.id}/discard`)).json()).message.proposal.status).toBe("discarded");
    expect(store.concepts(goal.id).find((c) => c.title === "Vectors")!.placed).toBeFalsy();

    // A key that reads as a code would land on the concept with that code: refused, not applied to it.
    replies.push({ reply: "Adding norms.", changes: [{ op: "add", key: "c1", title: "Norms", masteryCriteria: "Compute vector norms", estHours: 1, milestone: "M1" }, { op: "edit", concept: "c1", estHours: 7 }] }, { reply: "Nothing to add after all." });
    const coded = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Add norms." })).json()).messages[1];
    expect(prompts.at(-1)).toContain('The key \"c1\" reads as a code');
    expect(coded).toMatchObject({ proposal: null, couldNot: null });

    replies.push({ reply: "Removing it.", changes: [{ op: "remove", concept: "C9" }] }, { reply: "Removing it again.", changes: [{ op: "delete", concept: "C1" }] });
    const second = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Remove the ninth one." })).json()).messages[1];
    expect(second.proposal).toBeNull();
    expect(second.couldNot).toMatch(/Change 1 isn't in one of the forms given/);
  });

  it("is shown the learner's other goals, and can propose studying a concept once, in the goal that already teaches it", async () => {
    const other = store.createGoal({ kind: "competence", statement: "Linear algebra for machine learning", weeklyHours: 4, targetLevel: "proficient", mode: "relaxed", language: "en" });
    const theirs = store.addConcept(other.id, { title: "Vectors and dot products", pack: "math", masteryCriteria: "Add, scale and take dot products" });
    store.addConcept(other.id, { title: "Gradient descent", pack: "math", masteryCriteria: "Run it by hand" });
    store.recordEvidence(theirs, { kind: "explain", score: 0.5, grader: "llm" });
    // Every question carries only the goals' names; the tutor asks for their concepts when it needs them, and the start of the prompt stays the same.
    replies.push({ needs: "other goals" }, { reply: "Vectors is taught in your machine learning goal too, so I'd study it once, there.", changes: [{ op: "sameAs", concept: "C1", other: "S1" }] });
    const reply = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Can we consolidate my linear algebra courses?" })).json()).messages[1];
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('- "Linear algebra for machine learning"');
    expect(prompts[0]).not.toContain("Vectors and dot products");
    expect(starts[1]).toBe(starts[0]);
    expect(prompts[1]).toContain('In the goal "Linear algebra for machine learning":\n  S1: "Vectors and dot products"; in progress, 50%\n  S2: "Gradient descent"; not started');
    expect(reply.proposal.lines).toEqual(['Study "Vectors" once, in "Linear algebra for machine learning", where it is "Vectors and dot products": work done on it here goes there, and it counts here when it is mastered there']);
    expect(store.concepts(goal.id).find((c) => c.title === "Vectors")!.sameAs).toBeUndefined();
    await post(`/api/goals/${goal.slug}/tutor/${reply.id}/apply`);
    expect(store.concepts(goal.id).find((c) => c.title === "Vectors")!.sameAs).toMatchObject({ conceptId: theirs, goalSlug: other.slug });
    // Undone the same way; and a concept the tutor wasn't shown can't be named, by code or by id.
    replies.push({ reply: "Back here.", changes: [{ op: "studyHere", concept: "C1" }] });
    const back = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Actually, study vectors here." })).json()).messages[1];
    expect(prompts.at(-1)).toContain('C1: "Vectors" — studied in another goal ("Linear algebra for machine learning")');
    await post(`/api/goals/${goal.slug}/tutor/${back.id}/apply`);
    expect(store.concepts(goal.id).find((c) => c.title === "Vectors")!.sameAs).toBeUndefined();
    // A concept of another goal isn't something this roadmap's changes act on.
    replies.push({ reply: "Removing.", changes: [{ op: "remove", concept: "S2" }] }, { reply: "I can't remove a concept of another goal from here." });
    const foreign = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Remove gradient descent." })).json()).messages[1];
    expect(prompts.at(-1)).toContain('\"S2\" is a concept of another goal');
    expect(foreign.proposal).toBeNull();
    // Linked without having asked: refused, and shown them for its second try.
    replies.push({ reply: "Linking.", changes: [{ op: "sameAs", concept: "C2", other: "S2" }] }, { reply: "Linking.", changes: [{ op: "sameAs", concept: "C2", other: "S2" }] });
    const linked = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Link matrices to gradient descent." })).json()).messages[1];
    expect(prompts.at(-1)).toContain('S2: "Gradient descent"');
    expect(linked.proposal.lines).toHaveLength(1);
    replies.push({ reply: "Linking.", changes: [{ op: "sameAs", concept: "C2", other: theirs }] }, { reply: "Linking again.", changes: [{ op: "sameAs", concept: "C2", other: "S9" }] });
    const made = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Link matrices to something." })).json()).messages[1];
    expect(made.proposal).toBeNull();
    expect(made.couldNot).toMatch(/isn't the code of a concept in another goal/);
  });

  it("asks for the other goals' concepts however the reply is shaped, and is told of them only when there are some", async () => {
    replies.push({ reply: "None.", changes: [] });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "Any overlap?" });
    expect(`${systems[0]}${prompts[0]}`).not.toContain('"needs"');
    const other = store.createGoal({ kind: "competence", statement: "Machine learning", weeklyHours: 4, targetLevel: "proficient", mode: "relaxed", language: "en" });
    store.addConcept(other.id, { title: "Dot products", pack: "math", masteryCriteria: "m" });
    for (const asking of [{ reply: "", changes: [], needs: "other goals" }, { reply: null, needs: "other goals" }, { reply: "Let me look.", changes: [], needs: "other goals" }]) {
      const from = prompts.length;
      replies.push(asking, { reply: "Dot products are in both.", changes: [] });
      const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Any overlap?" })).json();
      expect(messages[1].text).toBe("Dot products are in both.");
      expect(prompts.length - from).toBe(2);
      expect(prompts.at(-1)).toContain('S1: "Dot products"');
    }
  });

  it("marks a proposal stale when the roadmap changed under it, and clears the conversation on request", async () => {
    replies.push({ reply: "I'd rename it.", changes: [{ op: "edit", concept: "C2", title: "Matrices and inverses" }] });
    const reply = (await (await post(`/api/goals/${goal.slug}/tutor`, { question: "Rename matrices." })).json()).messages[1];
    store.changeRoadmap(goal.id, [{ op: "edit", concept: store.concepts(goal.id).find((c) => c.title === "Vectors")!.id, title: "Matrices and inverses" }]);
    const stale = (await (await post(`/api/goals/${goal.slug}/tutor/${reply.id}/apply`)).json()).message;
    expect(stale.proposal).toMatchObject({ status: "stale", problem: 'This roadmap already has a concept called "Matrices and inverses".' });
    expect((await (await fetch(`${base}/api/goals/${goal.slug}/tutor`, { method: "DELETE", headers: json })).json()).messages).toEqual([]);
  });

  it("archives the conversation, which goes with no later question, and reads, goes on with and deletes one (AR1)", async () => {
    const tutor = `/api/goals/${goal.slug}/tutor`;
    const send = async (method: string, path: string) => {
      const response = await fetch(`${base}${path}`, { method, headers: json, ...(method === "GET" ? {} : { body: "{}" }) });
      return { status: response.status, ...((await response.json()) as { messages: { text: string }[]; archived: { at: string; title: string; questions: number }[] }) };
    };
    const ask = async (question: string) => {
      replies.push({ reply: `About: ${question}`, changes: [] });
      await post(tutor, { question });
    };
    const texts = ({ messages }: { messages: { text: string }[] }) => messages.map(({ text }) => text);
    // With nothing said, there is nothing to put away.
    expect((await send("POST", `${tutor}/archive`)).archived).toEqual([]);
    await ask("The first thing?");
    await ask("And then?");
    const { messages, archived } = await send("POST", `${tutor}/archive`);
    expect(messages).toEqual([]);
    expect(archived).toMatchObject([{ title: "The first thing?", questions: 2 }]);
    const first = `${tutor}/archive/${encodeURIComponent(archived[0]!.at)}`;

    await ask("Something new?");
    expect(prompts.at(-1)).not.toContain("The first thing?");
    expect(texts(await send("GET", first))).toEqual(["The first thing?", "About: The first thing?", "And then?", "About: And then?"]);
    // Starting over leaves what was archived.
    const back = await send("POST", first);
    expect(texts(back)[0]).toBe("The first thing?");
    expect(back.archived).toMatchObject([{ title: "Something new?", questions: 1 }]);
    expect(texts(await send("DELETE", tutor))).toEqual([]);
    const other = `${tutor}/archive/${encodeURIComponent(back.archived[0]!.at)}`;
    expect(texts(await send("GET", other))).toHaveLength(2);
    expect((await send("DELETE", other)).archived).toEqual([]);
    expect((await send("GET", other)).status).toBe(404);
    expect((await send("POST", other)).status).toBe(404);
  });

  it("keeps a turn with the conversation it was asked in, and starts over only the one that was shown (AR1)", async () => {
    replies.push({ reply: "One.", changes: [] });
    const { messages } = await (await post(`/api/goals/${goal.slug}/tutor`, { question: "First?" })).json();
    // Put away from another window while the tutor answers.
    onReply = () => archiveConversation(store, goal.id);
    replies.push({ reply: "Two.", changes: [] });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "Second?" });
    onReply = undefined;
    expect(goalMessages(store, goal.id)).toEqual([]);
    const { at, questions } = archivedConversations(store, goal.id)[0]!;
    expect(questions).toBe(2);
    expect(archivedMessages(store, goal.id, at).at(-1)!.text).toBe("Two.");

    replies.push({ reply: "Three.", changes: [] });
    await post(`/api/goals/${goal.slug}/tutor`, { question: "Third?" });
    const stale = await fetch(`${base}/api/goals/${goal.slug}/tutor`, { method: "DELETE", headers: json, body: JSON.stringify({ shown: messages[1].id }) });
    expect(stale.status).toBe(409);
    expect(goalMessages(store, goal.id)).toHaveLength(2);
  });
});

describe("which of the learner's goals fit a topic, by the tutor (D96)", () => {
  it("reads the goals' names first, then the content of those that could match, and keeps what it said", async () => {
    const quant = store.createGoal({ kind: "competence", statement: "I want to become a Junior Quantitative Analyst", weeklyHours: 5, targetLevel: "proficient", mode: "relaxed", language: "en" });
    const topic = store.addConcept(quant.id, { title: "Matrix methods", pack: "math", masteryCriteria: "Solve systems and decompose matrices" });
    const made = store.createSubgoal(topic, null);
    const spanish = store.createGoal({ kind: "competence", statement: "Hold a conversation in Spanish", weeklyHours: 2, targetLevel: "proficient", mode: "relaxed", language: "en" });
    store.addConcept(spanish.id, { title: "Present tense", pack: "general", masteryCriteria: "s" });
    const code = (slug: string) => `G${store.coverCandidates(topic).findIndex((g) => g.slug === slug) + 1}`;
    // By words alone nothing fits: "Matrix methods" and "linear algebra" share none.
    expect(store.coverCandidates(topic).map((g) => g.fit)).toEqual([false, false]);
    const view = await (await fetch(`${base}/api/concepts/${topic}/covered-by`)).json();
    expect(view.check.model).toBe("ollama/test");

    replies.push({ possible: [code(goal.slug), "G9"] }, { goals: [{ code: code(goal.slug), fit: "yes", why: "Its roadmap is vectors, matrices and eigenvalues." }, { code: code(spanish.slug), fit: "yes", why: "made up" }] });
    const checked = await (await post(`/api/concepts/${topic}/covered-by/check`)).json();
    expect(prompts).toHaveLength(2);
    // The first look has the names and nothing of what the goals teach; the second, the content of the possible one only.
    expect(prompts[0]).toContain('"Hold a conversation in Spanish"');
    expect(prompts[0]).not.toContain("Eigenvalues");
    expect(prompts[1]).toContain('  - "Eigenvalues"');
    expect(prompts[1]).not.toContain("Spanish");
    expect(checked.candidates.map((g: { slug: string; fit: boolean; tutor: unknown }) => [g.slug, g.fit, g.tutor])).toEqual([
      [goal.slug, true, { fit: "yes", why: "Its roadmap is vectors, matrices and eigenvalues." }],
      [spanish.slug, false, { fit: "no", why: "" }], // never read, so the verdict made up for it isn't taken
    ]);
    // The topic's own page says the same, and the goal can then be used.
    const page = await (await fetch(`${base}/api/goals/${made.slug}`)).json();
    expect(page.fits[0]).toMatchObject({ slug: goal.slug, fit: true, tutor: { fit: "yes" } });
    expect(page.fitsJudged.model).toBe("ollama/test");
    expect((await post(`/api/concepts/${topic}/covered-by`, { goal: goal.slug })).status).toBe(200);
    expect(store.concepts(quant.id).find((c) => c.id === topic)!.subgoal).toMatchObject({ slug: goal.slug, shared: true });
  });

  it("stops after the names when none could match", async () => {
    const quant = store.createGoal({ kind: "competence", statement: "Read French novels", weeklyHours: 5, targetLevel: "proficient", mode: "relaxed", language: "en" });
    const topic = store.addConcept(quant.id, { title: "The passé simple", pack: "general", masteryCriteria: "Recognize it in print" });
    store.createSubgoal(topic, null);
    replies.push({ possible: [] });
    const checked = await (await post(`/api/concepts/${topic}/covered-by/check`)).json();
    expect(prompts).toHaveLength(1);
    expect(checked.candidates.map((g: { fit: boolean; tutor: { fit: string } }) => [g.fit, g.tutor.fit])).toEqual([[false, "no"]]);
  });
});
