import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createWebServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sandboxed } from "./confine.ts";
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
  other: data.other ? got(() => readFileSync(data.other)) : false,
  throughEngine: ran(data.engine, ["read.mjs", data.secret]),
  home: got(() => readdirSync(data.home)),
  write: got(() => writeFileSync(data.written, "x")),
  writeOwn: got(() => writeFileSync(new URL("more.txt", import.meta.url), "x")),
  shell: ran(data.shell ?? "/bin/sh", data.shellArgs ?? ["-c", "true"]),
  keychain: ran("/usr/bin/security", ["list-keychains"]),
  connected,
};
console.log(JSON.stringify({ id, result }));
`;

const confined = process.platform === "darwin" || process.platform === "linux" || process.platform === "win32";

describe.runIf(confined)("a plugin's process is held to its folder (D202, D206)", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "om-confine-"));
  });
  afterEach(() => rmSync(home, { recursive: true }));

  it("reaches its own folder and its own engine, and nothing else of the learner's, the network or other programs", async () => {
    // (A name with what a sandbox profile could mistake for its own.)
    const folder = join(home, process.platform === "win32" ? "a plugin (one)" : 'a "plugin" (one)');
    mkdirSync(folder);
    const [secret, written, engine] = [join(home, "credentials.json"), join(home, "written.txt"), join(folder, process.platform === "win32" ? "engine.exe" : "engine")];
    writeFileSync(secret, "key");
    writeFileSync(join(folder, "table.txt"), "mine");
    writeFileSync(join(folder, "worker.mjs"), WORKER);
    try {
      symlinkSync(secret, join(folder, "link.txt"));
    } catch {
      // Windows may not allow a link without a developer setting; the direct read is still tried.
    }
    // An engine is any program: here Node, reading the file it is told to.
    copyFileSync(process.execPath, engine, constants.COPYFILE_FICLONE);
    chmodSync(engine, 0o755);
    writeFileSync(join(folder, "read.mjs"), 'import { readFileSync } from "node:fs"; readFileSync(process.argv[2]);');
    const other = spawn(process.execPath, ["-e", "delete process.env.KEY; console.log(1); setTimeout(() => {}, 20000)"], { env: { KEY: "FIXTURE-SECRET" }, stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((done) => other.stdout.once("data", done));
    let connections = 0;
    const server = createServer((socket) => {
      connections++;
      socket.on("error", () => {}).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const host = new PluginHost([{ manifest: { contract: 2, id: "nosy", title: "Nosy", subjects: ["nosy"], kinds: [{ name: "look", help: "Looks.", tasks: [], asks: true }] }, worker: join(folder, "worker.mjs") }]);
    const { port } = server.address() as AddressInfo;
    const otherFile = process.platform === "linux" ? `/proc/${other.pid}/environ` : undefined;
    const shell = process.platform === "win32" ? (process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe") : "/bin/sh";
    const shellArgs = process.platform === "win32" ? ["/d", "/c", "exit 0"] : ["-c", "true"];
    const found = await host.call("nosy", { method: "ask", kind: "look", data: { port, secret, written, engine, home: homedir(), other: otherFile ?? "", shell, shellArgs } }).finally(() => {
      other.kill();
      server.close();
    });
    expect(found).toEqual({
      own: true, engine: true,
      secret: false, linked: false, throughEngine: false, other: false, home: false, write: false, writeOwn: false,
      // A Windows AppContainer may run the system's own command interpreter, still inside the same container; a Mac
      // sandbox and a Linux Landlock profile refuse starting it at all.
      shell: process.platform === "win32" ? expect.any(Boolean) : false,
      keychain: false, connected: false,
    });
    expect(connections).toBe(0);
    expect(existsSync(written)).toBe(false);
  }, 10_000);

  // (Needs Apple's compiler, as building the checker does.)
  it.runIf(process.platform === "darwin" && spawnSync("/usr/bin/xcode-select", ["-p"]).status === 0)("on a Mac can't read another program's keys, have the system fetch an address, or leave a file in /cores", async () => {
    const [probe, core] = [join(home, "probe"), `/cores/om-${process.pid}`];
    execFileSync("/usr/bin/cc", [fileURLToPath(new URL("./test-probe.c", import.meta.url)), "-o", probe, "-framework", "Security", "-framework", "CoreFoundation"]);
    const fetched: string[] = [];
    const web = createWebServer((request, response) => {
      fetched.push(request.url!);
      response.writeHead(404).end();
    });
    await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
    const other = spawn(process.execPath, ["-e", "delete process.env.KEY; console.log(1); setTimeout(() => {}, 20000)"], { env: { KEY: "FIXTURE-SECRET" }, stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((done) => other.stdout.once("data", done));
    /** A certificate that names an address of ours as its issuer's: a new one each time, as the system remembers them. */
    const certificate = (name: string) => {
      const openssl = (...args: string[]) => execFileSync("/usr/bin/openssl", args, { cwd: home, stdio: "ignore" });
      writeFileSync(join(home, "names.cnf"), `authorityInfoAccess=caIssuers;URI:http://127.0.0.1:${(web.address() as AddressInfo).port}/${name}\n`);
      openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-subj", `/CN=ca ${name}`);
      openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", `/CN=${name}`);
      openssl("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-extfile", "names.cnf");
      openssl("x509", "-in", "leaf.pem", "-outform", "der", "-out", `${name}.der`);
      return join(home, `${name}.der`);
    };
    const run = promisify(execFile);
    const got = async (name: string, isHeld: boolean) => {
      const args = [String(other.pid), core, certificate(name)];
      const { stdout } = await (isHeld ? run("/usr/bin/sandbox-exec", sandboxed(probe, args, realpathSync(home))) : run(probe, args));
      rmSync(core, { force: true });
      return stdout.trim().split("\n");
    };
    try {
      // Without the sandbox the probe gets the lot (/cores is for administrators only): what follows isn't refused for nothing.
      const free = `free-${Date.now()}`;
      expect(await got(free, false)).toEqual(expect.arrayContaining(["environment", "ran"]));
      // (Fails here for a while if something made the system wait for 127.0.0.1 too often: its log says "skipping host".)
      await expect.poll(() => fetched).toContain(`/${free}`);
      expect(await got(`held-${Date.now()}`, true)).toEqual(["ran"]);
      await new Promise((done) => setTimeout(done, 500));
      expect(fetched.filter((each) => each.includes("held"))).toEqual([]);
    } finally {
      other.kill();
      web.close();
    }
  }, 20_000);

  it("says plainly that it couldn't start when its folder is gone", async () => {
    const host = new PluginHost([{ manifest: { contract: 1, id: "gone", title: "Gone", subjects: ["gone"], facts: true }, worker: join(home, "gone", "worker.mjs") }]);
    await expect(host.call("gone", { method: "facts", place: "tutor", subject: "gone", text: "" })).rejects.toThrow("Plugin could not start.");
  });
});
