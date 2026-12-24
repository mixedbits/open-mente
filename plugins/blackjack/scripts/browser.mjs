import { chromium } from "playwright-core";
import { PluginHost } from "../../../packages/gateway/src/plugins/host.ts";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const dist = resolve("plugins/blackjack/dist");
const { manifest } = JSON.parse(readFileSync(dist + "/plugin.json", "utf8"));
const host = new PluginHost([{ manifest, worker: dist + "/worker.mjs", frame: { file: dist + "/frame.js" } }]);
const block = "kind: blackjack.table\ntitle: Double\nplayer: 5s6c\ndealer: 6d\nmoves: dTh / Ts 9c";
const description = await host.call("blackjack", { method: "read", kind: "table", text: block });
const still = await host.call("blackjack", { method: "still", kind: "table", description });
assert(still.svg.includes("<svg"));
let html;
await sendPluginFrame(host, "blackjack", {
  writeHead() {},
  end(x) {
    html = x;
  },
});
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ hasTouch: true });
  page.setDefaultTimeout(6000);
  page.on("pageerror", console.error);
  await page.setContent('<iframe width="300" height="1200" sandbox="allow-scripts"></iframe>');
  await page.locator("iframe").evaluate(
    (el, x) =>
      new Promise((res) => {
        el.onload = () => res(true);
        el.srcdoc = x;
      }),
    html,
  );
  const frame = page.frames()[1];
  const show = (options) =>
    page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "table", dark: true, ...data }, "*"), {
      block,
      ...options,
    });
  await show({});
  const next = frame.getByRole("button", { name: "Next" });
  await frame.locator("main").getByRole("status").filter({ hasText: "Initial deal" }).waitFor();
  await next.tap();
  await frame.locator("main").getByRole("status").filter({ hasText: "Double" }).waitFor();
  await next.press("Enter");
  await frame.locator("main").getByRole("status").filter({ hasText: "Dealer reveals" }).waitFor();
  await next.click();
  await frame
    .locator("main")
    .getByRole("status")
    .filter({ hasText: /Net 20 chips/ })
    .waitFor();
  assert(await next.isDisabled());
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await frame.getByRole("button", { name: "Replay" }).click();
  await frame.locator("main").getByRole("status").filter({ hasText: "Initial deal" }).waitFor();
  await show({ block: block.split("\nmoves:")[0], graded: true, dark: false });
  await next.waitFor({ state: "hidden" });
  assert(!(await frame.locator("main").innerText()).includes("Net"));
  console.log("Worker, still, replay, narrow dark frame, touch, keyboard, mouse and graded decision passed.");
} finally {
  await browser.close();
}
