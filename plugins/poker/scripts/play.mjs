/** Plays hands in the built plugin, in a browser: whatever the opponent does. From the root: node plugins/poker/scripts/play.mjs */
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
  const page = await browser.newPage({ viewport: { width: 620, height: 900 }, deviceScaleFactor: process.env.PICTURE ? 2 : 1 });
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setContent('<iframe width="300" height="880" sandbox="allow-scripts" style="border:0"></iframe>');
  let isDown = false;
  await page.exposeFunction("askPoker", (data) => (isDown ? null : host.call("poker", { method: "ask", kind: "table", data })));
  await page.evaluate(() => {
    window.events = [];
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "ask") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: await askPoker(data.data) }, "*");
    };
  });
  await page.locator("iframe").evaluate((el, x) => new Promise((done) => ((el.onload = () => done(true)), (el.srcdoc = x))), html);
  const frame = page.frames()[1];
  const show = (options) =>
    page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "table", started: true, ...data }, "*"), { block: manifest.start.block, ...options });
  const saves = () => page.evaluate(() => events.filter((e) => e.type === "keep"));
  const ready = () => frame.locator(".moves button:enabled").first().waitFor();
  const has = (name) => frame.getByRole("button", { name }).count();
  /** Presses, and waits for what comes of it to be on the table. */
  const press = async (name, key) => {
    const before = (await saves()).length;
    const button = frame.getByRole("button", { name });
    await (key ? button.press(key) : button.click());
    await page.waitForFunction((n) => events.filter((e) => e.type === "keep").length > n, before);
    await ready();
    return (await saves()).at(-1);
  };
  const names = (text, card) => new RegExp(`\\b${card}\\b`).test(text);
  const label = () => frame.locator("svg").getAttribute("aria-label");
  const picture = async (name) => process.env.PICTURE && page.locator("iframe").screenshot({ path: `${process.env.PICTURE}-${name}.png` });

  await show({ dark: true });
  await ready();
  assert.match(await label(), /You \(dealer\), 199 chips.*Opponent, 198 chips, \?\? \?\?/);
  assert.match(await frame.locator(".state").textContent(), /Your move.* 1 to call, 3 in the pot/);

  // The slider and its shortcuts set the raise; they send nothing.
  const slider = frame.getByRole("slider", { name: "Raise to" });
  assert.equal(await slider.inputValue(), "4");
  await slider.press("ArrowRight");
  assert.equal(await has("Raise to 5"), 1);
  await press("Raise to 5", "Enter");
  let save = (await saves()).at(-1);
  assert.equal(save.state.game.deal.log[0], "r5");
  assert.match(await frame.locator(".said").textContent(), /^Pot odds: 1 to win 3, so a call needs 25%\. Your share was about \d+% against any two cards\./);
  // The keyboard is never on Fold by itself, and what the opponent did is read out in one piece.
  assert.match(await frame.evaluate(() => document.activeElement.textContent), /^(Call|Check|Next hand)/);
  assert.match(await frame.locator(".aloud").textContent(), /^Opponent \w+.*(Your move|The opponent folds)/);
  // Held down, Enter plays once.
  const before = (await saves()).length;
  await page.keyboard.down("Enter");
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(60);
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await ready();
  assert.equal((await saves()).length, before + 1);
  save = (await saves()).at(-1);

  // Hand after hand: what is unseen stays out of the picture and the words, and the chips add up.
  let ended = save.state.game.hands;
  let shown = 0;
  let isPictured = false;
  for (let i = 0; ended < 8 && i < 120; i++) {
    const { game } = save.state;
    const hidden = game.deal.cards.slice(2, 4);
    if (await has("Next hand")) {
      ended = save.state.game.hands;
      const isShown = /opponent showed/i.test(save.words);
      shown += isShown;
      for (const card of hidden) assert.equal(names(await label(), card), isShown);
      if (isShown) await picture("shown");
      save = await press("Next hand");
      assert.match(await label(), save.state.game.deal.isButton ? /You \(dealer\)/ : /Opponent \(dealer\)/);
      continue;
    }
    for (const card of hidden) assert(!names(save.words.split("Last hands")[0], card) && !names(await label(), card), save.words);
    if (!isPictured && (await label()).includes("Turn")) {
      isPictured = true;
      await picture("narrow");
    }
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
    save = await press((await has(/^Call/)) ? /^Call/ : "Check");
  }
  assert.equal(ended, 8);
  assert(shown > 0);

  // Opened again it is the same hand; all in ends it.
  const kept = save.state;
  await show({ kept: { state: kept }, dark: false });
  await ready();
  await page.waitForFunction((n) => events.filter((e) => e.type === "keep").length >= n, (await saves()).length);
  assert.deepEqual((await saves()).at(-1).state, kept);
  await page.locator("iframe").evaluate((el) => (el.width = "600"));
  while (await has("Next hand")) await press("Next hand");
  await picture("wide");
  if (await has("All in")) {
    await frame.getByRole("button", { name: "All in", exact: true }).click();
    save = await press(/^All in, \d+/);
    assert.equal(await has("Next hand"), 1);
  }

  // With no answer it says so, and goes on from there.
  isDown = true;
  const asks = (await saves()).length;
  await frame.getByRole("button", { name: /Next hand|^Call|Check/ }).first().click();
  await frame.getByRole("button", { name: "Try again" }).waitFor();
  assert.equal((await saves()).length, asks);
  assert.equal(await has("New table"), 0);
  isDown = false;
  await press("Try again");
  await show({ kept: { state: { game: { deal: "junk" } } } });
  await frame.getByRole("button", { name: "New table" }).waitFor();
  save = await press("New table");
  assert.equal(save.state.game.hands, 0);

  // A decision taken back: the same table as before it, and the hand isn't counted.
  while (await has("Next hand")) await press("Next hand");
  const { won, hands } = (await saves()).at(-1).state.game;
  const board = await label();
  await press((await has("Fold")) ? "Fold" : "Check");
  save = await press("Take back");
  assert.equal(await label(), board);
  assert.deepEqual([save.state.game.won, save.state.game.hands], [won, hands]);

  // The other games, a hand of each: what is unseen stays unseen, and it all fits.
  await page.locator("iframe").evaluate((el) => (el.width = "300"));
  for (const [id, title] of [["omaha", "Omaha"], ["omaha8", "Omaha Hi/Lo"], ["stud", "Seven-Card Stud"], ["stud8", "Seven-Card Stud Hi/Lo"], ["27", "2–7 Triple Draw"]]) {
    await frame.getByRole("combobox").selectOption(title);
    await page.waitForFunction((id) => events.filter((e) => e.type === "keep").at(-1).state.game.game === id, id);
    await ready();
    while ((await saves()).at(-1).state.game.deal.game !== id) await press((await has("Next hand")) ? "Next hand" : (await has("Fold")) ? "Fold" : /^Check|^Call/);
    let isDrawn = false;
    for (let moves = 0; !(await has("Next hand")) && moves < 20; moves++) {
      assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300), title);
      const { words, state } = (await saves()).at(-1);
      const at = id === "27" ? 5 : id.startsWith("stud") ? 7 : 4;
      const hidden = state.game.deal.cards.slice(at, id.startsWith("stud") ? at + 2 : 2 * at);
      for (const card of hidden) assert(!names(words.split("Last hands")[0], card) && !names(await label(), card), words);
      if (moves === (id === "27" ? 1 : 3)) await picture(id);
      const cards = frame.locator(".cards button");
      if (await cards.count()) {
        assert(!(await frame.evaluate(() => document.activeElement.textContent === "Stand pat")));
        await cards.nth(0).click();
        await cards.nth(4).press("Enter");
        await cards.nth(0).press("Space");
        assert.deepEqual(await cards.evaluateAll((all) => all.map((one) => one.getAttribute("aria-pressed"))), ["false", "false", "false", "false", "true"]);
        const { cards: dealt } = (await saves()).at(-1).state.game.deal;
        assert.equal(dealt.length, 40);
        save = await press("Draw 1");
        assert.match(save.state.game.deal.log.findLast((move) => /^d/.test(move)), /^d/);
        isDrawn = true;
      } else await press(/^Call|^Check/);
    }
    assert.equal(await has("Next hand"), 1, title);
    assert.equal(isDrawn, id === "27");
    await picture(id + "-end");
  }
  await frame.getByRole("combobox").selectOption("Texas Hold’em");
  await ready();

  // A lesson's hand is played on from where it can be, and gone back to at the same step.
  const lesson = 'kind: poker.table\ntitle: Three to the flop\nseat A 100 AsKd\nseat B 60\nseat C 150 7h7d\nstreet pre "B:p1 C:p2 A:r6 B:c C:c"\nstreet flop "B:k C:k A:b9 B:f C:r30" cards=Kc7s2d';
  await page.locator("iframe").evaluate((el) => (el.width = "300"));
  await show({ block: lesson, started: false, dark: true });
  const onward = frame.getByRole("button", { name: "Play from here" });
  await onward.waitFor();
  assert.equal(await onward.isDisabled(), true);
  await frame.getByRole("slider", { name: "Hand step" }).press("End");
  assert.equal(await onward.isDisabled(), false);
  const played = (await saves()).length;
  await onward.click();
  await page.waitForFunction((n) => events.filter((e) => e.type === "keep").length > n, played);
  await ready();
  assert.match(await frame.locator(".state").textContent(), /^Your move as A, with one pair\. 21 to call, 57 in the pot/);
  assert(!/7h|7d/.test(await label()), await label());
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await picture("lesson");
  save = await press(/^Call/);
  await show({ block: lesson, started: false, kept: { state: save.state } });
  await ready();
  // It is there after another move too.
  if (!(await has("Again, with other cards"))) await press(/^Call|^Check/);
  await frame.getByRole("button", { name: "Return to lesson" }).click();
  await onward.waitFor();
  assert.match(await frame.locator(".sim-track").textContent(), /13 \/ 13/);
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).state.game === undefined);
  await show({ block: lesson, started: false, graded: true });
  await onward.waitFor({ state: "detached" });
  await show({ kept: { state: save.state }, latest: null });
  await ready();
  assert.equal(await has("Return to lesson"), 0);

  // With motion, the opponent's moves come one at a time.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  while (await has("Next hand")) await press("Next hand");
  await frame.getByRole("button", { name: /^Call|Check/ }).click();
  await frame.locator(".state").filter({ hasText: /You: (Calls|Checks)/ }).waitFor();
  await ready();
  assert.deepEqual(errors, []);
  console.log(`Played ${ended} hands, ${shown} shown down: hidden cards, chips, button, slider, keyboard, 300 pixels, resumed, all in, no answer, junk, taken back, the other five games, on from a lesson.`);
} finally {
  await browser.close();
}
