import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { newKey, signFolder } from "../../../plugin-sdk/scripts/sign.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { PluginHost } from "./host.ts";
import { PluginShelf, type ShelfOptions } from "./shelf.ts";
import { pluginIsOff, setPluginOff } from "./widgets.ts";

const key = newKey();
const keys = { k: key.publicKey };
const base = mkdtempSync(join(tmpdir(), "om-shelf-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const worker = fileURLToPath(new URL("./test-widget-worker.mjs", import.meta.url));

let count = 0;
let folder = "";
let host: PluginHost;
beforeEach(() => {
  folder = join(base, `shelf${count++}`);
  mkdirSync(folder);
  host = new PluginHost();
});

function put(id: string, version: string, { signed = true, at = join(folder, id, version), manifest = {} }: { signed?: boolean; at?: string; manifest?: object } = {}): string {
  mkdirSync(at, { recursive: true });
  cpSync(worker, join(at, "worker.mjs"));
  writeFileSync(join(at, "plugin.json"), JSON.stringify({ manifest: { contract: 1, id, title: id.toUpperCase(), subjects: [id], ...manifest }, version, worker: "worker.mjs" }));
  if (signed) signFolder(at, key.privateKey, "k");
  return at;
}
const shelve = async (options: ShelfOptions = {}) => {
  const shelf = new PluginShelf(folder, host, { keys, ...options });
  await shelf.load();
  return shelf;
};

describe("the plugins on this computer", () => {
  it("are the official ones, each in its newest whole version; the rest are named with why", async () => {
    put("chess", "1.2.0");
    put("chess", "1.10.0");
    writeFileSync(join(put("chess", "2.0.0"), "worker.mjs"), "changed");
    put("fake", "1.0.0", { signed: false });
    mkdirSync(join(folder, "empty"));
    writeFileSync(join(folder, "notes.txt"), "x");
    symlinkSync(join(folder, "chess"), join(folder, "linked"));
    const shelf = await shelve();
    expect(host.list().map(({ id }) => [id, host.versionOf(id)])).toEqual([["chess", "1.10.0"]]);
    expect(shelf.refused().map(({ id, reason }) => [id, reason])).toEqual([["empty", "unofficial"], ["fake", "unofficial"]]);
  });

  it("are named whatever their folder is called, and can be removed by that name", async () => {
    for (const name of ["chess (1)", "My Plugin", "ünï"]) put("chess", "1.0.0", { at: join(folder, name, "1.0.0") });
    const shelf = await shelve();
    expect(shelf.refused().map(({ id }) => id).sort()).toEqual(["My Plugin", "chess (1)", "ünï"].sort());
    expect(await shelf.remove("chess (1)")).toBe(true);
    expect(existsSync(join(folder, "chess (1)"))).toBe(false);
  });

  it("are neither run nor deleted through a link to another folder", async () => {
    const photos = join(folder, "docs", "Photos");
    mkdirSync(photos, { recursive: true });
    put("chess", "1.0.0", { at: join(folder, "docs", "chess", "1.0.0") });
    symlinkSync(join(folder, "docs"), join(folder, "plugins"));
    const shelf = new PluginShelf(join(folder, "plugins"), host, { keys });
    await shelf.load();
    expect([host.list(), shelf.refused()]).toEqual([[], []]);
    expect(await shelf.remove("Photos")).toBe(false);
    expect(existsSync(photos)).toBe(true);
  });

  it("are said to be still there when they can't be deleted", async () => {
    put("chess", "1.0.0");
    const shelf = await shelve();
    chmodSync(join(folder, "chess"), 0o500);
    try {
      expect(await shelf.remove("chess")).toBe(true);
      expect(host.list()).toEqual([]);
      expect(shelf.refused()).toMatchObject([{ id: "chess", name: "CHESS" }]);
      expect(shelf.refused()[0]!.message).toContain("couldn't be deleted");
    } finally {
      chmodSync(join(folder, "chess"), 0o700);
    }
    expect(await shelf.remove("chess")).toBe(true);
    expect([existsSync(join(folder, "chess")), shelf.refused()]).toEqual([false, []]);
  });

  it("aren't taken from under another's name, or another version's", async () => {
    put("chess", "1.0.0", { at: join(folder, "music", "1.0.0") });
    put("chess", "1.0.0", { at: join(folder, "chess", "9.0.0") });
    const shelf = await shelve();
    expect(host.list()).toEqual([]);
    expect(shelf.refused().map(({ reason }) => reason)).toEqual(["changed", "changed"]);
  });

  it("are none, and the app starts, when there is no folder or it can't be read", async () => {
    const shelf = new PluginShelf(join(folder, "nowhere"), host, { keys });
    await shelf.load();
    expect([host.list(), shelf.refused()]).toEqual([[], []]);
  });

  it("run unsigned only from the folders a writer named, which removing leaves alone", async () => {
    const at = put("music", "0.0.1", { signed: false, at: join(base, `writing${count}`) });
    const broken = join(base, `broken${count}`);
    mkdirSync(broken);
    const shelf = await shelve({ writing: [at, broken, join(base, "nowhere")] });
    expect(host.list().map(({ id }) => id)).toEqual(["music"]);
    expect(shelf.isBeingWritten("music")).toBe(true);
    expect(await shelf.remove("music")).toBe(true);
    expect(host.list()).toEqual([]);
    expect(existsSync(join(at, "plugin.json"))).toBe(true);
  });

  it("are taken off it whole, and nothing else is", async () => {
    put("chess", "1.0.0");
    put("chess", "1.1.0");
    put("fake", "1.0.0", { signed: false });
    const shelf = await shelve();
    for (const id of ["..", ".", "../chess", "other", "", "chess/1.0.0"]) expect(await shelf.remove(id), id).toBe(false);
    expect(await shelf.remove("chess")).toBe(true);
    expect(await shelf.remove("fake")).toBe(true);
    expect([existsSync(join(folder, "chess")), existsSync(join(folder, "fake")), existsSync(folder)]).toEqual([false, false, true]);
    expect([host.list(), shelf.refused()]).toEqual([[], []]);
    expect(await shelf.remove("chess")).toBe(false);
  });
});

describe("the plugins' page", () => {
  it("lists them, turns one off, and removes one and what was refused", async () => {
    put("chess", "1.0.0", { manifest: { about: "Boards.", guidance: "One idea.", checks: true, kinds: [{ name: "board", help: "x", tasks: [] }] } });
    put("fake", "1.0.0", { signed: false });
    const store = new Store(statePath(mkdtempSync(join(base, "home"))));
    // Asked before the plugins are known, the page waits rather than says there are none.
    const pluginShelf = new PluginShelf(folder, host, { keys });
    void pluginShelf.load();
    const server = createGateway({ token: TEST_TOKEN, store, plugins: host, pluginShelf, streamer: { streamSimple: () => (async function* () {})() } as never });
    const address = `http://127.0.0.1:${await listen(server, 0)}`;
    const ask = async (method: string, path: string, body?: object) => {
      const res = await fetch(address + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    try {
      const chess = { id: "chess", title: "CHESS", about: "Boards.", subjects: ["chess"], parts: ["interactive figures", "how a subject is taught", "checks on what the models write"], version: "1.0.0", enabled: true, failing: false };
      const first = (await ask("GET", "/api/plugins")).body;
      expect(first).toMatchObject({ plugins: [chess], refused: [{ id: "fake", name: "Fake" }] });
      expect((await ask("PUT", "/api/plugins/chess", { enabled: false })).body).toMatchObject({ plugins: [{ ...chess, enabled: false }] });
      // Neither turned on, nor removed twice.
      expect((await ask("PUT", "/api/plugins/fake", { enabled: true })).status).toBe(404);
      expect((await ask("DELETE", "/api/plugins/fake", {})).body).toMatchObject({ refused: [] });
      expect((await ask("DELETE", "/api/plugins/fake", {})).status).toBe(404);
      expect((await ask("DELETE", "/api/plugins/%2e%2e", {})).status).toBe(404);
      expect((await ask("DELETE", "/api/plugins/chess", {})).body).toEqual({ plugins: [], refused: [], offers: [] });
      // What was chosen for it goes with it.
      expect(pluginIsOff(store, "chess")).toBe(false);
      setPluginOff(store, "chess", true);
    } finally {
      await new Promise((done) => server.close(done));
      store.close();
    }
  });
});
