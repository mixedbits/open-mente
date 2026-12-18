import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { ChangeOp } from "../library/copy-changes.ts";
import { copyHistory, copyVersion, copyVersions, makeChange } from "../library/copy-history.ts";
import { getSource } from "../library/library.ts";
import { getSnapshot, pasteSnapshot, snapshotOriginal, type Block } from "../library/reader.ts";
import { CancelledError, type StreamEvent, type Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store, StateError } from "../state/store.ts";
import { setUsageRecorder, type ModelCallRecord } from "../usage/scope.ts";
import { NOTHING_CHANGED, REQUEST_SYSTEM } from "./change-request.ts";
import { cachedUntil, noteCached, tutorCopy } from "./copy.ts";
import { askTutor } from "./tutor.ts";

// Changes made by the research tutor in its conversation, and the copy's versions (RT6, D141): the tutor decides, code
// checks every edit, the change is made at once as a version, and Undo or any version puts it back.

/** Text read from a PDF: a running head inside a paragraph, a split word, a ligature read wrongly, and a table read as lines. */
const PDF_TEXT = [
  "# Sleep and memory",
  "Sleep after learning helps memory. Journal of Sleep Research The effect was not found in mice, and the ï¬rst study had 24 people.",
  "Participants who slept recalled more words than those who stayed awake, in every exam- ple we tried.",
  "Place Mass",
  "Alaska 79 kg",
  "Spain 70 kg",
  "The rest of the paper explains the method at length, so that there is enough text here to make a space from it.",
].join("\n\n");

let home: string;
let store: Store;
let server: Server;
let base: string;
let streamer: Streamer;
/** What the tutor says to a question, and the operations it proposes for a change, each as the model writes them. */
let tutorReply: () => unknown;
let changeReply: () => unknown;
/** Called when a change's call starts: Stop is pressed there in one test. */
let onChangeCall: () => void;
let systems: string[];
let calls: ModelCallRecord[];
const json = { "content-type": "application/json" };
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: json, body: JSON.stringify(body) });
const fenced = (value: unknown) => "```json\n" + JSON.stringify(value) + "\n```";
const said = (text: string, change?: string) => ({ sentences: [{ text, passage: null, quote: null }], ...(change ? { change } : {}) });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-versions-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 120 }] });
  systems = [];
  tutorReply = () => said("It says sleep helps memory.");
  changeReply = () => ({ reason: "Nothing here.", ops: [] });
  onChangeCall = () => {};
  streamer = {
    streamSimple: (_model: Model, ctx) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        systems.push(ctx.systemPrompt ?? "");
        const isChange = ctx.systemPrompt === REQUEST_SYSTEM;
        if (isChange) onChangeCall();
        yield { type: "text_delta", delta: fenced(isChange ? changeReply() : tutorReply()) };
        yield { type: "done", reason: "stop" };
      })(),
  };
  calls = [];
  setUsageRecorder((r) => calls.push(r));
  server = createGateway({ home, store, streamer });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  setUsageRecorder(null);
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

/** A space made from a PDF's text: its one source. */
async function pdfSpace(): Promise<{ slug: string; sourceId: number }> {
  const made = await post("/api/spaces", { title: "Sleep and memory", text: PDF_TEXT });
  expect(made.status).toBe(201);
  const { slug } = await made.json();
  const space = await (await fetch(`${base}/api/goals/${slug}/space`)).json();
  return { slug, sourceId: space.material[0].sourceId };
}

/** Ask the tutor, with the copy open, as the box sends it: `mayChange` when its cost showed the change. */
async function ask(slug: string, sourceId: number, question: string, mayChange = true) {
  const res = await post(`/api/goals/${slug}/space/tutor`, { question, reading: { sourceId }, mayChange });
  expect(res.status).toBe(200);
  return (await res.json()).messages[1];
}

const make = (sourceId: number, ops: ChangeOp[], note = { asked: null as string | null, summary: null as string | null }) =>
  makeChange(store, sourceId, ops, copyVersion(getSnapshot(store, sourceId)!.blocks), new Date(), note);
const textsOf = (blocks: Block[]) => blocks.map((b) => b.text);

