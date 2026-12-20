import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sendThemesTo, themeLine } from "../appearance.ts";
import { loadConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// The theme in Settings: light, dark or auto, saved, and told to the desktop shell.

let home: string;
let store: Store;
let server: Server;
let base: string;
const lines: string[] = [];

beforeEach(async () => {
  lines.length = 0;
  home = await mkdtemp(join(tmpdir(), "om-theme-"));
  store = new Store(statePath(home));
  server = createGateway({ token: TEST_TOKEN, home, store } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
  sendThemesTo((line) => lines.push(line));
});
afterEach(async () => {
  sendThemesTo(null);
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const put = (body: unknown) => fetch(`${base}/api/settings/theme`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("the theme setting", () => {
  it("is auto until chosen, then saved and told to the desktop shell as a line it reads", async () => {
    expect((await (await fetch(`${base}/api/settings/theme`)).json()).theme).toBe("auto");
    const res = await put({ theme: "dark" });
    expect((await res.json()).theme).toBe("dark");
    expect((await loadConfig(home)).theme).toBe("dark");
    expect(lines).toEqual(["OPENMENTE_THEME dark\n"]);
    expect((await (await fetch(`${base}/api/settings/theme`)).json()).theme).toBe("dark");
  });

  it("takes only light, dark or auto", async () => {
    expect((await put({ theme: "purple" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect(lines).toEqual([]);
    expect(themeLine("light")).toBe("OPENMENTE_THEME light\n");
  });
});
