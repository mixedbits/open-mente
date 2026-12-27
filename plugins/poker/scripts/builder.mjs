/** Builds a hand in the built plugin, in a browser, and goes over it. From the root: node plugins/poker/scripts/builder.mjs */
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PluginHost } from "../../../packages/gateway/src/plugins/host.ts";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";

const dist = resolve("plugins/poker/dist");
const { manifest } = JSON.parse(readFileSync(dist + "/plugin.json", "utf8"));
const host = new PluginHost([{ manifest, worker: dist + "/worker.mjs", frame: { file: dist + "/frame.js" } }]);
let html;
await sendPluginFrame(host, "poker", { writeHead() {}, end: (x) => (html = x) });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 620, height: 1400 }, deviceScaleFactor: process.env.PICTURE ? 2 : 1 });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setContent('<iframe width="300" height="1380" sandbox="allow-scripts" style="border:0"></iframe>');
  await page.exposeFunction("askPoker", (data, extended) => host.call("poker", { method: "ask", kind: "table", data, ...(extended ? { extended } : {}) }));
  await page.evaluate(() => {
    window.events = [];
    window.kept = new Map();
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "record") data.data === null ? kept.delete(data.key) : kept.set(data.key, { data: data.data, at: new Date(1.8e12 + 6e4 * events.length).toISOString() });
      if (data.type === "records") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: [...kept].map(([id, each]) => ({ id, ...each })) }, "*");
      if (data.type === "ask") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: (await new Promise((go) => setTimeout(go, window.slow)), await askPoker(data.data, data.extended)) }, "*");
    };
  });
  await page.locator("iframe").evaluate((el, x) => new Promise((done) => ((el.onload = () => done(true)), (el.srcdoc = x))), html);
  const frame = page.frames()[1];
  const show = (more) => page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "table", started: true, ...data }, "*"), { block: manifest.start.block, ...more });
  const press = (name, exact = true) => frame.getByRole("button", { name, exact }).click();
  const words = () => page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).words);
  const fits = async () => assert(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than its frame");
  const says = (text) => frame.locator(".state").filter({ hasText: text }).waitFor();
  const picture = async (name) => (await fits(), process.env.PICTURE && page.locator("iframe").screenshot({ path: `${process.env.PICTURE}-${name}.png` }));
  const cards = async (...names) => {
    for (const name of names) await press(name);
  };

  await show({ dark: true });
  await frame.locator(".moves button:enabled").first().waitFor();
  const practice = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state.game);
  await press("Build a hand");
  await frame.getByRole("heading", { name: "Hands you built" }).waitFor();
  await picture("list-empty");
  await press("New hand");
  await frame.getByLabel("What is it?").fill("World Series, 1988");
  await frame.getByRole("textbox", { name: "Small blind" }).fill("10k");
  await frame.getByRole("textbox", { name: "Big blind" }).fill("20k");
  const name = frame.getByRole("textbox", { name: "Name" });
  const stack = frame.getByRole("textbox", { name: "Stack" });
  await name.nth(0).fill("Chan");
  await name.nth(1).fill("Seidel");
  // The stacks nobody set went with the blinds.
  assert.equal(await stack.nth(0).inputValue(), "2,000,000");
  await stack.nth(0).fill("1.375m");
  await stack.nth(1).fill("");
  await press("Deal");
  await frame.getByText("Seidel needs a stack, in whole chips.").waitFor();
  await stack.nth(1).fill("295000");
  // A third player, who is taken out again.
  await press("Add a player");
  assert.equal(await name.count(), 3);
  await frame.getByRole("button", { name: "Take out P3" }).click();
  await frame.getByRole("button", { name: /^Cards of/ }).nth(0).click();
  await cards("Jack of clubs", "9 of clubs");
  await frame.getByRole("button", { name: "Cards of Chan: Jc9c" }).waitFor();
  await frame.getByRole("button", { name: /^Cards of/ }).nth(1).click();
  assert(await frame.getByRole("button", { name: "Jack of clubs" }).isDisabled());
  await picture("players");
  await cards("Queen of clubs", "7 of hearts");
  await press("Deal");
  await says("Chan to act. 10,000 to call, 30,000 in the pot.");
  await picture("table");
  await press("Call 10,000");
  await says("Seidel to act. 40,000 in the pot.");
  await press("Check");
  await says("The flop: which 3 cards?");
  assert(await frame.getByRole("button", { name: "Queen of clubs" }).isDisabled());
  await picture("flop");
  await cards("Queen of spades", "Ten of hearts", "8 of diamonds");
  await says("Seidel to act");
  if (process.env.CHECK_DEEP) {
    await press("Include river bets");
    await frame.getByText(/Includes river betting/).waitFor({ timeout: 121000 });
    assert.match(await words(), /Includes river betting/);
    await fits();
  }
  await press("Check");
  await says("Chan to act");
  const amount = frame.locator(".moves input");
  await amount.fill("5k");
  await press("Bet");
  await frame.getByText("Bet from 20,000 to 1,355,000, in all on this street.").waitFor();
  await amount.fill("40k");
  await amount.press("Enter");
  await says("Seidel to act. 40,000 to call");
  // A wrong amount is taken back.
  await press("All in 275,000");
  await says("Chan to act. 235,000 to call");
  await press("Take back");
  await says("Seidel to act. 40,000 to call");
  await amount.fill("90k");
  await press("Raise to");
  await says("Chan to act. 50,000 to call");
  // Left half way, it is there to go on with; so is the practice hand.
  await press("All hands");
  await frame.getByText("not finished").waitFor();
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).words.startsWith("The learner is setting"));
  assert.match(await words(), /^The learner is setting up a hand, and is not done yet/);
  await press("Back to the table");
  await frame.getByRole("button", { name: "Hands", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state.game), practice);
  await press("Build a hand");
  await press("Go on: World Series, 1988");
  await says("Chan to act. 50,000 to call");
  await press("Call 50,000");
  await cards("2 of spades");
  for (const who of ["Seidel", "Chan"]) (await says(`${who} to act`), await press("Check"));
  await cards("6 of diamonds");
  await says("Seidel to act");
  await press("All in 185,000");
  await press("Call 185,000");
  await says("Chan wins 590,000 with a straight.");
  await picture("done");
  await press("Go over it");
  const slider = frame.getByRole("slider", { name: "Hand step" });
  await slider.press("ArrowRight");
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).words.startsWith("The learner goes"));
  assert.match(await words(), /^The learner goes over a hand they set up.*street pre "Chan:p10000 Seidel:p20000 Chan:c Seidel:k".*/s);
  assert((await words()).length < 2000);
  await picture("over");
  // Played on from the flop, and back at the same step.
  for (let i = 0; i < 6; i++) await slider.press("ArrowRight");
  await press("Play from here");
  await frame.getByRole("button", { name: "Back to the hand" }).waitFor();
  assert.deepEqual(await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state.game), practice);
  await frame.locator(".moves button:enabled").first().waitFor();
  await press("Back to the hand");
  assert.equal(await slider.inputValue(), "8");
  await press("Change it");
  await says("Chan wins 590,000");
  await press("All hands");
  await picture("list");
  await press("Look: World Series, 1988");
  await slider.waitFor();
  await press("All hands");

  // Cards nobody saw, in a wide light frame.
  await page.locator("iframe").evaluate((el) => (el.width = "600"));
  await show({ dark: false, kept: { state: { game: practice } } });
  await press("Build a hand");
  await press("New hand");
  await press("Deal");
  await press("Call 100");
  await press("Check");
  await cards("2 of clubs", "7 of diamonds", "Jack of hearts");
  for (const next of ["3 of clubs", "4 of clubs", undefined]) {
    for (const who of ["P2", "P1"]) (await says(`${who} to act`), await press("Check"));
    if (next) await cards(next);
  }
  await says("What did P1 have?");
  await press("Not shown");
  await says("What did P2 have?");
  await press("Not shown");
  await says("Who won the pot of 400?");
  await press("P2");
  await says("P2 wins 400.");
  await press("Players");
  await picture("players-wide");
  // The board's cards can't be given to a player, and moves are never lost without a word.
  await frame.getByRole("button", { name: /^Cards of/ }).nth(0).click();
  assert(await frame.getByRole("button", { name: "2 of clubs" }).isDisabled());
  await stack.nth(0).fill("100");
  const logged = () => page.evaluate(() => [...kept.values()].at(-1).data.draft.log.length);
  const all = await logged();
  await press("Go on");
  await frame.getByText("can’t stand").waitFor();
  assert.equal(await logged(), all);
  await stack.nth(0).fill("20k");
  await press("Go on");
  await says("P2 wins 400.");
  // An answer that comes after the learner has gone elsewhere is dropped.
  await page.evaluate(() => (window.slow = 400));
  await press("Take back");
  await press("Players");
  await page.waitForTimeout(600);
  await frame.getByRole("heading", { name: "The players" }).waitFor();
  await page.evaluate(() => (window.slow = 0));
  await press("All hands");
  await press("Remove P1, P2");
  await frame.getByText("Remove it for good?").waitFor();
  await press("Remove");
  await page.waitForFunction(() => [...kept.keys()].filter((id) => id.startsWith("built_")).length === 1);
  await frame.getByRole("button", { name: "Look: World Series, 1988" }).waitFor();
  assert.equal(await frame.locator("li").count(), 1);
  assert.deepEqual(errors, []);
  console.log("Built a hand move by move, took one back, left it and went on, went over it, played on from it, cards nobody saw, removed one.");
} finally {
  await browser.close();
}
