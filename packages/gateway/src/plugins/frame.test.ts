import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PluginManifest } from "@openmente/plugin-sdk";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { MOST_FRAME, PluginHost } from "./host.ts";
import { setPluginOff, widgetView } from "./widgets.ts";

const worker = fileURLToPath(new URL("./test-widget-worker.mjs", import.meta.url));
const manifest: PluginManifest = { contract: 1, id: "chess", title: "Chess", subjects: ["chess"], kinds: [{ name: "board", help: "A board.", tasks: [] }] };
const block = "kind: chess.board\ntext: e4";

function withFrame(program: string, signed = program) {
  const folder = mkdtempSync(join(tmpdir(), "om-frame-"));
  const file = join(folder, "frame.js");
  writeFileSync(file, program);
  return { file, folder, host: new PluginHost([{ manifest, worker, frame: { file, sha256: createHash("sha256").update(signed).digest("hex") } }]) };
}

describe("a plugin's page", () => {
  it("is sealed: no network, nothing of the app's, and its program can't end its script early", async () => {
    const { host, folder } = withFrame(`openmente.onShow((root) => { root.textContent = "</script><b>out"; });`);
    const server = createGateway({ token: TEST_TOKEN, store: new Store(statePath(folder)), plugins: host, streamer: {} as never });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/interactive/plugin/`;
    try {
      const page = await fetch(`${at}chess`);
      const policy = page.headers.get("content-security-policy")!;
      expect(policy).toMatch(/^default-src 'none'; sandbox allow-scripts; script-src 'nonce-[^']+'; style-src 'unsafe-inline';.* frame-ancestors 'self'$/);
      const html = await page.text();
      expect(html).toContain("\\x3C/script><b>out");
      expect(html.match(/<\/script>/g)).toHaveLength(2);
      for (const other of ["other", "", "../chess", "constructor", "chess/x"]) {
        const missing = await fetch(at + other);
        expect(await missing.text(), other).not.toContain("openmente.onShow((root)");
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("isn't run when its program was changed, is gone or is too large", async () => {
    expect(await withFrame("1").host.frameOf("chess")).toBe("1");
    expect(await withFrame("2", "1").host.frameOf("chess")).toBeUndefined();
    expect(await withFrame("x".repeat(MOST_FRAME + 1)).host.frameOf("chess")).toBeUndefined();
    expect(await new PluginHost([{ manifest, worker, frame: { file: "/nowhere/frame.js" } }]).frameOf("chess")).toBeUndefined();
    expect(() => new PluginHost([{ manifest, worker, frame: { file: "frame.js" } }])).toThrow();
  });

  it("is offered only while the plugin is on", async () => {
    const { host, folder } = withFrame("1");
    const store = new Store(statePath(folder));
    expect(await widgetView(store, host, block)).toMatchObject({ state: "on", frame: true });
    setPluginOff(store, "chess", true);
    expect(await widgetView(store, host, block)).toMatchObject({ state: "off", frame: false });
  });
});
