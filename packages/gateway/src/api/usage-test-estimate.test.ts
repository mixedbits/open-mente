import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { UsageLedger } from "../usage/ledger.ts";
import { loadConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";

it("says what learning with a model costs before any is connected, and more for a dearer one", async () => {
  const home = mkdtempSync(join(tmpdir(), "om-estimate-"));
  const store = new Store(statePath(home));
  const server = createGateway({ token: TEST_TOKEN, home, store, ledger: new UsageLedger(store.db, { config: () => loadConfig(home) }), streamer: {} } as never);
  const address = `http://127.0.0.1:${await listen(server, 0)}/api/usage/test-estimate`;
  const costs = async (model: string) => {
    const res = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "anthropic", model }) });
    const { estimate, roadmap, session } = (await res.json()) as Record<string, { costUsd: [number, number] }>;
    return [estimate!, roadmap!, session!].map((each) => each.costUsd[1]);
  };
  try {
    const [sonnet, opus] = [await costs("claude-sonnet-5-5"), await costs("claude-opus-5-5")];
    for (const [k, cost] of sonnet.entries()) {
      expect(cost).toBeGreaterThan(0);
      expect(opus[k]).toBeGreaterThan(cost);
    }
  } finally {
    await new Promise((done) => server.close(done));
    store.close();
  }
});
