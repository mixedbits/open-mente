import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, credentialsPath, tightenPrivateHome, writePrivateJson } from "../config.ts";
import { forgetApiKey, forgetCommandKeys, readSecret, resolveApiKey, storeApiKey } from "./credentials.ts";
import { KEY_COMMAND_MAX_BYTES, KeyCommandError, keyCommandEnv, runKeyCommand } from "./key-command.ts";
import { resolveProvider } from "./providers.ts";

// API keys in a private file, or read from a variable or a command (D154). Every test works in a temporary home.

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-keys-"));
});
afterEach(async () => {
  forgetCommandKeys();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;
/** A command that runs `script` in this Node: nothing needed on PATH. */
const node = (script: string, ...args: string[]) => [process.execPath, "-e", script, ...args];
const anthropic = resolveProvider("anthropic")!;
const unix = process.platform !== "win32";

describe.runIf(unix)("the credentials file", () => {
  it("is created 0600 in a folder created 0700", async () => {
    const inner = join(home, "fresh");
    await storeApiKey("anthropic", "sk-a", inner);
    expect(await modeOf(inner)).toBe(0o700);
    expect(await modeOf(credentialsPath(inner))).toBe(0o600);
  });

  it("is replaced whole, with no temp file left, and left as it was when a write fails", async () => {
    const path = join(home, "credentials.json");
    await writePrivateJson(path, { version: 1, apiKeys: { a: "1" } });
    await writePrivateJson(path, { version: 1, apiKeys: { b: "2" } });
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ version: 1, apiKeys: { b: "2" } });
    await expect(writePrivateJson(path, { big: 1n })).rejects.toThrow();
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ version: 1, apiKeys: { b: "2" } });
    expect(await readdir(home)).toEqual(["credentials.json"]);
  });

  it("leaves no temp file when the rename fails", async () => {
    const taken = join(home, "taken");
    await mkdir(join(taken, "inside"), { recursive: true });
    await expect(writePrivateJson(taken, { a: 1 })).rejects.toThrow();
    expect(await readdir(home)).toEqual(["taken"]);
  });

  it("keeps both keys when two are saved at once, and a key forgotten meanwhile", async () => {
    await storeApiKey("google", "sk-g", home);
    await Promise.all([storeApiKey("anthropic", "sk-a", home), storeApiKey("openai", "sk-o", home), forgetApiKey("google", home)]);
    expect(JSON.parse(await readFile(credentialsPath(home), "utf8")).apiKeys).toEqual({ anthropic: "sk-a", openai: "sk-o" });
  });

  it("keeps other providers' keys when one is forgotten", async () => {
    await storeApiKey("anthropic", "sk-a", home);
    await storeApiKey("openai", "sk-o", home);
    await forgetApiKey("anthropic", home);
    expect(JSON.parse(await readFile(credentialsPath(home), "utf8")).apiKeys).toEqual({ openai: "sk-o" });
  });

  it("is tightened at start, with the folder, when they are looser, saying so without a path", async () => {
    await writeFile(credentialsPath(home), "{}");
    await chmod(credentialsPath(home), 0o644);
    await chmod(home, 0o755);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await tightenPrivateHome(home);
    expect(await modeOf(home)).toBe(0o700);
    expect(await modeOf(credentialsPath(home))).toBe(0o600);
    expect(log).toHaveBeenCalledTimes(2);
    for (const [line] of log.mock.calls) expect(String(line)).not.toContain(home);
    // Already private: nothing to say.
    log.mockClear();
    await tightenPrivateHome(home);
    expect(log).not.toHaveBeenCalled();
  });

  it("creates a missing home 0700 at start, and leaves a missing file alone", async () => {
    const inner = join(home, "new");
    await tightenPrivateHome(inner);
    expect(await modeOf(inner)).toBe(0o700);
    expect(await readdir(inner)).toEqual([]);
  });

  it("doesn't loosen a stricter mode", async () => {
    await mkdir(join(home, "h"), { mode: 0o700 });
    await writeFile(credentialsPath(join(home, "h")), "{}", { mode: 0o400 });
    await tightenPrivateHome(join(home, "h"));
    expect(await modeOf(credentialsPath(join(home, "h")))).toBe(0o400);
  });
});

describe("a key from an environment variable", () => {
  afterEach(() => {
    delete process.env.OM_TEST_KEY;
  });

  it("is read from the variable named, and is none when it isn't set", async () => {
    const config = ConfigSchema.parse({ auth: { anthropic: { apiKey: { source: "env", id: "OM_TEST_KEY" } } } });
    expect(await resolveApiKey(anthropic, config, home)).toBeUndefined();
    process.env.OM_TEST_KEY = "sk-env";
    expect(await resolveApiKey(anthropic, config, home)).toBe("sk-env");
  });
});

