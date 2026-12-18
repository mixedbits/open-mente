import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import { PROSE_STAYS } from "../library/copy-changes.ts";
import { copyVersion } from "../library/copy-history.ts";
import { keptChanges, replayPlan } from "../library/copy-replay.ts";
import { getSnapshot, type Block } from "../library/reader.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { REQUEST_SYSTEM, REQUEST_WORDS, type ChatProposal } from "./change-request.ts";
import { CLEAN_UP_CALLS, CLEAN_UP_DEFAULT, CleanUps, cleanUpsOf, COPY_CHANGED, KEPT_MS, READY_OUTDATED } from "./clean-up.ts";
import { tokensOf } from "./copy.ts";
import { FIX_SYSTEM } from "./fix-text.ts";

// The whole copy cleaned up, and a new copy (RT4, D138): a clean-up runs in the background, part by part, and proposes
// its changes together, made on a click; a new copy is offered the old copy's changes that still fit.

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

let home: string;
let store: Store;
let server: Server;
let base: string;
let prompts: string[];
/** The faked model: its reply to each prompt. */
let reply: (prompt: string) => unknown;
/** While set, every call waits for it before replying: a clean-up can be seen running. */
let gate: Promise<void> | null;
const json = { "content-type": "application/json" };
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: json, body: JSON.stringify(body) });
const del = (path: string) => fetch(`${base}${path}`, { method: "DELETE", headers: json, body: "{}" });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-clean-up-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  prompts = [];
  gate = null;
  reply = () => ({ reason: "Nothing here.", ops: [] });
  const streamer: Streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const content = ctx.messages[0]!.content;
        const prompt = typeof content === "string" ? content : "";
        prompts.push(prompt);
        if (gate) await gate;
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
const statusOf = async (sourceId: number) => (await (await fetch(`${base}/api/library/${sourceId}/changes/clean-up`)).json()).cleanUp;
const offerFor = async (sourceId: number, instructions: string) =>
  (await (await fetch(`${base}/api/library/${sourceId}/changes/clean-up/estimate?instructions=${encodeURIComponent(instructions)}`)).json()).offer;

/** A copy of `n` sections, each a heading and a paragraph: a part each. */
const sections = (n: number, words = "of the text, long enough to read as one paragraph of a real document about sleep.") =>
  Array.from({ length: n }, (_, i) => `# Part ${i + 1}\n\nParagraph ${i + 1} ${words}`).join("\n\n");

const requestOfferFor = async (sourceId: number, request: string) =>
  (await (await fetch(`${base}/api/library/${sourceId}/changes/estimate?request=${encodeURIComponent(request)}`)).json()).offer.estimate;

