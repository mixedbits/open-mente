import { chromium } from "playwright-core";
import { PluginHost } from "../../../packages/gateway/src/plugins/host.ts";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const dist = resolve("plugins/go/dist");
const { manifest } = JSON.parse(readFileSync(dist + "/plugin.json", "utf8"));
const host = new PluginHost([{ manifest, worker: dist + "/worker.mjs", frame: { file: dist + "/frame.js" } }]);
const block = "kind: go.board\ntitle: Study\nsize: 9\nmoves: A1";
const description = await host.call("go", { method: "read", kind: "board", text: block });
const still = await host.call("go", { method: "still", kind: "board", description });
assert(still.svg.includes("<svg"));
let html;
await sendPluginFrame(host, "go", {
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
  await page.exposeFunction("askGo", (data) => host.call("go", { method: "ask", kind: "board", data }));
  await page.setContent('<iframe width="300" height="1200" sandbox="allow-scripts"></iframe>');
  await page.evaluate(() => {
    window.events = [];
    const records = new Map();
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "record") records.set(data.key, { id: data.key, at: new Date().toISOString(), data: data.data });
      if (["ask", "records"].includes(data.type))
        source.postMessage(
          {
            om: "widget",
            type: "answer",
            id: data.id,
            answer: data.type === "records" ? [...records.values()].reverse() : await askGo(data.data),
          },
          "*",
        );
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
    page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "board", dark: true, ...data }, "*"), {
      block,
      ...options,
    });
  await show({});
  const field = frame.locator("input");
  await field.fill("B2");
  await field.press("Enter");
  await frame.getByText(/Move 2 .*B2/).waitFor();
  await frame.locator("svg").tap({ position: { x: 157, y: 167 } });
  await frame.getByText(/Move 3/).waitFor();
  await page.waitForFunction(() => events.some((e) => e.type === "keep" && e.state.index === 3));
  const state = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  await show({ graded: true });
  await field.waitFor({ state: "hidden" });
  await show({ kept: { state } });
  await frame.getByText(/Move 3/).waitFor();
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  console.log("host, still, sealed keyboard + touch, graded, resume, dark 300px OK");
  const click = (name) => frame.getByRole("button", { name, exact: true }).click();
  await click("Play from here");
  await frame.getByText(/Move 4 .* · [A-T]/).waitFor();
  await click("Resign");
  await frame.getByText(/resigned/).waitFor();
  await show({ block: manifest.start.block, started: true });
  await frame.getByLabel("Board size").selectOption("13");
  await frame.getByLabel("Your color").selectOption("White");
  await click("Play Go");
  await frame.getByText(/Move 1 .* · [A-T]/).waitFor();
  await click("Pass");
  await frame.getByText(/Move 3 .* · [A-T]/).waitFor();
  await click("Take back");
  await frame.getByText(/Move 1 .* · [A-T]/).waitFor();
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1)?.state.index === 1);
  const saved = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  await show({ block: manifest.start.block, started: true, kept: { state: saved } });
  await frame.getByText(/You play white/).waitFor();
  await click("Study both sides");
  await frame.getByLabel("Your games").selectOption({ index: 1 });
  await frame.getByText(/You play white/).waitFor();
  await click("Resign");
  await frame.getByText(/white resigned/).waitFor();
  console.log("play from here, goal start, White, pass, takeback, resume and resign OK");
  const puzzle = "kind: go.board\nblack: B1\nwhite: A1 B2\nask: escape B1";
  await show({ block: puzzle, dark: false });
  await frame.getByText(/Give the group/).waitFor();
  await field.fill("J9");
  await field.press("Enter");
  await frame.getByText(/Try again/).waitFor();
  const svg = frame.locator("svg");
  const { width, height } = await svg.boundingBox();
  await svg.click({ position: { x: (74 * width) / 476, y: (398 * height) / 548 } });
  await frame.getByText(/Correct/).waitFor();
  await show({ block: puzzle, graded: true });
  await field.waitFor({ state: "hidden" });
  assert.equal(
    await frame
      .locator("main")
      .innerText()
      .then((text) => /Give the group|Correct|Play from here|Liberties/.test(text)),
    false,
  );
  console.log("tactical question, retry, pointer capture and graded mode OK");
} finally {
  await browser.close();
}
