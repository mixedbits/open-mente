/** Plays hands in the built plugin, in a browser: whatever the opponent does. From the root: node plugins/poker/scripts/play.mjs */
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PluginHost, manifestSchema } from "../../../packages/gateway/src/plugins/host.ts";
import { sendPluginFrame } from "../../../packages/gateway/src/plugins/frame.ts";

const dist = resolve("plugins/poker/dist");
const engine = resolve(`plugins/poker/engine/${process.platform}-${process.arch}`, process.platform === "win32" ? "holdem.exe" : "holdem");
const requireSolver = process.env.CHECK_SOLVER === "1" || (process.env.CHECK_SOLVER !== "0" && existsSync(engine) && existsSync(resolve("plugins/poker/engine/cache")));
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
    window.kept = new Map();
    window.when = {};
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "ask" && data.extended) {
        window.late = () => source.postMessage({ om: "widget", type: "answer", id: data.id, answer: "obsolete analysis" }, "*");
        return;
      }
      if (data.type === "keep" && window.late) {
        window.late();
        delete window.late;
      }
      if (data.type === "record") kept.set(data.key, data.data) && (data.data === null ? kept.delete(data.key) : (when[data.key] = new Date(1.8e12 + 6e4 * kept.size).toISOString()));
      if (data.type === "records") source.postMessage({ om: "widget", type: "answer", id: data.id, answer: [...kept].map(([id, data]) => ({ id, at: when[id], data })).reverse() }, "*");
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
  assert(await frame.getByText("Opponent · Standard").isVisible());
  assert.match(await label(), /You \(dealer\), 199 chips.*Opponent, 198 chips, \?\? \?\?/);
  assert.match(await frame.locator(".state").textContent(), /Your move.* 1 to call, 3 in the pot/);

  // The background request has the public rows only. A response enriches words without changing the deal.
  const opening = (await saves()).at(-1);
  await page.waitForFunction(() => events.some(e => e.type === "ask" && e.data.action === "solve"));
  const request = await page.evaluate(() => events.find(e => e.type === "ask" && e.data.action === "solve").data);
  assert.deepEqual(Object.keys(request).sort(), ["action", "block", "step"]);
  for (const card of opening.state.game.deal.cards.slice(2)) assert(!request.block.includes(card));
  if (requireSolver) {
    await page.waitForFunction(() => events.some(e => e.type === "keep" && e.words.includes("Local solver")));
    assert.deepEqual((await saves()).at(-1).state, opening.state);
  }

  // Changing opponents takes effect without changing the deal or score.
  const difficulty = frame.locator(".opponent summary");
  const level = async (title) => {
    await frame.getByRole("radio", { name: title }).check();
    await frame.getByText("Opponent · " + title).waitFor();
    await ready();
    assert(await frame.getByRole("radio", { name: title }).isChecked());
    return (await saves()).at(-1).state.game;
  };
  await difficulty.press("Enter");
  await picture("difficulty");
  for (const title of ["Beginner", "Adaptive", "GTO study", "Standard"]) {
    const game = await level(title);
    assert.deepEqual(game.deal, opening.state.game.deal);
    assert.equal(game.hands, 0);
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  }
  // A failed opponent change restores the picker and can be retried.
  isDown = true;
  const failedSaves = (await saves()).length;
  await frame.getByRole("radio", { name: "Adaptive" }).check();
  await frame.getByRole("button", { name: "Try again" }).waitFor();
  assert.equal((await saves()).length, failedSaves);
  await difficulty.click();
  assert(await frame.getByRole("radio", { name: "Standard" }).isChecked());
  assert(await frame.getByRole("radio", { name: "Adaptive" }).isEnabled());
  isDown = false;
  await frame.getByRole("button", { name: "Try again" }).click();
  await frame.getByText("Opponent · Adaptive").waitFor();
  await ready();
  await level("Standard");
  await difficulty.click();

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
  // Held down, Enter plays once. Tutor analysis can re-save the same move.
  const actions = () => page.evaluate(() => events.filter(e => e.type === "ask" && e.data.action !== "solve").length);
  const before = await actions();
  await page.keyboard.down("Enter");
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(60);
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await ready();
  assert.equal(await actions(), before + 1);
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
    if (id === "27") await page.emulateMedia({ reducedMotion: "no-preference" });
    await frame.getByRole("combobox", { name: /^(Game|Next hand)$/ }).selectOption(title);
    await page.waitForFunction((id) => events.filter((e) => e.type === "keep").at(-1).state.game.game === id, id);
    await ready();
    while ((await saves()).at(-1).state.game.deal.game !== id) await press((await has("Next hand")) ? "Next hand" : (await has("Fold")) ? "Fold" : /^Check|^Call/);
    await frame.locator(".opponent summary").click();
    assert.equal(await frame.getByRole("radio", { name: "GTO study" }).isDisabled(), true, title);
    assert.equal(await frame.getByRole("radio", { name: "Adaptive" }).isDisabled(), id === "omaha8", title);
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300), title);
    await picture(id + "-opponent");
    await frame.locator(".opponent summary").click();
    let isDrawn = false;
    for (let moves = 0; moves < 60; moves++) {
      if (await has("Next hand")) {
        // The opponent may fold a poor starting hand, before anyone draws.
        if (isDrawn || id !== "27") break;
        await press("Next hand");
        continue;
      }
      assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300), title);
      const { words, state } = (await saves()).at(-1);
      const at = id === "27" ? 5 : id.startsWith("stud") ? 7 : 4;
      const hidden = state.game.deal.cards.slice(at, id.startsWith("stud") ? at + 2 : 2 * at);
      for (const card of hidden) assert(!names(words.split("Last hands")[0], card) && !names(await label(), card), words);
      if (moves === (id === "27" ? 1 : 3)) await picture(id);
      const cards = frame.locator(".cards button");
      if (await cards.count()) {
        assert(!(await frame.evaluate(() => document.activeElement.textContent === "Stand pat")));
        const tableCards = frame.locator('svg [data-k="seat0cards"] > g > g');
        assert.equal(await tableCards.count(), 5);
        await tableCards.nth(0).click();
        await page.waitForTimeout(220);
        assert.equal(await tableCards.nth(0).getAttribute("aria-pressed"), "true");
        assert.match(await tableCards.nth(0).getAttribute("transform"), /^translate\(0 -26/);
        if (id === "27") {
          const live = await page.evaluate(() => [...events].reverse().find((e) => e.type === "tell" && e.data?.live)?.data.live);
          assert(live, "the open practice table announced its position");
          await page.evaluate((at) => frames[0].postMessage({ om: "widget", type: "told", data: { show: ["You", "pot"], at } }, "*"), live);
          await page.waitForTimeout(60);
          assert.equal(await tableCards.nth(0).getAttribute("aria-pressed"), "true");
          assert.match(await tableCards.nth(0).getAttribute("transform"), /^translate\(0 -26/);
        }
        await tableCards.nth(0).click();
        await page.waitForTimeout(220);
        assert.equal(await tableCards.nth(0).getAttribute("aria-pressed"), "false");
        assert.match(await tableCards.nth(0).getAttribute("transform"), /^translate\(0 0/);
        await cards.nth(0).click();
        await cards.nth(4).press("Enter");
        await cards.nth(0).press("Space");
        assert.deepEqual(await cards.evaluateAll((all) => all.map((one) => one.getAttribute("aria-pressed"))), ["false", "false", "false", "false", "true"]);
        const { cards: dealt } = (await saves()).at(-1).state.game.deal;
        assert.equal(dealt.length, 40);
        save = await press("Draw 1");
        assert.match(save.state.game.deal.log.findLast((move) => /^d/.test(move)), /^d/);
        await frame.locator(".draw-news").waitFor();
        assert.match(await frame.locator(".draw-news").textContent(), /^The opponent (?:drew \d+ cards?|stood pat)\.$/);
        isDrawn = true;
      } else await press(/^Call|^Check/);
    }
    assert.equal(await has("Next hand"), 1, title);
    assert.equal(isDrawn, id === "27");
    await picture(id + "-end");
    if (id === "27") await page.emulateMedia({ reducedMotion: "reduce" });
  }
  await frame.getByRole("combobox", { name: /^(Game|Next hand)$/ }).selectOption("Texas Hold’em");
  await ready();

  // Three-handed Hold'em: two hidden opponents, hidden cards, the GTO setting unavailable, and back to two.
  const players = frame.getByRole("combobox", { name: "Players" });
  assert.equal(await players.locator("option:checked").textContent(), "2 players");
  const beforeThree = (await saves()).length;
  await players.selectOption("3 players");
  await page.waitForFunction((n) => events.filter((e) => e.type === "keep").length > n, beforeThree);
  await ready();
  let threeSave = (await saves()).at(-1);
  assert.equal(threeSave.state.game.deal.players, 3);
  assert.equal(threeSave.state.game.deal.button, 0);
  assert.match(await label(), /You \(dealer\), 200 chips, [2-9TJQKA][cdhs] [2-9TJQKA][cdhs].*Opp1, 199 chips, \?\? \?\?.*Opp2, 198 chips, \?\? \?\?/);
  for (const card of threeSave.state.game.deal.cards.slice(2, 6)) {
    assert(!names(await label(), card) && !names(threeSave.words.split("Last hands")[0].replace(/hand: [^|\s]+/g, ""), card), card);
  }
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await frame.locator(".opponent summary").click();
  assert.equal(await frame.getByRole("radio", { name: "GTO study" }).isDisabled(), true);
  assert.equal(await frame.getByRole("radio", { name: "Standard" }).isDisabled(), false);
  await frame.locator(".opponent summary").click();
  // Play the hand out, then the next hand moves the button to Opp1.
  for (let moves = 0; !(await has("Next hand")) && moves < 30; moves++) {
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
    threeSave = await press((await has("Fold")) ? "Fold" : /^(?:Call|Check)/);
  }
  assert.equal(await has("Next hand"), 1);
  assert(threeSave.state.game.hands >= 1);
  // The completed three-handed hand replays from Hands with the right seats.
  const hands3 = frame.getByRole("button", { name: "Hands", exact: true });
  if ((await hands3.getAttribute("aria-expanded")) === "false") await hands3.click();
  await frame.locator(".panel li").first().waitFor();
  assert.match(await frame.locator(".panel li").first().textContent(), /Three-handed Hold’em/);
  await frame.locator(".panel li").first().getByRole("button").click();
  await frame.getByRole("slider", { name: "Hand step" }).press("End");
  assert.match(await frame.locator(".status").textContent(), /Pot 0/);
  assert.match(await label(), /(?:You|Opp1|Opp2) \(dealer\)/);
  await frame.getByRole("button", { name: "Back to the table" }).click();
  await ready();
  const backHands = frame.getByRole("button", { name: "Hands", exact: true });
  if ((await backHands.getAttribute("aria-expanded")) === "true") await backHands.click();
  const threeKept = threeSave.state;
  threeSave = await press("Next hand");
  assert.equal(threeSave.state.game.deal.players, 3);
  assert.equal(threeSave.state.game.deal.button, 1);
  assert.match(await label(), /Opp1 \(dealer\)/);
  assert.match(await label(), /Opp2, .*You, /);
  // Opened again, the same three-handed hand comes back.
  await show({ kept: { state: threeKept }, dark: false });
  await ready();
  assert.match(await frame.locator(".state").textContent(), /Your move|That leaves you|You end up even|Opp1/);
  await frame.getByRole("combobox", { name: "Players" }).selectOption("2 players");
  await page.waitForFunction(() => {
    const g = events.filter((e) => e.type === "keep").at(-1)?.state?.game;
    return g && g.deal.players === undefined && g.players === undefined;
  });
  await ready();
  assert.equal(await frame.getByRole("combobox", { name: "Players" }).locator("option:checked").textContent(), "2 players");
  assert.equal(await frame.getByRole("combobox", { name: "Players" }).count(), 1);

  // Four to six players: pick six, keep five opponents hidden, fit narrow width, replay and rotate the button.
  const players6 = frame.getByRole("combobox", { name: "Players" });
  assert.equal(await players6.locator("option").count(), 5);
  const beforeSix = (await saves()).length;
  await players6.selectOption("6 players");
  await page.waitForFunction((n) => events.filter((e) => e.type === "keep").length > n, beforeSix);
  await ready();
  let sixSave = (await saves()).at(-1);
  assert.equal(sixSave.state.game.deal.players, 6);
  assert.equal(sixSave.state.game.deal.button, 0);
  assert.equal(sixSave.state.game.players, 6);
  const sixLabel = await label();
  assert.match(sixLabel, /You \(dealer\), \d+ chips/);
  for (const seat of ["Opp1", "Opp2"]) assert.match(sixLabel, new RegExp(`${seat}, \\d+ chips, \\?\\? \\?\\?`));
  for (const seat of ["Opp3", "Opp4", "Opp5"]) assert.match(sixLabel, new RegExp(`${seat}, \\d+ chips, (?:\\?\\? \\?\\?|folded)`));
  for (const card of sixSave.state.game.deal.cards.slice(2)) {
    assert(!names(sixLabel, card) && !names(sixSave.words.split("Last hands")[0].replace(/hand: [^|\s]+/g, ""), card), card);
  }
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await frame.locator(".opponent summary").click();
  assert.equal(await frame.getByRole("radio", { name: "GTO study" }).isDisabled(), true);
  assert.equal(await frame.getByRole("radio", { name: "Standard" }).isDisabled(), false);
  await frame.locator(".opponent summary").click();
  for (let moves = 0; !(await has("Next hand")) && moves < 60; moves++) {
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
    sixSave = await press((await has("Fold")) ? "Fold" : /^(?:Call|Check)/);
  }
  assert.equal(await has("Next hand"), 1);
  assert(sixSave.state.game.hands >= 1);
  const hands6 = frame.getByRole("button", { name: "Hands", exact: true });
  if ((await hands6.getAttribute("aria-expanded")) === "false") await hands6.click();
  await frame.locator(".panel li").first().waitFor();
  assert.match(await frame.locator(".panel li").first().textContent(), /Six-handed Hold’em/);
  await frame.locator(".panel li").first().getByRole("button").click();
  await frame.getByRole("slider", { name: "Hand step" }).press("End");
  assert.match(await frame.locator(".status").textContent(), /Pot 0/);
  assert.match(await label(), /(?:You|Opp[1-5]) \(dealer\)/);
  await frame.getByRole("button", { name: "Back to the table" }).click();
  await ready();
  const backHands6 = frame.getByRole("button", { name: "Hands", exact: true });
  if ((await backHands6.getAttribute("aria-expanded")) === "true") await backHands6.click();
  const sixKept = sixSave.state;
  sixSave = await press("Next hand");
  assert.equal(sixSave.state.game.deal.players, 6);
  assert.equal(sixSave.state.game.deal.button, 1);
  assert.match(await label(), /Opp1 \(dealer\)/);
  // Opened again, the same six-player hand comes back.
  await show({ kept: { state: sixKept }, dark: false });
  await ready();
  assert.match(await frame.locator(".state").textContent(), /Your move|That leaves you|You end up even|Opp[1-5]/);
  await frame.getByRole("combobox", { name: "Players" }).selectOption("2 players");
  await page.waitForFunction(() => {
    const g = events.filter((e) => e.type === "keep").at(-1)?.state?.game;
    return g && g.deal.players === undefined && g.players === undefined;
  });
  await ready();
  assert.equal(await frame.getByRole("combobox", { name: "Players" }).locator("option:checked").textContent(), "2 players");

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

  // The hands played are kept with their session, and played again from there.
  await show({ kept: { state: save.state }, latest: null });
  await ready();
  save = (await saves()).at(-1);
  const open = async (name) => {
    const button = frame.getByRole("button", { name, exact: true });
    if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
  };
  for (let done = 0; done < 7; ) {
    if (await has("Next hand")) {
      done++;
      await press("Next hand");
    } else await press((await has("Fold")) ? "Fold" : "Check");
  }
  while (!(await has("Next hand"))) await press((await has("Fold")) ? "Fold" : "Check");
  // A button fold gives the learner no decision to take back. Play a hand
  // from the learner’s button before exercising history and undo.
  if (!(await has("Take back"))) {
    assert.deepEqual((await saves()).at(-1).state.game.deal.log, ["f"]);
    await press("Next hand");
    await press("Fold");
  }
  save = (await saves()).at(-1);
  await open("Hands");
  const list = frame.locator(".panel li");
  await list.first().waitFor();
  assert.equal(await list.count(), 5);
  const session = async () => (await frame.getByRole("combobox", { name: "Session" }).locator("option:checked").textContent());
  assert.match(await session(), new RegExp(`^This session, \\d+ hands, `));
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await picture("hands");
  await frame.getByRole("button", { name: "Older" }).click();
  assert((await list.count()) > 0);
  await frame.getByRole("button", { name: "Newer" }).click();
  await list.first().getByRole("button").click();
  await frame.getByRole("slider", { name: "Hand step" }).press("End");
  assert.match(await frame.locator(".status").textContent(), /Pot 0/);
  await page.waitForFunction(() => /^The learner looks back at hand \d+ of their practice, .*hand: holdem;200;.*Pot 0/.test(events.filter((e) => e.type === "keep").at(-1).words));
  assert.deepEqual((await saves()).at(-1).state.game, save.state.game);
  await picture("replay");
  await frame.getByRole("button", { name: "Back to the table" }).click();
  await list.first().waitFor();
  const focused = (text) => frame.waitForFunction((text) => (document.activeElement.textContent || "").startsWith(text), text, { timeout: 5000 });
  await focused("Hands");
  // A hand taken back leaves the list until it is over again.
  const kept5 = await session();
  await press("Take back");
  await frame.waitForFunction((was) => document.querySelector("[data-key=session] option:checked").textContent !== was, kept5);
  while (!(await has("Next hand"))) await press((await has("Fold")) ? "Fold" : "Check");
  // Other stakes come with the next hand, and stay in a new session.
  await open("Stakes");
  await frame.getByRole("combobox", { name: "Blinds" }).selectOption("25 and 50");
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).state.game.deal.stakes?.times === 25);
  await ready();
  await frame.getByRole("combobox", { name: "Each starts with" }).selectOption("1000 chips, 20 big blinds");
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1).state.game.stakes?.depth === 0.2);
  await ready();
  // If the button opens by folding, the learner has already won the small blind.
  const changed = (await saves()).at(-1).state.game.deal;
  const chips = changed.isButton ? 975 : changed.log[0] === "f" ? 1025 : 950;
  assert.match(await label(), new RegExp("You[^,]*, " + chips + " chips"));
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));
  await picture("stakes");
  const { session: old } = (await saves()).at(-1).state.game;
  save = await press("New session");
  await focused("New session");
  assert.notEqual(save.state.game.session, old);
  assert.deepEqual(save.state.game.stakes, { times:25, depth:0.2 });
  assert.equal(save.state.game.hands, Number(save.state.game.deal.log[0] === "f"));
  await open("Hands");
  if (save.state.game.hands) await list.first().waitFor();
  else await frame.getByText("A hand is kept here once it is over.").waitFor();
  await frame.getByRole("combobox", { name: "Session" }).selectOption({ index: 1 });
  await list.first().waitFor();
  await frame.getByRole("button", { name: "Remove this session's hands" }).click();
  await frame.getByRole("button", { name: "Remove", exact: true }).click();
  await page.waitForFunction((old) => ![...kept.keys()].some((id) => id.startsWith(old)), old);
  await focused("This session");
  // A hand the tutor gives by its code is drawn whole, with its burned cards.
  await show({ block: "kind: poker.table\ntitle: Queen-four\nhand: holdem;200;4cQc;-;/Op1.Yp2.Oc.Yk;KhJcAh/Ob3.Yc;Kc/Yk.Ok;8c/Yb10.Of.Yu10.Yw10", started: false });
  await frame.getByRole("slider", { name: "Hand step" }).press("End");
  assert.match(await label(), /Queen-four\. River\. You · Wins 10\. Pot 0\. Board Kh Jc Ah Kc 8c\. 3 burned\. You, 205 chips, 4c Qc\. Opponent \(dealer\), 195 chips/);
  assert.equal(await frame.getByRole("button", { name: "Play from here" }).count(), 1);
  await show({ kept: { state: (await saves()).findLast((each) => each.state.game && !each.state.game.from).state }, latest: null });
  await ready();

  // With motion, the opponent's moves come one at a time.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  while (await has("Next hand")) await press("Next hand");
  await frame.getByRole("button", { name: /^Call|Check/ }).click();
  await frame.locator(".state").filter({ hasText: /You: (Calls|Checks)/ }).waitFor();
  await ready();
  // The end of the slider is every chip, and a hand is kept before it is played out.
  while (!(await has("All in"))) await press(/^(?:Call|Check|Next hand)/);
  await frame.locator(".sizes input").press("End");
  await frame.getByRole("button", { name: /^All in, \d+$/ }).waitFor();
  const records = () => page.evaluate(() => events.filter((e) => e.type === "record").length);
  const recorded = await records();
  await frame.getByRole("button", { name: /^All in, \d+$/ }).click();
  await page.waitForFunction((n) => events.filter((e) => e.type === "record").length > n, recorded);
  assert.equal(await has("Next hand"), 0);
  await ready();
  // Folded cards go to the pot, which is above the learner's.
  await show({ block: 'kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:f"', started: false });
  await frame.locator("svg[aria-label*='As Kd']").waitFor();
  for (let i = 0; i < 4; i++) await frame.getByRole("slider", { name: "Hand step" }).press("ArrowRight");
  const folded = await frame.evaluate(() => document.getAnimations().flatMap((one) => one.effect.getKeyframes()).map(({ transform }) => /^translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(0\.6\)/.exec(transform)).find(Boolean)?.slice(1).map(Number));
  assert(folded && Math.abs(folded[0]) < 40 && folded[1] < 0, `folded cards go by ${folded}`);
  // A street is dealt a card at a time, and what didn't change stays where it is.
  await show({ block: "kind: poker.table\nhand: holdem;200;4cQc;-;/Op1.Yp2.Oc.Yk;KhJcAh/Ob3.Yc", started: false });
  const steps = frame.getByRole("slider", { name: "Hand step" });
  await frame.locator("svg[aria-label*='4c Qc']").waitFor();
  for (let i = 0; i < 6; i++) await steps.press("ArrowRight");
  const moving = await frame.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").map((one) => one.effect.target.closest("[data-k]").dataset.k));
  for (const part of ["board0", "board1", "board2", "burn", "seat1bet"]) assert(moving.includes(part), `${part} in ${moving}`);
  for (const part of ["seat0cards", "seat1cards", "seat0name", "board3", "pot"]) assert(!moving.includes(part), `${part} in ${moving}`);
  if (process.env.PICTURE) for (const at of [150, 300, 300, 300]) (await page.waitForTimeout(at), await picture(`street-${(globalThis.nth = (globalThis.nth ?? 0) + 1)}`));
  await page.waitForTimeout(1500);
  assert.equal(await frame.evaluate(() => document.querySelectorAll("svg [data-k]").length), 17);
  assert.deepEqual(errors, []);
  // The built worker must use the new strategy, even on a resumed hand.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const aces = structuredClone(opening.state);
  aces.game.deal.cards = "7c 2d Ah Ad Ac 3s 4h Jd As".split(" ");
  await show({ kept: { state: aces } });
  await ready();
  await slider.press("ArrowRight");
  const raised = await press("Raise to 5");
  assert(["r20", "r35"].includes(raised.state.game.deal.log[1]));
  assert(!names(await label(), "Ah") && !names(await label(), "Ad"));
  // Beginner calls the open while GTO study uses the actual chart on the same cards.
  for (const [name, move] of [["Beginner", "c"], ["GTO study", "r20"]]) {
    await show({ kept: { state: aces } });
    await frame.getByRole("slider", { name: "Raise to" }).waitFor();
    await difficulty.click();
    const game = await level(name);
    assert.equal(game.level, name === "Beginner" ? "beginner" : "gto");
    await difficulty.click();
    await slider.press("ArrowRight");
    const { state } = await press("Raise to 5");
    assert.equal(state.game.deal.log[1], move);
    if (name === "GTO study") {
      assert.equal(state.game.method, "chart");
      await frame.getByText("Opening chart", { exact: true }).waitFor();
      await show({ kept: { state } });
      await frame.getByText("Opponent · GTO study").waitFor();
      await ready();
      await difficulty.click();
      await picture("difficulty-wide");
      await difficulty.click();
    }
  }

  // Exercise the worker's native solver or its fallback after a saved river.
  const river = structuredClone(opening.state);
  river.game.level = "gto";
  river.game.deal.cards = "7c 2h Js Jd 2c 7d Jh 3s 4h".split(" ");
  river.game.deal.log = ["c", "k", "k", "k", "k", "k", "k"];
  await show({ kept: { state: river } });
  const bet = frame.getByRole("slider", { name: "Bet" });
  await bet.press("ArrowRight");
  const riverReply = await press("Bet 3");
  assert(["solver", "estimate"].includes(riverReply.state.game.method));
  assert.equal(await frame.locator(".opponent summary small").textContent(), riverReply.state.game.method === "solver" ? "Local solver" : "EV fallback");
  if (requireSolver) assert.equal(riverReply.state.game.method, "solver");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // An old solve completes immediately after saving the next action,
  // while the previous controls would still be on screen during playback.
  const flop = structuredClone(opening.state);
  flop.game.deal.log = ["c", "k", "k"];
  await show({ kept: { state: flop } });
  await frame.getByRole("button", {name:"Include river bets"}).click();
  await page.waitForFunction(() => Boolean(window.late));
  await press("Check");
  assert.equal((await saves()).some(e => e.words.includes("obsolete analysis")), false);
  assert((await saves()).at(-1).state.game.deal.log.length > 3);
  // A raise held back for the 40-step table is explained, leaving the all-in that fits.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const heldBack = {
    game: {
      deal: {
        game: "holdem", isButton: true, players: 6, button: 0,
        cards: "As Kd 7c 2h Qs Js 3d 4c Ts 9h 5d 6h 8c 9c Th Jh Qd".split(" "),
        log: ["c", "c", "c"],
      },
      game: "holdem", players: 6, session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [],
    },
  };
  await show({ kept: { state: heldBack }, dark: false });
  await ready();
  assert.match(await frame.locator(".state").textContent(), /smaller raises are held back to fit the table’s 40 steps, leaving all in/);
  assert.equal(await has(/^All in, 200$/), 1);
  assert.match((await saves()).at(-1).words, /Legal: fold or call 2, or go all in for 200\. Raising is normally allowed; smaller raises are held back/);
  assert.deepEqual(errors, []);
  console.log(`Played ${ended} hands, ${shown} shown down: hidden cards, chips, button, slider, keyboard, 300 pixels, resumed, all in, no answer, junk, taken back, the other five games, on from a lesson, history, replay, stakes, sessions, a hand by its code, a street dealt.`);
} finally {
  await browser.close();
}
