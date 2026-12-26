import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { publish as publishWith, type PublishOptions } from "../../../plugin-sdk/scripts/publish.ts";
import { newKey } from "../../../plugin-sdk/scripts/sign.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { pack, unpack } from "./archive.ts";
import { type Catalogue, type CatalogueOptions, LIST_AT, LIST_FILE, PluginCatalogue, readCatalogue, RELEASES, signCatalogue } from "./catalogue.ts";
import { UpdateChoices } from "./choices.ts";
import { DailyLook } from "./daily.ts";
import { PluginHost } from "./host.ts";
import { PluginShelf } from "./shelf.ts";
import { setPluginOff } from "./widgets.ts";

const [ours, spare, stranger] = [newKey(), newKey(), newKey()];
const keys = { "k-1": ours.publicKey, "k-2": spare.publicKey };
const base = mkdtempSync(join(tmpdir(), "om-catalogue-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
/** As a publisher does it: from the list there is, or saying that there is none yet. */
const publish = (out: string, file: string, name: string, folders: string[], withdraw: string[] = [], more: PublishOptions = {}) => publishWith(out, file, name, folders, { withdraw, keys, isFirst: !existsSync(join(out, LIST_FILE)), ...more });
const keyFiles = { ours: join(base, "ours.pem"), stranger: join(base, "stranger.pem"), spare: join(base, "spare.pem") };
writeFileSync(keyFiles.ours, ours.privateKey);
writeFileSync(keyFiles.stranger, stranger.privateKey);
writeFileSync(keyFiles.spare, spare.privateKey);
const worker = fileURLToPath(new URL("./test-widget-worker.mjs", import.meta.url));

let count = 0;
/** What is published, where a computer keeps its plugins, and what was asked of the web. */
let web = "";
let folder = "";
let asked: string[] = [];
let host: PluginHost;
beforeEach(() => {
  [web, folder] = [join(base, `web${++count}`), join(base, `home${count}`, "plugins")];
  asked = [];
  host = new PluginHost();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** A plugin's folder as its build makes it, with a program of its own beside the worker. */
function built(version: string, more: object = {}, id = "chess"): string {
  const at = join(base, `built${++count}`);
  mkdirSync(join(at, "engine"), { recursive: true });
  cpSync(worker, join(at, "worker.mjs"));
  writeFileSync(join(at, "engine", "run"), "#!/bin/sh\necho hello\n", { mode: 0o755 });
  writeFileSync(join(at, ".DS_Store"), "left by the system");
  writeFileSync(join(at, "plugin.json"), JSON.stringify({ manifest: { contract: 1, id, title: "Chess", subjects: ["chess"], about: `Boards, ${version}.`, kinds: [{ name: "board", help: "x", tasks: [] }] }, version, worker: "worker.mjs", ...more }));
  return at;
}
const fetchFromWeb = (async (url: string | URL | Request) => {
  asked.push(String(url));
  // Each file is looked for only in the release it belongs to.
  const [release, name = ""] = String(url).slice(RELEASES.length).split("/");
  const file = join(web, release === "plugins" ? LIST_FILE : name.startsWith(release!.replace("-v", "-")) && name !== LIST_FILE ? name : "nowhere");
  return existsSync(file) ? new Response(readFileSync(file)) : new Response("no", { status: 404 });
}) as typeof fetch;
function computer(options: CatalogueOptions = {}) {
  const catalogue = new PluginCatalogue(folder, { keys, platform: "darwin-arm64", fetch: fetchFromWeb, ...options });
  const shelf = new PluginShelf(folder, host, { keys, platform: "darwin-arm64", catalogue });
  return { catalogue, shelf };
}
const here = () => (existsSync(folder) ? readdirSync(folder).sort() : []);
const relist = (change: (list: Catalogue) => void, key = ours.privateKey, name = "k-1") => {
  const list = readCatalogue(readFileSync(join(web, LIST_FILE)), keys);
  change(list);
  writeFileSync(join(web, LIST_FILE), signCatalogue(list, key, name));
};

describe("a plugin from the published list", () => {
  it("is added, runs, and is updated, with the version before kept to go back to", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const { catalogue, shelf } = computer();
    await shelf.load();
    expect([catalogue.offers(), asked]).toEqual([[], []]);
    expect(await catalogue.refresh()).toBe(true);
    const [offer] = catalogue.offers();
    expect(offer).toMatchObject({ id: "chess", title: "Chess", about: "Boards, 1.0.0.", version: "1.0.0", size: statSync(join(web, "chess-1.0.0.tar.gz")).size });
    await Promise.all([shelf.add(offer!), shelf.add(offer!)]);
    // Asked for twice, it was downloaded once.
    expect(asked).toEqual([RELEASES + LIST_AT, `${RELEASES}chess-v1.0.0/chess-1.0.0.tar.gz`]);
    expect(host.versionOf("chess")).toBe("1.0.0");
    expect(await host.call("chess", { method: "read", kind: "board", text: "text: e4" })).toEqual({ text: "e4" });
    // What is a program can be run, and what isn't can't.
    const mode = (file: string) => statSync(join(folder, "chess", "1.0.0", file)).mode & 0o111;
    expect([mode("engine/run") !== 0, mode("worker.mjs"), existsSync(join(folder, "chess", "1.0.0", ".DS_Store"))]).toEqual([true, 0, false]);

    for (const version of ["1.1.0", "1.10.0"]) {
      await publish(web, keyFiles.ours, "k-1", [built(version)]);
      await catalogue.refresh();
      await shelf.add(catalogue.offers()[0]!);
      expect(host.versionOf("chess")).toBe(version);
    }
    expect(readdirSync(join(folder, "chess")).sort()).toEqual(["1.1.0", "1.10.0"]);
    expect(here()).toEqual([LIST_FILE, "chess"]);
    // The app started again has it, and knows the list without the internet.
    host = new PluginHost();
    const again = computer({ fetch: () => Promise.reject(new Error("offline")) });
    await again.shelf.load();
    expect([host.versionOf("chess"), again.catalogue.offers()[0]!.version]).toEqual(["1.10.0", "1.10.0"]);
    await expect(again.catalogue.refresh()).rejects.toThrow("online");
  });

  it("is offered only where it runs: this kind of computer, and this app's contract", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0", { platforms: ["darwin-arm64"] }), built("1.0.0", { platforms: ["linux-x64"] }), built("0.9.0")]);
    relist((list) => list.plugins[0]!.releases.push({ ...list.plugins[0]!.releases[0]!, version: "2.0.0", contract: 4 }));
    const files: string[] = [];
    for (const platform of ["darwin-arm64", "linux-x64", "win32-x64"]) {
      const { catalogue } = computer({ platform });
      await catalogue.refresh();
      files.push(catalogue.offers()[0]!.release.file);
    }
    expect(files).toEqual(["chess-1.0.0-darwin-arm64.tar.gz", "chess-1.0.0-linux-x64.tar.gz", "chess-0.9.0.tar.gz"]);
  });

  it("is turned off when its version is withdrawn, and never comes back by an older list", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const old = readFileSync(join(web, LIST_FILE));
    const { catalogue, shelf } = computer();
    await catalogue.refresh();
    await shelf.add(catalogue.offers()[0]!);
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.0.0"]);
    expect(await catalogue.refresh()).toBe(true);
    await shelf.load();
    expect([host.list(), catalogue.offers()]).toEqual([[], []]);
    expect(shelf.refused()).toEqual([expect.objectContaining({ id: "chess", reason: "withdrawn" })]);
    writeFileSync(join(web, LIST_FILE), old);
    await expect(catalogue.refresh()).rejects.toThrow("older than the one here");
    expect(catalogue.isWithdrawn("chess", "1.0.0")).toBe(true);
    // Nor after a start without the internet.
    const again = computer();
    await again.shelf.load();
    expect(host.list()).toEqual([]);
  });

  it("goes back to the version before when only the newest is withdrawn", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const { catalogue, shelf } = computer();
    await catalogue.refresh();
    await shelf.add(catalogue.offers()[0]!);
    await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
    await catalogue.refresh();
    await shelf.add(catalogue.offers()[0]!);
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.1.0"]);
    await catalogue.refresh();
    await shelf.load();
    expect([host.versionOf("chess"), shelf.refused()]).toEqual(["1.0.0", []]);
  });
});

