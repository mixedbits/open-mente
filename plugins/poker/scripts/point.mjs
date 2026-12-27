/** A tutor reply points at the open practice table, in a real browser. From the root: node plugins/poker/scripts/point.mjs */
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PluginHost, manifestSchema } from "../../../packages/gateway/src/plugins/host.ts";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";

const dist = resolve("plugins/poker/dist");
const { manifest } = JSON.parse(readFileSync(dist + "/plugin.json", "utf8"));
manifestSchema.parse(manifest);
const host = new PluginHost([{ manifest, worker: dist + "/worker.mjs", frame: { file: dist + "/frame.js" } }]);
let html;
await sendPluginFrame(host, "poker", { writeHead() {}, end: (x) => (html = x) });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 1000 } });
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setContent('<iframe width="300" height="900" sandbox="allow-scripts"></iframe><iframe width="300" height="900" sandbox="allow-scripts"></iframe><iframe width="300" height="900" sandbox="allow-scripts"></iframe>');
  await page.exposeFunction("askPoker", (data) => host.call("poker", { method: "ask", kind: "table", data }));
  await page.evaluate(() => {
    window.events = [];
    window.kept = new Map();
    window.when = {};
    const frames = () => [...document.querySelectorAll("iframe")].map((el) => el.contentWindow);
    const name = (source) => { const all = frames(); const at = all.indexOf(source); return at < 0 ? "?" : "abc"[at]; };
    onmessage = async ({ data, source }) => {
      events.push({ frame: name(source), ...data });
      if (data.type === "tell") {
        for (const other of frames()) if (other !== source) other.postMessage({ om: "widget", type: "told", data: data.data }, "*");
        return;
      }
      if (data.type === "record") kept.set(data.key, data.data) && (data.data === null ? kept.delete(data.key) : (when[data.key] = new Date(1.8e12 + 6e4 * kept.size).toISOString()));
      if (data.type === "records") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: [...kept].map(([id, data]) => ({ id, at: when[id], data })).reverse() }, "*");
      if (data.type === "ask") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: await askPoker(data.data) }, "*");
    };
  });
  await page.locator("iframe").evaluateAll((els, x) => Promise.all(els.map((el) => new Promise((done) => ((el.onload = () => done(true)), (el.srcdoc = x))))), html);
  const frame = (index) => page.frames()[index + 1];
  const show = (index, data) => page.evaluate(({ index, data }) => document.querySelectorAll("iframe")[index].contentWindow.postMessage({ om: "widget", type: "show", kind: "table", ...data }, "*"), { index, data });
  const live = frame(0);
  const reply = frame(1);
  const plain = frame(2);
  await show(0, { block: manifest.start.block, started: true, dark: true });
  await live.locator(".moves button:enabled").first().waitFor();
  const words = await page.evaluate(() => [...events].reverse().find((e) => e.frame === "a" && e.type === "keep").words);
  const found = /The table now, as a poker\.table block \(\| parts its lines\): ([\s\S]*?)(?: Last hands|$)/.exec(words);
  assert(found, "the practice words include the open table block");
  const block = found[1].trim().replaceAll("|", "\n");
  const card = /^hand: [^;]+;\d+;([2-9TJQKA][cdhs])/m.exec(block)?.[1];
  assert(card, "the open table shows the learner's first card");
  await show(1, { block: `${block}\nmark: You ${card} pot` });
  await reply.getByText(`Shown on your board: You, ${card}, pot.`).waitFor();
  assert.equal(await reply.locator("svg").count(), 0);
  await live.locator(`svg[aria-label*="Marked: You ${card} pot"]`).waitFor();
  await live.locator('svg path[stroke="#73e6ff"]').nth(1).waitFor();
  await reply.getByRole("button", { name: "Show table" }).click();
  await reply.locator("svg").waitFor();
  assert.match(await reply.locator("svg").getAttribute("aria-label"), new RegExp(`Marked: You ${card} pot`));
  // A marked table about another position shows its own rings.
  const used = new Set([...block.matchAll(/[2-9TJQKA][cdhs]/g)].map((m) => m[0]));
  const otherCard = [..."23456789TJQKA"].flatMap((rank) => ["c", "d", "h", "s"].map((suit) => rank + suit)).find((each) => !used.has(each));
  const other = block.replace(/^hand: ([^;]+;\d+;)[2-9TJQKA][cdhs]/m, (_, head) => `hand: ${head}${otherCard}`);
  await show(2, { block: other });
  await plain.locator("svg").waitFor();
  await show(1, { block: `${other}\nmark: You ${otherCard} pot` });
  await reply.locator(`svg[aria-label*="Marked: You ${otherCard} pot"]`).waitFor();
  // A plain reply table does not become the "open" table that another reply points at.
  assert.doesNotMatch(await plain.locator("svg").getAttribute("aria-label"), /Marked:/);
  assert.deepEqual(errors, []);
  console.log("Pointed at the open table and showed the reply table on request.");
} finally {
  await browser.close();
}
