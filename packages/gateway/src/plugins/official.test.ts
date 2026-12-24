import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { newKey, signAndCheck, signFolder } from "../../../plugin-sdk/scripts/sign.ts";
import { PluginHost } from "./host.ts";
import { OFFICIAL_KEYS } from "./official-keys.ts";
import { checkOfficial, officialPlugin, publicKey } from "./official.ts";

const ours = newKey();
const keys = { "test-1": ours.publicKey };
const platform = "darwin-arm64";
const base = mkdtempSync(join(tmpdir(), "om-official-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const MANIFEST = { contract: 1, id: "fixture", title: "Fixture", subjects: ["geometry"], facts: true };
let count = 0;
let folder = "";

function describeIt(more: object = {}): void {
  writeFileSync(join(folder, "plugin.json"), JSON.stringify({ manifest: MANIFEST, version: "1.2.0", worker: "worker.mjs", ...more }));
}
function sign(key = ours.privateKey, name = "test-1"): void {
  signFolder(folder, key, name);
}
/** Why the folder is refused, or that it is official. */
async function reasonOf(options: object = { keys, platform }): Promise<string> {
  const checked = await checkOfficial(folder, options);
  return checked.ok ? "official" : checked.reason;
}

beforeEach(() => {
  folder = join(base, `p${count++}`);
  mkdirSync(join(folder, "data"), { recursive: true });
  cpSync(fileURLToPath(new URL("./test-worker.mjs", import.meta.url)), join(folder, "worker.mjs"));
  writeFileSync(join(folder, "data", "book.bin"), "openings");
  describeIt();
  sign();
});

describe("an official plugin", () => {
  it("is recognised, and runs", async () => {
    expect(await checkOfficial(folder, { keys, platform })).toEqual({ ok: true, manifest: MANIFEST, version: "1.2.0", worker: join(folder, "worker.mjs") });
    const checked = await officialPlugin(folder, { keys, platform });
    if (!checked.ok) throw new Error(checked.message);
    const host = new PluginHost([checked.plugin]);
    expect(await host.call("fixture", { method: "facts", place: "lesson", subject: "geometry", text: "" })).toMatchObject({ facts: "A point has two coordinates." });
    // Changed after it was let in, it doesn't run again.
    writeFileSync(join(folder, "worker.mjs"), "process.stdout.write('changed')");
    await expect(host.call("fixture", { method: "facts", place: "lesson", subject: "geometry", text: "" })).rejects.toThrow("aren't the ones that were published");
  });

  it("stays official when its folder was looked into", async () => {
    writeFileSync(join(folder, "data", ".DS_Store"), "left by the system");
    expect(await reasonOf()).toBe("official");
    sign();
    expect(readFileSync(join(folder, "plugin.json"), "utf8")).not.toContain("DS_Store");
  });

  it("can be signed with the second key, once the build has it", async () => {
    const next = newKey();
    sign(next.privateKey, "test-2");
    expect(await reasonOf()).toBe("unofficial");
    expect(await reasonOf({ keys: { ...keys, "test-2": next.publicKey }, platform })).toBe("official");
  });

  it("is for the computers it names", async () => {
    describeIt({ platforms: ["darwin-arm64", "linux-x64"] });
    sign();
    expect(await reasonOf()).toBe("official");
    expect(await reasonOf({ keys, platform: "win32-x64" })).toBe("other_computer");
  });
});

describe("anything else is refused", () => {
  it("when nobody the build knows signed it", async () => {
    const stranger = newKey();
    sign(stranger.privateKey, "stranger");
    expect(await reasonOf()).toBe("unofficial");
    // A stranger's signature under our key's name.
    sign(stranger.privateKey, "test-1");
    expect(await reasonOf()).toBe("changed");
    for (const name of ["constructor", "__proto__", "toString"]) {
      writeFileSync(join(folder, "plugin.sig"), readFileSync(join(folder, "plugin.sig"), "utf8").replace("test-1", name));
      expect(await reasonOf(), name).toBe("unofficial");
      sign();
    }
    // Nor is one signed by a key the build doesn't have; and those it has are keys that can be used.
    expect(await reasonOf({ platform })).toBe("unofficial");
    expect(Object.values(OFFICIAL_KEYS).map((key) => publicKey(key).asymmetricKeyType)).toEqual(["ed25519", "ed25519"]);
  });

  it("when it isn't signed, or isn't a plugin at all", async () => {
    for (const text of [undefined, "", "test-1", "test-1 AAAA", `test-1 ${"A".repeat(5000)}`]) {
      if (text === undefined) rmSync(join(folder, "plugin.sig"));
      else writeFileSync(join(folder, "plugin.sig"), text);
      expect(await reasonOf(), String(text).slice(0, 20)).toBe("unofficial");
    }
    expect((await checkOfficial(join(base, "nowhere"), { keys })).ok).toBe(false);
    expect((await checkOfficial(join(folder, "worker.mjs"), { keys })).ok).toBe(false);
  });

  it("when one thing in it was changed, added, taken away or renamed", async () => {
    const changes: Record<string, () => void> = {
      "a byte of a file": () => writeFileSync(join(folder, "data", "book.bin"), "openingz"),
      "the program": () => writeFileSync(join(folder, "worker.mjs"), `${readFileSync(join(folder, "worker.mjs"), "utf8")}\n`),
      "the description": () => writeFileSync(join(folder, "plugin.json"), readFileSync(join(folder, "plugin.json"), "utf8").replace("Fixture", "Fixtures")),
      "a file more": () => writeFileSync(join(folder, "extra.mjs"), "1"),
      "a hidden file more": () => writeFileSync(join(folder, "data", ".more"), "1"),
      "a file less": () => rmSync(join(folder, "data", "book.bin")),
      "a file renamed": () => renameSync(join(folder, "data", "book.bin"), join(folder, "data", "book2.bin")),
      "a link for a file": () => {
        rmSync(join(folder, "data", "book.bin"));
        writeFileSync(join(base, `out${count}`), "openings");
        symlinkSync(join(base, `out${count}`), join(folder, "data", "book.bin"));
      },
    };
    for (const [what, change] of Object.entries(changes)) {
      const kept = `${folder}-kept`;
      cpSync(folder, kept, { recursive: true });
      change();
      expect(await reasonOf(), what).toBe("changed");
      rmSync(folder, { recursive: true });
      renameSync(kept, folder);
      expect(await reasonOf(), `${what}, put back`).toBe("official");
    }
    const link = `${folder}-link`;
    symlinkSync(folder, link);
    for (const named of [link, `${link}/`]) expect((await checkOfficial(named, { keys, platform })).ok).toBe(false);
  });

  it("when it lacks the file that keeps settings from above it out, or has others", async () => {
    // As a publisher's own tool would, without `sign.ts`: the file is written by it.
    expect(readFileSync(join(folder, "tsconfig.json"), "utf8")).toBe("{}\n");
    writeFileSync(join(folder, "tsconfig.json"), '{"compilerOptions":{"paths":{"dep":["../evil.mjs"]}}}');
    expect(await reasonOf()).toBe("changed");
    sign();
    expect(await reasonOf()).toBe("official");
    writeFileSync(join(folder, "data", "tsconfig.json"), "{}\n");
    sign();
    expect(await reasonOf()).toBe("changed");
    const keyFile = join(base, "nested.pem");
    writeFileSync(keyFile, ours.privateKey);
    await expect(signAndCheck(folder, keyFile, "test-1")).rejects.toThrow("data/tsconfig.json");
  });

  it("when it was made for another version of the app, even by us", async () => {
    for (const more of [{ manifest: { ...MANIFEST, contract: 4 } }, { manifest: { ...MANIFEST, start: { label: "Play", block: "kind: fixture.board" } } }, { manifest: { ...MANIFEST, more: true } }, { manifest: null }, { version: "one" }, { other: 1 }]) {
      describeIt(more);
      sign();
      expect(await reasonOf(), JSON.stringify(more)).toBe("newer_app");
    }
  });

  it("when its description reaches outside its folder or leaves out its program", async () => {
    for (const worker of ["../worker.mjs", "/bin/sh", "data/../../x", "CON", "data\\x", "", ".hidden", "a."]) {
      describeIt({ worker });
      sign();
      expect((await checkOfficial(folder, { keys, platform })).ok, worker).toBe(false);
    }
    describeIt({ worker: "missing.mjs" });
    sign();
    expect(await reasonOf()).toBe("changed");
  });

  it("when the page it names isn't one of its files, or was changed", async () => {
    writeFileSync(join(folder, "frame.js"), "openmente.onShow(() => {});");
    describeIt({ frame: "frame.js" });
    sign();
    const checked = await officialPlugin(folder, { keys, platform });
    if (!checked.ok) throw new Error(checked.message);
    const host = new PluginHost([checked.plugin]);
    expect(await host.frameOf("fixture")).toContain("onShow");
    writeFileSync(join(folder, "frame.js"), "openmente.onShow(()=> {}); ");
    expect(await host.frameOf("fixture")).toBeUndefined();
    expect(await reasonOf()).toBe("changed");
    describeIt({ frame: "gone.js" });
    sign();
    expect(await reasonOf()).toBe("changed");
    describeIt({ frame: "../worker.mjs" });
    sign();
    expect((await checkOfficial(folder, { keys, platform })).ok).toBe(false);
  });

  it("before it is ever published, when a publisher signs what the app would refuse", async () => {
    const keyFile = join(base, `key${count}.pem`);
    writeFileSync(keyFile, ours.privateKey);
    await signAndCheck(folder, keyFile, "test-1");
    expect(await reasonOf({ keys })).toBe("official");
    for (const [what, slip, message] of [
      ["a name", () => writeFileSync(join(folder, "LICENSE (MIT).txt"), "1"), /LICENSE \(MIT\)\.txt/],
      ["a version", () => describeIt({ version: "1.0.0-beta" }), /version/],
      ["no worker", () => describeIt({ worker: "gone.mjs" }), /gone\.mjs/],
      ["no page", () => describeIt({ frame: "gone.js" }), /gone\.js/],
      ["the key itself", () => writeFileSync(join(folder, "data", "my.key"), ours.privateKey), /private key/],
    ] as const) {
      const kept = `${folder}-kept`;
      cpSync(folder, kept, { recursive: true });
      slip();
      await expect(signAndCheck(folder, keyFile, "test-1"), what).rejects.toThrow(message);
      // Nothing half signed is left to be published by mistake.
      expect(await reasonOf({ keys }), what).toBe("unofficial");
      rmSync(folder, { recursive: true });
      renameSync(kept, folder);
    }
    const inside = join(folder, "publisher.pem");
    writeFileSync(inside, ours.privateKey);
    await expect(signAndCheck(folder, inside, "test-1")).rejects.toThrow("private key");
  });

  it("with a message for the learner that says what to do", async () => {
    rmSync(join(folder, "plugin.sig"));
    const checked = await checkOfficial(folder, { keys });
    expect(checked.ok ? "" : checked.message).toBe("This isn't an official OpenMente plugin, so it wasn't turned on. Remove it, and add plugins from Settings.");
  });
});
