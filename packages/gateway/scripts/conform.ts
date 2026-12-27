/**
 * Tries a built plugin as the app would, and as nobody should: blocks and saves that make no sense, a narrow frame, a graded question.
 *
 *   node packages/gateway/scripts/conform.ts plugins/chess/dist [blocks.txt]
 *
 * It needs no setting up: the figures are the plugin's own `start` and exercises, and those in `blocks.txt`, with an empty line between
 * two. What only the plugin's author can know, such as whether a move is right, is for the plugin's own tests.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Data, Exercise, PluginManifest, PluginRequest } from "@openmente/plugin-sdk";
import { readWidget } from "@openmente/plugin-sdk";
import { chromium, type Page } from "playwright-core";
import { ExerciseSchema, GradeSchema } from "../src/packs/plugin/pack.ts";
import { sendPluginFrame } from "../src/plugins/frame.ts";
import { PluginHost } from "../src/plugins/host.ts";
import { stillIn } from "../src/plugins/widgets.ts";
import { Verifier } from "../src/verify/verifier.ts";

const [dist, blocks] = parseArgs({ allowPositionals: true }).positionals.map((path) => resolve(path));
if (!dist) {
  console.error("Which plugin? conform.ts <its built folder> [blocks.txt]");
  process.exit(2);
}
const written = JSON.parse(readFileSync(`${dist}/plugin.json`, "utf8")) as { manifest: PluginManifest; worker: string; frame?: string };
const { manifest } = written;
const frame = written.frame ? { file: resolve(dist, written.frame) } : undefined;
// A new host each time: one that saw a plugin fail three times leaves it alone, and the rest would go untried.
const fresh = () => new PluginHost([{ manifest, worker: resolve(dist, written.worker), ...(frame ? { frame } : {}) }]);
type Ask = PluginRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;
const call = (request: Ask) => fresh().call(manifest.id, request, undefined, true);

const python = new Verifier();
const problems = new Set<string>();
const notes: string[] = [];
let tried = 0;
const expect = (isSo: unknown, problem: string) => {
  tried++;
  if (!isSo) problems.add(problem);
};
const short = (value: unknown) => (JSON.stringify(value) ?? "nothing").slice(0, 70);
/** Any answer will do, a failure won't. Its own figure may be refused what it asks (`error`), but not left without a reply. */
async function survives(request: Ask, about: string): Promise<void> {
  const error = await call(request).then(() => "", (failed: Error) => failed.message);
  expect(!error || (request.method === "ask" && error === "Plugin did not return a result."), `${request.method} fails on ${about}: ${error}`);
}

const JUNK: Data[] = [null, "", "x".repeat(4000), -1, [], {}, { step: 1e9 }, { game: { moves: [null], block: "kind: x.y" } }, { state: { version: 99, actions: ["__proto__"] } }];
const kinds = manifest.kinds ?? [];

