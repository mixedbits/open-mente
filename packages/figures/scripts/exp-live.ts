/**
 * Experiment (not for merging): what does a real tutor model draw with this engine, first shot and after one look at
 * its own picture? Each request is built as the gateway builds the tutor's, with the figures help where the sketch
 * help was. Writes replies, specs, pictures and `state.json` under the output directory; `report` writes `results.md`
 * and the three-up comparisons against the baseline's pictures.
 *
 *   OPENMENTE_HOME=<scratch dir holding only credentials.json> \
 *   node scripts/exp-live.ts first|revise|report [ids…]
 *
 * EXP_OUT: output directory (/tmp/engine-live). EXP_BASELINE: the baseline's pictures (/tmp/draw-sample).
 * EXP_CAP: the most to spend, in USD (3). The prompts are generic subjects; no learner data.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { ConfigSchema } from "../../gateway/src/config.ts";
import { SKETCH_RULE } from "../../gateway/src/draw/sketch.ts";
import { BUILT_IN_PROVIDERS } from "../../gateway/src/models/providers.ts";
import { chainFor, createStreamer, resolveTarget, streamWithFallback } from "../../gateway/src/models/runtime.ts";
import { tutorSystemPrompt } from "../../gateway/src/session/grading.ts";
import { TUTOR_REPLY_TOKENS } from "../../gateway/src/session/integrity.ts";
import type { Goal } from "../../gateway/src/state/store-types.ts";
import { BUILTIN_PRICES } from "../../gateway/src/usage/prices.ts";
import { FIGURES_HELP } from "../src/index.ts";
import { openShooter, type Shooter } from "./png.ts";

const OUT = process.env.EXP_OUT ?? "/tmp/engine-live";
const BASELINE = process.env.EXP_BASELINE ?? "/tmp/draw-sample";
const CAP_USD = Number(process.env.EXP_CAP ?? 3);
const CARD_WIDTH = 680;
const AT_ONCE = 3;

interface Subject {
  n: number;
  slug: string;
  set: "A" | "B";
  ask: string;
  /** Asked under the wider goal: under the first, the tutor kept to its course and drew nothing. */
  wide?: true;
}

const SUBJECTS: Subject[] = [
  { n: 1, slug: "neuron", set: "A", ask: "a neuron with labelled parts" },
  { n: 2, slug: "volcano", set: "A", ask: "a cross-section of a volcano erupting" },
  { n: 3, slug: "heart", set: "A", ask: "the human heart and how blood flows through it" },
  { n: 4, slug: "plant-cell", set: "A", ask: "a plant cell" },
  { n: 5, slug: "water-cycle", set: "A", ask: "the water cycle" },
  { n: 6, slug: "four-stroke", set: "A", ask: "how a four-stroke engine works" },
  { n: 7, slug: "earth-layers", set: "A", ask: "the layers of the Earth" },
  { n: 8, slug: "bridge", set: "A", ask: "a simple suspension bridge and the forces on it" },
  { n: 9, slug: "transformer", set: "A", ask: "how a transformer neural network processes a sentence (high level)" },
  { n: 10, slug: "ramp-fbd", set: "A", ask: "a free-body diagram of a block on a ramp" },
  { n: 11, slug: "water-molecule", set: "A", ask: "a water molecule and its polarity" },
  { n: 12, slug: "silk-road", set: "A", ask: "a map-like sketch of the Silk Road's main route", wide: true },
  { n: 13, slug: "url-shortener", set: "B", ask: "a system design for a URL shortener at scale" },
  { n: 14, slug: "traffic-light", set: "B", ask: "the state machine of a traffic light with a pedestrian button" },
  { n: 15, slug: "oauth", set: "B", ask: "a sequence diagram of OAuth authorization-code login" },
  { n: 16, slug: "binary-search", set: "B", ask: "a flowchart for binary search" },
  { n: 17, slug: "boiling-points", set: "B", ask: "a bar chart comparing the boiling points of water, ethanol, acetone and mercury" },
  { n: 18, slug: "sin-cos", set: "B", ask: "a plot of sin(x) and cos(x) from 0 to 2π" },
];

interface Call {
  input: number;
  output: number;
  usd: number;
  seconds: number;
  stop: string;
  /** How the spec was found in the reply: its `figure` block, another block, bare JSON, the word OK, or not at all. */
  found: "figure" | "other-fence" | "bare" | "ok" | "none";
  parsed: boolean;
  rendered: boolean;
  type: string;
  errors: string[];
  warnings: string[];
  notes: string[];
}