describe("the list", () => {
  it("is believed only when one of the build's keys signed it, whole", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const good = readFileSync(join(web, LIST_FILE));
    const theirs = join(base, `theirs${count}`);
    await publish(theirs, keyFiles.stranger, "k-1", [built("1.0.0")]);
    const text = good.subarray(good.indexOf(10) + 1);
    for (const [what, file] of Object.entries({
      "a stranger's": readFileSync(join(theirs, LIST_FILE)),
      "changed": Buffer.from(good.toString("latin1").replace("Boards", "Bombs!"), "latin1"),
      "cut short": good.subarray(0, -10),
      "unsigned": text,
      "a key nobody has": Buffer.concat([Buffer.from("toString "), good.subarray(4)]),
      "empty": Buffer.alloc(0),
    })) {
      writeFileSync(join(web, LIST_FILE), file);
      const { catalogue } = computer();
      await expect(catalogue.refresh(), what).rejects.toThrow("isn't the official one");
      expect([catalogue.offers(), here()], what).toEqual([[], []]);
    }
    writeFileSync(join(web, LIST_FILE), good);
    // The second key is as good as the first: the way on when that one is lost.
    relist(() => {}, spare.privateKey, "k-2");
    const { catalogue } = computer();
    expect(await catalogue.refresh()).toBe(true);
  });

  it("isn't gone by once it is too old, and isn't asked for by a build with no publisher", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")], [], { now: Date.parse("2020-01-01") });
    const { catalogue } = computer();
    await catalogue.refresh();
    expect([catalogue.outOfDate, catalogue.offers()]).toEqual([true, []]);
    asked = [];
    const none = computer({ keys: {} }).catalogue;
    expect([await none.refresh(), none.offers(), asked]).toEqual([false, [], []]);
  });

  it("changed on this computer, it is as none", async () => {
    mkdirSync(folder, { recursive: true });
    for (const file of ["", "k-1 x\n{}", "\n".repeat(1000)]) {
      writeFileSync(join(folder, LIST_FILE), file);
      const { catalogue, shelf } = computer();
      await shelf.load();
      expect(catalogue.offers()).toEqual([]);
    }
  });

  it("can't publish other files under a version that is out, or withdraw what never was", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const again = built("1.0.0");
    writeFileSync(join(again, "more.txt"), "x");
    await expect(publish(web, keyFiles.ours, "k-1", [again])).rejects.toThrow("new version");
    await expect(publish(web, keyFiles.ours, "k-1", [], ["chess@9.9.9"])).rejects.toThrow("isn't published");
    expect(readCatalogue(readFileSync(join(web, LIST_FILE)), keys).number).toBe(1);
  });
});

