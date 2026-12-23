import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { newKey } from "../../../plugin-sdk/scripts/sign.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { loadConfig } from "../config.ts";
import { PluginCatalogue, signCatalogue } from "../plugins/catalogue.ts";
import { createGateway, listen, VERSION } from "../server.ts";

it("tells of a newer version from the list that is here, and keeps whether to look", async () => {
  const home = mkdtempSync(join(tmpdir(), "om-updates-"));
  const key = newKey();
  mkdirSync(join(home, "plugins"));
  writeFileSync(join(home, "plugins", "catalogue"), signCatalogue({ number: 1, until: "2099-01-01T00:00:00Z", plugins: [], withdrawn: [], app: { version: "99.0.0", about: "All new." } }, key.privateKey, "k"));
  const pluginCatalogue = new PluginCatalogue(join(home, "plugins"), { keys: { k: key.publicKey }, fetch: () => Promise.reject(new Error("nothing is asked")) });
  const server = createGateway({ token: TEST_TOKEN, home, pluginCatalogue, streamer: {} } as never);
  const address = `http://127.0.0.1:${await listen(server, 0)}/api/updates`;
  const put = async (body: object) => fetch(address, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    expect(await (await fetch(address)).json()).toEqual({ check: true, current: VERSION, newer: { version: "99.0.0", about: "All new.", page: "https://github.com/mixedbits/open-mente/releases/tag/v99.0.0" } });
    expect(await (await put({ check: false })).json()).toMatchObject({ check: false });
    expect((await loadConfig(home)).updates.check).toBe(false);
    expect((await put({ check: "no" })).status).toBe(400);
  } finally {
    await new Promise((done) => server.close(done));
  }
});
