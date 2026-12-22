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
import { aboutGradedWork, gradedWorkOpen, pluginEstimate, pluginsForAdvisor, setPlugins, widgetsIn, withoutUnreadFigures } from "./taking-part.ts";
import { keptWidget, setPluginOff } from "./widgets.ts";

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
  const read: string[] = [];
  const streamer: Streamer = {
    async *streamSimple(_model, asked) {
      const reply = replies[contexts.length] ?? "Done.";
      contexts.push(asked);
      if (reply instanceof Error) {
        yield { type: "error", reason: "error", error: { errorMessage: reply.message } };
        return;
      }
      for (let at = 0; at < reply.length; at += 7) yield { type: "text_delta", delta: reply.slice(at, at + 7) };
      yield { type: "done", reason: "stop" };
    },
  };
  const { value, steps } = await withBuildRecord(() => withUsage({ purpose, ...(goalId ? { goalId } : {}) }, () =>
    streamWithFallback(streamer, ["ollama/test"], ConfigSchema.parse({}), given, (delta) => read.push(delta), async () => ({ provider: resolveProvider("ollama")!, modelId: "test", apiKey: "local" }), options),
  ).then((r) => r.text, (error: unknown) => error)) as { value: unknown; steps: { kind: string; label?: string }[] };
  return { text: value, contexts, read, shown: read.join(""), labels: steps.flatMap((step) => (step.kind === "code" ? [step.label] : [])) };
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
    for (const part of ["One idea a lesson.", "kind: chess.board", "chess.best"]) expect(first!.systemPrompt).toContain(part);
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

  it("gives each purpose the parts it may have and no other", async () => {
    const prompt = async (purpose: Purpose) => JSON.stringify((await ask(["Good."], purpose)).contexts[0]);
    expect(await prompt("grade")).not.toContain("One idea");
    expect(await prompt("grade")).toContain("Facts for this request");
    expect(await prompt("goals")).toContain("One idea");
    expect(await prompt("goals")).not.toContain("OPENMENTE_TOOL");
    expect(await prompt("practice")).not.toContain("Facts for this request");
    expect(await prompt("integrity")).not.toContain("OPENMENTE_TOOL");
  });

  it("runs a tool the model asks for, which a reader never sees, and goes on with what was read", async () => {
    const live = await ask([`Let me look.\n${tool()}`, "The knight goes to f3."], "tutor", chess, { live: true });
    expect(live.shown).toBe("Let me look.\n\n\nThe knight goes to f3.");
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
    // Asked once more as if no plugin were there.
    expect(never.text).toBe("Without them.");
    expect(never.contexts.at(-1)).toEqual(context);
    expect((await ask([tool("chess.unknown"), "Good."], "lesson")).text).toBe("Good.");
    expect((await ask(["OPENMENTE_TOOL {bad", "Good."], "lesson")).text).toBe("Good.");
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
    for (const second of [new Error("the model is down"), ""]) expect((await ask(["Play Nf9.", second], "lesson")).text).toBe("Play Nf9.");
  });

  it("says under a reply already read what is wrong in it", async () => {
    const { text, shown, contexts } = await ask(["Play Nf9."], "tutor", chess, { live: true });
    expect(contexts).toHaveLength(1);
    expect(text).toBe("Play Nf9.\n\n*Checked by the Chess plugin: Nf9 is no square of the board. b*");
    expect(shown).toBe(text);
  });

  it("loses nothing to a plugin that crashes, and a model's failure is still a model's failure", async () => {
    const crash: Context = { systemPrompt: "Teach.", messages: [{ role: "user", timestamp: 0, content: "crash" }] };
    expect((await ask(["Good."], "lesson", chess, {}, crash)).text).toBe("Good.");
    host.install({ manifest, worker: join(tmpdir(), "nowhere.mjs") });
    expect((await ask(["Play Nf9."], "lesson")).text).toBe("Play Nf9.");
    expect((await ask([new Error("no credit")], "lesson")).text).toBeInstanceOf(ModelCallError);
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
    // Who writes and grades the questions has all of it.
    expect(JSON.stringify((await ask(["Good."], "grade")).contexts[0])).toContain("Facts for this request");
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
    expect(pluginEstimate(history)).toBeNull();
    expect(pluginEstimate(undefined)).toBeNull();
    expect(pluginEstimate(chess)!.calls).toBe(2 * PLUGIN_TOOL_ROUNDS + 1);
    expect(pluginEstimate("any")).toEqual(pluginEstimate(chess));
    expect(pluginsForAdvisor()).toContain("Chess (chess)");
    setPluginOff(store, "chess", true);
    expect(pluginsForAdvisor()).toBe("");
    expect(pluginEstimate("any")).toBeNull();
  });

  it("leaves a figure nobody can read out of a lesson", () => {
    const good = "```interactive\nkind: chess.board\n```";
    const plane = "```interactive\nkind: plane\npoint: 1, 2\n```";
    const bad = "```interactive\nkind: nothing\n```";
    const kept = withoutUnreadFigures(`One.\n\n${good}\n\n${bad}\n\nTwo.\n\n${plane}\n\n${bad}`);
    expect(kept).toBe(`One.\n\n${good}\n\nTwo.\n\n${plane}`);
    expect(withoutUnreadFigures("No figures.")).toBe("No figures.");
  });
});
