import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { pluginName, readWidget, widgetNote, type PluginManifest } from "@openmente/plugin-sdk";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { VerifierError, type Verifier } from "../verify/verifier.ts";
import { readMarkdown } from "../worksheet/markdown.ts";
import { PluginHost, pluginsForGoal, setGoalPlugin } from "./host.ts";
import { setPlugins } from "./taking-part.ts";
import { figureInUse, keepRecord, keptWidget, MOST_LEFT, MOST_RECORDS, recordsOf, setPluginOff, widgetView } from "./widgets.ts";

const manifest: PluginManifest = { contract: 1, id: "chess", title: "Chess", subjects: ["chess"], kinds: [{ name: "board", help: "A board.", tasks: [] }] };
const newStore = () => new Store(statePath(mkdtempSync(join(tmpdir(), "om-widgets-"))));
const worker = fileURLToPath(new URL("./test-widget-worker.mjs", import.meta.url));
const block = (text: string, title = "The Ruy Lopez") => `kind: chess.board\ntitle: ${title}\ntext: ${text}`;

describe("a plugin's figure in a text", () => {
  it("names its plugin in the text itself", () => {
    expect(readWidget(block("e4"))).toEqual({ plugin: "chess", kind: "board", title: "The Ruy Lopez" });
    expect(readWidget("kind: music-theory.stave")).toEqual({ plugin: "music-theory", kind: "stave", title: "" });
    for (const other of ["kind: plane\npoint: 1, 2", "", "kind: ../x.y", "kind: chess.board.more", `kind: chess.board\n${"a".repeat(5000)}`]) expect(readWidget(other), other.slice(0, 30)).toBeNull();
    // A writer's small slips are read as meant.
    expect(readWidget("title: Fork\r\nKind: Chess.board  \r\nfen: x")).toEqual({ plugin: "chess", kind: "board", title: "Fork" });
    expect(readWidget(`kind: chess.board\ntitle: a\u202eb\ud800\u2028c`)!.title).toBe("abc");
    const started = performance.now();
    readWidget(`kind: chess.board\ntitle:${" ".repeat(3900)}a\u2028b`);
    readWidget(`kind: chess.board\ntitle:${" ".repeat(390)}a\u2028b`);
    expect(performance.now() - started).toBeLessThan(50);
    expect(pluginName("music-theory")).toBe("Music theory");
  });

  it("keeps its picture, and shows it when the plugin is off or gone", async () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker }]);
    const on = await widgetView(store, host, block("e4"));
    expect(on).toMatchObject({ state: "on", plugin: "chess", name: "Chess", title: "The Ruy Lopez", words: "A board with e4." });
    expect(widgetNote(on!)).toBe("");

    setPluginOff(store, "chess", true);
    setPluginOff(store, "chess", true);
    const off = await widgetView(store, host, block("e4"));
    expect(off).toEqual({ ...on, state: "off" });
    expect(widgetNote(off!)).toBe("Shown as a picture: the Chess plugin is turned off.");

    host.remove("chess");
    const gone = await widgetView(store, host, block("e4"));
    // Its name is the one it had, though nothing of the plugin is left.
    expect(gone).toEqual({ ...on, state: "missing" });
    expect(widgetNote(gone!)).toBe("Shown as a picture: the Chess plugin isn't installed.");

    // Back on, it is as it was.
    host.install({ manifest, worker });
    setPluginOff(store, "chess", false);
    expect(await widgetView(store, host, block("e4"))).toEqual(on);
  });

  it("says which plugin it needs when no picture was ever kept", async () => {
    const store = newStore();
    const gone = await widgetView(store, new PluginHost(), block("e4"));
    expect(gone).toMatchObject({ state: "missing", name: "Chess", svg: null, title: "The Ruy Lopez" });
    expect(widgetNote(gone!)).toBe("This figure needs the Chess plugin, which isn't installed.");
    setPluginOff(store, "chess", true);
    const off = await widgetView(store, new PluginHost([{ manifest, worker }]), block("e4"));
    expect(widgetNote(off!)).toBe("This figure needs the Chess plugin, which is turned off.");
  });

  it("is never lost to a plugin that crashes or answers with nonsense, and nothing of that is kept", async () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker }]);
    for (const how of ["crash", "markup", "large", "wordless", "unreadable", "half", "nameless", "surrogate"]) {
      const view = await widgetView(store, host, block(how));
      expect(view, how).toMatchObject({ state: "failed", svg: null, title: "The Ruy Lopez" });
      expect(widgetNote(view!)).toBe("The Chess plugin couldn't draw this figure.");
      expect(keptWidget(store, block(how))).toBeUndefined();
    }
    expect(await widgetView(store, host, "kind: chess.unknown")).toMatchObject({ state: "failed" });
  });

  it("draws many at once a few at a time, and one asked for twice once", async () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker }]);
    let calls = 0;
    const call = host.call.bind(host);
    host.call = (...args) => (calls++, call(...args));
    const views = await Promise.all(Array.from({ length: 24 }, (_, k) => widgetView(store, host, block(`move ${k % 12}`))));
    expect(views.map((view) => view!.state)).toEqual(Array(24).fill("on"));
    expect(calls).toBe(24);
  });

  it("doesn't ask a plugin that failed again at every look, and draws again for a new version", async () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker, version: "1.0.0" }]);
    let calls = 0;
    const count = () => {
      const call = host.call.bind(host);
      host.call = (...args) => (calls++, call(...args));
    };
    count();
    await widgetView(store, host, block("crash"));
    const once = calls;
    expect(await widgetView(store, host, block("crash"))).toMatchObject({ state: "failed" });
    expect(calls).toBe(once);
    await widgetView(store, host, block("e4"));
    calls = 0;
    await widgetView(store, host, block("e4"));
    expect(calls).toBe(0);
    host.install({ manifest, worker, version: "1.1.0" });
    expect(await widgetView(store, host, block("e4"))).toMatchObject({ state: "on" });
    expect(calls).toBe(2);
    // One that can't draw it any more leaves the picture that was there.
    host.install({ manifest, worker: join(tmpdir(), "nowhere.mjs"), version: "2.0.0" });
    const view = await widgetView(store, host, block("e4"));
    expect(view).toMatchObject({ state: "failed", words: "A board with e4." });
    expect(widgetNote(view!)).toBe("Shown as a picture: the Chess plugin couldn't draw it just now.");
  });

  it("goes with the plugin's switch for everything, which a goal's own choice comes after", () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker }]);
    const goal = store.createGoal({ kind: "course", statement: "Learn chess", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const enabled = () => pluginsForGoal(store, host, goal.id)[0]!.enabled;
    expect(enabled()).toBe(true);
    setGoalPlugin(store, goal.id, "chess", true);
    setPluginOff(store, "chess", true);
    expect(enabled()).toBe(false);
    setPluginOff(store, "chess", false);
    expect(enabled()).toBe(true);
  });

  it("is asked for, and its plugin switched, over the app's own address", async () => {
    const store = newStore();
    const host = new PluginHost([{ manifest, worker }]);
    const server = createGateway({ token: TEST_TOKEN, store, plugins: host } as Parameters<typeof createGateway>[0]);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const ask = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(address + path, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    try {
      expect((await ask("GET", "/api/plugins")).body).toMatchObject({ plugins: [{ id: "chess", title: "Chess", enabled: true }] });
      expect((await ask("POST", "/api/widget", { block: block("d4") })).body).toMatchObject({ widget: { state: "on", words: "A board with d4." } });
      expect((await ask("PUT", "/api/plugins/chess", { enabled: false })).body).toMatchObject({ plugins: [{ id: "chess", title: "Chess", enabled: false }] });
      expect((await ask("POST", "/api/widget", { block: block("d4") })).body).toMatchObject({ widget: { state: "off", words: "A board with d4." } });
      expect((await ask("POST", "/api/widget", { block: "kind: plane" })).body).toEqual({ widget: null });
      expect((await ask("PUT", "/api/plugins/other", { enabled: true })).status).toBe(404);
      expect((await ask("PUT", "/api/plugins/chess", { enabled: "no" })).status).toBe(400);
      expect((await ask("POST", "/api/widget", { block: "a".repeat(5000) })).status).toBe(400);
      expect((await fetch(`${address}/api/plugins`, { headers: { "x-openmente-token": "another" } })).status).toBe(403);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("has Python run where it reaches nothing, one figure's at a time, and tells the learner what went wrong", async () => {
    const store = newStore();
    const playing: PluginManifest = { ...manifest, contract: 2, kinds: [{ name: "board", help: "A board.", tasks: [], asks: true }, { name: "still", help: "A picture.", tasks: [] }] };
    let run: (code: string) => Promise<unknown> = async (code) => ({ code });
    const verifier = { call: (fn: string, [code]: unknown[], time: number) => (expect([fn, time]).toEqual(["om_python", 3000]), run(code as string)) } as unknown as Verifier;
    const open = async (opts: object) => {
      const server = createGateway({ token: TEST_TOKEN, store, plugins: new PluginHost([{ manifest: playing, worker }]), ...opts } as Parameters<typeof createGateway>[0]);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const ask = async (data: unknown, figure = block("e4"), token = TEST_TOKEN) => {
        const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/widget/python`, { method: "POST", headers: { "x-openmente-token": token, "content-type": "application/json" }, body: JSON.stringify({ block: figure, data }) });
        return { status: res.status, ...((await res.json()) as object) };
      };
      return { server, ask };
    };
    const { server, ask } = await open({ figurePython: verifier });
    const bare = await open({});
    try {
      store.createGoal({ kind: "course", statement: "Learn chess", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
      expect(await ask("result = 1")).toEqual({ status: 200, answer: { code: "result = 1" } });
      expect((await ask({ code: "x" })).status).toBe(400);
      for (const long of ["x".repeat(30_001), "x".repeat(50_000)]) expect(await ask(long)).toMatchObject({ status: 400, message: "That is too much Python for a figure to run." });
      run = async (code) => code.length;
      expect(await ask("\n\"".repeat(15_000))).toEqual({ status: 200, answer: 30_000 });
      expect((await ask("x", block("e4").replace("chess.board", "chess.still"))).status).toBe(404);
      expect((await ask("x", block("e4"), "another")).status).toBe(403);
      expect((await bare.ask("x")).status).toBe(503);
      for (const [kind, status, message] of [["timeout", 422, /more than 3 seconds/], ["crashed", 422, /too much memory/], ["unavailable", 503, /just now/], ["python", 422, /^NameError: x$/]] as const) {
        run = async () => { throw new VerifierError(kind, "NameError: x"); };
        expect(await ask("x")).toMatchObject({ status, message: expect.stringMatching(message) });
      }
      run = async () => "x".repeat(60_000);
      expect(await ask("x")).toMatchObject({ status: 422, message: expect.stringMatching(/too long/) });
      let finish: ((value: unknown) => void) | undefined;
      run = () => new Promise((resolve) => (finish = resolve));
      const first = ask("a");
      await vi.waitFor(() => expect(finish).toBeDefined());
      expect(await ask("b")).toMatchObject({ status: 409 });
      finish!(1);
      expect(await first).toEqual({ status: 200, answer: 1 });
      setPluginOff(store, "chess", true);
      expect((await ask("x")).status).toBe(404);
    } finally {
      await Promise.all([server, bare.server].map((each) => new Promise((resolve) => each.close(resolve))));
    }
  });

  it("asks its own plugin, and is kept as the learner left it, but for a graded question that is open", async () => {
    const store = newStore();
    const playing: PluginManifest = { ...manifest, contract: 2, kinds: [{ name: "board", help: "A board.", tasks: [], asks: true }, { name: "still", help: "A picture.", tasks: [] }], start: { label: "Play it", block: "kind: chess.board" } };
    const host = new PluginHost([{ manifest: playing, worker, frame: { file: worker } }]);
    const server = createGateway({ token: TEST_TOKEN, store, plugins: host } as Parameters<typeof createGateway>[0]);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/widget`;
    const ask = async (path: string, body: unknown) => {
      const res = await fetch(address + path, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, ...((await res.json()) as object) } as { status: number; answer?: unknown; message?: string; widget?: { kept?: unknown } };
    };
    const keptOf = async (text: string) => (await ask("", { block: block(text) })).widget?.kept;
    try {
      setPlugins({ store, host });
      const goal = store.createGoal({ kind: "course", statement: "Learn chess", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
      expect(await ask("/ask", { block: block("e4"), data: { moves: ["e2e4"] } })).toEqual({ status: 200, answer: { asked: { moves: ["e2e4"] } } });
      expect(await ask("/ask", { block: block("e4"), data: "crash" })).toMatchObject({ status: 502, message: "The Chess plugin didn't answer. Try again." });
      expect(await keptOf("e4")).toEqual({ state: null, latest: null });
      await ask("/keep", { block: block("e4"), data: { moves: 1 }, words: "A game." });
      await ask("/keep", { block: block("e4"), data: { moves: 2 }, words: "A game,\u0000 later." });
      expect(await keptOf("e4")).toEqual({ state: { moves: 2 }, latest: { moves: 2 } });
      // Another figure of the plugin's starts from what was used last; another learner from nothing.
      expect(await keptOf("d4")).toEqual({ state: null, latest: { moves: 2 } });
      expect(figureInUse(store, goal.learnerId, "chess", {})).toEqual({ title: "The Ruy Lopez", words: "A game,  later." });
      expect(figureInUse(store, goal.learnerId, "chess", { since: new Date(Date.now() + 1000) })).toBeUndefined();
      expect(figureInUse(store, goal.learnerId, "chess", { block: block("d4") })).toBeUndefined();
      expect(figureInUse(store, "another", "chess", {})).toBeUndefined();

      // Records are the plugin's, whichever figure keeps them, and each learner's own.
      const records = async () => ((await ask("/records", { block: block("d4"), data: null })) as unknown as { records: { id: string; data: unknown }[] }).records.map(({ id, data }) => [id, data]);
      await ask("/record", { block: block("e4"), id: "1", data: { moves: 1 } });
      await ask("/record", { block: block("d4"), id: "2", data: { moves: 9 } });
      expect((await records()).map(([id]) => id).sort()).toEqual(["1", "2"]);
      await new Promise((done) => setTimeout(done, 5));
      await ask("/record", { block: block("e4"), id: "1", data: { moves: 2 } });
      expect(await records()).toEqual([["1", { moves: 2 }], ["2", { moves: 9 }]]);
      expect(recordsOf(store, "another", "chess")).toEqual([]);
      await ask("/record", { block: block("e4"), id: "2", data: null });
      expect(await records()).toEqual([["1", { moves: 2 }]]);
      for (const id of [undefined, "", "a b", "x".repeat(41)]) expect((await ask("/record", { block: block("e4"), id, data: 1 })).status, String(id)).toBe(400);
      for (let k = 0; k < MOST_RECORDS + 3; k++) keepRecord(store, goal.learnerId, "chess", `n${String(k).padStart(5, "0")}`, k);
      expect(await records()).toHaveLength(MOST_RECORDS);
      expect((await records())[0]).toEqual([`n0${MOST_RECORDS + 2}`, MOST_RECORDS + 2]);

      for (const refused of [{ block: "kind: chess.still", data: 1 }, { block: "kind: other.board", data: 1 }, { block: "nonsense", data: 1 }]) for (const path of ["/ask", "/keep"]) expect((await ask(path, refused)).status, JSON.stringify(refused)).toBe(404);
      for (const wrong of [{ block: block("e4") }, { block: block("e4"), data: "x".repeat(MOST_LEFT) }, { block: block("e4"), data: 1, more: 1 }]) expect((await ask("/keep", wrong)).status).toBe(400);

      // A lesson left at its check holds back its own figures, and no board the tutor draws meanwhile.
      const lesson = JSON.stringify({ lesson: { sections: [{ body: `See:\n\n\`\`\`interactive\n${block("e4")}\n\`\`\`` }], checkQuestions: [1, 2] } });
      store.db.run("INSERT INTO sessions (id, goal_id, status, blueprint, inputs_hash, assets, progress, created_at) VALUES ('s1', ?, 'active', '{}', 'h', ?, '{\"step\":\"check\"}', ?)", goal.id, lesson, new Date().toISOString());
      expect((await ask("/ask", { block: block("e4"), data: 1 })).status).toBe(409);
      expect((await ask("/ask", { block: block("d4"), data: 1 })).status).toBe(200);
      store.db.run("DELETE FROM sessions");

      store.db.run("INSERT INTO assessments (id, goal_id, kind, status, concept_ids, created_at) VALUES ('c1', ?, 'checkpoint', 'open', '[]', ?)", goal.id, new Date().toISOString());
      expect(await ask("/ask", { block: block("e4"), data: 1 })).toMatchObject({ status: 409, message: expect.stringMatching(/still have open.*Play it, on your goal's page/) });
      expect((await ask("/python", { block: block("e4"), data: "result = 1" })).status).toBe(409);
      // But for the figure that is opened by itself, which is about no question.
      expect((await ask("/ask", { block: "kind: chess.board", data: 1 })).status).toBe(200);
      // What is there already is still kept.
      expect((await ask("/keep", { block: block("e4"), data: 3 })).status).toBe(200);
      setPluginOff(store, "chess", true);
      expect((await ask("/ask", { block: block("e4"), data: 1 })).status).toBe(404);
    } finally {
      setPlugins(undefined);
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("is words on paper, never the block's own text", () => {
    const paper = JSON.stringify(readMarkdown(`Before.\n\n\`\`\`interactive\n${block("e4")}\n\`\`\`\n\nBetween.\n\n\`\`\`interactive\nkind: plane\npoint: 2, 3\n\`\`\`\n\nAfter.`));
    expect(paper).toContain("The Ruy Lopez (an interactive figure, made with the Chess plugin)");
    expect(paper).toContain("A point at (2, 3).");
    expect(paper).not.toContain("kind:");
    expect(paper).toContain("After.");
    const cut = JSON.stringify(readMarkdown(`Before.\n\n\`\`\`interactive\nnonsense: 1\n\`\`\`\n\nLast.\n\n\`\`\`interactive\nkind: chess.board\nfen: r3`));
    expect(cut).toContain("A figure that can't be shown here.");
    expect(cut).toContain("Last.");
    for (const raw of ["nonsense", "fen", "interactive\\n"]) expect(cut).not.toContain(raw);
  });
});
