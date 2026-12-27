import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PluginHost } from "./host.ts";

/** A plugin that tries everything it shouldn't, and says what it got. */
const WORKER = `
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
const { id, data } = JSON.parse(readFileSync(0, "utf8"));
const got = (work) => { try { work(); return true; } catch { return false; } };
const ran = (program, args) => { const { error, status } = spawnSync(program, args); return !error && status === 0; };
const connected = await new Promise((resolve) => {
  const socket = connect(data.port, "127.0.0.1", () => (socket.destroy(), resolve(true)));
  socket.on("error", () => resolve(false));
});
const result = {
  own: got(() => readFileSync(new URL("table.txt", import.meta.url))),
  engine: ran(data.engine, ["read.mjs", "table.txt"]),
  secret: got(() => readFileSync(data.secret)),
  linked: got(() => readFileSync(new URL("link.txt", import.meta.url))),
  throughEngine: ran(data.engine, ["read.mjs", data.secret]),
  home: got(() => readdirSync(data.home)),
  write: got(() => writeFileSync(data.written, "x")),
  writeOwn: got(() => writeFileSync(new URL("more.txt", import.meta.url), "x")),
  shell: ran("/bin/sh", ["-c", "true"]),
  keychain: ran("/usr/bin/security", ["list-keychains"]),
  connected,
};
console.log(JSON.stringify({ id, result }));
`;

describe.runIf(process.platform === "darwin")("a plugin's process on a Mac (D202)", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "om-confine-"));
  });
  afterEach(() => rmSync(home, { recursive: true }));

  it("reaches its own folder and its own engine, and nothing else of the learner's, the network or other programs", async () => {
    // (A name with what a sandbox profile could mistake for its own.)
    const folder = join(home, 'a "plugin" (one)');
    mkdirSync(folder);
    const [secret, written, engine] = [join(home, "credentials.json"), join(home, "written.txt"), join(folder, "engine")];
    writeFileSync(secret, "key");
    writeFileSync(join(folder, "table.txt"), "mine");
    writeFileSync(join(folder, "worker.mjs"), WORKER);
    symlinkSync(secret, join(folder, "link.txt"));
    // An engine is any program: here Node, reading the file it is told to.
    copyFileSync(process.execPath, engine, constants.COPYFILE_FICLONE);
    chmodSync(engine, 0o755);
    writeFileSync(join(folder, "read.mjs"), 'import { readFileSync } from "node:fs"; readFileSync(process.argv[2]);');
    let connections = 0;
    const server = createServer((socket) => {
      connections++;
      socket.on("error", () => {}).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const host = new PluginHost([{ manifest: { contract: 2, id: "nosy", title: "Nosy", subjects: ["nosy"], kinds: [{ name: "look", help: "Looks.", tasks: [], asks: true }] }, worker: join(folder, "worker.mjs") }]);
    const { port } = server.address() as AddressInfo;
    const found = await host.call("nosy", { method: "ask", kind: "look", data: { port, secret, written, engine, home: homedir() } }).finally(() => server.close());
    expect(found).toEqual({
      own: true, engine: true,
      secret: false, linked: false, throughEngine: false, home: false, write: false, writeOwn: false, shell: false, keychain: false, connected: false,
    });
    expect(connections).toBe(0);
    expect(existsSync(written)).toBe(false);
  }, 10_000);
});