/** Wait until the clean-up is no longer running. */
async function finished(sourceId: number) {
  for (let i = 0; i < 100; i++) {
    const status = await statusOf(sourceId);
    if (status?.state !== "running") return status;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("The clean-up didn't finish.");
}

/** A gate the faked model waits at, and the way to open it. */
function closeGate(): () => void {
  let open = () => {};
  gate = new Promise<void>((resolve) => (open = resolve));
  return () => {
    gate = null;
    open();
  };
}

/** What the tutor proposes for a clean-up of PAGE: the running heads, the page number and the split word; and one that changes the author's words. */
function cleanUpReply(prompt: string) {
  if (!prompt.includes("<<<block 1 ")) return { reason: "Nothing to clean here.", ops: [] };
  return {
    reason: "Running heads, a page number and a split word came in with the text.",
    ops: [
      { op: "take_out", block: 1, text: "Journal of Sleep 12" },
      { op: "take_out", block: 2, text: "Journal of Sleep 12" },
      { op: "join", block: 3, word: "exam- ple" },
      { op: "remove", block: 4 },
      { op: "take_out", block: 3, text: "and it held a week later" },
    ],
  };
}

describe("Clean up this copy (RT4)", () => {
  it("asks only how the copy was read, never for the author's own text to change", () => {
    for (const kind of ["page furniture", "split", "tables", "characters", "wrong kind"]) expect(CLEAN_UP_DEFAULT).toContain(kind);
    expect(CLEAN_UP_DEFAULT).toMatch(/Leave the author's own text as it is/);
    expect(CLEAN_UP_DEFAULT).not.toMatch(/translat|summar|rewrit|reword|shorten|simplif|keep only|correct the author|fix the author|style|grammar|typo/i);
    expect(CLEAN_UP_DEFAULT.length).toBeLessThanOrEqual(REQUEST_WORDS);
  });

  it("is offered on the copy with its estimate, for the whole copy, or for what the learner says", async () => {
    const { sourceId } = await space();
    const got = await changesOf(sourceId);
    expect(got.cleanUp.status).toBeNull();
    expect(got.cleanUp.offer).toMatchObject({ calls: 2, scope: "the whole copy", tooLong: false, estimate: { models: { tutor: "ollama/test" } } });
    expect(got.cleanUp.offer.estimate.tokens[0]).toBeGreaterThan(0);
    // What to clean, said: a section named is all it asks of.
    expect(await offerFor(sourceId, "only the page furniture in section 2")).toMatchObject({ calls: 1, scope: "section 2, “Method”" });
    expect(await offerFor(sourceId, "only the page furniture")).toMatchObject({ calls: 2, scope: "the whole copy" });
  });

  it("asks the whole copy with the default words even when a heading has the same words", async () => {
    const { sourceId } = await space(PAGE.replace("# Method", "# Tables and page furniture"));
    expect((await changesOf(sourceId)).cleanUp.offer).toMatchObject({ calls: 2, scope: "the whole copy" });
  });

  it("runs in the background with its progress, proposes the changes together, and changes nothing until Make it", async () => {
    const { sourceId } = await space();
    const before = getSnapshot(store, sourceId)!.blocks;
    reply = cleanUpReply;
    const open = closeGate();
    const started = await post(`/api/library/${sourceId}/changes/clean-up`, {});
    expect(started.status).toBe(202);
    expect((await started.json()).cleanUp).toMatchObject({ state: "running", done: 0, instructions: null });
    // Another while it runs is refused.
    expect((await post(`/api/library/${sourceId}/changes/clean-up`, {})).status).toBe(409);
    open();
    const ready = await finished(sourceId);
    expect(ready.state).toBe("ready");
    // Every part was asked, with the default words, fenced as the learner's request.
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) expect(prompt).toContain(`<<<request\n${CLEAN_UP_DEFAULT}\nrequest>>>`);
    const { proposal } = ready;
    expect(proposal.scope).toBe("the whole copy");
    expect(proposal.ops).toHaveLength(4);
    expect(proposal.summary).toContain("takes out 1 paragraph");
    // The author's words stay: that one is refused, with why.
    expect(proposal.outcomes.find((o: { refused: string | null }) => o.refused)).toBeTruthy();
    // Nothing changed yet; the copy's line knows it is ready.
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(before);
    expect((await changesOf(sourceId)).cleanUp.status.state).toBe("ready");

    const made = await post(`/api/library/${sourceId}/changes`, { ops: proposal.ops, version: proposal.version });
    expect(made.status).toBe(200);
    const texts = getSnapshot(store, sourceId)!.blocks.map((b) => b.text);
    expect(texts.join("\n")).not.toContain("Journal of Sleep 12");
    expect(texts.join("\n")).toContain("a second example of the test");
    expect(texts).not.toContain("Page 3");
    // Made: it is no longer offered.
    expect(await statusOf(sourceId)).toBeNull();
  });

  it("stops further calls on Cancel, and proposes nothing", async () => {
    const { sourceId } = await space(sections(12));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, { instructions: "only the page furniture" });
    const running = await statusOf(sourceId);
    expect(running).toMatchObject({ state: "running", instructions: "only the page furniture" });
    await new Promise((r) => setTimeout(r, 20));
    const asked = prompts.length;
    expect(asked).toBeLessThanOrEqual(3);
    expect((await del(`/api/library/${sourceId}/changes/clean-up`)).status).toBe(200);
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect(prompts).toHaveLength(asked);
    expect(await statusOf(sourceId)).toBeNull();
  });

  it("shows how far it is: parts done, of how many", async () => {
    const { sourceId } = await space(sections(6));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    await new Promise((r) => setTimeout(r, 20));
    // Three asked at once, none answered yet.
    expect(prompts).toHaveLength(3);
    expect(await statusOf(sourceId)).toMatchObject({ state: "running", done: 0, total: 6 });
    open();
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const status = await statusOf(sourceId);
      if (status.state !== "running") break;
      if (status.total) seen.add(`${status.done}/${status.total}`);
      await new Promise((r) => setTimeout(r, 1));
    }
    for (const step of seen) expect(step).toMatch(/^\d\/6$/);
    expect((await statusOf(sourceId)).state).toBe("ready");
  });

  it("isn't made on a copy changed since it was proposed", async () => {
    const { sourceId } = await space();
    reply = cleanUpReply;
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    const { proposal } = await finished(sourceId);
    // Changed elsewhere first: the page number taken out.
    await post(`/api/library/${sourceId}/changes`, { ops: [{ op: "remove", block: 4 }], version: proposal.version });
    const late = await post(`/api/library/${sourceId}/changes`, { ops: proposal.ops, version: proposal.version });
    expect(late.status).toBe(409);
    // It says so once, then is no longer offered: it was for the copy before.
    expect(await statusOf(sourceId)).toEqual({ state: "failed", error: READY_OUTDATED, instructions: null });
    expect(await statusOf(sourceId)).toBeNull();
  });

  it("keeps the parts already answered when the model fails on one, and says which blocks weren't read", async () => {
    const { sourceId } = await space(sections(4));
    reply = (prompt) => {
      if (prompt.includes("<<<block 0 ")) throw new Error("The model is overloaded");
      const block = Number(/<<<block (\d+) paragraph/.exec(prompt)![1]);
      return { reason: "A page number.", ops: [{ op: "split", block, startsWith: "of the text" }] };
    };
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    const ready = await finished(sourceId);
    expect(ready.state).toBe("ready");
    expect(prompts.length).toBeGreaterThanOrEqual(4);
    expect(ready.proposal.ops).toHaveLength(3);
    expect(ready.proposal.missed).toBe("Part of the copy wasn't read (blocks 0 to 1); ask again for it.");
  });

  it("stops when the copy is changed while it runs, and says so", async () => {
    const { sourceId } = await space(sections(12));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    await new Promise((r) => setTimeout(r, 20));
    const asked = prompts.length;
    const version = copyVersion(getSnapshot(store, sourceId)!.blocks);
    expect((await post(`/api/library/${sourceId}/changes`, { ops: [{ op: "split", block: 1, startsWith: "of the text" }], version })).status).toBe(200);
    expect(await statusOf(sourceId)).toEqual({ state: "failed", error: COPY_CHANGED, instructions: null });
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect(prompts).toHaveLength(asked);
    // It stays said until closed.
    expect((await statusOf(sourceId)).error).toBe(COPY_CHANGED);
  });

  it("stops when a new copy is saved while it runs", async () => {
    const { sourceId } = await space(sections(12));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    await new Promise((r) => setTimeout(r, 20));
    const asked = prompts.length;
    expect((await post(`/api/library/${sourceId}/snapshot`, { text: sections(13) })).status).toBe(200);
    expect((await statusOf(sourceId)).error).toBe(COPY_CHANGED);
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect(prompts).toHaveLength(asked);
  });

  it("goes with its source: deleted while it runs, no call starts after, and the job is gone", async () => {
    const { sourceId } = await space(sections(12));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    await new Promise((r) => setTimeout(r, 20));
    const asked = prompts.length;
    expect((await post(`/api/library/${sourceId}/delete`, {})).status).toBe(200);
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect(prompts).toHaveLength(asked);
    expect(cleanUpsOf(store).status(sourceId)).toBeNull();
    // Cancel is still answered for a source that is gone.
    expect((await del(`/api/library/${sourceId}/changes/clean-up`)).status).toBe(200);
  });

  it("isn't shown on a new source given the number of a deleted one", async () => {
    const { sourceId } = await space(sections(12));
    const open = closeGate();
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    await new Promise((r) => setTimeout(r, 20));
    // Gone without the route that stops it (a goal deleted with its sources), and its number given again.
    store.db.run("DELETE FROM library_sources WHERE id = ?", sourceId);
    await new Promise((r) => setTimeout(r, 5));
    const again = await space(sections(12));
    expect(again.sourceId).toBe(sourceId);
    expect(await statusOf(sourceId)).toBeNull();
    const asked = prompts.length;
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect(prompts).toHaveLength(asked);
  });

  it("lets go of a clean-up ready or failed an hour after", async () => {
    const cleanUps = new CleanUps();
    const copy = { source: "goal:1", version: "v1" };
    const proposal = { version: "v1", ops: [] } as unknown as ChatProposal;
    cleanUps.start(1, () => copy, null, async () => proposal, () => "failed", 0);
    await new Promise((r) => setTimeout(r, 1));
    const ready = cleanUps.status(1, Date.now());
    expect(ready?.state).toBe("ready");
    expect(cleanUps.status(1, Date.now() + KEPT_MS + 1000)).toBeNull();
  });

  it("asked in general, takes out page furniture but never the author's sentences or paragraphs", async () => {
    const { sourceId } = await space(PAGE.replace("Page 3", "Advertisement"));
    reply = (prompt) => {
      if (!prompt.includes("<<<block 1 ")) return { reason: "Nothing.", ops: [{ op: "remove", block: 6 }] };
      return { reason: "Furniture, and text I'd drop.", ops: [{ op: "remove", block: 4 }, { op: "remove_sentence", block: 1, sentence: "It also helps mood." }] };
    };
    await post(`/api/library/${sourceId}/changes/clean-up`, {});
    const { proposal } = await finished(sourceId);
    expect(proposal.ops).toEqual([{ op: "remove", block: 4 }]);
    const refused = proposal.outcomes.filter((o: { refused: string | null }) => o.refused === PROSE_STAYS);
    expect(refused).toHaveLength(2);
    expect(PROSE_STAYS).toBe("A clean-up leaves the author's sentences; ask for this in chat to take it out.");
    expect(proposal.authorText).toEqual([]);
  });

  it("takes out the author's text when the learner says so, and lists it first", async () => {
    const { sourceId } = await space();
    reply = (prompt) => (prompt.includes("<<<block 6 ") ? { reason: "As asked.", ops: [{ op: "remove", block: 6 }] } : { reason: "Nothing.", ops: [] });
    await post(`/api/library/${sourceId}/changes/clean-up`, { instructions: "drop the paragraph about the twenty-four people" });
    const { proposal } = await finished(sourceId);
    expect(proposal.ops).toEqual([{ op: "remove", block: 6 }]);
    expect(proposal.authorText).toEqual(["Twenty-four people learned word pairs in the evening and were tested the next morning after a night of sleep."]);
  });

  it("lists the author's own text taken out in every proposal: Fix the text and a request in chat", async () => {
    const { sourceId } = await space();
    reply = () => ({ reason: "As asked.", ops: [{ op: "remove_sentence", block: 1, sentence: "It also helps mood." }, { op: "remove", block: 4 }] });
    const fixed = (await (await post(`/api/library/${sourceId}/changes/propose`, { from: 1, to: 4 })).json()).proposal;
    expect(fixed.ops).toHaveLength(2);
    // The page number is furniture, not the author's.
    expect(fixed.authorText).toEqual(["It also helps mood."]);
    const asked = (await (await post(`/api/library/${sourceId}/changes/request`, { request: "drop the sentence about mood" })).json()).proposal;
    expect(asked.authorText).toEqual(["It also helps mood."]);
  });

  it("isn't inflated by the tutor's own questions in its estimate, nor is Fix the text's", async () => {
    const { sourceId } = await space();
    const first = await changesOf(sourceId);
    const before = { cleanUp: first.cleanUp.offer.estimate, fix: first.fix.estimate, request: await requestOfferFor(sourceId, "keep only the English") };
    // The tutor's questions carry the whole copy, cached: many of them, large.
    for (let i = 0; i < 6; i++) {
      store.db.run(
        "INSERT INTO model_calls (ts, purpose, role, provider, model, input, output, cache_read, duration_ms, status) VALUES (?, 'tutor', 'tutor', 'ollama', 'test', 60000, 900, 40000, 1000, 'ok')",
        new Date().toISOString(),
      );
    }
    const after = await changesOf(sourceId);
    expect(after.cleanUp.offer.estimate).toEqual(before.cleanUp);
    // Fix the text too: priced from its own prompt, the instructions with a selection at its longest.
    expect(after.fix.estimate).toEqual(before.fix);
    expect(before.fix.tokens[0]).toBeGreaterThan(tokensOf(FIX_SYSTEM));
    expect(await requestOfferFor(sourceId, "keep only the English")).toEqual(before.request);
    // Each part is priced from its own prompt: the instructions, its blocks and the request.
    expect(before.cleanUp.tokens[0]).toBeGreaterThan(tokensOf(REQUEST_SYSTEM));
  });

  it("isn't started for a copy that needs more calls than a clean-up may make", async () => {
    const { sourceId } = await space(sections(CLEAN_UP_CALLS + 20, "of the text."));
    const offer = (await changesOf(sourceId)).cleanUp.offer;
    expect(offer).toMatchObject({ tooLong: true, estimate: null });
    expect(offer.calls).toBeGreaterThan(CLEAN_UP_CALLS);
    expect((await post(`/api/library/${sourceId}/changes/clean-up`, {})).status).toBe(400);
    expect(prompts).toHaveLength(0);
  });

  it("is a research space's only, and needs a model", async () => {
    const { sourceId } = await space();
    await saveConfig(ConfigSchema.parse({ models: {} }), home);
    expect((await changesOf(sourceId)).cleanUp.offer).toBeNull();
    expect((await post(`/api/library/${sourceId}/changes/clean-up`, {})).status).toBe(409);
  });
});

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
