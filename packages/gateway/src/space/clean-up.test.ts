import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import { copyVersion } from "../library/copy-history.ts";
import { keptChanges, replayPlan } from "../library/copy-replay.ts";
import { getSnapshot, type Block, type Snapshot } from "../library/reader.ts";
import { resolveProvider } from "../models/providers.ts";
import { CancelledError, type StreamEvent, type Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import { callSize, cutReply, HOSTED_CALL, LOCAL_CALL, proposeInParts, REQUEST_WORDS, requestCalls, requestParts, requestScope, TOO_LONG, type CallSize } from "./change-request.ts";
import { CLEAN_UP_DEFAULT, CLEAN_UP_THIS_COPY, isGeneralCleanUp } from "./clean-up.ts";

// A clean-up asked of the tutor, in one call (RT5, D138); and a new copy offered the old copy's changes that still fit
// (RT4).

/** A copy of `n` sections, each a heading and a paragraph of about 60 words. */
function sectionBlocks(n: number): Block[] {
  const paragraph = (i: number) => `Paragraph ${i + 1} ${"of the text, long enough to read as one paragraph of a real document about sleep and memory. ".repeat(4).trim()}`;
  return Array.from({ length: n }, (_, i): Block[] => [{ type: "heading", text: `Part ${i + 1}` }, { type: "paragraph", text: paragraph(i) }]).flat();
}
const wordCount = (blocks: Block[]) => blocks.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
const snapshotOf = (blocks: Block[]) => ({ sourceId: 1, title: "Sleep and memory", blocks }) as unknown as Snapshot;
const goal = { language: "en" } as Goal;
const hosted = ConfigSchema.parse({ models: { primary: "anthropic/test" } });
const resolve = async () => ({ provider: resolveProvider("anthropic")!, modelId: "test", apiKey: "key" });

/** A faked hosted model: each call's prompt, and its reply as text, cut off at its length when `cut` says so. */
function fakeModel(answer: (prompt: string, call: number) => { text: string; cut?: boolean }, wait?: Promise<void>) {
  const prompts: string[] = [];
  const streamer: Streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        const prompt = typeof content === "string" ? content : "";
        prompts.push(prompt);
        if (wait) await wait;
        const { text, cut } = answer(prompt, prompts.length);
        yield { type: "text_delta", delta: text };
        yield { type: "done", reason: cut ? "length" : "stop" };
      })(),
  };
  return { prompts, streamer };
}
const replyText = (value: unknown) => "```json\n" + JSON.stringify(value) + "\n```";
const blocksIn = (prompt: string) => [...prompt.matchAll(/<<<block (\d+) /g)].map((m) => Number(m[1]));
const asked = (blocks: Block[], request: string) => ({ ...requestScope(blocks, "Sleep and memory", { request, at: null }), request, leavesAuthorText: false });