describe("a change asked of the tutor (RT6)", () => {
  it("is made at once when the tutor's reply carries it, as a version with what was asked, and Undo takes it back", async () => {
    const { slug, sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    tutorReply = () => said("I'll take out the running head and the page's table lines.", "take out the running head");
    changeReply = () => ({ reason: "The running head.", ops: [{ op: "take_out", block: 1, text: "Journal of Sleep Research" }, { op: "take_out", block: 1, text: "was not found" }] });
    const reply = await ask(slug, sourceId, "take out the running head");

    // The tutor's turn, then the change call, priced as its own job.
    expect(systems).toHaveLength(2);
    expect(calls.map((c) => c.purpose)).toEqual(["tutor", "copy_changes"]);
    const now = getSnapshot(store, sourceId)!;
    expect(now.blocks[1]!.text).toBe("Sleep after learning helps memory. The effect was not found in mice, and the ï¬rst study had 24 people.");
    expect(reply.change.request).toBe("take out the running head");
    expect(reply.change.made.summary).toBe("Takes out text between sentences from 1 paragraph");
    // What code refused is listed with why.
    expect(reply.change.made.refused).toEqual([{ line: "Take out a run of text (block 1)", refused: expect.stringMatching(/^Only whole sentences/) }]);
    expect(reply.change.made.version).toBe(copyVersion(now.blocks));
    // A version, with what was asked and its line.
    const versions = copyVersions(store, sourceId);
    expect(versions.map((v) => [v.asked, v.summary, v.current])).toEqual([
      [null, "Text you pasted", false],
      ["take out the running head", "Takes out text between sentences from 1 paragraph", true],
    ]);
    expect(reply.change.made.versionId).toBe(versions[1]!.id);

    // The conversation keeps it.
    const kept = (await (await fetch(`${base}/api/goals/${slug}/space/tutor`)).json()).messages[1];
    expect(kept.change.made.summary).toBe(reply.change.made.summary);
    // Undo, by the copy it names.
    const undone = await post(`/api/library/${sourceId}/changes/undo`, { version: reply.change.made.version });
    expect(undone.status).toBe(200);
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(first.blocks);
  });

  it("changes nothing when the tutor finds the request unreasonable, and says so", async () => {
    const { slug, sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    tutorReply = () => said("I can't rewrite the author's argument: your copy keeps what they wrote. I can take out page furniture or a translation.");
    const reply = await ask(slug, sourceId, "rewrite the second paragraph so it says sleep doesn't matter");
    expect(systems).toHaveLength(1);
    expect(reply.change).toBeNull();
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(first.blocks);
    expect(copyVersions(store, sourceId)).toHaveLength(1);
  });

  it("says when nothing passed, and makes no version", async () => {
    const { slug, sourceId } = await pdfSpace();
    tutorReply = () => said("I'll take that out.", "take out the claim about mice");
    changeReply = () => ({ reason: "That claim.", ops: [{ op: "take_out", block: 1, text: "was not found in mice" }] });
    const reply = await ask(slug, sourceId, "take out the claim about mice");
    expect(reply.change.made.summary).toBe(NOTHING_CHANGED);
    expect(reply.change.made.version).toBeNull();
    expect(reply.change.made.refused).toHaveLength(1);
    expect(copyVersions(store, sourceId)).toHaveLength(1);
  });

  it("is offered, not made, when the question's cost didn't show it; made on the reply's button", async () => {
    const { slug, sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    tutorReply = () => said("I'll join the split word.", "join the split word");
    changeReply = () => ({ reason: "A split word.", ops: [{ op: "join", block: 2, word: "exam- ple" }] });
    const reply = await ask(slug, sourceId, "could you join that split word?", false);
    expect(reply.change).toMatchObject({ request: "join the split word", sourceId, made: null, error: null });
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(first.blocks);

    const made = await post(`/api/goals/${slug}/space/tutor/${reply.id}/change`, {});
    expect(made.status).toBe(200);
    const { message } = await made.json();
    expect(message.change.made.summary).toBe("Joins 1 split word");
    expect(getSnapshot(store, sourceId)!.blocks[2]!.text).toContain("every example we tried");
    // Made once.
    expect((await post(`/api/goals/${slug}/space/tutor/${reply.id}/change`, {})).status).toBe(409);
  });

  it("is stopped with the tutor's turn: the change's call is aborted, nothing is made and nothing kept", async () => {
    const { slug, sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    const goal = store.getGoal(slug);
    const stop = new AbortController();
    tutorReply = () => said("I'll take out the running head.", "take out the running head");
    changeReply = () => ({ reason: "The running head.", ops: [{ op: "take_out", block: 1, text: "Journal of Sleep Research" }] });
    onChangeCall = () => stop.abort();
    const config = ConfigSchema.parse({ models: { primary: "ollama/test" } });
    const turn = askTutor({ streamer, config, signal: stop.signal }, store, goal, { question: "take out the running head", reading: { sourceId }, mayChange: true });
    await expect(turn).rejects.toBeInstanceOf(CancelledError);
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(first.blocks);
    expect((await (await fetch(`${base}/api/goals/${slug}/space/tutor`)).json()).messages).toEqual([]);
  });

  it("is told it can change the copy, and never to say it can't", () => {
    // The tutor's instructions: checked through the system prompt it was sent.
    return pdfSpace().then(async ({ slug, sourceId }) => {
      await ask(slug, sourceId, "What is this about?");
      expect(systems[0]).toContain("The learner can change their copy of the document from this conversation, and you decide.");
      expect(systems[0]).toContain("Never say the copy or the page can't be changed, and never copy its text back as a stand-in for a change.");
    });
  });
});

describe("a copy's versions (RT6)", () => {
  it("lists each version, shows any of them, and restores any of them as a version of its own that Undo takes back", async () => {
    const { sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    make(sourceId, [{ op: "join", block: 2, word: "exam- ple" }], { asked: "join the split word", summary: "Joins 1 split word" });
    const second = getSnapshot(store, sourceId)!;
    make(sourceId, [{ op: "remove", block: 6 }], { asked: "drop the last paragraph", summary: "Takes out 1 paragraph" });
    const third = getSnapshot(store, sourceId)!;

    const got = await (await fetch(`${base}/api/library/${sourceId}/changes`)).json();
    expect(got.versions.map((v: { asked: string | null; summary: string; current: boolean }) => [v.asked, v.summary, v.current])).toEqual([
      [null, "Text you pasted", false],
      ["join the split word", "Joins 1 split word", false],
      ["drop the last paragraph", "Takes out 1 paragraph", true],
    ]);
    const ids = got.versions.map((v: { id: number }) => v.id);
    // Each version's text.
    for (const [i, snapshot] of [first, second, third].entries()) {
      expect((await (await fetch(`${base}/api/library/${sourceId}/changes/versions/${ids[i]}`)).json()).blocks).toEqual(snapshot.blocks);
    }
    expect((await fetch(`${base}/api/library/${sourceId}/changes/versions/9999`)).status).toBe(404);

    // Restore the second: a new version, and the copy as it was then.
    const restored = await post(`/api/library/${sourceId}/changes/versions/${ids[1]}/restore`, { version: copyVersion(third.blocks) });
    expect(restored.status).toBe(200);
    const body = await restored.json();
    expect(body.snapshot.blocks).toEqual(second.blocks);
    expect(body.versions).toHaveLength(4);
    expect(body.versions[3]).toMatchObject({ restores: ids[1], current: true, summary: expect.stringMatching(/^Restores the version of /) });
    // The changes that made it are the second's: its marks follow them, not the one put aside.
    expect(copyHistory(store, sourceId).map((c) => c.ops)).toEqual([[{ op: "join", block: 2, word: "exam- ple" }]]);
    // Nothing is lost: the third is still there, and restoring the first is a version too.
    expect((await (await fetch(`${base}/api/library/${sourceId}/changes/versions/${ids[2]}`)).json()).blocks).toEqual(third.blocks);
    const toFirst = await (await post(`/api/library/${sourceId}/changes/versions/0/restore`, { version: body.version })).json();
    expect(toFirst.snapshot.blocks).toEqual(first.blocks);
    expect(toFirst.versions.at(-1).summary).toBe("Restores the copy as first read");
    expect(copyHistory(store, sourceId)).toEqual([]);

    // A restore is undone as any change: back to the second.
    const undone = await (await post(`/api/library/${sourceId}/changes/undo`, { version: toFirst.version })).json();
    expect(undone.snapshot.blocks).toEqual(second.blocks);
    // Restoring the version the copy already is: refused; one asked of a copy changed since: refused.
    expect((await post(`/api/library/${sourceId}/changes/versions/${ids[1]}/restore`, { version: undone.version })).status).toBe(409);
    expect((await post(`/api/library/${sourceId}/changes/versions/0/restore`, { version: "not-this-copy" })).status).toBe(409);
  });

  it("keeps the PDF's first reading as its original at the first change, and Undo puts the copy back as read", async () => {
    const { sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    const changed = make(sourceId, [
      { op: "take_out", block: 1, text: "Journal of Sleep Research" },
      { op: "repair", block: 1, from: "ï¬" },
      { op: "join", block: 2, word: "exam- ple" },
      { op: "table", blocks: [3, 4, 5], head: 1, rows: [["Place", "Mass"], ["Alaska", "79 kg"], ["Spain", "70 kg"]] },
    ]);
    // Four words of the running head out, and two halves of a word made one.
    expect(changed.words).toBe(first.words - 5);
    expect(changed.original).toBe(true);
    // The excerpt facts are checked against follows the copy.
    expect(getSource(store, sourceId).excerpt).toContain("the first study had 24 people");
    const original = await fetch(`${base}/api/library/${sourceId}/original`);
    const page = await original.text();
    expect(page).toContain("<p>Sleep after learning helps memory. Journal of Sleep Research The effect");
    expect(page.match(/<script/g)).toHaveLength(1);

    // Undo names the copy it undoes: one changed elsewhere since is reloaded first.
    const elsewhere = await post(`/api/library/${sourceId}/changes/undo`, { version: copyVersion(first.blocks) });
    expect(elsewhere.status).toBe(409);
    expect((await elsewhere.json()).message).toBe("Changed elsewhere; reload to see it.");
    const once = await (await post(`/api/library/${sourceId}/changes/undo`, { version: copyVersion(changed.blocks) })).json();
    expect(once.snapshot.blocks).toEqual(first.blocks);
    expect(getSource(store, sourceId).excerpt).toContain("the ï¬rst study");
    expect(snapshotOriginal(store, sourceId)).toBe(page.slice(0, page.lastIndexOf("<script")));
    expect((await post(`/api/library/${sourceId}/changes/undo`, { version: once.version })).status).toBe(409);
  });

  it("checks every edit again when it is made: one that changes the author's words, or on another copy, is refused", async () => {
    const { sourceId } = await pdfSpace();
    const first = getSnapshot(store, sourceId)!;
    const tampered: ChangeOp[] = [
      { op: "table", blocks: [3, 4, 5], head: 1, rows: [["Place", "Mass"], ["Alaska", "97 kg"], ["Spain", "70 kg"]] },
      { op: "take_out", block: 1, text: "not found in" },
      { op: "join", block: 1, word: "Sleep Research" },
    ];
    for (const op of tampered) expect(() => make(sourceId, [op])).toThrow(/^This change can't be made: /);
    expect(() => makeChange(store, sourceId, [{ op: "remove", block: 6 }], "not-this-copy")).toThrow(StateError);
    expect(getSnapshot(store, sourceId)!.blocks).toEqual(first.blocks);
    expect(snapshotOriginal(store, sourceId)).toBeNull();
  });

  it("starts a new copy with its own versions", async () => {
    const { sourceId } = await pdfSpace();
    make(sourceId, [{ op: "remove", block: 6 }]);
    pasteSnapshot(store, sourceId, PDF_TEXT);
    expect(copyVersions(store, sourceId)).toHaveLength(1);
    expect(getSnapshot(store, sourceId)!.original).toBe(false);
  });

  it("undoes and restores only in a research space", async () => {
    const { sourceId } = await pdfSpace();
    make(sourceId, [{ op: "remove", block: 6 }]);
    const version = copyVersion(getSnapshot(store, sourceId)!.blocks);
    store.db.run("UPDATE goals SET space = 0");
    expect((await post(`/api/library/${sourceId}/changes/undo`, { version })).status).toBe(404);
    expect((await post(`/api/library/${sourceId}/changes/versions/0/restore`, { version })).status).toBe(404);
    expect(getSnapshot(store, sourceId)!.blocks).toHaveLength(6);
  });

  it("leads to a fresh start of the tutor's prompt, so a cache kept for the copy before isn't claimed (RT1)", async () => {
    const { slug, sourceId } = await pdfSpace();
    const goalId = store.getGoal(slug).id;
    const before = tutorCopy(store, goalId, sourceId, 100_000);
    noteCached("anthropic/claude", before.prefix, { cacheRead: 0, cacheWrite: 100_000 }, true);
    expect(cachedUntil("anthropic/claude", before.prefix)).not.toBeNull();
    const made = make(sourceId, [{ op: "take_out", block: 1, text: "Journal of Sleep Research" }]);
    const after = tutorCopy(store, goalId, sourceId, 100_000);
    expect(after.prefix).not.toBe(before.prefix);
    expect(cachedUntil("anthropic/claude", after.prefix)).toBeNull();
    await post(`/api/library/${sourceId}/changes/undo`, { version: copyVersion(made.blocks) });
    expect(tutorCopy(store, goalId, sourceId, 100_000).prefix).toBe(before.prefix);
  });

  it("keeps a split as made: at the offset its words were at then", async () => {
    const { sourceId } = await pdfSpace();
    make(sourceId, [{ op: "take_out", block: 1, text: "Journal of Sleep Research" }, { op: "split", block: 1, startsWith: "The effect" }]);
    const [kept] = copyHistory(store, sourceId);
    expect(kept!.ops[1]).toEqual({ op: "split", block: 1, at: "Sleep after learning helps memory. ".length });
    expect(textsOf(getSnapshot(store, sourceId)!.blocks.slice(1, 3))).toEqual(["Sleep after learning helps memory.", "The effect was not found in mice, and the ï¬rst study had 24 people."]);
  });
});
