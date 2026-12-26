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
  const load = (html) => page.locator("iframe").evaluate(
    (el, x) =>
      new Promise((res) => {
        el.onload = () => res(true);
        el.srcdoc = x;
      }),
    html,
  );
  await load(html);
  const frame = page.frames()[1];
  const show = (options) =>
    page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "table", dark: true, ...data }, "*"), {
      block,
      ...options,
    });
  await show({});
  const next = frame.getByRole("button", { name: "Next" });
  await frame.locator(".bj-said").filter({ hasText: "Initial deal" }).waitFor();
  await next.tap();
  await frame.locator(".bj-said").filter({ hasText: "Double" }).waitFor();
  await next.press("Enter");
  await frame.locator(".bj-said").filter({ hasText: "Dealer reveals" }).waitFor();
  await next.click();
  await frame
    .locator(".bj-said")
    .filter({ hasText: /Net \+20 chips/ })
    .waitFor();
  assert(await next.isDisabled());
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  for (let n = 0; n < 3; n++) await frame.getByRole("button", { name: "Back" }).click();
  await frame.locator(".bj-said").filter({ hasText: "Initial deal" }).waitFor();
  // The slider goes by the keyboard, Play goes on by itself and stops at the end, and the step comes back.
  const slider = frame.getByRole("slider", { name: "Step of the hand" });
  await slider.press("ArrowRight");
  await frame.locator(".bj-said").filter({ hasText: "Double" }).waitFor();
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).state.index === 1);
  const step = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  await frame.getByRole("button", { name: "Play", exact: true }).click();
  await frame.locator(".bj-said").filter({ hasText: /Net \+20 chips/ }).waitFor();
  await frame.getByRole("button", { name: "Play", exact: true }).waitFor();
  await show({ kept: { state: step } });
  await frame.locator(".bj-said").filter({ hasText: "Double" }).waitFor();
  assert.equal(await slider.inputValue(), "2");
  await show({ block: block.split("\nmoves:")[0], graded: true, dark: false });
  await next.waitFor({ state: "hidden" });
  assert(!(await frame.locator(".bj").innerText()).includes("Net"));
  await show({ block: "kind: blackjack.table\nplayer: 8c8s\ndealer: 6h" });
  const click = (name) => frame.getByRole("button", { name, exact: true }).click();
  /** Pressed twice, as it asks, once the last move is answered: an answer that comes later takes the question back. */
  const reset = async () => {
    await page.waitForTimeout(300);
    await click("Reset");
    await page.waitForTimeout(550);
    await click("Clear score and misses?");
    await frame.getByRole("button", { name: "Play from here" }).waitFor();
  };
  await click("Play from here");
  await click("Hints");
  await frame.getByText(/Hint: split\. 16 is the worst/).waitFor();
  await click("Split");
  await frame.getByText(/^Right\. 16 is the worst/).waitFor();
  await page.waitForFunction(() =>
    events
      .filter((e) => e.type === "keep")
      .at(-1)
      ?.state.game?.block.includes("moves: p"),
  );
  const state = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  await show({ block: manifest.start.block, started: true, kept: { state } });
  await frame.getByText(/Hand 1: your move/).waitFor();
  await click("Stand");
  await frame.getByText(/Hand 2: your move/).waitFor();
  await click("Stand");
  await frame.locator(".bj-state .result").filter({ hasText: /You (win|lose)|Nobody wins/ }).waitFor();
  await click("Next hand");
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1)?.state.game?.shoe.length <= 303);
  // The tutor is told how the hand before came about, and has room for it. The cards decide whether standing gave something away.
  const words = await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).words);
  assert.match(words, / Hands finished, .*: 8,8 v 6, bet 10, split, net -?\d+: average [\d.]+, given away [\d.]+.*, luck -?[\d.]+/);
  assert(words.length < 1500, "" + words.length);
  // The Enter that answers the count doesn't go on to press "Next hand".
  await show({ block: "kind: blackjack.table\nplayer: Tc6s\ndealer: 6h" });
  await click("Play from here");
  await click("Ask me the count");
  await click("Stand");
  const counting = frame.getByLabel("Running count of this shoe");
  await counting.fill("99");
  await counting.press("Enter");
  await frame.getByText(/The running count is/).waitFor();
  await page.waitForTimeout(200);
  assert.equal(await frame.getByRole("button", { name: "Next hand" }).count(), 1);
  await click("Ask me the count");
  // The most cards a hand can come to stay on the table, each with its rank to be read, in a narrow frame too.
  for (const width of ["300", "480"]) {
    await page.locator("iframe").evaluate((el, w) => (el.width = w), width);
    for (const moves of ["h2c h2d h2h h3c h3d", "p2c3d h2h h2s h3h h2d s h2c h3s"]) {
      await show({ block: `kind: blackjack.table\nplayer: ${moves[0] === "p" ? "3s3c" : "2s3s"}\ndealer: 6h\nmoves: ${moves}` });
      const last = moves.split(" ").length;
      for (let n = 0; n < last; n++) await next.click();
      await click("Play from here");
      await frame.getByRole("button", { name: "Hit", exact: true }).waitFor();
      // Once every card lies.
      assert(await frame.evaluate(async () => {
        await Promise.all(document.getAnimations().map((a) => a.finished));
        const table = document.querySelector(".bj-table svg").getBoundingClientRect();
        const rows = {};
        for (const part of document.querySelectorAll('.bj-table g[data-k*="card"]:not([display])')) (rows[part.dataset.k.split("card")[0]] ??= []).push(part.getBoundingClientRect());
        const isShown = Object.values(rows).every((cards) => cards.every((c, i) => c.left >= table.left && c.right <= table.right && (!i || c.left - cards[i - 1].left >= c.width * 0.3)));
        return Object.keys(rows).length > 0 && isShown && document.documentElement.scrollWidth <= innerWidth;
      }), `${moves} at ${width}`);
    }
  }
  await page.locator("iframe").evaluate((el) => (el.width = "300"));
  // The first move of a hand deals its own card, not the table again, and what comes of it waits for the card.
  await show({ block: "kind: blackjack.table\nplayer: 2c3s\ndealer: 6h" });
  await click("Play from here");
  await click("Hit");
  await frame.locator('[data-k^="singlecard2x"]').waitFor();
  assert.deepEqual(await frame.evaluate(() => [...document.querySelectorAll(".dealt")].map((el) => el.dataset.k.split("x")[0])), ["singlecard2"]);
  assert(await frame.evaluate(() => [...document.querySelectorAll(".bj-state > *")].every((el) => el.style.getPropertyValue("--wait") === "160ms")));
  // What each move was worth stands under the verdict; the chart opens at this hand's part, and a move made with it open isn't counted.
  await show({ block: "kind: blackjack.table\nplayer: 2c3s\ndealer: 6h" });
  await click("Play from here");
  await click("Chart");
  await frame.locator('.bj-chart td.here', { hasText: "H this hand" }).waitFor();
  assert.equal(await frame.locator(".bj-chart td").count(), 280);
  await page.waitForFunction(() => events.some((e) => e.type === "large" && e.on));
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector("dialog").scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  await frame.locator(".bj-chart").waitFor({ state: "detached" });
  await page.waitForFunction(() => events.filter((e) => e.type === "large").at(-1).on === false);
  assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Chart");
  await click("Chart");
  await page.evaluate(() => frames[0].postMessage({ om: "widget", type: "small" }, "*"));
  await frame.locator(".bj-chart").waitFor({ state: "detached" });
  await click("Hit");
  await frame.locator(".bj-worth .best.made").filter({ hasText: "Hit (you)" }).waitFor();
  assert.equal(await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state.game.record.decided), 0);
  // A move that isn't the best is said at once, with why, and is dealt again.
  await show({ block: "kind: blackjack.table\nplayer: Tc6s\ndealer: 6h" });
  await click("Play from here");
  await click("Hit");
  await frame.getByText(/Basic strategy: stand\. The dealer goes over 42% .* Hitting costs about/).waitFor();
  await frame.getByRole("button", { name: "Practice misses (1)" }).waitFor();
  // The keyboard stays among the buttons, and a failed move loses nothing learned.
  const focused = () => frame.evaluate(() => document.activeElement.textContent);
  await frame.getByRole("button", { name: "Hints", exact: true }).press("Enter");
  await frame.locator('[title^="Say the best"][aria-pressed="true"]').waitFor();
  assert.equal(await focused(), "Hints");
  const last = () => page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state);
  assert.equal((await last()).game.record.decided, 1);
  await page.evaluate(() => ((window.realAsk = askBlackjack), (window.askBlackjack = async () => null)));
  // "Next hand", or another card when the last one didn't end it.
  await frame.locator(".bj-bar").first().getByRole("button").first().click();
  await frame.getByText("This hand can't be read any more.").waitFor();
  assert.equal(await frame.getByRole("button", { name: "Reset" }).count(), 1);
  await page.evaluate(() => (window.askBlackjack = realAsk));
  await click("New shoe");
  await frame.getByRole("button", { name: "Practice misses (1)" }).waitFor();
  assert.equal((await last()).game.record.decided, 1);
  const later = await last();
  await show({ block: "kind: blackjack.table\nplayer: Tc6s\ndealer: 6h", kept: { latest: later } });
  await frame.getByRole("button", { name: "Play from here" }).press("Enter");
  await frame.getByRole("button", { name: "Practice misses (1)" }).waitFor();
  assert.equal(await focused(), "Hit");
  await page.evaluate(() => (window.askBlackjack = (data) => new Promise((done) => setTimeout(() => done(realAsk(data)), 300))));
  await click("Stand");
  await frame.getByRole("button", { name: "Next hand" }).waitFor();
  // The page closes up by and by: the figure's height only ever goes down, and never by much at once.
  await click("Reset");
  await page.waitForTimeout(550);
  const from = await page.evaluate(() => events.filter((e) => e.type === "size").at(-1).height);
  const before = await page.evaluate(() => events.length);
  await click("Clear score and misses?");
  await page.waitForTimeout(600);
  const heights = [from, ...await page.evaluate((n) => events.slice(n).filter((e) => e.type === "size").map((e) => e.height), before)];
  assert(heights.length > 5 && heights.every((height, i) => !i || height <= heights[i - 1]), "closes up smoothly: " + heights);
  assert(heights.every((height, i) => !i || heights[i - 1] - height < (from - heights.at(-1)) / 2), "without a jump: " + heights);
  await page.waitForTimeout(600);
  assert.equal(await frame.locator(".bj-said").innerText(), "Initial deal");
  assert.equal(await frame.getByRole("button", { name: "Next hand" }).count(), 0);
  await page.evaluate(() => (window.askBlackjack = realAsk));
  await show({ block: "kind: blackjack.table\nplayer: 8c8s\ndealer: 6h\nask: action" });
  await click("Stand");
  await frame.getByText("Not that. Try again.").waitFor();
  await click("Split");
  await frame.getByText(/^Right\./).waitFor();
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
  await frame.getByText(/^Right\./).waitFor();
  // By the few rules, and by the count: judged, explained and laid out by what the learner goes by.
  await show({ block: "kind: blackjack.table\nplayer: Tc2s\ndealer: 3h" });
  await click("Play from here");
  await click("Simple");
  await frame.locator('[aria-pressed="true"]', { hasText: "Simple" }).waitFor();
  await click("Chart");
  assert.equal(await frame.locator(".bj-level li").count(), 5);
  await click("Close");
  await click("Stand");
  await frame.getByText(/^Right\. With 12 to 16, .* Later, basic strategy says hit here\./).waitFor();
  await click("Count");
  await frame.locator('[aria-pressed="true"]', { hasText: "Count" }).waitFor();
  await frame.getByText(/^Right\. With 12 to 16/).waitFor();
  // The bet is chosen between hands: what is left of the shoe is there to see.
  await frame.locator(".bj-state .result", { hasText: /decks left\.$/ }).waitFor();
  await click("Practice hard hands");
  await frame.getByText(/Running count .*, [\d.]+ decks? left\./).waitFor();
  assert.match(await page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).words), / Level\[count -?\d+ [\d.]+\]$/);
  await click("Chart");
  assert.equal(await frame.locator(".bj-level .plays span").count(), 16);
  assert(await frame.evaluate(() => document.querySelector("dialog").scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  // Played on from while it still closes up, the hand has its whole room at once; and in a low window the keyboard's button is in view after a return.
  await show({ block: "kind: blackjack.table\nplayer: Tc6s\ndealer: 6h" });
  await click("Play from here");
  await click("Stand");
  await reset();
  await click("Play from here");
  await frame.getByRole("button", { name: "Hit", exact: true }).waitFor();
  assert(await frame.evaluate(() => { const whole = document.querySelector(".bj"); return whole.scrollHeight <= whole.offsetHeight + 1; }));
  await click("Stand");
  await page.setViewportSize({ width: 1280, height: 450 });
  await page.waitForTimeout(300);
  await frame.getByRole("button", { name: "Reset" }).press("Enter");
  await page.waitForTimeout(550);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const at = await frame.locator("button:focus").boundingBox();
  assert(at.y >= 0 && at.y + at.height <= 450, "the focused button is in view: " + JSON.stringify(at));
  await page.setViewportSize({ width: 1280, height: 720 });
  // In an app that can't show it large (0.6.0) the chart comes into view by itself.
  await load(html.replace("enlarge(given)", "later(given)"));
  await show({ block: "kind: blackjack.table\nplayer: Tc6s\ndealer: 6h" });
  await click("Play from here");
  await click("Hit");
  await frame.locator(".bj-worth").waitFor();
  await page.evaluate(() => scrollTo(0, 9999));
  await click("Chart");
  await page.waitForFunction(() => scrollY < 20);
  await click("Close");
  // What the coach says takes the room it needs, and the next hand holds none for it: the settings stand right under the moves.
  await page.locator("iframe").evaluate((el) => (el.width = "640"));
  await show({ block: "kind: blackjack.table\nplayer: Tc9s\ndealer: 6h" });
  await click("Play from here");
  const gap = () => frame.evaluate(() => {
    const [bar, settings] = [...document.querySelectorAll(".bj-bar")].map((el) => el.getBoundingClientRect());
    return settings.top - bar.bottom;
  });
  assert((await gap()) < 30, "no gap before the first move: " + (await gap()));
  await click("Stand");
  await frame.locator(".bj-worth").waitFor();
  assert((await gap()) > 60);
  await click("Next hand");
  await frame.locator(".bj-worth").waitFor({ state: "detached" });
  assert((await gap()) < 30, "no gap on the next hand: " + (await gap()));
  // Another number of decks is a new shoe, from the next hand on.
  const decks = frame.getByRole("group", { name: "Decks in the shoe" });
  await decks.getByRole("button", { name: "2", exact: true }).click();
  await decks.locator('[aria-pressed="true"]', { hasText: "2" }).waitFor();
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Begun anew only when asked twice, and by keyboard.
  const kept = () => page.evaluate(() => events.filter((e) => e.type === "keep").at(-1).state.game);
  assert((await kept()).record.decided > 0);
  await frame.getByRole("button", { name: "Reset", exact: true }).dblclick();
  assert.equal(await focused(), "Clear score and misses?");
  // A key held down goes on being pressed.
  await page.waitForTimeout(600);
  await frame.evaluate(() => { window.held = []; document.activeElement.addEventListener("keydown", (e) => held.push(e.defaultPrevented)); document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true, bubbles: true })); });
  assert.equal(await frame.evaluate(() => held[0]), true);
  // Tab and the arrows go on doing what they do.
  await frame.evaluate(() => ["Tab", "ArrowDown"].forEach((key) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, repeat: true, cancelable: true, bubbles: true }))));
  assert.deepEqual(await frame.evaluate(() => held.slice(1)), [false, false], "a held Tab or arrow");
  assert((await kept()).record.decided > 0);
  await page.keyboard.press("Enter");
  // The lesson's hand is back, and what is played from it begins at nothing, with the settings as they were.
  await frame.getByRole("button", { name: "Play from here" }).waitFor();
  assert.deepEqual((await last()).past.record, { right: 0, decided: 0, owed: {} });
  assert.equal((await last()).past.decks, 2);
  const returned = await last();
  // Enter held down on the button that is there now plays nothing on.
  const beforeHeld = await page.evaluate(() => events.length);
  for (let n = 0; n < 12; n++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.waitForTimeout(300);
  assert((await page.evaluate((n) => events.slice(n).filter((e) => e.type === "ask").length, beforeHeld)) <= 1, "one press of a held key");
  // Opened again it is still the lesson's.
  await show({ block: "kind: blackjack.table\nplayer: Tc9s\ndealer: 6h", kept: { state: returned } });
  await click("Play from here");
  await frame.getByRole("button", { name: "Stand", exact: true }).waitFor();
  assert.deepEqual([(await kept()).record.decided, (await kept()).size, (await kept()).resets > 0], [0, 2, true]);
  console.log("Exercise generation, answer, offline grading and read-only review passed.");
  console.log("Split, hints, restore, dealer settlement and next hand passed.");
  console.log("Worker, still, replay, narrow dark frame, touch, keyboard, mouse and graded decision passed.");
} finally {
  await browser.close();
}
