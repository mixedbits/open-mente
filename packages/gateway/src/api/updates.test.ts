import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { newKey } from "../../../plugin-sdk/scripts/sign.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { PluginCatalogue, signCatalogue } from "../plugins/catalogue.ts";
import { PluginHost } from "../plugins/host.ts";
import { UpdateChoices } from "../plugins/choices.ts";
import { createGateway, listen, VERSION } from "../server.ts";

it("tells of a newer version from the list that is here, and keeps whether to look", async () => {
  const home = mkdtempSync(join(tmpdir(), "om-updates-"));
  const key = newKey();
  mkdirSync(join(home, "plugins"));
  writeFileSync(join(home, "plugins", "catalogue"), signCatalogue({ number: 1, until: "2099-01-01T00:00:00Z", plugins: [{ id: "chess", title: "Chess", about: "Boards.", subjects: ["chess"], releases: [{ version: "0.3.0", contract: 1, file: "chess-0.3.0.tar.gz", size: 9, sha256: "0".repeat(64) }] }], withdrawn: [], app: { version: "99.0.0", about: "All new." } }, key.privateKey, "k"));
  const pluginCatalogue = new PluginCatalogue(join(home, "plugins"), { keys: { k: key.publicKey }, fetch: () => Promise.reject(new Error("nothing is asked")) });
  const plugins = new PluginHost();
  const has = (version: string) => plugins.install({ manifest: { contract: 1, id: "chess", title: "Chess", subjects: ["chess"] }, worker: "/nowhere.mjs", version });
  // As the desktop app is started: another port each time, and what was chosen is still there.
  const started = async () => {
    const server = createGateway({ token: TEST_TOKEN, home, pluginCatalogue, plugins, updateChoices: new UpdateChoices(home), streamer: {} } as never);
    return { server, address: `http://127.0.0.1:${await listen(server, 0)}/api/updates` };
  };
  const { server, address } = await started();
  const again = await started();
  const put = async (body: object) => fetch(address, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    expect(await (await fetch(address)).json()).toEqual({ check: true, current: VERSION, plugins: [], newer: { version: "99.0.0", about: "All new.", page: "https://github.com/mixedbits/open-mente/releases/tag/v99.0.0" } });
    expect(await (await put({ check: false })).json()).toMatchObject({ check: false });
    const say = (offer: string) => fetch(`${address}/not-now`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offer }) });
    expect((await say("version 99.0.0")).status).toBe(200);
    expect((await say("anything else")).status).toBe(400);
    expect(await (await fetch(again.address)).json()).toMatchObject({ check: false, newer: null });
    expect((await put({ check: "no" })).status).toBe(400);
    // A plugin that is here in an older version is told of, and nothing is fetched for it; one that is as new, or isn't here, is not.
    const told = async () => ((await (await fetch(address)).json()) as { plugins: unknown[] }).plugins;
    has("0.2.0");
    expect(await told()).toEqual([{ id: "chess", title: "Chess", version: "0.3.0", size: 9, has: "0.2.0" }]);
    has("0.3.0");
    expect(await told()).toEqual([]);
    has("0.2.0");
    expect((await say("update chess 0.3.0")).status).toBe(200);
    expect(await told()).toEqual([]);
  } finally {
    for (const each of [server, again.server]) await new Promise((done) => each.close(done));
  }
});