interface Entry {
  first?: Call;
  revise?: Call;
  /** The picture the model was shown in the revise step. */
  sawPicture?: boolean;
}

type State = { spent: number; entries: Record<string, Entry> };

const statePath = join(OUT, "state.json");
const nameOf = (s: Subject) => `${s.n}-${s.slug}`;

function loadState(): State {
  if (!existsSync(statePath)) return { spent: 0, entries: {} };
  return JSON.parse(readFileSync(statePath, "utf8")) as State;
}

function saveState(state: State): void {
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

/** A goal broad enough that every subject is on topic; nothing of a real learner's. */
const GOAL = {
  id: "exp",
  slug: "exp",
  kind: "competence",
  statement: "Understand how things work: science, engineering and computing, explained with pictures",
  why: null,
  deadline: null,
  weeklyHours: 3,
  selfEstimate: null,
  selfEstimateNote: null,
  targetLevel: "working",
  targetNote: null,
  mode: "relaxed",
  integrity: "feedback",
  language: "en",
  learnerId: "exp",
  status: "active",
  createdAt: "2026-12-19T00:00:00Z",
  updatedAt: "2026-12-19T00:00:00Z",
} as unknown as Goal;

/** What replaces the sketch rule in the tutor's instructions: its first three sentences kept, the sketch language's core replaced. */
const FIGURE_RULE =
  "You can draw. When a picture would make a point clearer than words (a process, a structure, a relationship, a comparison), draw a small one in your reply, even unasked; most replies need none. A picture keeps every rule your words keep: it never works out, shows or hints at the answer to a problem the learner is solving or to a check question. To draw, write one fenced ```figure block holding a JSON spec; how to write a spec comes with a turn that asks for a picture.";

/** The goal a subject outside science and engineering is asked under. */
const WIDE_GOAL = { ...GOAL, statement: "Understand how the world works: science, engineering, computing, history and geography, explained with pictures" } as Goal;

function systemPrompt(goal: Goal): string {
  const prompt = tutorSystemPrompt(goal, null, null, null, {});
  if (!prompt.includes(SKETCH_RULE)) throw new Error("The tutor's instructions no longer hold the sketch rule.");
  return prompt.replace(SKETCH_RULE, FIGURE_RULE);
}

/** The turn that asks for a picture: the words, then the help, where the gateway puts the sketch help. */
function askMessage(subject: Subject): string {
  return `Draw ${subject.ask}.\n\n(Draw it as one fenced \`\`\`figure block holding the JSON spec, not as a sketch, graph or vectors block. How to write the spec:\n\n${FIGURES_HELP})`;
}

function reviseMessage(first: Call, sawPicture: boolean): string {
  const lines: string[] = [];
  if (!first.parsed) lines.push("Your reply held no figure block with JSON that could be read, so nothing was drawn.", ...first.errors.map((e) => `- ${e}`));
  else if (!first.rendered) lines.push("The engine refused your spec, so nothing was drawn:", ...first.errors.map((e) => `- ${e}`));
  else {
    lines.push(sawPicture ? "The picture attached is your figure as the app drew it, on a card 680 px wide." : "Your figure was drawn.");
    if (first.notes.length) lines.push("The engine's notes on it:", ...first.notes.map((n) => `- ${n}`));
    else lines.push("The engine had no notes on it.");
  }
  lines.push(
    "",
    "Look at it as the learner would: does it look like the subject, is every label readable and on the right part, does anything overlap, sit in the wrong place or go missing? If it can be better, reply with one fenced ```figure block holding the whole improved spec. If nothing needs changing, reply with exactly: OK",
  );
  return lines.join("\n");
}

interface Found {
  found: Call["found"];
  json: string | null;
}

function findSpec(reply: string): Found {
  const figure = /```figure\s*\n([\s\S]*?)```/.exec(reply);
  if (figure) return { found: "figure", json: figure[1]!.trim() };
  if (/^\s*OK\.?\s*$/.test(reply)) return { found: "ok", json: null };
  const fence = /```[a-z]*\s*\n([\s\S]*?)```/.exec(reply);
  if (fence && fence[1]!.trim().startsWith("{")) return { found: "other-fence", json: fence[1]!.trim() };
  const open = reply.indexOf("{");
  const close = reply.lastIndexOf("}");
  if (open >= 0 && close > open) return { found: "bare", json: reply.slice(open, close + 1) };
  return { found: "none", json: null };
}

type Asked = { text: string; input: number; output: number; usd: number; seconds: number; stop: string; ref: string };

class Tutor {
  private readonly streamer = createStreamer();
  private readonly config;
  private readonly modelId: string;
  private readonly system = systemPrompt(GOAL);
  private readonly wideSystem = systemPrompt(WIDE_GOAL);
  private readonly api: string;
  readonly ref: string;

  constructor() {
    const provider = BUILT_IN_PROVIDERS.find((p) => p.recommendedModel !== undefined)!;
    this.api = provider.api;
    this.modelId = provider.recommendedModel!;
    this.ref = `${provider.id}/${this.modelId}`;
    this.config = ConfigSchema.parse({ models: { primary: this.ref }, auth: { [provider.id]: { apiKey: { source: "store" } } } });
  }

  async ask(subject: Subject, messages: unknown[], images: boolean): Promise<Asked> {
    const started = performance.now();
    const r = await streamWithFallback(
      this.streamer,
      chainFor(this.config, "tutor"),
      this.config,
      { systemPrompt: subject.wide ? this.wideSystem : this.system, messages: messages as never },
      () => {},
      resolveTarget,
      { maxTokens: TUTOR_REPLY_TOKENS, ...(images ? { images: true } : {}) },
    );
    const usage = r.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const [providerId, model] = r.ref.split("/") as [string, string];
    const price = BUILTIN_PRICES[providerId]?.[model];
    if (!price) throw new Error("No built-in price for the model.");
    const usd = (usage.input * price.input + usage.output * price.output + usage.cacheRead * price.cacheRead + usage.cacheWrite * price.cacheWrite) / 1e6;
    return {
      text: r.text,
      input: usage.input + usage.cacheRead + usage.cacheWrite,
      output: usage.output,
      usd,
      seconds: (performance.now() - started) / 1000,
      stop: r.stopReason ?? "",
      ref: r.ref,
    };
  }

  /** The most one call could cost: the input it is likely to carry and a reply as long as the limit. */
  worstCase(): number {
    const price = BUILTIN_PRICES[this.ref.split("/")[0]!]![this.modelId]!;
    return (14_000 * price.cacheWrite + TUTOR_REPLY_TOKENS * price.output) / 1e6;
  }

  assistant(text: string): unknown {
    const [provider] = this.ref.split("/");
    return { role: "assistant", content: [{ type: "text", text }], api: this.api, provider, model: this.modelId, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, stopReason: "stop", timestamp: Date.now() };
  }
}

/** Reads a reply, draws what it holds, and writes the reply, the spec and the picture as `<name>-<step>.*`. */
async function record(shooter: Shooter, asked: Asked, base: string): Promise<{ call: Call; png: Buffer | undefined }> {
  writeFileSync(`${base}.txt`, asked.text);
  const { found, json } = findSpec(asked.text);
  const call: Call = { input: asked.input, output: asked.output, usd: asked.usd, seconds: asked.seconds, stop: asked.stop, found, parsed: false, rendered: false, type: "", errors: [], warnings: [], notes: [] };
  if (json === null) {
    if (found === "none") call.errors.push("The reply held no JSON.");
    return { call, png: undefined };
  }
  let spec: unknown;
  try {
    spec = JSON.parse(json);
  } catch (err) {
    call.errors.push(`The JSON could not be read: ${(err as Error).message}`);
    return { call, png: undefined };
  }
  call.parsed = found === "figure";
  if (found !== "figure") call.errors.push("The spec was not in a figure block.");
  writeFileSync(`${base}.json`, `${JSON.stringify(spec, null, 2)}\n`);
  call.type = String((spec as { type?: unknown }).type ?? "");
  const shot = await shooter.shoot(spec, { width: CARD_WIDTH, theme: "light", scale: 2, out: `${base}.png` });
  call.warnings = shot.result.warnings;
  if (shot.result.ok) {
    call.rendered = true;
    call.notes = shot.result.notes;
  } else call.errors.push(...shot.result.errors);
  return { call, png: shot.png };
}

function picked(ids: string[]): Subject[] {
  if (ids.length === 0) return SUBJECTS;
  return SUBJECTS.filter((s) => ids.includes(String(s.n)) || ids.includes(s.set));
}

/** Runs `job` for each subject, a few at once, and stops before a group that could take the spend past the cap. */
async function inGroups(state: State, tutor: Tutor, subjects: Subject[], job: (s: Subject) => Promise<void>): Promise<void> {
  for (let i = 0; i < subjects.length; i += AT_ONCE) {
    const group = subjects.slice(i, i + AT_ONCE);
    if (state.spent + group.length * tutor.worstCase() > CAP_USD) {
      console.log(`stopped before ${group.map(nameOf).join(", ")}: $${state.spent.toFixed(3)} spent, cap $${CAP_USD}`);
      return;
    }
    await Promise.all(group.map(job));
    saveState(state);
    console.log(`  [spent $${state.spent.toFixed(3)}]`);
  }
}

function line(name: string, step: string, c: Call): string {
  return `${name.padEnd(20)} ${step.padEnd(6)} in=${c.input} out=${c.output} $${c.usd.toFixed(4)} ${c.seconds.toFixed(1)}s stop=${c.stop} found=${c.found} type=${c.type} rendered=${c.rendered} warnings=${c.warnings.length} notes=${c.notes.length}${c.errors.length ? ` errors=${JSON.stringify(c.errors)}` : ""}`;
}

async function runFirst(ids: string[]): Promise<void> {
  const state = loadState();
  const tutor = new Tutor();
  const shooter = await openShooter();
  const todo = picked(ids).filter((s) => !state.entries[nameOf(s)]?.first);
  await inGroups(state, tutor, todo, async (s) => {
    const asked = await tutor.ask(s, [{ role: "user", content: askMessage(s), timestamp: Date.now() }], false);
    state.spent += asked.usd;
    const { call } = await record(shooter, asked, join(OUT, `${nameOf(s)}-first`));
    state.entries[nameOf(s)] = { ...state.entries[nameOf(s)], first: call };
    console.log(line(nameOf(s), "first", call));
  });
  await shooter.close();
}

async function runRevise(ids: string[]): Promise<void> {
  const state = loadState();
  const tutor = new Tutor();
  const shooter = await openShooter();
  const todo = picked(ids).filter((s) => state.entries[nameOf(s)]?.first && !state.entries[nameOf(s)]?.revise);
  await inGroups(state, tutor, todo, async (s) => {
    const name = nameOf(s);
    const entry = state.entries[name]!;
    const first = entry.first!;
    const firstPng = join(OUT, `${name}-first.png`);
    const sawPicture = first.rendered && existsSync(firstPng);
    const text = { type: "text", text: reviseMessage(first, sawPicture) };
    const content = sawPicture ? [{ type: "image", data: readFileSync(firstPng).toString("base64"), mimeType: "image/png" }, text] : [text];
    const asked = await tutor.ask(
      s,
      [
        { role: "user", content: askMessage(s), timestamp: Date.now() },
        tutor.assistant(readFileSync(join(OUT, `${name}-first.txt`), "utf8")),
        { role: "user", content, timestamp: Date.now() },
      ],
      sawPicture,
    );
    state.spent += asked.usd;
    const { call, png } = await record(shooter, asked, join(OUT, `${name}-revised`));
    // "OK", or a revision that drew nothing: the picture the learner has is still the first one.
    if (png === undefined && sawPicture) writeFileSync(join(OUT, `${name}-revised.png`), readFileSync(firstPng));
    entry.revise = call;
    entry.sawPicture = sawPicture;
    console.log(line(name, "revise", call));
  });
  await shooter.close();
}

const dataUri = (path: string) => `data:image/png;base64,${readFileSync(path).toString("base64")}`;

function pane(title: string, path: string): string {
  const body = existsSync(path) ? `<img src="${dataUri(path)}" style="width:100%;display:block">` : `<div style="padding:40px;color:#888">no picture</div>`;
  return `<div style="flex:1;min-width:0"><div style="font:600 15px system-ui;padding:6px 2px">${title}</div>${body}</div>`;
}

async function compare(state: State): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setViewportSize({ width: 2400, height: 100 });
  for (const s of SUBJECTS.filter((x) => x.set === "A")) {
    const name = nameOf(s);
    const revised = state.entries[name]?.revise;
    let revisedTitle = "Revised";
    if (revised?.found === "ok") revisedTitle = 'Revised (the model said "OK": unchanged)';
    else if (revised && !revised.rendered) revisedTitle = "Revised (not drawn: the first shot stands)";
    const panes = [pane("Baseline (sketch language)", join(BASELINE, `${name}.png`)), pane("First shot", join(OUT, `${name}-first.png`)), pane(revisedTitle, join(OUT, `${name}-revised.png`))];
    await page.setContent(`<body style="margin:0;padding:12px;background:#fff"><div style="display:flex;gap:12px;align-items:flex-start">${panes.join("")}</div></body>`);
    await page.screenshot({ fullPage: true, path: join(OUT, `compare-${name}.png`) });
  }
  await browser.close();
}

