import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { newKey } from "../../../plugin-sdk/scripts/sign.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { PluginCatalogue, signCatalogue } from "../plugins/catalogue.ts";
import { UpdateChoices } from "../plugins/choices.ts";
import { createGateway, listen, VERSION } from "../server.ts";

it("tells of a newer version from the list that is here, and keeps whether to look", async () => {
  const home = mkdtempSync(join(tmpdir(), "om-updates-"));
  const key = newKey();
  mkdirSync(join(home, "plugins"));
  writeFileSync(join(home, "plugins", "catalogue"), signCatalogue({ number: 1, until: "2099-01-01T00:00:00Z", plugins: [], withdrawn: [], app: { version: "99.0.0", about: "All new." } }, key.privateKey, "k"));
  const pluginCatalogue = new PluginCatalogue(join(home, "plugins"), { keys: { k: key.publicKey }, fetch: () => Promise.reject(new Error("nothing is asked")) });
  // As the desktop app is started: another port each time, and what was chosen is still there.
  const started = async () => {
    const server = createGateway({ token: TEST_TOKEN, home, pluginCatalogue, updateChoices: new UpdateChoices(home), streamer: {} } as never);
    return { server, address: `http://127.0.0.1:${await listen(server, 0)}/api/updates` };
  };
  const { server, address } = await started();
  const again = await started();
  const put = async (body: object) => fetch(address, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    expect(await (await fetch(address)).json()).toEqual({ check: true, current: VERSION, newer: { version: "99.0.0", about: "All new.", page: "https://github.com/mixedbits/open-mente/releases/tag/v99.0.0" } });
    expect(await (await put({ check: false })).json()).toMatchObject({ check: false });
    const say = (offer: string) => fetch(`${address}/not-now`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offer }) });
    expect((await say("version 99.0.0")).status).toBe(200);
    expect((await say("anything else")).status).toBe(400);
    expect(await (await fetch(again.address)).json()).toMatchObject({ check: false, newer: null });
    expect((await put({ check: "no" })).status).toBe(400);
  } finally {
    for (const each of [server, again.server]) await new Promise((done) => each.close(done));
  }
});
