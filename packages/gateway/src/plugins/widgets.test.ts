import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pluginName, readWidget, widgetNote, type PluginManifest } from "@openmente/plugin-sdk";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { readMarkdown } from "../worksheet/markdown.ts";
import { PluginHost, pluginsForGoal, setGoalPlugin } from "./host.ts";
import { keptWidget, setPluginOff, widgetView } from "./widgets.ts";

const manifest: PluginManifest = { contract: 1, id: "chess", title: "Chess", subjects: ["chess"], kinds: [{ name: "board", help: "A board.", tasks: [] }] };
const newStore = () => new Store(statePath(mkdtempSync(join(tmpdir(), "om-widgets-"))));
const worker = fileURLToPath(new URL("./test-widget-worker.mjs", import.meta.url));
const block = (text: string, title = "The Ruy Lopez") => `kind: chess.board\ntitle: ${title}\ntext: ${text}`;

describe("a plugin's figure in a text", () => {
  it("names its plugin in the text itself", () => {
    expect(readWidget(block("e4"))).toEqual({ plugin: "chess", kind: "board", title: "The Ruy Lopez" });
    expect(readWidget("kind: music-theory.stave")).toEqual({ plugin: "music-theory", kind: "stave", title: "" });
    for (const other of ["kind: plane\npoint: 1, 2", "", "title: x\nkind: chess.board", "kind: ../x.y", "kind: Chess.board", "kind: chess.board.more", `kind: chess.board\n${"a".repeat(5000)}`]) expect(readWidget(other), other.slice(0, 30)).toBeNull();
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
    for (const how of ["crash", "markup", "large", "wordless", "unreadable"]) {
      const view = await widgetView(store, host, block(how));
      expect(view, how).toMatchObject({ state: "failed", svg: null, title: "The Ruy Lopez" });
      expect(widgetNote(view!)).toBe("The Chess plugin couldn't draw this figure.");
      expect(keptWidget(store, block(how))).toBeUndefined();
    }
    expect(await widgetView(store, host, "kind: chess.unknown")).toMatchObject({ state: "failed" });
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
      expect((await ask("GET", "/api/plugins")).body).toEqual({ plugins: [{ id: "chess", title: "Chess", enabled: true }] });
      expect((await ask("POST", "/api/widget", { block: block("d4") })).body).toMatchObject({ widget: { state: "on", words: "A board with d4." } });
      expect((await ask("PUT", "/api/plugins/chess", { enabled: false })).body).toEqual({ plugins: [{ id: "chess", title: "Chess", enabled: false }] });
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

  it("is words on paper, never the block's own text", () => {
    const paper = JSON.stringify(readMarkdown(`Before.\n\n\`\`\`interactive\n${block("e4")}\n\`\`\`\n\nBetween.\n\n\`\`\`interactive\nkind: plane\npoint: 2, 3\n\`\`\`\n\nAfter.`));
    expect(paper).toContain("The Ruy Lopez (an interactive figure, made with the Chess plugin: open it in OpenMente)");
    expect(paper).toContain("A point at (2, 3).");
    expect(paper).not.toContain("kind:");
    expect(paper).toContain("After.");
  });
});
