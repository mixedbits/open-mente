import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PluginManifest } from "@openmente/plugin-sdk";
import { ConfigSchema } from "../config.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { resolveProvider } from "../models/providers.ts";
import { ModelCallError, streamWithFallback, type Streamer } from "../models/runtime.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { PURPOSES, withUsage, type Purpose } from "../usage/scope.ts";
import { PluginHost, setGoalPlugin } from "./host.ts";
import { PLUGIN_TOOL_ROUNDS } from "./model-tools.ts";
import { aboutGradedWork, gradedWorkOpen, withFigureOpen, pluginEstimate, pluginsForAdvisor, setPlugins, widgetsIn, withoutUnreadFigures } from "./taking-part.ts";
import { keepFigure, keptWidget, setPluginOff } from "./widgets.ts";

const manifest: PluginManifest = {
  contract: 1, id: "chess", title: "Chess", subjects: ["chess"], guidance: "One idea a lesson.", facts: true, checks: true,
  tools: [
    { name: "best", description: "The best move.", arguments: { square: "string" }, givesAnswer: true },
    { name: "rules", description: "How a piece moves.", arguments: { square: "string" }, givesAnswer: false },
  ],
  kinds: [{ name: "board", help: "Rows: moves.", tasks: [] }],
};
const worker = fileURLToPath(new URL("./test-part-worker.mjs", import.meta.url));
const tool = (name = "chess.best") => `OPENMENTE_TOOL {"name":"${name}","arguments":{"square":"e4"}}`;
const context: Context = { systemPrompt: "Teach.", messages: [{ role: "user", timestamp: 0, content: "What of the knight?" }] };