describe("a publisher", () => {
  it("goes on with the second key when the first is lost, and the apps go with it", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const { catalogue } = computer();
    await catalogue.refresh();
    expect((await publish(web, keyFiles.spare, "k-2", [built("1.1.0")])).number).toBe(2);
    expect(await catalogue.refresh()).toBe(true);
    expect(catalogue.offers()[0]!.version).toBe("1.1.0");
  });

  it("is stopped from starting the list again, two for one system, and a withdrawn version", async () => {
    await expect(publish(web, keyFiles.ours, "k-1", [built("1.0.0")], [], { isFirst: false })).rejects.toThrow("--first");
    await publish(web, keyFiles.ours, "k-1", [`${built("1.0.0", { platforms: ["darwin-arm64"] })}/`]);
    await expect(publish(web, keyFiles.ours, "k-1", [built("1.0.0")])).rejects.toThrow("for a system");
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.0.0"]);
    await expect(publish(web, keyFiles.ours, "k-1", [built("1.0.0", { platforms: ["linux-x64"] })])).rejects.toThrow("was withdrawn");
  });
});

describe("several things at once", () => {
  const withVersion = async (version: string) => {
    await publish(web, keyFiles.ours, "k-1", [built(version)]);
    const made = computer();
    await made.shelf.refresh();
    await made.shelf.add(made.catalogue.offers()[0]!);
    return made;
  };
  const versions = () => readdirSync(join(folder, "chess")).sort();

  it("a withdrawn version stays off, whatever else is loading, and the list is fetched once", async () => {
    const { shelf } = await withVersion("1.0.0");
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.0.0"]);
    asked = [];
    await Promise.all([shelf.load(), shelf.refresh(), shelf.load(), shelf.refresh(), shelf.load()]);
    expect([host.list(), shelf.refused().length, asked]).toEqual([[], 1, [RELEASES + LIST_AT]]);
  });

  it("is known by how much of it has come while it is being added, and not after", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    let finish = () => {};
    const halfway = (async (url: string | URL | Request) => {
      const response = await fetchFromWeb(url);
      if (String(url).endsWith(LIST_FILE)) return response;
      const bytes = new Uint8Array(await response.arrayBuffer());
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 100));
          finish = () => {
            controller.enqueue(bytes.subarray(100));
            controller.close();
          };
        },
      }));
    }) as typeof fetch;
    const { catalogue, shelf } = computer({ fetch: halfway });
    await shelf.refresh();
    const adding = shelf.add(catalogue.offers()[0]!);
    expect(shelf.adding()).toEqual({ chess: 0 });
    await vi.waitFor(() => expect(shelf.adding()).toEqual({ chess: 100 }));
    finish();
    await adding;
    expect([shelf.adding(), host.versionOf("chess")]).toEqual([{}, "1.0.0"]);
  });

  it("removed while its update is on its way, it stays removed", async () => {
    const { catalogue, shelf } = await withVersion("1.0.0");
    await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
    await shelf.refresh();
    const adding = shelf.add(catalogue.offers()[0]!);
    const failed = expect(adding).rejects.toThrow("removed while");
    expect(await shelf.remove("chess")).toBe(true);
    await failed;
    expect([host.list(), here()]).toEqual([[], [LIST_FILE]]);
  });

  it("a load leaves what hasn't changed running", async () => {
    const { shelf } = await withVersion("1.0.0");
    const answer = host.call("chess", { method: "read", kind: "board", text: "text: e4" });
    await Promise.all([shelf.load(), shelf.load()]);
    expect(await answer).toEqual({ text: "e4" });
  });

  it("goes back past what was withdrawn, and keeps what it goes back to", async () => {
    const { catalogue, shelf } = await withVersion("1.0.0");
    const add = async () => (await shelf.refresh(), shelf.add(catalogue.offers()[0]!));
    await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
    await add();
    await publish(web, keyFiles.ours, "k-1", [built("1.2.0")], ["chess@1.1.0"]);
    await add();
    // 1.0.0 is the one to go back to, not the withdrawn one that is newer.
    expect(versions()).toEqual(["1.0.0", "1.2.0"]);
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.2.0"]);
    await shelf.refresh();
    expect(host.versionOf("chess")).toBe("1.0.0");
  });

  it("an older version added in place of withdrawn ones is there to run", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
    const { catalogue, shelf } = computer();
    await shelf.refresh();
    await shelf.add(catalogue.offers()[0]!);
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.1.0"]);
    await shelf.refresh();
    await shelf.add(catalogue.offers()[0]!);
    expect([versions(), host.versionOf("chess")]).toEqual([["1.0.0"], "1.0.0"]);
    expect(await host.call("chess", { method: "read", kind: "board", text: "text: e4" })).toEqual({ text: "e4" });
  });

  it("a list that can't be kept is gone by all the same, and what an app left half added is cleared away", async () => {
    const { catalogue, shelf } = await withVersion("1.0.0");
    mkdirSync(join(folder, ".adding-left", "engine"), { recursive: true });
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.0.0"]);
    // A folder where the new list is written first: it can't be.
    mkdirSync(join(folder, `.${LIST_FILE}-new`));
    await shelf.refresh();
    expect([catalogue.isWithdrawn("chess", "1.0.0"), host.list()]).toEqual([true, []]);
    expect(readdirSync(folder)).not.toContain(".adding-left");
  });

  it("isn't put where a plugin's own folder is a link", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const { catalogue, shelf } = computer();
    await shelf.refresh();
    const elsewhere = join(base, `linked${count}`);
    mkdirSync(join(elsewhere, "1.0.0"), { recursive: true });
    symlinkSync(elsewhere, join(folder, "chess"));
    await expect(shelf.add(catalogue.offers()[0]!)).rejects.toThrow("a link to another place");
    expect(existsSync(join(elsewhere, "1.0.0"))).toBe(true);
  });
});

