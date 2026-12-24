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
  await page.exposeFunction("askBlackjack", (data) => host.call("blackjack", { method: "ask", kind: "table", data }));
  await page.setContent('<iframe width="300" height="1200" sandbox="allow-scripts"></iframe>');
  await page.evaluate(() => {
    window.events = [];
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "ask")
        source.postMessage({ om: "widget", type: "answer", id: data.id, answer: await askBlackjack(data.data) }, "*");
    };
  });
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
  await show({ block: "kind: blackjack.table\nplayer: 8c8s\ndealer: 6h" });
  const click = (name) => frame.getByRole("button", { name, exact: true }).click();
  await click("Play from here");
  await click("Show hints");
  await frame.getByText(/Try split/).waitFor();
  await click("Split");
  await page.waitForFunction(() =>
    events
      .filter((e) => e.type === "keep")
      .at(-1)
      ?.state.game?.block.includes("moves: p"),
  );
  const state = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  await show({ block: manifest.start.block, started: true, kept: { state } });
  await frame.getByText(/Hand 1 · Choose/).waitFor();
  await click("Stand");
  await frame.getByText(/Hand 2 · Choose/).waitFor();
  await click("Stand");
  await frame.getByText(/Net .* chips/).waitFor();
  await click("Next hand");
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1)?.state.game?.shoe.length <= 303);
  const [exercise] = await host.call("blackjack", {
    method: "exercises",
    kind: "table",
    task: "decision",
    topics: ["blackjack totals"],
    count: 1,
    difficulty: 1,
    avoid: [],
  });
  await show({ block: exercise.block, graded: true, answer: { given: null, isOpen: true } });
  const total = frame.getByLabel("Player total");
  await total.fill(exercise.answer);
  await page.waitForFunction(() => events.some((e) => e.type === "give"));
  assert.equal(await frame.getByRole("button", { name: "Check" }).count(), 0);
  assert.equal(
    (
      await host.call("blackjack", {
        method: "grade",
        kind: "table",
        task: "decision",
        description: exercise.key,
        answer: exercise.answer,
      })
    ).score,
    1,
  );
  await show({ block: exercise.block, graded: true, answer: { given: exercise.answer, isOpen: false } });
  await frame.locator("input:disabled").waitFor();
  assert.equal(await total.inputValue(), exercise.answer);
  await show({ block: exercise.block });
  await frame.locator("input:enabled").waitFor();
  await total.fill(exercise.answer);
  await click("Check");
  await frame.getByText(/Correct/).waitFor();
  console.log("Exercise generation, answer, offline grading and read-only review passed.");
  console.log("Split, hints, restore, dealer settlement and next hand passed.");
  console.log("Worker, still, replay, narrow dark frame, touch, keyboard, mouse and graded decision passed.");
} finally {
  await browser.close();
}