let store: Store;
let host: PluginHost;
let chess: string;
let history: string;
beforeEach(() => {
  store = new Store(statePath(mkdtempSync(join(tmpdir(), "om-part-"))));
  host = new PluginHost([{ manifest, worker }]);
  setPlugins({ store, host });
  const goal = (statement: string) => store.createGoal({ kind: "course", statement, weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" }).id;
  chess = goal("Learn chess");
  history = goal("Learn history");
});
afterEach(() => {
  setPlugins(undefined);
  store.close();
});

/** Asks a model that answers with `replies` in turn, each in pieces of a few characters, as one is read. */
async function ask(replies: (string | Error)[], purpose: Purpose = "tutor", goalId: string | null = chess, options: Parameters<typeof streamWithFallback>[6] = {}, given = context) {
  const contexts: Context[] = [];
  let kept: { stopReason?: string | undefined; checked?: unknown } = {};
  const read: string[] = [];
  const streamer: Streamer = {
    async *streamSimple(_model, asked) {
      const given = replies[contexts.length] ?? "Done.";
      // Ending in "…", it was cut off at the limit.
      const reply = given;
      contexts.push(asked);
      if (reply instanceof Error) {
        yield { type: "error", reason: "error", error: { errorMessage: reply.message } };
        return;
      }
      for (let at = 0; at < reply.length; at += 7) yield { type: "text_delta", delta: reply.slice(at, at + 7) };
      yield { type: "done", reason: reply.endsWith("…") ? "length" : "stop" };
    },
  };
  const { value, steps } = await withBuildRecord(() => withUsage({ purpose, ...(goalId ? { goalId } : {}) }, () =>
    streamWithFallback(streamer, ["ollama/test"], ConfigSchema.parse({}), given, (delta) => read.push(delta), async () => ({ provider: resolveProvider("ollama")!, modelId: "test", apiKey: "local" }), options),
  ).then((r) => ((kept = r), r.text), (error: unknown) => error)) as { value: unknown; steps: { kind: string; label?: string; system?: string; messages?: { text: string }[] }[] };
  return { text: value, contexts, read, shown: read.join(""), kept, steps, labels: steps.flatMap((step) => (step.kind === "code" ? [step.label] : [])) };
}

describe("a call with no plugin on", () => {
  it("is made exactly as before, for every purpose", async () => {
    for (const purpose of PURPOSES) {
      const other = await ask(["A reply."], purpose, history);
      expect(other.contexts, purpose).toEqual([context]);
      expect(other.contexts[0]!.messages, purpose).toBe(context.messages);
    }
    expect((await ask(["A reply."], "tutor", null)).contexts).toEqual([context]);
    setGoalPlugin(store, chess, "chess", false);
    expect((await ask(["A reply."])).contexts).toEqual([context]);
    setGoalPlugin(store, chess, "chess", true);
    setPluginOff(store, "chess", true);
    expect((await ask(["A reply."])).contexts).toEqual([context]);
    setPlugins(undefined);
    expect((await ask(["A reply."])).contexts).toEqual([context]);
    // Nor is one asked for the purpose that is closed to them.
    setPlugins({ store, host });
    setPluginOff(store, "chess", false);
    expect((await ask(["A reply."], "test")).contexts).toEqual([context]);
  });
});

describe("a call with a plugin on", () => {
  it("is told what stays the same with the instructions, and the facts after what is asked, as data", async () => {
    const { contexts, text } = await ask(["Good."], "lesson");
    const [first] = contexts;
    expect(first!.systemPrompt!.startsWith("Teach.\n\n")).toBe(true);
    for (const part of ["One idea a lesson.", "though no images", "never write about the fence", 'a section\'s "body"', "kind: chess.board", "chess.best"]) expect(first!.systemPrompt).toContain(part);
    expect(first!.systemPrompt).not.toContain("knight");
    const asked = first!.messages.at(-1)!.content as string;
    expect(asked.startsWith("What of the knight?\n\nFacts for this request.")).toBe(true);
    expect(asked).toContain("What of the knight");
    expect(asked).not.toContain("```");
    expect(asked).not.toContain("</x>");
    expect(text).toBe("Good.");
    // A request in parts (a photo, a document read whole) keeps its parts.
    const parts: Context = { systemPrompt: "Teach.", messages: [{ role: "user", timestamp: 0, content: [{ type: "text", text: "A long document." }, { type: "text", text: "And a question." }] }] };
    const sent = (await ask(["Good."], "tutor", chess, {}, parts)).contexts[0]!.messages[0]!.content as { text: string }[];
    expect(sent.map(({ text: part }) => part.slice(0, 16))).toEqual(["A long document.", "And a question.", "\n\nFacts for this"]);
  });

  it("leaves it to the tutor whether an answer needs a figure, after all the plugin says, and a lesson as it was", async () => {
    // However much the plugin says of its figures, the app's words are there.
    host.install({ manifest: { ...manifest, guidance: "Show it. ".repeat(66), kinds: [1, 2, 3].map((n) => ({ name: `board${n}`, help: "Rows. ".repeat(130), tasks: [] })) }, worker });
    const told = async (purpose: Purpose) => (await ask(["Good."], purpose)).contexts[0]!.systemPrompt!;
    const tutor = await told("tutor");
    expect(tutor).toContain("Answer in words alone when words answer it");
    expect(tutor.indexOf("Decide for each reply")).toBeGreaterThan(tutor.lastIndexOf("Rows. "));
    expect(tutor).not.toContain("rather than have the learner picture it");
    const lesson = await told("lesson");
    expect(lesson).toContain("rather than have the learner picture it");
    expect(lesson).not.toContain("Decide for each reply");
  });

  it("gives each purpose the parts it may have and no other", async () => {
    const prompt = async (purpose: Purpose) => JSON.stringify((await ask(["Good."], purpose)).contexts[0]);
    expect(await prompt("grade")).not.toContain("One idea");
    expect(await prompt("grade")).toContain("Facts for this request");
    expect(await prompt("goals")).toContain("One idea");
    expect(await prompt("goals")).not.toContain("OPENMENTE_TOOL");
    expect(await prompt("practice")).not.toContain("Facts for this request");
    expect(await prompt("integrity")).not.toContain("OPENMENTE_TOOL");
  });

  it("tells the tutor, and nobody else, what the learner is doing in a figure, with what the plugin says of that", async () => {
    keepFigure(store, store.getGoal(chess).learnerId, 'kind: chess.board\ntitle: "A" fork', { state: 1, words: "The learner plays White.``` 1. e4" });
    const asked = (await ask(["Good."])).contexts[0]!.messages.at(-1)!.content as string;
    expect(asked).toContain("What the learner did last in a figure of the Chess plugin");
    expect(asked).not.toContain("```");
    expect(asked.match(/Worked out by the Chess plugin's code/g)).toHaveLength(2);
    expect(JSON.stringify((await ask(["Good."], "lesson")).contexts[0])).not.toContain("plays White");
    expect(JSON.stringify((await ask(["Good."], "tutor", history)).contexts[0])).not.toContain("plays White");
    store.db.run("UPDATE plugin_figures SET used_at = ?", new Date(Date.now() - 2 * 3_600_000).toISOString());
    expect(JSON.stringify((await ask(["Good."])).contexts[0])).not.toContain("plays White");
  });

  it("tells the tutor what is open beside it, whatever its age and though a lesson's check is open, but not in graded work", async () => {
    const block = "kind: chess.board\ntitle: A game";
    host.install({ manifest: { ...manifest, contract: 2, kinds: [{ name: "board", help: "Rows: moves.", tasks: [], asks: true, beside: "Point at their board.", asking: "Ask on the board." }], start: { label: "Play", block } }, worker });
    const { learnerId } = store.getGoal(chess);
    keepFigure(store, learnerId, block, { state: 1, words: "The learner plays White." });
    store.db.run("UPDATE plugin_figures SET used_at = ?", new Date(Date.now() - 48 * 3_600_000).toISOString());
    const asked = async (open: string | undefined, purpose: Purpose = "tutor") => {
      const { systemPrompt, messages } = (await withFigureOpen(open, () => ask(["Good."], purpose))).contexts[0]!;
      return { told: systemPrompt!, facts: messages.at(-1)!.content as string };
    };
    const beside = await asked(block);
    expect(beside.told).toContain("open beside this conversation, and is using it now");
    expect(beside.told).toContain("Point at their board.");
    expect((await asked(undefined)).told).not.toMatch(/point at/i);
    // A question in general is still answered in words with a game open.
    expect(beside.told).toContain("A general question is still answered in words, with no figure");
    // Who writes questions that count isn't told how a figure says its own answer.
    for (const purpose of ["tutor", "lesson"] as const) expect((await asked(undefined, purpose)).told).toContain("Ask on the board.");
    for (const purpose of ["practice", "checks", "standing"] as const) expect((await asked(undefined, purpose)).told, purpose).not.toContain("Ask on");
    expect(beside.facts).toContain("as it stands now");
    expect(beside.facts).toContain("plays White");
    // What the plugin makes of the game, and not of an older board in the conversation.
    expect(beside.facts.match(/Worked out by/g)).toHaveLength(1);
    expect((await asked(undefined)).told).not.toContain("open beside");
    expect((await asked(undefined)).facts).not.toContain("plays White");
    expect(JSON.stringify(await asked(block, "lesson"))).not.toContain("plays White");

    store.db.run("INSERT INTO assessments (id, goal_id, kind, status, concept_ids, created_at) VALUES ('c', ?, 'checkpoint', 'open', '[]', ?)", chess, new Date().toISOString());
    expect((await asked(block)).facts).toContain("plays White");
    // A board of a lesson's could be the question's own.
    const other = "kind: chess.board\ntitle: A puzzle";
    keepFigure(store, learnerId, other, { state: 1, words: "The learner plays Black." });
    expect(JSON.stringify([await asked(other), await asked(undefined)])).not.toContain("plays Black");
    expect(JSON.stringify(await aboutGradedWork(true, () => asked(block)))).not.toContain("plays White");
  });

  it("runs a tool the model asks for, which a reader never sees, and goes on with what was read", async () => {
    const live = await ask([`Let me look.\n${tool()}`, "The knight goes to f3."], "tutor", chess, { live: true });
    expect(live.shown).toBe("Let me look.\n\n\nThe knight goes to f3.");
    // However a model writes the line, it is run and not seen.
    for (const line of [`  ${tool()}`, `I'll check. ${tool()}`, `${tool()}\r\n`]) {
      const odd = await ask([line, "To f3."], "tutor", chess, { live: true });
      expect(odd.shown, line).not.toContain("OPENMENTE_TOOL");
      expect(odd.contexts, line).toHaveLength(2);
    }
    expect(live.text).toBe("Let me look.\n\nThe knight goes to f3.");
    // It came as it was written, not all at once.
    expect(live.read.length).toBeGreaterThan(4);
    expect(live.contexts[1]!.messages.at(-1)!.content).toContain('"best":"Nf3"');
    expect(live.labels).toContain("Plugin tool");
    const whole = await ask([`Let me look.\n${tool()}`, '{"a":1}'], "lesson");
    expect(whole.text).toBe('{"a":1}');
  });

  it("isn't held up by a model that asks for ever, or badly", async () => {
    const forever = await ask([...Array<string>(PLUGIN_TOOL_ROUNDS).fill(tool()), "Enough."], "lesson");
    expect(forever.text).toBe("Enough.");
    expect(forever.contexts.at(-1)!.systemPrompt).not.toContain('"chess.best"');
    const never = await ask([...Array<string>(PLUGIN_TOOL_ROUNDS + 1).fill(tool()), "Without them."], "lesson");
    // Asked once more as if there were no tools.
    expect(never.text).toBe("Without them.");
    expect(JSON.stringify(never.contexts.at(-1))).not.toContain("OPENMENTE_TOOL");
    const read = await ask(Array<string>(PLUGIN_TOOL_ROUNDS + 1).fill(`Let me look.\n${tool()}`).concat("It goes to f3."), "tutor", chess, { live: true });
    expect(read.text).toContain("It goes to f3.");
    expect((await ask([tool("chess.unknown"), "Good."], "lesson")).text).toBe("Good.");
    for (const bad of ["OPENMENTE_TOOL {bad", "```\nOPENMENTE_TOOL\n```", "**OPENMENTE_TOOL**", tool().replace("TOOL ", "TOOL")]) {
      expect((await ask([bad, "Good."], "lesson")).text, bad).toBe("Good.");
      expect((await ask([bad, "Good."], "tutor", chess, { live: true })).text, bad).toBe("Good.");
    }
    const word = await ask(["OPEN lines, and\nOPENMENTE is the app's name.\nO"], "tutor", chess, { live: true });
    expect(word.shown).toBe("OPEN lines, and\nOPENMENTE is the app's name.\nO");
  });

  it("has a reply written again when a check finds a mistake, once, and keeps the first if that fails", async () => {
    const fixed = await ask(["Play Nf9.", "Play Nf3."], "lesson");
    expect(fixed.text).toBe("Play Nf3.");
    expect(fixed.contexts).toHaveLength(2);
    expect(fixed.contexts[1]!.messages.at(-1)!.content).toContain("Nf9 is no square of the board.");
    const stubborn = await ask(["Play Nf9.", "Play Nf9, I say.", "Never asked."], "lesson");
    expect(stubborn.text).toBe("Play Nf9, I say.");
    expect(stubborn.contexts).toHaveLength(2);
    // A reply cut off, or one that lost its shape, never takes the place of a whole one.
    for (const second of ['{"move":"N…', "It should be Nf3."]) expect((await ask(['{"move":"Nf9","n":1}', second], "lesson")).text, second).toBe('{"move":"Nf9","n":1}');
    // What is checked is what will be read, not how JSON writes it.
    expect((await ask([JSON.stringify({ body: "Play\nNf9" }), '{"body":"Play Nf3"}'], "lesson")).text).toBe('{"body":"Play Nf3"}');
    for (const second of [new Error("the model is down"), ""]) expect((await ask(["Play Nf9.", second], "lesson")).text).toBe("Play Nf9.");
  });

  it("says under a reply already read what is wrong in it", async () => {
    const { text, shown, contexts } = await ask(["Play Nf9."], "tutor", chess, { live: true });
    expect(contexts).toHaveLength(1);
    // Brackets in prose, or an object beside it, are no reason to say nothing.
    for (const reply of ["Play Nf9 [1].", "Play Nf9 on [1, 2].", 'Play Nf9:\n\n```figure\n{"type":"flow"}\n```', 'So:\n\n```figure\n{"title":"Nf9"}\n```']) {
      expect((await ask([reply], "tutor", chess, { live: true })).text, reply).toContain("Checked by the Chess plugin");
    }
    expect(text).toBe("Play Nf9.\n\n*Checked by the Chess plugin: Nf9 is no square of the board. b*");
    expect(shown).toBe(text);
  });

  it("leaves a reply read as JSON in one piece, and hands on what is wrong in it", async () => {
    const { text, shown, contexts, kept } = await ask(['{"s":"Nf9"}', "never"], "tutor", chess, { live: true, stablePrefix: true });
    expect([text, shown, contexts.length]).toEqual(['{"s":"Nf9"}', '{"s":"Nf9"}', 1]);
    expect(kept.checked).toEqual({ by: "Chess", notes: "Nf9 is no square of the board. b" });
    expect(contexts[0]!.systemPrompt).not.toContain("OPENMENTE_TOOL");
  });

  it("has a reply nobody reads as it comes written again, however it was asked for", async () => {
    const { text, kept } = await ask(['{"e":"Nf9"}', '{"e":"Nf3"}'], "copy_changes", chess, { live: true, unread: true, stablePrefix: true });
    expect([text, kept.checked]).toEqual(['{"e":"Nf3"}', undefined]);
  });

  it("keeps the app's own prompt in the record, to be used again, and what plugins said in steps of its own", async () => {
    const { steps, labels } = await ask([tool(), "Play Nf9.", "Play Nf3."], "lesson");
    const model = steps.filter((step) => step.kind === "model");
    expect(model.length).toBe(3);
    for (const step of model) expect([step.system, step.messages!.map(({ text }) => text)]).toEqual(["Teach.", ["What of the knight?"]]);
    expect(labels).toEqual(["Plugins taking part", "Plugin facts", "Plugin tool", "Plugin check"]);
  });

  it("never puts right what the learner wrote", async () => {
    for (const purpose of ["handwriting", "assignment_page"] as const) {
      const read = await ask(["My answer: Nf9"], purpose);
      expect(read.text).toBe("My answer: Nf9");
      expect(JSON.stringify(read.contexts)).not.toContain("Facts for this request");
    }
  });

  it("is made without the plugin's part when the model fails on what was sent", async () => {
    const long = await ask([tool(), new Error("prompt is too long: 210000 tokens"), "The knight goes to f3."], "lesson");
    expect(long.text).toBe("The knight goes to f3.");
    expect(long.contexts.at(-1)).toEqual(context);
  });

  it("loses nothing to a plugin that crashes, and a model's failure is still a model's failure", async () => {
    const crash: Context = { systemPrompt: "Teach.", messages: [{ role: "user", timestamp: 0, content: "crash" }] };
    expect((await ask(["Good."], "lesson", chess, {}, crash)).text).toBe("Good.");
    host.install({ manifest, worker: join(tmpdir(), "nowhere.mjs") });
    expect((await ask(["Play Nf9."], "lesson")).text).toBe("Play Nf9.");
    // Which isn't asked for twice.
    const failed = await ask([new Error("no credit"), "never"], "lesson");
    expect(failed.text).toBeInstanceOf(ModelCallError);
    expect(failed.contexts).toHaveLength(1);
  });

  it("keeps a picture of its figures as they are written, in a lesson's JSON too", async () => {
    const block = "kind: chess.board\ntitle: \"A\" fork\nmoves: e4";
    const lesson = JSON.stringify({ sections: [{ body: `See:\n\n\`\`\`interactive\n${block}\n\`\`\`\n\nSo.` }] });
    expect(widgetsIn(lesson).map((found) => found.trim())).toEqual([block]);
    await ask([lesson], "lesson");
    await expect.poll(() => keptWidget(store, block)?.words).toBe("A board.");
  });
});

describe("a graded question still open", () => {
  const openCheck = (goalId: string) => store.db.run("INSERT INTO assessments (id, goal_id, kind, status, concept_ids, created_at) VALUES (?, ?, 'checkpoint', 'open', '[]', ?)", `check-${goalId}`, goalId, new Date().toISOString());

  it("has no plugin help to answer it, from any tutor, and what is only teaching stays", async () => {
    const learner = store.getGoal(chess).learnerId;
    const other = store.createGoal({ kind: "course", statement: "Chess endgames", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" }).id;
    expect(gradedWorkOpen(store, learner)).toBe(false);
    openCheck(other);
    expect(gradedWorkOpen(store, learner)).toBe(true);
    const { contexts, text } = await ask(["Play Nf9."]);
    const sent = JSON.stringify(contexts[0]);
    expect(sent).toContain("One idea a lesson.");
    expect(sent).toContain("chess.rules");
    for (const kept of ["chess.best", "Facts for this request"]) expect(sent).not.toContain(kept);
    expect(text).toBe("Play Nf9.");
    // Nor is it told of a game they are playing.
    keepFigure(store, learner, "kind: chess.board", { state: 1, words: "The learner plays White." });
    expect(JSON.stringify((await ask(["Good."])).contexts[0])).not.toContain("plays White");
    // Who writes and grades the questions has all of it.
    expect(JSON.stringify((await ask(["Good."], "grade")).contexts[0])).toContain("Facts for this request");
  });

  it("isn't answered in a lesson asked for with it, whose moves are still checked; one prepared by itself has everything", async () => {
    openCheck(chess);
    const asked = await ask(["Play Nf9.", "Play Nf3."], "lesson");
    expect(JSON.stringify(asked.contexts[0])).not.toContain("chess.best");
    expect(JSON.stringify(asked.contexts[0])).not.toContain("Facts for this request");
    expect(asked.text).toBe("Play Nf3.");
    expect(JSON.stringify((await withUsage({ background: true }, () => ask(["Good."], "lesson"))).contexts[0])).toContain("chess.best");
  });

  it("is one of a standing exam too, on what a goal teaches, until its time is over", async () => {
    const learner = store.getGoal(chess).learnerId;
    const at = new Date().toISOString();
    store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES ('games', 'Games', 'Board games', 'academic', ?)", at);
    store.addConcept(chess, { title: "Endgames", pack: "general", masteryCriteria: "Wins them." });
    store.db.run("UPDATE concepts SET subfield_id = 'games'");
    store.db.run("INSERT INTO standing_exams (id, subfield_id, rung, status, concept_ids, minutes, pledged_at, created_at, learner_id, deadline) VALUES ('e1', 'games', 1, 'open', '[]', 60, ?, ?, ?, ?)", at, at, learner, new Date(Date.now() + 3_600_000).toISOString());
    expect(JSON.stringify((await ask(["Good."])).contexts[0])).not.toContain("chess.best");
    store.db.run("UPDATE standing_exams SET deadline = ?", new Date(Date.now() - 1000).toISOString());
    expect(JSON.stringify((await ask(["Good."])).contexts[0])).toContain("chess.best");
  });

  it("in another subject changes nothing here", async () => {
    openCheck(history);
    expect(JSON.stringify((await ask(["Good."])).contexts[0])).toContain("chess.best");
  });

  it("is kept to when the page says the question is about one", async () => {
    expect(JSON.stringify((await aboutGradedWork(true, () => ask(["Good."]))).contexts[0])).not.toContain("chess.best");
    expect(JSON.stringify((await aboutGradedWork(false, () => ask(["Good."]))).contexts[0])).toContain("chess.best");
  });
});

describe("beside the calls", () => {
  it("counts what plugins may add in an estimate, and names them for the advisor", () => {
    expect(pluginEstimate(history, "lesson")).toBeNull();
    expect(pluginEstimate(chess, "test")).toBeNull();
    // A lesson may ask for a tool and be written again; a tutor's reply isn't written again.
    expect(pluginEstimate(chess, "lesson")!.calls).toBe(2);
    expect(pluginEstimate(chess, "tutor")!.calls).toBe(1);
    expect(pluginEstimate(chess, "goals")).toEqual({ calls: 0, chars: manifest.guidance!.length });
    expect(pluginEstimate("any", "lesson")).toEqual(pluginEstimate(chess, "lesson"));
    expect(pluginsForAdvisor()).toContain("Chess (chess)");
    setPluginOff(store, "chess", true);
    expect(pluginsForAdvisor()).toBe("");
    expect(pluginEstimate("any", "lesson")).toBeNull();
  });

  it("leaves a figure nobody can read out of a lesson", () => {
    const good = "```interactive\nkind: chess.board\n```";
    const plane = "```interactive\nkind: plane\npoint: 1, 2\n```";
    const bad = "```interactive\nkind: nothing\n```";
    const lines = `${"A line.\r\n".repeat(30)}\r\n${bad.replaceAll("\n", "\r\n")}\r\n\r\nThe end.`;
    expect(withoutUnreadFigures(lines)).toMatch(/A line\.\s+The end\.$/);
    const kept = withoutUnreadFigures(`One.\n\n${good}\n\n${bad}\n\nTwo.\n\n${plane}\n\n${bad}`);
    expect(kept).toBe(`One.\n\n${good}\n\nTwo.\n\n${plane}`);
    expect(withoutUnreadFigures("No figures.")).toBe("No figures.");
  });
});