describe("a clean-up asked of the tutor (RT5)", () => {
  it("asks only how the copy was read, never for the author's own text to change", () => {
    for (const kind of ["page furniture", "split", "tables", "characters", "wrong kind"]) expect(CLEAN_UP_DEFAULT).toContain(kind);
    expect(CLEAN_UP_DEFAULT).toMatch(/Leave the author's own text as it is/);
    expect(CLEAN_UP_DEFAULT).not.toMatch(/translat|summar|rewrit|reword|shorten|simplif|keep only|correct the author|fix the author|style|grammar|typo/i);
    expect(CLEAN_UP_DEFAULT.length).toBeLessThanOrEqual(REQUEST_WORDS);
  });

  it("knows a clean-up asked in general from one that says what to clean, or a question", () => {
    for (const general of [CLEAN_UP_THIS_COPY, "clean up this copy", "Tidy this up", "please clean up the text", "can you tidy up section 3?", "clean section 2", "Clean it up, please", "cleanup"]) {
      expect(isGeneralCleanUp(general), general).toBe(true);
    }
    for (const other of ["remove the Persian", "clean up the tables in section 2", "what is clean energy?", "Is this text clean?", "How did they clean the data?", "tidy up the argument", "fix the copy", ""]) {
      expect(isGeneralCleanUp(other), other).toBe(false);
    }
  });

  it("sends a 12,000-word copy of 193 sections in one call, and estimates one", async () => {
    const blocks = sectionBlocks(193);
    expect(wordCount(blocks)).toBeGreaterThan(12_000);
    expect(callSize(hosted)).toEqual(HOSTED_CALL);
    expect(callSize(ConfigSchema.parse({ models: { primary: "ollama/test" } }))).toEqual(LOCAL_CALL);
    const { scope, parts } = requestCalls(goal, blocks, "Sleep and memory", { request: CLEAN_UP_THIS_COPY, at: null }, HOSTED_CALL);
    expect(scope).toBe("the whole copy");
    expect(parts).toHaveLength(1);
    expect(parts[0]!.output).toBeLessThanOrEqual(HOSTED_CALL.replyTokens);

    const model = fakeModel(() => ({ text: replyText({ reason: "Nothing to clean.", ops: [{ op: "retype", block: 1, to: "quote" }, { op: "retype", block: 385, to: "quote" }] }) }));
    const proposal = await proposeInParts({ streamer: model.streamer, config: hosted, resolve }, goal, snapshotOf(blocks), asked(blocks, CLEAN_UP_DEFAULT), HOSTED_CALL);
    expect(model.prompts).toHaveLength(1);
    expect(blocksIn(model.prompts[0]!)).toEqual(blocks.map((_, i) => i));
    expect(proposal.ops).toHaveLength(2);
    // Each changed passage on its own, a section each.
    expect(proposal.parts).toHaveLength(2);
  });

  it("splits only past what one call holds, never section by section", async () => {
    const blocks = sectionBlocks(193);
    const small: CallSize = { copyTokens: 8_000, replyTokens: 4_000 };
    const { parts } = requestParts(blocks, requestScope(blocks, "Sleep and memory", { request: "", at: null }).ranges, small.copyTokens);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThan(10);
    // Every block in one part, in order.
    const all = parts.flat().flatMap((run) => Array.from({ length: run.to - run.from + 1 }, (_, k) => run.from + k));
    expect(all).toEqual(blocks.map((_, i) => i));
    const model = fakeModel(() => ({ text: replyText({ reason: "Nothing.", ops: [] }) }));
    await proposeInParts({ streamer: model.streamer, config: hosted, resolve }, goal, snapshotOf(blocks), asked(blocks, "keep only the English"), small);
    expect(model.prompts).toHaveLength(parts.length);
  });

  it("refuses a copy that needs more calls than a request may make, before any call", async () => {
    const blocks = sectionBlocks(193);
    const model = fakeModel(() => ({ text: replyText({ reason: "Nothing.", ops: [] }) }));
    const tiny: CallSize = { copyTokens: 150, replyTokens: 100 };
    await expect(proposeInParts({ streamer: model.streamer, config: hosted, resolve }, goal, snapshotOf(blocks), asked(blocks, "keep only the English"), tiny)).rejects.toThrow(TOO_LONG);
    expect(model.prompts).toHaveLength(0);
  });

  it("asks once more from where a reply cut off at its length stopped", async () => {
    const blocks = sectionBlocks(10);
    const model = fakeModel((_prompt, call) => {
      if (call === 1) return { text: '```json\n{"reason": "Every paragraph is a quote.", "ops": [{"op": "retype", "block": 1, "to": "quote"}, {"op": "retype", "block": 3, "to": "quote"}, {"op": "retype", "block": 5, "to": "quote"}, {"op": "retype", "blo', cut: true };
      return { text: replyText({ reason: "And the rest.", ops: [5, 7, 9].map((block) => ({ op: "retype", block, to: "quote" })) }) };
    });
    const proposal = await proposeInParts({ streamer: model.streamer, config: hosted, resolve }, goal, snapshotOf(blocks), asked(blocks, "make every paragraph a quote"), HOSTED_CALL);
    expect(model.prompts).toHaveLength(2);
    // The rest, from the block it stopped at: what was before it isn't asked again.
    expect(blocksIn(model.prompts[1]!)[0]).toBe(5);
    expect(blocksIn(model.prompts[1]!)).not.toContain(3);
    expect(proposal.ops.map((op) => ("block" in op ? op.block : -1))).toEqual([1, 3, 5, 7, 9]);
    expect(proposal.missed).toBeNull();
    expect(proposal.reason).toBe("Every paragraph is a quote.");
  });

  it("says what a reply cut off twice didn't reach", async () => {
    const blocks = sectionBlocks(10);
    const cutAfter = (first: number) => `{"reason": "Quotes.", "ops": [{"op": "retype", "block": ${first}, "to": "quote"}, {"op": "retype", "block": ${first + 2}, "to": "quote"}, {"op": "ret`;
    const model = fakeModel((_prompt, call) => ({ text: cutAfter(call === 1 ? 1 : 5), cut: true }));
    const proposal = await proposeInParts({ streamer: model.streamer, config: hosted, resolve }, goal, snapshotOf(blocks), asked(blocks, "make every paragraph a quote"), HOSTED_CALL);
    expect(model.prompts).toHaveLength(2);
    expect(proposal.ops.map((op) => ("block" in op ? op.block : -1))).toEqual([1, 5]);
    expect(proposal.missed).toBe("Part of the copy wasn't read (blocks 7 to 19); ask again for it.");
  });

  it("reads what a cut-off reply holds whole, and nothing from one cut before its first operation", () => {
    expect(cutReply('{"reason": "A \\"quote\\" here.", "ops": [{"op": "take_out", "block": 2, "text": "a } and a ]"}, {"op": "remo')).toEqual({ reason: 'A "quote" here.', ops: [{ op: "take_out", block: 2, text: "a } and a ]" }] });
    expect(cutReply('{"reason": "Something', )).toBeNull();
    expect(cutReply('{"reason": "Nothing.", "ops": [{"op": "rem')).toBeNull();
  });

  it("is stopped by its signal: no call starts after", async () => {
    const blocks = sectionBlocks(193);
    let open = () => {};
    const model = fakeModel(() => ({ text: replyText({ reason: "Nothing.", ops: [] }) }), new Promise<void>((resolve) => (open = resolve)));
    const stop = new AbortController();
    const running = proposeInParts({ streamer: model.streamer, config: hosted, resolve, signal: stop.signal }, goal, snapshotOf(blocks), asked(blocks, "keep only the English"), { copyTokens: 2_000, replyTokens: 1_000 });
    await new Promise((r) => setTimeout(r, 10));
    const started = model.prompts.length;
    expect(started).toBeLessThanOrEqual(3);
    stop.abort();
    open();
    await expect(running).rejects.toBeInstanceOf(CancelledError);
    expect(model.prompts).toHaveLength(started);
  });
});

let home: string;
let store: Store;
let server: Server;
let base: string;
let prompts: string[];
/** The faked model: its reply to each prompt. */
let reply: (prompt: string) => unknown;
const json = { "content-type": "application/json" };
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: json, body: JSON.stringify(body) });
const del = (path: string) => fetch(`${base}${path}`, { method: "DELETE", headers: json, body: "{}" });