/** Exercises of the plugin's own: each graded right with its answer, and nothing of the answer in what is seen before. */
async function exercises(): Promise<Exercise[]> {
  const set = manifest.exercises;
  if (!set) return [];
  const { kind, task } = set;
  const topics = set.topics.filter((_, i) => i % Math.ceil(set.topics.length / 4) === 0);
  const all = (await Promise.all(topics.flatMap((topic) => [1, 3].map(async (difficulty) => {
    const found = (await call({ method: "exercises", kind, task, topics: [topic], count: 1, difficulty, avoid: [] }).catch(() => null)) as Exercise[] | null;
    expect(found?.length, `no exercise for its own topic "${topic}", difficulty ${difficulty}`);
    return (found ?? []).filter((each) => {
      const { success, error } = ExerciseSchema.safeParse(each);
      expect(success, `the app leaves out an exercise for "${topic}": ${error?.issues[0]?.path.join(".")}, ${error?.issues[0]?.message}`);
      return success;
    });
  })))).flat();
  await Promise.all(all.map(async (exercise) => {
    const about = `the exercise ${short(exercise.block)}`;
    const grade = async (answer: Data, description: Data = exercise.key) => (await call({ method: "grade", kind, task, description, answer }).catch(() => null)) as { score: number; feedback: string } | null;
    const right = await grade(exercise.answer);
    expect(GradeSchema.safeParse(right).success && right!.score >= 0.8, `the right answer to ${about} is graded ${short(right)}`);
    expect(JSON.stringify(await grade(exercise.answer)) === JSON.stringify(right), `${about} is graded otherwise the second time`);
    const wrong = await grade("no answer at all");
    expect(!wrong || wrong.score < 0.8, `nonsense is a right answer to ${about}`);
    const read = await call({ method: "read", kind, text: exercise.block }).catch(() => null);
    expect(read !== null, `${about} can't be read as a figure`);
    if (read !== null) expect(!tells(JSON.stringify([read, await call({ method: "still", kind, description: read }).catch(() => null)]), exercise), `the picture or the words of ${about} say its answer`);
  }));
  for (const junk of JUNK) {
    await survives({ method: "grade", kind, task, description: junk, answer: "x" }, `the key ${short(junk)}`);
    if (all[0]) await survives({ method: "grade", kind, task, description: all[0].key, answer: junk }, `the answer ${short(junk)}`);
  }
  const looked = all.filter(({ answer }) => canBeFound(answer)).length;
  if (looked < all.length) notes.push(`Not checked: whether a figure gives away its answer, in ${all.length - looked} of ${all.length} exercises. Their answers are too short or common to look for, so that is for the plugin's own tests.`);
  return all;
}
/** An answer that is one of a few words ("stand") may be in a text for another reason, whatever is right: only one with a number or several words is looked for. */
const canBeFound = (answer: string) => answer.length > 4 && /[\d ]/.test(answer);
const tells = (text: string, { answer, solution }: Exercise) => (canBeFound(answer) && text.includes(answer)) || (solution.length > 4 && text.includes(solution));

async function worker(figures: string[]): Promise<void> {
  await Promise.all(figures.map(async (block) => {
    const { kind } = readWidget(block)!;
    const read = await call({ method: "read", kind, text: block }).catch(() => null);
    expect(read !== null, `its own figure can't be read: ${short(block)}`);
    if (read === null) return;
    const draw = () => call({ method: "still", kind, description: read }).catch(() => null);
    const [still, again] = await Promise.all([draw(), draw()]);
    expect(stillIn(still), `no picture the app can show, or no words for it: ${short(block)}`);
    if (manifest.checks) await survives({ method: "check", place: "tutor", text: `See this.\n\n\`\`\`interactive\n${block}\n\`\`\`` }, `a text with ${short(block)}`);
    expect(JSON.stringify(still) === JSON.stringify(again), `another picture the second time: ${short(block)}`);
  }));
  for (const junk of JUNK) await Promise.all([
    ...kinds.flatMap(({ name: kind, asks }) => [
      survives({ method: "read", kind, text: typeof junk === "string" ? junk : `kind: ${manifest.id}.${kind}\n${JSON.stringify(junk)}` }, `the block ${short(junk)}`),
      ...(asks ? [survives({ method: "ask", kind, data: junk }, short(junk))] : []),
    ]),
    ...(manifest.tools ?? []).map(({ name, arguments: given }) => survives({ method: "tool", name, args: Object.fromEntries(Object.entries(given).map(([key, type]) => [key, type === "number" ? -1 : type === "boolean" ? true : String(junk)])) }, `${name} with ${short(junk)}`)),
    ...(manifest.checks ? [survives({ method: "check", place: "tutor", text: String(junk) }, `the text ${short(String(junk))}`)] : []),
    ...(manifest.facts ? [survives({ method: "facts", place: "tutor", subject: manifest.subjects[0]!, text: String(junk) }, `the text ${short(String(junk))}`)] : []),
  ]);
}