describe("a download", () => {
  const ready = async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const made = computer();
    await made.catalogue.refresh();
    return { ...made, offer: made.catalogue.offers()[0]!, file: join(web, "chess-1.0.0.tar.gz") };
  };
  const nothingAdded = () => expect([host.list(), here()]).toEqual([[], [LIST_FILE]]);

  it("that is changed, cut short, too long or gone adds nothing", async () => {
    const { shelf, offer, file } = await ready();
    const good = readFileSync(file);
    for (const bytes of [Buffer.concat([good.subarray(0, -1), Buffer.from([good.at(-1)! ^ 1])]), good.subarray(0, 100), Buffer.concat([good, good])]) {
      writeFileSync(file, bytes);
      await expect(shelf.add(offer)).rejects.toThrow(/isn't the plugin that was published|couldn't be downloaded/);
      nothingAdded();
    }
    rmSync(file);
    await expect(shelf.add(offer)).rejects.toThrow("couldn't be downloaded");
    nothingAdded();
    writeFileSync(file, good);
    await shelf.add(offer);
    expect(host.versionOf("chess")).toBe("1.0.0");
  });

  it("the list names but the plugin's own signature doesn't hold for adds nothing", async () => {
    const { catalogue, shelf, file } = await ready();
    const entries = unpack(readFileSync(file)).map((entry) => (entry.name === "worker.mjs" ? { ...entry, bytes: Buffer.from("process.exit()") } : entry));
    const bytes = pack(entries);
    writeFileSync(file, bytes);
    const { createHash } = await import("node:crypto");
    relist((list) => {
      list.number++;
      Object.assign(list.plugins[0]!.releases[0]!, { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    });
    await catalogue.refresh();
    await expect(shelf.add(catalogue.offers()[0]!)).rejects.toThrow("aren't the ones that were published");
    nothingAdded();
  });

  it("isn't put where the plugins' folder is a link to another place", async () => {
    const { shelf, offer } = await ready();
    const elsewhere = join(base, `elsewhere${count}`);
    mkdirSync(elsewhere);
    rmSync(folder, { recursive: true });
    symlinkSync(elsewhere, folder);
    await expect(shelf.add(offer)).rejects.toThrow("a link to another place");
    expect(readdirSync(elsewhere)).toEqual([]);
  });
});

describe("an archive", () => {
  const file = (name: string, bytes = "x") => ({ name, bytes: Buffer.from(bytes), runs: false });

  it("gives back what was put in it", () => {
    const entries = [{ name: "a/b.bin", bytes: Buffer.alloc(1500, 7), runs: true }, file("empty", ""), file("exact", "y".repeat(512))];
    expect(unpack(pack(entries))).toEqual(entries);
  });

  it("is refused whole for a name that climbs out, a link, a file twice, or damage", () => {
    for (const name of ["../x", "/etc/x", "a/../../x", "a//b", "a\\b", ".hidden", "con", "a/", "x."]) expect(() => unpack(pack([file("ok"), file(name)])), name).toThrow("plain file");
    expect(() => unpack(pack([file("Engine"), file("engine")]))).toThrow("twice");
    const change = (at: number, byte: string, mend = true) => {
      const tar = gunzipSync(pack([file("ok")]));
      tar.write(byte, at);
      if (mend) {
        const header = tar.subarray(0, 512);
        const sum = header.reduce((total, each, k) => total + (k >= 148 && k < 156 ? 32 : each), 0);
        tar.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
      }
      return gzipSync(tar);
    };
    for (const type of ["1", "2", "3", "5", "x", "L"]) expect(() => unpack(change(156, type)), type).toThrow("plain file");
    expect(() => unpack(change(345, "../.."))).toThrow("plain file");
    expect(() => unpack(change(0, "no", false))).toThrow("damaged");
    expect(() => unpack(change(124, "77777777777"))).toThrow("cut short");
    expect(() => unpack(change(124, "-0000000001"))).toThrow("damaged");
    expect(() => unpack(gzipSync(gunzipSync(pack([file("ok")])).subarray(0, 700)))).toThrow("cut short");
    expect(() => unpack(Buffer.from("not an archive"))).toThrow();
    expect(() => unpack(gzipSync(Buffer.alloc(1024)))).not.toThrow();
  });
});

describe("the daily look", () => {
  const daily = (made: ReturnType<typeof computer>, { isSetUp = true, now = Date.now, home = join(folder, "..") } = {}) => new DailyLook({ ...made, choices: new UpdateChoices(home), isSetUp: async () => isSetUp, now });
  const HOUR = 60 * 60_000;

  it("asks once a day, whatever the list says, also after the app was started again", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    let at = Date.now();
    const now = () => at;
    const made = computer({ now });
    const look = daily(made, { now });
    expect([await look.look(), await look.look()]).toEqual([true, false]);
    at += 23 * HOUR;
    expect(await look.look()).toBe(false);
    at += 2 * HOUR;
    // The same list as yesterday counts as looked at too.
    expect([await look.look(), await look.look(), await daily(computer({ now }), { now }).look()]).toEqual([true, false, false]);
    // The clock set back a year doesn't stop it until then.
    at -= 365 * 24 * HOUR;
    expect([await look.look(), await look.look()]).toEqual([true, false]);
    at += 25 * HOUR;
    rmSync(web, { recursive: true });
    asked = [];
    // A useless answer is one too: GitHub isn't asked every hour.
    expect([await look.look(), await look.look(), asked.length]).toEqual([true, false, 1]);
  });

  it("asks again in an hour when nothing answered, and no more often when it can't write down that it did", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    let isOnline = false;
    const made = computer({ fetch: ((...given) => (isOnline ? fetchFromWeb(...given) : Promise.reject(new Error("offline")))) as typeof fetch });
    // A file where its folder should be: nothing can be kept there.
    const nowhere = join(base, `nowhere${count}`);
    writeFileSync(nowhere, "");
    const look = daily(made, { home: nowhere });
    expect([await look.look(), await look.look(), asked.length]).toEqual([true, true, 0]);
    isOnline = true;
    expect([await look.look(), await look.look(), asked.length]).toEqual([true, false, 1]);
  });

  it("asks nothing when it is turned off, before the app is set up, or by a build with no publisher", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    expect(await daily(computer(), { isSetUp: false }).look()).toBe(false);
    const home = mkdtempSync(join(base, "off"));
    await new UpdateChoices(home).change({ check: false });
    expect(await daily(computer(), { home }).look()).toBe(false);
    expect(await daily(computer({ keys: {} })).look()).toBe(false);
    expect(asked).toEqual([]);
  });

  it("stops a withdrawn version, and tells of a newer app but not of this one or an older one", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const made = computer();
    await made.shelf.refresh();
    await made.shelf.add(made.catalogue.offers()[0]!);
    expect(made.catalogue.newerApp("0.1.0")).toBeNull();
    await publish(web, keyFiles.ours, "k-1", [], ["chess@1.0.0"], { app: { version: "0.10.0", about: "More." } });
    expect(await daily(made, { now: () => Date.now() + 25 * HOUR }).look()).toBe(true);
    expect(host.list()).toEqual([]);
    expect(["0.9.0", "0.10.0", "1.0.0"].map((version) => made.catalogue.newerApp(version)?.version)).toEqual(["0.10.0", undefined, undefined]);
    // What it says of the app stays when a plugin is published.
    await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
    expect(readCatalogue(readFileSync(join(web, LIST_FILE)), keys).app?.version).toBe("0.10.0");
    // To who tried it out, the version it was a trial of is newer.
    expect(["0.10.0-beta.1", "0.11.0-beta.1"].map((version) => made.catalogue.newerApp(version)?.version)).toEqual(["0.10.0", undefined]);
  });
});