/** A copy read from a PDF: a running head at the start of two paragraphs, a word split at a line end, a page number. */
const PAGE = [
  "# Sleep and memory",
  "Journal of Sleep 12 Sleep after learning helps memory. It also helps mood.",
  "Journal of Sleep 12 Participants who slept recalled more words than those who stayed awake.",
  "The effect was larger for words learned late in the day, and it held a week later in a second exam- ple of the test.",
  "Page 3",
  "# Method",
  "Twenty-four people learned word pairs in the evening and were tested the next morning after a night of sleep.",
  "The rest of the paper explains the method at length, so that there is enough text here to make a space from it.",
].join("\n\n");

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-clean-up-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  prompts = [];
  reply = () => ({ reason: "Nothing here.", ops: [] });
  const streamer: Streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        const prompt = typeof content === "string" ? content : "";
        prompts.push(prompt);
        const answer = reply(prompt);
        yield { type: "text_delta", delta: typeof answer === "string" ? answer : JSON.stringify(answer) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  server = createGateway({ home, store, streamer });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

async function space(text = PAGE): Promise<{ slug: string; sourceId: number }> {
  const made = await post("/api/spaces", { title: "Sleep and memory", text });
  expect(made.status).toBe(201);
  const { slug } = await made.json();
  const view = await (await fetch(`${base}/api/goals/${slug}/space`)).json();
  return { slug, sourceId: view.material[0].sourceId };
}

const changesOf = async (sourceId: number) => (await fetch(`${base}/api/library/${sourceId}/changes`)).json();

/** The new copy of PAGE: the same, but a paragraph reworded by the author and a block put between two that were merged. */
const NEW_PAGE = [
  "# Sleep and memory",
  "Journal of Sleep 12 Sleep after learning helps memory. It also helps mood.",
  "Journal of Sleep 12 Participants who slept recalled more words than those who stayed awake.",
  "The effect was larger for words learned late in the day, and it held a month later in a second exam- ple of the test.",
  "Page 3",
  "# Method",
  "Twenty-four people learned word pairs in the evening and were tested the next morning after a night of sleep.",
  "A new paragraph the author added between the two.",
  "The rest of the paper explains the method at length, so that there is enough text here to make a space from it.",
].join("\n\n");

describe("Save a new copy (RT4)", () => {
  /** PAGE with four changes made, in two goes; then a new copy saved in its place. */
  async function changedThenSavedAgain(text = NEW_PAGE) {
    const made = await space();
    const first = getSnapshot(store, made.sourceId)!;
    const one = await post(`/api/library/${made.sourceId}/changes`, {
      ops: [
        { op: "take_out", block: 1, text: "Journal of Sleep 12" },
        { op: "take_out", block: 2, text: "Journal of Sleep 12" },
        { op: "join", block: 3, word: "exam- ple" },
      ],
      version: copyVersion(first.blocks),
    });
    expect(one.status).toBe(200);
    const second = getSnapshot(store, made.sourceId)!;
    const two = await post(`/api/library/${made.sourceId}/changes`, { ops: [{ op: "remove", block: 4 }, { op: "merge", blocks: [6, 7] }], version: copyVersion(second.blocks) });
    expect(two.status).toBe(200);
    expect((await post(`/api/library/${made.sourceId}/snapshot`, { text })).status).toBe(200);
    return made;
  }

  it("keeps the old copy's changes as a record, and the new copy starts without them", async () => {
    const { sourceId } = await changedThenSavedAgain();
    const got = await changesOf(sourceId);
    expect(got.changes).toEqual([]);
    const kept = keptChanges(store, sourceId);
    expect(kept.map((k) => k.ops.length)).toEqual([3, 2]);
    expect(kept[0]!.lines).toHaveLength(3);
    // Saved again with no changes made since: the record there was stays.
    expect((await post(`/api/library/${sourceId}/snapshot`, { text: NEW_PAGE })).status).toBe(200);
    expect(keptChanges(store, sourceId)).toHaveLength(2);
  });

  it("offers the changes that still fit, with which don't and why, and makes them only on Make it", async () => {
    const { sourceId } = await changedThenSavedAgain();
    const before = getSnapshot(store, sourceId)!.blocks;
    const { replay } = await changesOf(sourceId);
    expect(replay.version).toBe(copyVersion(before));
    // The running heads and the page number fit; the split word's paragraph was reworded; the merge now has a block between.
    expect(replay.fit).toBe(3);
    expect(replay).toMatchObject({ changes: 2, fitChanges: 2 });
    const refused = replay.outcomes.filter((o: { refused: string | null }) => o.refused !== null);
    expect(refused).toHaveLength(2);
    expect(refused[0].refused).toMatch(/isn't in the new copy/);
    expect(refused[1].refused).not.toMatch(/isn't in the new copy/);
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(before);

    const made = await post(`/api/library/${sourceId}/changes/replay`, { version: replay.version });
    expect(made.status).toBe(200);
    const body = await made.json();
    // Each old change that fits is made as its own, so Undo takes them back one by one.
    expect(body.changes).toHaveLength(2);
    const texts = body.snapshot.blocks.map((b: Block) => b.text);
    expect(texts.join("\n")).not.toContain("Journal of Sleep 12");
    expect(texts).not.toContain("Page 3");
    expect(texts).toContain("A new paragraph the author added between the two.");
    // Made: no longer offered.
    expect((await changesOf(sourceId)).replay).toBeNull();
  });

  it("puts an operation only on a block it can tell apart, by its text and the block before it", () => {
    const block = (text: string): Block => ({ type: "paragraph", text });
    const old = [block("Running head"), block("One."), block("Running head"), block("Two.")];
    const kept = [{ ops: [{ op: "remove" as const, block: 2 }], before: old, lines: ["Takes out block 2"] }];
    // The same blocks, in the same order: the second running head.
    const same = replayPlan(kept, [block("Intro."), ...old]);
    expect(same.steps).toEqual([[{ op: "remove", block: 3 }]]);
    // Seen a different number of times: not found.
    expect(replayPlan(kept, [block("Running head"), block("One."), block("Two.")]).outcomes[0]!.refused).toMatch(/isn't in the new copy/);
    // As often, but after another block: not put on it.
    expect(replayPlan(kept, [block("Running head"), block("One."), block("Three."), block("Running head"), block("Two.")]).fit).toBe(0);
  });

  it("doesn't put an operation on a repeated text whose neighbours aren't the same on both sides", () => {
    const block = (text: string): Block => ({ type: "paragraph", text });
    const old = ["Intro", "Dup", "X", "Intro", "Dup", "Y"].map(block);
    const kept = [{ ops: [{ op: "remove" as const, block: 1 }], before: old, lines: ["Takes out a paragraph: Dup"] }];
    const plan = replayPlan(kept, ["Intro", "Dup", "Y", "Intro", "Dup", "X"].map(block));
    expect(plan.fit).toBe(0);
    expect(plan.outcomes[0]!.refused).toMatch(/isn't in the new copy/);
    // The same on both sides: it fits.
    expect(replayPlan(kept, old).fit).toBe(1);
    expect(replayPlan(kept, old)).toMatchObject({ changes: 1, fitChanges: 1 });
  });

  it("checks every operation again on the new copy", () => {
    const block = (text: string): Block => ({ type: "paragraph", text });
    // A run taken out as repeated page text is page text no longer: it is on one block of the new copy.
    const old = [block("Head 1 Sleep helps memory."), block("Head 1 It also helps mood.")];
    const kept = [{ ops: [{ op: "take_out" as const, block: 0, text: "Head 1" }], before: old, lines: ["Takes out page text"] }];
    const plan = replayPlan(kept, [block("Head 1 Sleep helps memory."), block("It also helps mood.")]);
    expect(plan.fit).toBe(0);
    expect(plan.outcomes[0]!.refused).not.toMatch(/isn't in the new copy/);
  });

  it("isn't made on a copy changed since it was offered, and can be left", async () => {
    const { sourceId } = await changedThenSavedAgain();
    const { replay } = await changesOf(sourceId);
    await post(`/api/library/${sourceId}/changes`, { ops: [{ op: "remove", block: 7 }], version: replay.version });
    expect((await post(`/api/library/${sourceId}/changes/replay`, { version: replay.version })).status).toBe(409);
    expect((await del(`/api/library/${sourceId}/changes/replay`)).status).toBe(200);
    expect((await changesOf(sourceId)).replay).toBeNull();
    expect(keptChanges(store, sourceId)).toEqual([]);
  });
});