const yes = (b: boolean) => (b ? "yes" : "no");
const sum = (calls: Call[], pick: (c: Call) => number) => calls.reduce((t, c) => t + pick(c), 0);

function averages(label: string, calls: Call[]): string {
  if (calls.length === 0) return `| ${label} | 0 | | | | |`;
  const n = calls.length;
  return `| ${label} | ${n} | ${Math.round(sum(calls, (c) => c.input) / n)} | ${Math.round(sum(calls, (c) => c.output) / n)} | $${(sum(calls, (c) => c.usd) / n).toFixed(4)} | ${(sum(calls, (c) => c.seconds) / n).toFixed(1)} s |`;
}

function row(name: string, step: string, c: Call | undefined): string {
  if (!c) return `| ${name} | ${step} | not run | | | | | | | | | |`;
  return `| ${name} | ${step} | ${c.type || "–"} | ${c.input} | ${c.output} | $${c.usd.toFixed(4)} | ${c.seconds.toFixed(1)} s | ${c.stop} | ${c.found === "ok" ? "OK (no change)" : yes(c.parsed)} | ${c.found === "ok" ? "–" : yes(c.rendered)} | ${c.warnings.length} | ${c.notes.length} |`;
}

async function runReport(): Promise<void> {
  const state = loadState();
  const lines: string[] = ["# Figures engine, live run", "", "One call a picture for the first shot, one more for the revision. Costs are at the provider's list price.", ""];
  lines.push("| Picture | Step | Type | Input tokens | Output tokens | Cost | Time | Stop | Parsed | Drawn | Warnings | Notes |", "|---|---|---|---|---|---|---|---|---|---|---|---|");
  const firsts: Call[] = [];
  const revises: Call[] = [];
  for (const s of SUBJECTS) {
    const e = state.entries[nameOf(s)];
    lines.push(row(nameOf(s), "first", e?.first), row(nameOf(s), "revise", e?.revise));
    if (e?.first) firsts.push(e.first);
    if (e?.revise) revises.push(e.revise);
  }
  const all = [...firsts, ...revises];
  const firstA = SUBJECTS.filter((s) => s.set === "A").flatMap((s) => state.entries[nameOf(s)]?.first ?? []);
  const reviseA = SUBJECTS.filter((s) => s.set === "A").flatMap((s) => state.entries[nameOf(s)]?.revise ?? []);
  lines.push("", "## Totals", "", `- Calls: ${all.length} (${firsts.length} first shots, ${revises.length} revisions)`, `- Input tokens: ${sum(all, (c) => c.input)}`, `- Output tokens: ${sum(all, (c) => c.output)}`, `- Cost: $${sum(all, (c) => c.usd).toFixed(3)}`);
  lines.push(`- First shots drawn: ${firsts.filter((c) => c.parsed && c.rendered).length} of ${firsts.length}`, `- Revisions: ${revises.filter((c) => c.found === "ok").length} "OK", ${revises.filter((c) => c.rendered).length} redrawn, ${revises.filter((c) => c.found !== "ok" && !c.rendered).length} failed`);
  lines.push("", "## Averages a call", "", "| | Calls | Input tokens | Output tokens | Cost | Time |", "|---|---|---|---|---|---|");
  lines.push("| Baseline (sketch language, 12 pictures) | 12 | 5440 | 1100 | $0.047 | 10 s |", averages("First shot, the same 12", firstA), averages("Revision, the same 12", reviseA), averages("First shot, all", firsts), averages("Revision, all", revises));
  if (firstA.length && reviseA.length) {
    const both = (sum(firstA, (c) => c.usd) + sum(reviseA, (c) => c.usd)) / firstA.length;
    lines.push("", `A picture of the same 12 with its revision: $${both.toFixed(4)} (baseline $0.047).`);
  }
  lines.push("", "## Warnings, notes and errors", "");
  for (const s of SUBJECTS) {
    const e = state.entries[nameOf(s)];
    for (const [step, c] of [["first", e?.first], ["revise", e?.revise]] as const) {
      if (!c || c.errors.length + c.notes.length === 0) continue;
      lines.push(`**${nameOf(s)}, ${step}**`, ...c.errors.map((x) => `- error: ${x}`), ...c.notes.map((x) => `- ${c.warnings.includes(x) ? "warning" : "note"}: ${x}`), "");
    }
  }
  writeFileSync(join(OUT, "results.md"), `${lines.join("\n")}\n`);
  await compare(state);
  console.log(`wrote ${join(OUT, "results.md")}`);
}

mkdirSync(OUT, { recursive: true });
const [step, ...ids] = process.argv.slice(2);
if (step === "first") await runFirst(ids);
else if (step === "revise") await runRevise(ids);
else if (step === "report") await runReport();
else console.log("usage: node scripts/exp-live.ts first|revise|report [ids…]");