describe("the plugins' page", () => {
  it("fetches the list when asked, adds, and says what went wrong in words", async () => {
    await publish(web, keyFiles.ours, "k-1", [built("1.0.0")]);
    const { catalogue: pluginCatalogue, shelf: pluginShelf } = computer();
    void pluginShelf.load();
    const store = new Store(statePath(mkdtempSync(join(base, "state"))));
    const server = createGateway({ token: TEST_TOKEN, store, plugins: host, pluginShelf, pluginCatalogue, streamer: {} } as never);
    const address = `http://127.0.0.1:${await listen(server, 0)}`;
    const ask = async (method: string, path: string) => {
      const res = await fetch(address + path, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    try {
      expect((await ask("GET", "/api/plugins")).body).toEqual({ plugins: [], refused: [], offers: [], adding: {} });
      expect(asked).toEqual([]);
      expect((await ask("POST", "/api/plugins/chess/add")).status).toBe(404);
      const { offers } = (await ask("POST", "/api/plugin-offers")).body as { offers: object[] };
      // The page is told what it shows, not where the file is.
      const goal = (statement: string) => store.createGoal({ kind: "competence", statement, why: null, weeklyHours: 3, selfEstimate: "some", targetLevel: "proficient", targetNote: null, mode: "relaxed", language: "en" } as never);
      const suggestedFor = async (id: string) => ((await ask("GET", `/api/goals/${id}/plugins`)).body as { suggested: { id: string }[] }).suggested.map(({ id: each }) => each);
      const [chess, maths] = [goal("Play better Chess openings"), goal("Understand derivatives")];
      expect([await suggestedFor(chess.id), await suggestedFor(maths.id)]).toEqual([["chess"], []]);
      expect(offers).toEqual([{ id: "chess", title: "Chess", about: "Boards, 1.0.0.", subjects: ["chess"], version: "1.0.0", size: expect.any(Number), update: false }]);
      expect((await ask("POST", "/api/plugins/chess/add")).body).toMatchObject({ plugins: [{ id: "chess", version: "1.0.0", enabled: false }], offers: [] });
      expect((await ask("GET", `/api/goals/${chess.id}/plugins`)).body).not.toMatchObject({ plugins: [{ enabled: true }] });
      setPluginOff(store, "chess", false);
      expect(await suggestedFor(chess.id)).toEqual([]);
      await publish(web, keyFiles.ours, "k-1", [built("1.1.0")]);
      expect((await ask("POST", "/api/plugin-offers")).body).toMatchObject({ plugins: [{ version: "1.0.0" }], offers: [{ version: "1.1.0", update: true }] });
      // Turned on, it stays on in a newer version, and turned off, off.
      expect((await ask("POST", "/api/plugins/chess/add")).body).toMatchObject({ plugins: [{ version: "1.1.0", enabled: true }] });
      setPluginOff(store, "chess", true);
      await publish(web, keyFiles.ours, "k-1", [built("1.2.0")]);
      await ask("POST", "/api/plugin-offers");
      expect((await ask("POST", "/api/plugins/chess/add")).body).toMatchObject({ plugins: [{ version: "1.2.0", enabled: false }] });
      // Removed when it was on, and added at the same time: off.
      setPluginOff(store, "chess", false);
      await Promise.all([ask("DELETE", "/api/plugins/chess"), ask("POST", "/api/plugins/chess/add")]);
      expect((await ask("POST", "/api/plugins/chess/add")).body).toMatchObject({ plugins: [{ version: "1.2.0", enabled: false }] });
      // A stranger's folder of its name was never on.
      await ask("DELETE", "/api/plugins/chess");
      setPluginOff(store, "chess", false);
      mkdirSync(join(folder, "chess", "0.9.0"), { recursive: true });
      await pluginShelf.load();
      expect((await ask("GET", "/api/plugins")).body).toMatchObject({ plugins: [], refused: [{ id: "chess" }] });
      expect((await ask("POST", "/api/plugins/chess/add")).body).toMatchObject({ plugins: [{ version: "1.2.0", enabled: false }] });
      await publish(web, keyFiles.ours, "k-1", [built("1.3.0")]);
      await ask("POST", "/api/plugin-offers");
      rmSync(web, { recursive: true });
      expect(await ask("POST", "/api/plugin-offers")).toMatchObject({ status: 502, body: { message: expect.stringContaining("online") } });
      expect(await ask("POST", "/api/plugins/chess/add")).toMatchObject({ status: 502, body: { message: expect.stringContaining("couldn't be downloaded") } });
      expect((await ask("GET", "/api/plugins")).body).toMatchObject({ plugins: [{ id: "chess", version: "1.2.0" }] });
    } finally {
      await new Promise((done) => server.close(done));
      store.close();
    }
  });
});
