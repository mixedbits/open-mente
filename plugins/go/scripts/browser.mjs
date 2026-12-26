/**
 * The built plugin's board in a browser, in the app's own frame and with its own worker: `node plugins/go/scripts/browser.mjs` from the
 * repository's root, after a build. It needs Chrome.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";
import { PluginHost } from "../../../packages/gateway/src/plugins/host.ts";

const dist = resolve("plugins/go/dist");
const { manifest } = JSON.parse(readFileSync(`${dist}/plugin.json`, "utf8"));
const host = new PluginHost([{ manifest, worker: `${dist}/worker.mjs`, frame: { file: `${dist}/frame.js` } }]);
const server = createServer((request, response) => {
  if (request.url === "/frame") return void sendPluginFrame(host, "go", response);
  response.setHeader("content-type", "text/html");
  response.end('<!doctype html><body style="margin:0"><iframe width="300" height="1100" style="border:0" sandbox="allow-scripts"></iframe>');
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 1100 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.exposeFunction("askGo", (data) => host.call("go", { method: "ask", kind: "board", data }, undefined, true).then((answer) => ({ answer }), (error) => ({ error: error.message })));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    window.events = [];
    window.kept = new Map();
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "record") data.data === null ? kept.delete(data.key) : kept.set(data.key, { id: data.key, at: new Date().toISOString(), data: data.data });
      if (data.type === "records") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: [...kept.values()].reverse() }, "*");
      if (data.type === "ask") source.postMessage({ om: "widget", type: "answer", id: data.id, ...(await askGo(data.data)) }, "*");
    };
  });
  await page.locator("iframe").evaluate((element) => new Promise((done) => {
    element.onload = done;
    element.src = "/frame";
  }));
  const frame = page.frames()[1];
  const show = (more) => page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "board", ...data }, "*"), { block: manifest.start.block, ...more });
  const last = (type) => page.evaluate((name) => events.filter((event) => event.type === name).at(-1), type);
  const point = (name) => frame.locator(`button[data-point="${name}"]`);
  const press = (name) => frame.getByRole("button", { name, exact: true }).click();
  const says = (words) => frame.locator(".go-below").getByText(words).first().waitFor();

  await show({ block: "kind: go.board\ntitle: Capture\nblack: C4 D3 E3 F4 D5\nwhite: D4 E4\nmoves: E5 PASS" });
  await says("White passed.");
  await press("Back");
  await point("G7").click();
  await says("White played G7. Black to play.");
  await point("G7").click();
  await says(/one stone has 4 liberties/);
  await press("Back to the figure");
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  console.log("a figure: played by itself, gone on with, liberties, 300 pixels wide");

  await show({ started: true });
  await frame.locator("#go-stones").selectOption("2");
  await press("Start the game");
  await says(/KataGo played/);
  await point("A1").click();
  await says(/KataGo played/);
  await press("Resign");
  await says(/counts as lost/);
  await press("Keep playing");
  await press("Take back");
  const wall = (file) => Array.from({ length: 9 }, (_, n) => `${file}${n + 1}`).join(" ");
  const game = { setup: `kind: go.board\nturn: white\nblack: ${wall("D")} H3\nwhite: ${wall("F")} B5`, moves: ["PASS"], match: { id: `go-${"a".repeat(24)}`, side: "black", rank: "12k", from: 0, help: { asked: 0, back: 0 } } };
  await page.evaluate((data) => (kept.clear(), kept.set(data.match.id, { id: data.match.id, at: new Date().toISOString(), data })), game);
  await show({ started: true, kept: { state: game } });
  await press("Pass");
  await says(/KataGo won by 7.5/);
  assert.deepEqual(await frame.locator("button.dead").evaluateAll((all) => all.map((each) => each.dataset.point).sort()), ["B5", "H3"]);
  await press("Accept the count");
  await frame.getByText("You lost by 7.5").waitFor();
  const { data: ended } = await last("record");
  await press("Take back");
  await page.waitForFunction((id) => events.filter((event) => event.type === "keep").at(-1).state.match.id !== id, ended.match.id);
  assert.deepEqual(await page.evaluate((id) => kept.get(id).data, ended.match.id), ended);
  console.log("a game: head start, resigning asked twice, dead stones off, a finished game stays as it was");

  // A count that can't be had, asked for again and then not waited for.
  await page.evaluate((data) => {
    kept.clear();
    window.askGoOnce = askGo;
    window.askGo = async (asked) => (asked.count ? new Promise((done) => setTimeout(() => done({ answer: null }), 300)) : askGoOnce(asked));
  }, null);
  const other = { ...game, match: { ...game.match, id: `go-${"b".repeat(24)}` } };
  await show({ started: true, kept: { state: other } });
  await press("Pass");
  await press("Count again");
  await says("Counting…");
  await says(/couldn't say which stones are dead/);
  await press("Play on");
  await says(/Your move|KataGo passed|KataGo played/);
  await page.waitForTimeout(1500);
  assert.equal(await frame.getByRole("button", { name: "Accept the count" }).count(), 0);
  await page.evaluate(() => (window.askGo = askGoOnce));
  console.log("a count that can't be had: again, and played on from");

  // A long game looked back at: dragged through in one go, by keyboard, and gone when the game is closed.
  const lines = [3, 5, 7, 9, 11, 13].flatMap((up) => Array.from("ABCDEFGHJKLMNOPQRST", (file) => file + up));
  const long = { setup: "kind: go.board\nsize: 19", moves: lines, match: { ...game.match, id: `go-${"c".repeat(24)}`, end: { how: "resigned" } } };
  await show({ started: true, kept: { state: { ...long, at: 10 } } });
  await says(/^Move 10:/);
  const seek = frame.getByRole("slider", { name: "Move of the game" });
  assert.equal(await seek.inputValue(), "10");
  const box = await seek.boundingBox();
  await page.mouse.move(box.x + 8 + (10 / lines.length) * (box.width - 16), box.y + box.height / 2);
  await page.mouse.down();
  for (const part of [0.3, 0.5, 0.7, 0.9]) await page.mouse.move(box.x + part * box.width, box.y + box.height / 2);
  const dragged = Number(await seek.inputValue());
  await page.mouse.up();
  assert(dragged > lines.length * 0.85 && dragged < lines.length * 0.95, `dragged to ${dragged}`);
  await says(new RegExp(`^Move ${dragged}:`));
  await page.waitForFunction((at) => events.filter((event) => event.type === "keep").at(-1).state.at === at, dragged);
  assert.equal(await frame.locator(".go-points button[aria-label*=stone]").count(), dragged);
  await seek.press("ArrowLeft");
  await says(new RegExp(`^Move ${dragged - 1}:`));
  assert.equal(await frame.evaluate(() => document.activeElement.className), "go-seek");
  await press("Play it on");
  await page.waitForFunction((at) => events.filter((event) => event.type === "keep").at(-1).state.at === at, dragged);
  await seek.press("Home");
  await says("The start of the game.");
  await press("Next");
  assert.equal(await seek.inputValue(), "1");
  // Playing itself, it stops as soon as the slider is held.
  await press("Play it on");
  await page.mouse.move(box.x + 8 + (1 / lines.length) * (box.width - 16), box.y + box.height / 2);
  await page.mouse.down();
  await frame.getByRole("button", { name: "Play it on" }).waitFor();
  const held = await seek.inputValue();
  await page.waitForTimeout(1500);
  assert.equal(await seek.inputValue(), held);
  await page.mouse.up();
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  if (process.env.PICTURE) await page.screenshot({ path: process.env.PICTURE });
  await press("Close this game");
  await seek.waitFor({ state: "hidden" });
  console.log("looking back: the slider dragged, by keyboard, kept, and in step with the buttons");

  const [problem] = await host.call("go", { method: "exercises", kind: "board", task: "point", topics: ["atari"], count: 1, difficulty: 1, avoid: [] });
  await show({ block: problem.block, graded: true, answer: { given: null, isOpen: true } });
  await says("Put your stone on the board.");
  await frame.locator('.go-points button[tabindex="0"]').focus();
  const files = "ABCDEFGHJKLMNOPQRST";
  for (let at = ""; at !== problem.answer; at = await frame.evaluate(() => document.activeElement.dataset.point)) {
    if (!at) continue;
    const [across, up] = [files.indexOf(problem.answer[0]) - files.indexOf(at[0]), Number(problem.answer.slice(1)) - Number(at.slice(1))];
    await page.keyboard.press(across > 0 ? "ArrowRight" : across < 0 ? "ArrowLeft" : up > 0 ? "ArrowUp" : "ArrowDown");
  }
  await page.keyboard.press("Enter");
  await says(`Your answer: ${problem.answer}`);
  assert.equal((await last("give")).text, problem.answer);
  assert.equal((await host.call("go", { method: "grade", kind: "board", task: "point", description: problem.key, answer: problem.answer })).score, 1);
  await show({ block: problem.block, graded: true, answer: { given: problem.answer, isOpen: false } });
  await says(`Your answer: ${problem.answer}`);
  assert.equal(await frame.locator("button.open").count(), 0);
  console.log("a problem that counts: by keyboard, given, graded, closed");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
