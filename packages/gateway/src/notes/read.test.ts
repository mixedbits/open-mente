import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { forgetVision } from "../models/vision.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { addNote, getNote, goalNotebook, notesPrompt, updateNote } from "./notes.ts";
import { unreadPhotos } from "./read.ts";

let home: string;
let store: Store;
let server: Server;
let ollama: Server;
let base: string;
let vision = true;
let replies: string[] = [];
let asked: { type: string; data?: string; mimeType?: string }[][] = [];
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-note-read-"));
  ollama = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ capabilities: vision ? ["completion", "vision"] : ["completion"] }));
  });
  const port = await listen(ollama, 0);
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test", providers: { ollama: { baseUrl: `http://127.0.0.1:${port}/v1` } } } }), home);
  store = new Store(statePath(home));
  server = createGateway({
    token: TEST_TOKEN,
    home,
    store,
    streamer: {
      streamSimple: (_m: unknown, c: { messages: { content: (typeof asked)[number] }[] }) =>
        (async function* () {
          asked.push(c.messages[0]!.content);
          const next = replies.length > 1 ? replies.shift()! : replies[0]!;
          if (next === "FAIL") throw new Error("the model is unavailable");
          yield { type: "text_delta", delta: next };
          yield { type: "done", reason: "stop" };
        })(),
    },
    resolve: async () => ({ provider: { id: "ollama" }, modelId: "test", apiKey: "" }),
  } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => ollama.close(r));
  forgetVision();
  store.close();
  await rm(home, { recursive: true, force: true });
});

const photo = (n: string) => ({ type: "image", attrs: { src: `data:image/jpeg;base64,${Buffer.from(n).toString("base64")}` } });
const read = (id: number) => fetch(`${base}/api/notes/${id}/read-photos`, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: "{}" });
const noteWith = (content: unknown[]) => {
  const goal = store.createGoal({ kind: "competence", statement: `Algebra ${Math.random()}`, weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  return { goal, note: addNote(store, goalNotebook(store, goal.id).id, { title: "Ch. 3", doc: { type: "doc", content } }) };
};

describe("a note's photos read for the tutor (PT2b)", () => {
  it("copies each photo's text under it, once, where the tutor reads it", async () => {
    const { goal, note } = noteWith([photo("one"), { type: "paragraph", content: [{ type: "text", text: "typed" }] }, photo("two")]);
    replies = ["Kernel: all x with $Ax = 0$\n\nRank plus nullity is n", "[no text found]"];
    asked = [];
    const res = await read(note.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ read: 2, left: 0 });
    expect(asked.map((c) => [c[0]!.type, c[0]!.mimeType])).toEqual([["image", "image/jpeg"], ["image", "image/jpeg"]]);
    const now = getNote(store, note.id);
    expect(now.text).toContain("From the photo:\nKernel: all x with $Ax = 0$\nRank plus nullity is n");
    expect(now.text).toContain("typed");
    expect((now.doc as { content: { type: string }[] }).content.map((n) => n.type)).toEqual(["image", "blockquote", "paragraph", "image"]);
    expect(unreadPhotos(now.doc)).toEqual([]);
    expect(notesPrompt(store, goal, null)).toContain("Rank plus nullity is n");
    // Nothing left: said, and no model asked.
    asked = [];
    expect((await read(note.id)).status).toBe(409);
    expect(asked).toEqual([]);
  });

  it("keeps what was read when a later photo fails, and says the failure when none was", async () => {
    const { note } = noteWith([photo("a"), photo("b")]);
    replies = ["first page", "FAIL"];
    expect(await (await read(note.id)).json()).toMatchObject({ read: 1, left: 1 });
    replies = ["FAIL"];
    expect((await read(note.id)).status).toBe(502);
    replies = [""];
    expect((await read(note.id)).status).toBe(502);
    expect(unreadPhotos(getNote(store, note.id).doc)).toHaveLength(1);
  });

  it("keeps what was read when a copy from before is saved, with a page covered by it", async () => {
    const { note } = noteWith([photo("d"), photo("e")]);
    replies = ["page d", "page e"];
    await read(note.id);
    // An editor opened before the read saves what it had, with a line typed.
    const old = { type: "doc", content: [photo("d"), { type: "paragraph", content: [{ type: "text", text: "my line" }] }] };
    const saved = updateNote(store, note.id, { doc: old, base: note.updatedAt });
    expect(saved.text).toContain("page d");
    expect(saved.text).toContain("page e");
    expect(saved.text).toContain("my line");
    expect(unreadPhotos(saved.doc)).toEqual([]);
  });

  it("keeps the text of a photo placed twice when a copy from before is saved", async () => {
    const { note } = noteWith([photo("f"), photo("f")]);
    replies = ["page f"];
    await read(note.id);
    const saved = updateNote(store, note.id, { doc: { type: "doc", content: [photo("f"), photo("f")] }, base: note.updatedAt });
    expect(saved.text.match(/page f/g)).toHaveLength(1);
  });

  it("is refused where no model sees pictures", async () => {
    const { note } = noteWith([photo("c")]);
    vision = false;
    forgetVision();
    const res = await read(note.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toMatch(/can see pictures/);
  });
});
