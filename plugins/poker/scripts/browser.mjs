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
const block = "kind: poker.table\nspot: river-call-v1";
const description = await host.call("poker", { method: "read", kind: "table", text: block });
const still = await host.call("poker", { method: "still", kind: "table", description });
assert.match(still.words, /100 chips/);
let html;
await sendPluginFrame(host, "poker", {
  writeHead() {},
  end(x) {
    html = x;
  },
});
// The worker owns solution text and strategy data. Test the actual sealed frame payload.
const [exercise] = await host.call("poker", {
  method: "exercises",
  kind: "table",
  task: "river-decision",
  topics: ["poker pot odds"],
  difficulty: 2,
  count: 1,
  avoid: [],
});
assert.equal(exercise.block, block);
for (const payload of [html, JSON.stringify(still), JSON.stringify(description)]) {
  assert(!payload.includes(exercise.answer));
  assert.doesNotMatch(payload, /Calling costs 50|earns full credit|9c9h/);
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent('<iframe width="300" height="1100" sandbox="allow-scripts"></iframe>');
  await page.exposeFunction("askPoker", (data) => host.call("poker", { method: "ask", kind: "table", data }));
  await page.evaluate(() => {
    window.events = [];
    onmessage = async ({ data, source }) => {
      events.push(data);
      if (data.type === "ask") {
        source.postMessage({ om: "widget", type: "answer", id: data.id, answer: await askPoker(data.data) }, "*");
      }
    };
  });
  await page.locator("iframe").evaluate(
    (iframe, source) =>
      new Promise((resolve) => {
        iframe.onload = () => resolve(true);
        iframe.srcdoc = source;
      }),
    html,
  );
  const frame = page.frames()[1];
  const show = (options) =>
    page.evaluate((data) => frames[0].postMessage({ om: "widget", type: "show", kind: "table", ...data }, "*"), {
      block,
      ...options,
    });
  for (const topic of ["poker call cost", "poker hand rankings", "omaha hi lo split pots"]) {
    const [item] = await host.call("poker", { method: "exercises", kind: "table", task: "river-decision", topics: [topic], count: 1, difficulty: 2, avoid: [] });
    assert(!html.includes(item.solution));
    await show({ block: item.block, graded: true, answer: { given: null, isOpen: true } });
    const input = frame.getByLabel(topic === "poker hand rankings" ? /Winner/ : /Chips/);
    await input.fill(item.answer);
    await page.waitForFunction(value => events.some(e => e.type === "give" && e.text === value), item.answer);
    await input.fill("invalid");
    await page.waitForFunction(() => events.filter(e => e.type === "give").at(-1)?.text === "");
    await show({ block: item.block, graded: true, answer: { given: item.answer, isOpen: false } });
    await frame.locator("input:disabled").waitFor();
    assert.equal(await input.inputValue(), item.answer);
  }
  const choose = frame.getByLabel("Action", { exact: true });
  const equity = frame.getByLabel("Break-even equity (%)", { exact: true });
  const reveal = frame.getByRole("button", { name: "Check and reveal" });
  await show({ graded: true, answer: { given: null, isOpen: true } });
  await choose.selectOption("call");
  await equity.fill("42");
  await page.waitForFunction(() => events.some((e) => e.type === "give" && e.text === "call / 42"));
  assert.equal(await page.evaluate(() => events.some((e) => e.type === "ask")), false);
  assert.equal(await reveal.isVisible(), false);
  assert.equal(await frame.locator("output").textContent(), "");
  await show({ dark: true });
  await reveal.waitFor();
  await choose.selectOption("call");
  await equity.fill("33.33");
  assert.equal(await frame.locator("[data-holdings] > div").count(), 0);
  await reveal.click();
  await frame.getByText(/Correct. Calling costs/).waitFor();
  const percent = frame.getByRole("spinbutton", { name: /Bet frequency/ });
  const slider = frame.getByRole("slider");
  const original = await percent.inputValue();
  await percent.fill("25.5");
  assert.equal(await slider.inputValue(), "25.5");
  await percent.fill("101");
  assert.equal(await slider.inputValue(), "25.5");
  await percent.press("Tab");
  assert.equal(await percent.inputValue(), "25.5");
  await frame.getByRole("button", { name: "Use solver frequencies" }).click();
  assert.equal(await percent.inputValue(), original);
  await slider.fill("50");
  assert.equal(await percent.inputValue(), "50");
  assert.equal(await frame.locator("[data-ev]").textContent(), "-12.5 chips");
  await frame.getByRole("slider").fill("100");
  assert.equal(await frame.locator("[data-ev]").textContent(), "+10.0 chips");
  assert(await frame.evaluate(() => document.documentElement.scrollWidth <= 300));

  const count = await page.evaluate(() => events.filter((e) => e.type === "ask").length);
  await show({ graded: true, answer: { given: null, isOpen: true } });
  await choose.selectOption("fold");
  await equity.fill("33.3");
  await page.waitForFunction(() => events.some((e) => e.type === "give" && e.text === "fold / 33.3"));
  assert.equal(await page.evaluate(() => events.filter((e) => e.type === "ask").length), count);
  assert.equal(await frame.locator("[data-holdings] > div").count(), 0);
  assert.equal(await reveal.isVisible(), false);
  const grade = await host.call("poker", {
    method: "grade",
    kind: "table",
    task: "river-decision",
    description: exercise.key,
    answer: "fold / 33.3",
  });
  assert.equal(grade.score, 1);
  await show({ graded: true, answer: { given: "fold / 33.3", isOpen: false } });
  await frame.locator("input:disabled").waitFor();
  const replay =
    'kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop B:b4 cards=2c7dJh';
  const tool = (name, args) => host.call("poker", { method: "tool", name, args });
  assert.equal((await tool("inspect-table", { block: replay, step: -1 })).pot, 8);
  assert.deepEqual(
    (await tool("equity", { game: "holdem", hands: "AcAd,KcKd", board: "2c3c4h5h6s", dead: "" })).shares,
    [0.5, 0.5],
  );
  await show({ block: replay });
  const next = frame.getByRole("button", { name: "Next" });
  await next.waitFor();
  const label = () => frame.locator("svg").getAttribute("aria-label");
  assert.doesNotMatch(await label(), /Jh/);
  await next.click();
  await next.click();
  await page.waitForFunction(() =>
    events.some((e) => e.type === "keep" && e.state.step === 2 && e.words.includes("Pot 1") && !e.words.includes("Jh")),
  );
  await frame.getByRole("button", { name: "Replay" }).click();
  assert.match(await label(), /Pot 0/);
  await show({ block: replay, kept: { state: { step: 2 } } });
  await frame.getByText("3 / 8").waitFor();
  assert.match(await label(), /Pot 1/);
  const timeline = frame.getByRole("slider", { name: "Hand step" });
  // Next by keyboard to the last step: it is disabled there, the focus goes to the slider, and a held Enter stays put.
  await timeline.press("End");
  await timeline.press("ArrowLeft");
  await next.press("Enter");
  assert.equal(await next.isDisabled(), true);
  assert.equal(await timeline.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  assert.equal(await timeline.inputValue(), "8");
  await timeline.press("Home");
  await timeline.press("End");
  assert.match(await label(), /Pot 8/);
  const details = frame.getByRole("checkbox", { name: "Show chip details" });
  await details.press("Space");
  const chips = frame.getByRole("table", { name: "Chip balances" });
  const bars = () =>
    chips
      .locator("[data-bar]")
      .evaluateAll((cells) => cells.map((cell) => parseFloat(cell.style.getPropertyValue("--bar-width"))));
  const currentSave = () => page.evaluate(() => events.filter((e) => e.type === "keep").at(-1));
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1)?.state.step === 7);
  assert.match((await currentSave()).words, /Pot 8.*Board 2c 7d Jh.*A As Kd, stack 98.*B .*stack 94/);
  const [first, second] = await bars();
  assert.equal(first, 100);
  assert(Math.abs(second - (94 / 98) * 100) < 0.001);
  assert.deepEqual(await chips.locator("tbody tr").first().locator("td").allTextContents(), ["A", "98", "0", "4"]);
  await timeline.press("Home");
  assert.match(await label(), /Pot 0/);
  assert.deepEqual(await bars(), [100, 100]);
  assert.deepEqual(await chips.locator("tbody tr").first().locator("td").allTextContents(), ["A", "100", "0", "0"]);
  await page.waitForFunction(() => events.filter((e) => e.type === "keep").at(-1)?.state.step === 0);
  const opening = await host.call("poker", { method: "still", kind: "table", description: { block: replay } });
  assert.equal((await currentSave()).words, opening.words);
  assert.doesNotMatch(await label(), /Jh/);
  await timeline.press("ArrowRight");
  assert.equal(await timeline.inputValue(), "2");
  const play = frame.getByRole("button", { name: "Play", exact: true });
  await play.press("Enter");
  await frame.getByText("3 / 8").waitFor();
  await frame.getByRole("button", { name: "Pause" }).press("Space");
  await play.waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await show({ block: replay, dark: true });
  await frame.getByText("1 / 8").waitFor();
  assert(
    await frame.evaluate(
      () =>
        document.documentElement.scrollWidth <= 300 &&
        getComputedStyle(document.documentElement).colorScheme === "dark" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
  );
  await page.locator("iframe").evaluate((el) => (el.width = "580"));
  await details.click();
  await timeline.press("End");
  assert(
    await frame.evaluate(
      () => document.documentElement.scrollWidth <= 580 && document.querySelector("main").clientWidth <= 560,
    ),
  );
  assert.equal(await chips.isVisible(), true);
  // Read out as one sentence, not run together.
  const status = frame.locator(".status");
  assert.equal(await status.getAttribute("aria-atomic"), "true");
  assert.match(await status.textContent(), /^Flop B · Bets 4 Pot 8$/i);
  await play.click();
  await frame.getByText("1 / 8").waitFor();
  await show({ block: replay, graded: true });
  await next.waitFor({ state: "hidden" });
  assert.match(await label(), /Pot 8/);
  assert.match(await label(), /Jh/);
  const saves = () => page.evaluate(() => events.filter((e) => e.type === "keep").length);
  const before = await saves();
  await page.waitForTimeout(1300);
  assert.equal(await saves(), before);
  assert.equal(await frame.locator("input,button,table").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Verified keyboard controls, numeric edits, reduced motion, narrow layout and playback cleanup.");
  console.log("Verified public replay, saved step, graded view and worker tools.");
  console.log("PokerKit fixture, saved FigureFactory still, sealed practice, range slider and private grading verified.");
} finally {
  await browser.close();
}
