/**
 * The built plugin's board in a browser, in the app's own frame: `node plugins/chess/scripts/browser.mjs` from the
 * repository's root, after a build. It needs Chrome.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";
import { PluginHost } from "../../../packages/gateway/src/plugins/host.ts";

const dist = resolve("plugins/chess/dist");
const { manifest } = JSON.parse(readFileSync(`${dist}/plugin.json`, "utf8"));
const host = new PluginHost([{ manifest, worker: `${dist}/worker.mjs`, frame: { file: `${dist}/frame.js` } }]);
const server = createServer((request, response) => {
  if (request.url === "/frame") return void sendPluginFrame(host, "chess", response);
  response.setHeader("content-type", "text/html");
  response.end('<!doctype html><body style="margin:0"><iframe width="600" height="1300" style="border:0" sandbox="allow-scripts"></iframe>');
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 620, height: 1300 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    // 14 finished games, the last first.
    window.kept = new Map(Array.from({ length: 14 }, (_, k) => [`game-${k}`, { id: `game-${k}`, at: new Date(Date.UTC(2026, 11, 20 - k)).toISOString(), data: { id: `game-${k}`, start: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", moves: ["f2f3", "e7e5", "g2g4", "d8h4"], side: "b", elo: 1000 + 100 * k, help: { asked: [], back: 0 } } }]));
    onmessage = ({ data, source }) => {
      if (data.type === "record") data.data === null ? kept.delete(data.key) : kept.set(data.key, { id: data.key, at: new Date().toISOString(), data: data.data });
      if (data.type === "records") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: [...kept.values()] }, "*");
    };
  });
  await page.locator("iframe").evaluate((element) => new Promise((done) => {
    element.onload = done;
    element.src = "/frame";
  }));
  const frame = page.frames()[1];
  const show = (more) => page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "board", ...data }, "*"), { block: manifest.start.block, ...more });
  const button = (name) => frame.getByRole("button", { name, exact: true });
  const against = () => frame.locator(".chess-games li").evaluateAll((all) => all.map((each) => Number(/against (\d{4})/.exec(each.textContent)[1])));

  for (const block of ["kind: chess.board\ntitle: The start of a game", 'kind: chess.board\ntitle: The queen\nmark "d1"']) {
    await show({ block });
    await button("Play from here").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await frame.locator(".chess-games").count(), 0);
    assert.equal(await button("Start the game").count(), 0);
  }
  await button("Play from here").click();
  await button("Start the game").waitFor();
  await button("Cancel").click();
  await button("Play from here").waitFor();
  console.log("a lesson's board at the start of a game: a figure, with no games or rating under it");

  await show({ started: true });
  await button("Start the game").waitFor();
  const history = frame.locator(".chess-history");
  await history.locator("summary").waitFor();
  assert.equal(await history.locator("summary").textContent(), "Your games (14)");
  assert.equal(await history.locator("li").first().isVisible(), false);
  await history.locator("summary").click();
  assert.deepEqual(await against(), [1000, 1100, 1200, 1300, 1400]);
  // A removal that is asked about is let go of with its page, and the keyboard stays where it was.
  await history.locator('[aria-label^="Remove:"]').first().click();
  await button("Older games").focus();
  await page.keyboard.press("Enter");
  assert.equal(await frame.evaluate(() => document.activeElement.getAttribute("aria-label")), "Older games");
  assert.deepEqual(await against(), [1500, 1600, 1700, 1800, 1900]);
  await page.keyboard.press("Enter");
  assert.deepEqual(await against(), [2000, 2100, 2200, 2300]);
  await page.keyboard.press("Enter");
  assert.deepEqual(await against(), [2000, 2100, 2200, 2300]);
  await history.getByText("11–14 of 14").waitFor();
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  // The last page goes with its last game.
  for (const _ of [1, 2, 3, 4]) {
    await history.locator('[aria-label^="Remove:"]').first().click();
    await button("Remove it").click();
  }
  assert.deepEqual(await against(), [1500, 1600, 1700, 1800, 1900]);
  await button("Newer games").click();
  assert.deepEqual(await against(), [1000, 1100, 1200, 1300, 1400]);
  await history.locator("summary").click();
  assert.equal(await history.locator("li").first().isVisible(), false);
  console.log("Play chess: the games folded away, five a page, by keyboard too");

  await page.evaluate(() => {
    window.answers = onmessage;
    onmessage = ({ data, source }) => data.type === "records" && source.postMessage({ om: "widget", type: "answer", id: data.id, error: "not now" }, "*");
  });
  await show({ started: true });
  await button("Try again").focus();
  await page.evaluate(() => (onmessage = answers));
  await page.keyboard.press("Enter");
  await history.locator("summary").waitFor();
  assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Your games (10)");
  console.log("games that couldn't be read, asked for again: the keyboard goes on from them");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