describe("a key from a command", () => {
  it("is what the command printed, trimmed", async () => {
    expect(await runKeyCommand(node("process.stdout.write('  sk-cmd\\n\\n')"))).toBe("sk-cmd");
  });

  it("passes every argument as it is, with no shell to expand it", async () => {
    const args = ["; echo hacked", "$(echo hacked)", "`echo hacked`", "a && b", "*", "~", "$HOME", "'quoted'", "x | y"];
    const printed = await runKeyCommand(node("process.stdout.write(JSON.stringify(process.argv.slice(1)))", ...args));
    expect(JSON.parse(printed)).toEqual(args);
  });

  it("gets PATH and HOME only, never the gateway's token", async () => {
    process.env.OPENMENTE_TOKEN = "t".repeat(64);
    process.env.OM_TEST_OTHER = "other";
    try {
      const printed = await runKeyCommand(node("process.stdout.write(JSON.stringify(Object.keys(process.env)))"));
      const names = JSON.parse(printed) as string[];
      expect(names).not.toContain("OPENMENTE_TOKEN");
      expect(names).not.toContain("OM_TEST_OTHER");
    } finally {
      delete process.env.OPENMENTE_TOKEN;
      delete process.env.OM_TEST_OTHER;
    }
    // What it is given (the system may add its own, as macOS adds __CF_USER_TEXT_ENCODING).
    const env = keyCommandEnv({ PATH: "/bin", HOME: "/home/x", OPENMENTE_TOKEN: "t", OPENMENTE_HOME: "/h", AWS_SECRET: "s" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/home/x" });
  });

  it("fails with its exit code, never its output", async () => {
    const run = runKeyCommand(node("process.stdout.write('sk-secret'); process.stderr.write('sk-secret'); process.exit(7)"));
    await expect(run).rejects.toThrow(KeyCommandError);
    const err = (await run.catch((e: unknown) => e)) as KeyCommandError;
    expect(err.message).toBe("The key command failed (exit 7).");
    expect(err.message).not.toContain("sk-secret");
  });

  it("fails when it runs past its time", async () => {
    await expect(runKeyCommand(node("setInterval(() => {}, 1000)"), 300)).rejects.toThrow("timed out");
  });

  it("fails when it prints too much", async () => {
    await expect(runKeyCommand(node(`process.stdout.write("k".repeat(${KEY_COMMAND_MAX_BYTES + 1}))`))).rejects.toThrow("printed too much");
  });

  it("fails as a key command when it can't even be started (a NUL in an argument), without the argument", async () => {
    const run = runKeyCommand(node("process.stdout.write('k')", "sk-secret\0x"));
    const err = (await run.catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(KeyCommandError);
    expect(err.message).toBe("The key command failed (couldn't start).");
  });

  it("fails when it prints nothing, or can't be found", async () => {
    await expect(runKeyCommand(node("process.stdout.write(' \\n')"))).rejects.toThrow("printed nothing");
    await expect(runKeyCommand([join(home, "no-such-program")])).rejects.toThrow("not found");
  });

  it("has nothing to read: one waiting for input ends at once", async () => {
    const started = Date.now();
    const key = await runKeyCommand(node("process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('sk-stdin'))"));
    expect(key).toBe("sk-stdin");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("is run once for the gateway's lifetime, unless asked fresh; a failure isn't kept", async () => {
    const ref = { source: "command" as const, command: node("process.stdout.write(String(Math.random()))") };
    const first = await readSecret(ref, "anthropic", home);
    expect(await readSecret(ref, "anthropic", home)).toBe(first);
    const fresh = await readSecret(ref, "anthropic", home, { fresh: true });
    expect(fresh).not.toBe(first);
    expect(await readSecret(ref, "anthropic", home)).toBe(fresh);

    const counter = join(home, "runs");
    const failing = { source: "command" as const, command: node("require('fs').appendFileSync(process.argv[1], 'x'); process.exit(1)", counter) };
    await expect(readSecret(failing, "anthropic", home)).rejects.toThrow("exit 1");
    await expect(readSecret(failing, "anthropic", home)).rejects.toThrow("exit 1");
    expect(await readFile(counter, "utf8")).toBe("xx");
  });

  it("that fails is no key for a model call, logged with its reason only; the provider's variable still counts", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const command = node("process.stdout.write('sk-secret'); process.exit(2)");
    const config = ConfigSchema.parse({ auth: { anthropic: { apiKey: { source: "command", command } } } });
    expect(await resolveApiKey(anthropic, config, home)).toBeUndefined();
    expect(log.mock.calls.map(([line]) => String(line))).toEqual(["[keys] the key command for anthropic failed (exit 2)"]);
    process.env.ANTHROPIC_API_KEY = "sk-env";
    try {
      expect(await resolveApiKey(anthropic, config, home)).toBe("sk-env");
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("is never written to the credentials file", async () => {
    const config = ConfigSchema.parse({ auth: { anthropic: { apiKey: { source: "command", command: node("process.stdout.write('sk-' + 'cmd')") } } } });
    expect(await resolveApiKey(anthropic, config, home)).toBe("sk-cmd");
    expect(await readdir(home)).toEqual([]);
  });
});

describe("the config's key sources", () => {
  const parses = (apiKey: unknown) => ConfigSchema.safeParse({ auth: { anthropic: { apiKey } } }).success;

  it("takes a command as an argv list, and nothing else", () => {
    expect(parses({ source: "command", command: ["op", "read", "op://Private/Anthropic/credential"] })).toBe(true);
    expect(parses({ source: "command", command: "op read x" })).toBe(false);
    expect(parses({ source: "command", command: [] })).toBe(false);
    expect(parses({ source: "command", command: [""] })).toBe(false);
    expect(parses({ source: "command", command: ["op"], shell: true })).toBe(false);
    expect(parses({ source: "command" })).toBe(false);
    expect(parses({ source: "command", command: ["op", "read\0x"] })).toBe(false);
  });
});
