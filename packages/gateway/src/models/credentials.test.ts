import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, credentialsPath, tightenPrivateHome, writePrivateJson } from "../config.ts";
import { resolveApiKey, storeApiKey } from "./credentials.ts";
import { resolveProvider } from "./providers.ts";

// API keys in a private file, or read from a variable (D154). Every test works in a temporary home.

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-keys-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;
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

  it("keeps both keys when two are saved at once", async () => {
    await Promise.all([storeApiKey("anthropic", "sk-a", home), storeApiKey("openai", "sk-o", home)]);
    expect(JSON.parse(await readFile(credentialsPath(home), "utf8")).apiKeys).toEqual({ anthropic: "sk-a", openai: "sk-o" });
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