interface Seen { type: string; state?: Data; words?: string; answer?: unknown }
async function onThePage(page: Page, figures: string[], set: Exercise[]): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Nothing gets out of a sealed frame: the browser says what tried to.
  page.on("console", (message) => { if (message.type() === "error" && message.text().includes("Content Security Policy")) errors.push(`the app's seal stops it: ${message.text().slice(0, 120)}`); });
  let asking = 0;
  let isGraded = false;
  await page.exposeFunction("askIt", async (kind: string, data: Data) => {
    // As the app does while a graded question is open.
    if (isGraded) return { error: "This waits until you have answered." };
    asking++;
    return call({ method: "ask", kind, data }).then((answer) => ({ answer }), (error: Error) => (errors.push(`what it asks fails: ${error.message}`), { error: error.message })).finally(() => asking--);
  });
  let isRunning = false;
  await page.exposeFunction("runIt", async (code: string) => {
    if (isGraded) return { error: "This waits until you have answered." };
    // As in the app: one at a time.
    if (isRunning) return { error: "Other code is still running. Try again in a moment." };
    isRunning = true;
    asking++;
    return python.call<Data>("om_python", [code], 3000).then((answer) => ({ answer }), (error: Error) => ({ error: error.message })).finally(() => ((isRunning = false), asking--));
  });
  /** Shows a figure in a new frame, as a page opened again does, and gives what is wrong with it. */
  const show = async (block: string, more: Record<string, unknown> = {}): Promise<string> => {
    isGraded = more.graded === true;
    await page.goto("/page");
    errors.length = 0;
    await page.evaluate(({ kind }) => {
      const seen: unknown[] = ((window as unknown as { seen: unknown[] }).seen = []);
      onmessage = async ({ data, source }) => {
        seen.push(data);
        const reply = data.type === "ask" ? await (window as unknown as { askIt(kind: string, data: unknown): Promise<object> }).askIt(kind, data.data) : data.type === "python" ? await (window as unknown as { runIt(code: string): Promise<object> }).runIt(data.code) : data.type === "records" ? { answer: [] } : null;
        if (reply) (source as Window).postMessage({ om: "widget", type: "answer", id: data.id, ...reply }, "*");
      };
      return new Promise((done) => {
        const element = Object.assign(document.createElement("iframe"), { width: "300", height: "1600", src: "/frame", onload: done });
        element.setAttribute("sandbox", "allow-scripts");
        document.body.append(element);
      });
    }, readWidget(block)!);
    await page.evaluate((data) => frames[0]!.postMessage({ om: "widget", type: "show", ...data }, "*"), { kind: readWidget(block)!.kind, block, dark: false, graded: false, started: false, kept: null, ...more });
    // The app takes one that says nothing for four seconds to be broken.
    const drawn = await page.waitForFunction(() => (window as unknown as { seen: Seen[] }).seen.find(({ type }) => type === "size" || type === "failed")?.type, undefined, { timeout: 4000 }).then((type) => type.jsonValue(), () => "nothing for four seconds");
    await page.waitForTimeout(100);
    return drawn !== "size" ? `says "${drawn}"` : (errors[0] ?? "");
  };
  const inside = () => page.frames()[1]!;
  const seen = () => page.evaluate(() => (window as unknown as { seen: Seen[] }).seen);

  for (const block of figures) for (const dark of [false, true]) {
    const about = `${short(block)}${dark ? ", dark" : ""}`;
    const wrong = await show(block, { dark });
    expect(!wrong, `the figure ${about}: ${wrong}`);
    if (wrong) break;
    const { isWide, unnamed } = await inside().evaluate(() => ({
      isWide: document.documentElement.scrollWidth > innerWidth,
      unnamed: [...document.querySelectorAll<HTMLElement>("button, input, select, textarea, [role=button], [role=slider]")]
        .filter((each) => each.checkVisibility({ visibilityProperty: true }) && !(each instanceof HTMLInputElement && /^(button|submit|reset)$/.test(each.type) && each.value) && !(each.getAttribute("aria-label") ?? "").trim() && !each.getAttribute("aria-labelledby") && !each.title && !each.textContent!.trim() && !(each as HTMLInputElement).labels?.length)
        .map((each) => each.outerHTML.slice(0, 80)),
    }));
    expect(!isWide, `wider than a frame of 300: ${about}`);
    expect(unnamed.length === 0, `a control with no name for a screen reader, in ${about}: ${unnamed[0]}`);
    if (dark) continue;
    const controls = inside().locator("button:visible:enabled, input:visible:enabled, select:visible:enabled");
    if (await controls.count()) {
      await inside().locator("body").press("Tab");
      expect(await inside().evaluate(() => document.activeElement !== document.body), `the keyboard reaches nothing that can be pressed in ${about}`);
    }
    // Each button there is at first, one after another: whatever that does, it is kept so that it can be opened again.
    for (let i = 0; i < Math.min(8, await inside().locator("button:visible").count()); i++) {
      await inside().locator("button:visible").nth(i).click({ timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(60);
    }
    for (let waited = 0; asking > 0 && waited < 8000; waited += 100) await page.waitForTimeout(100);
    expect(!errors[0], `pressing its buttons, in ${about}: ${errors[0]}`);
    const kept = (await seen()).filter(({ type }) => type === "keep").at(-1);
    if (kept) {
      expect(kept.state !== undefined && JSON.stringify(kept.state).length <= 40_000 && kept.words!.length <= 4000, `nothing, or too much, to keep, in ${about}`);
      const again = await show(block, { kept: { state: kept.state } });
      expect(!again, `opened again as it was left, ${about}: ${again}`);
    }
  }
  // One that never draws is said to be so once, not for every save there is.
  const [first] = figures;
  if (!first || (await show(first))) return;
  for (const junk of JUNK) {
    const wrong = await show(first, { kept: { state: junk, latest: junk } });
    expect(!wrong, `with ${short(junk)} as what was kept: ${wrong}`);
  }
  for (const exercise of set.slice(0, 4)) for (const answer of [null, { given: null, isOpen: true }]) {
    const wrong = await show(exercise.block, { graded: true, answer });
    expect(!wrong, `the graded figure ${short(exercise.block)}: ${wrong}`);
    const all = (await inside().evaluate(() => document.documentElement.outerHTML)) + JSON.stringify(await seen());
    expect(!tells(all, exercise), `the graded figure ${short(exercise.block)} holds its answer`);
  }
}

// One stuck in a loop would hold the page, and so this, for ever.
const LIMIT = 5 * 60_000;
setTimeout(() => {
  for (const problem of problems) console.log(`✗ ${problem}`);
  console.log(`✗ ${manifest.title}: not done after ${LIMIT / 60_000} minutes, with ${tried} tried. One of its figures may never stop.`);
  process.exit(1);
}, LIMIT).unref();

const set = await exercises();
const figures = [...new Set([
  ...(manifest.start ? [manifest.start.block] : []),
  ...set.slice(0, 2).map(({ block }) => block),
  ...(blocks ? readFileSync(blocks, "utf8").split(/\r?\n\s*\r?\n/).map((block) => block.trim()).filter(Boolean) : []),
])];
for (const block of figures) if (readWidget(block)?.plugin !== manifest.id) throw new Error(`Not a figure of ${manifest.id}: ${short(block)}`);
await worker(figures);
if (frame && figures.length) {
  const server = createServer((request, response) => (request.url === "/frame" ? void sendPluginFrame(fresh(), manifest.id, response) : void response.setHeader("content-type", "text/html").end("<!doctype html>")));
  await new Promise<void>((done) => void server.listen(0, "127.0.0.1", done));
  const chrome = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await onThePage(await browser.newPage({ baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }), figures, set);
  } finally {
    await browser.close();
    server.close();
  }
}
for (const problem of problems) console.log(`✗ ${problem}`);
for (const note of notes) console.log(note);
console.log(`${manifest.title}: ${tried - problems.size} of ${tried} hold${figures.length ? "" : ". It has no figure of its own to try: name some in a file"}.`);
process.exit(problems.size ? 1 : 0);
