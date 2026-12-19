/**
 * The conformance suite's runner. `suite.json` lists every case with what is expected of it; this draws each case
 * with an engine and compares.
 *
 *   node conformance/run.ts                    check this package's engine against suite.json
 *   node conformance/run.ts --engine ./x.ts    check another build: a module with the three functions below
 *   node conformance/run.ts --must-only        compare only what any implementation must match
 *   node conformance/run.ts --write            record what this engine does as the suite (review the diff)
 *
 * `CONFORMANCE.md` says what each expectation means and how an implementation in another language runs the suite.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What an engine has to offer to be checked. */
export interface Engine {
  renderFigure(input: unknown, options?: { maxWidth?: number; id?: string }): Drawn | Refused;
  normalise(input: unknown): { ok: true; spec: Record<string, unknown> } | { ok: false };
  checkSpec(value: unknown): string[];
}

interface Drawn {
  ok: true;
  svg: string;
  width: number;
  height: number;
  warnings: string[];
  mustFix: string[];
  advice: string[];
}

interface Refused {
  ok: false;
  errors: string[];
  warnings: string[];
}

/** One case of the suite: a spec in a file, or one of `cases.json` by its id. */
export interface Case {
  id: string;
  /** Why the case is in the suite, for the cases written for it. */
  about?: string;
  /** A file under the package, read as text: JSON, or a reply that holds JSON. */
  file?: string;
  /** The id of an entry of `cases.json`. */
  case?: string;
  expect: Expectation;
}

/** What is expected of a case. */
export interface Expectation {
  /** What any reader of the format must match. */
  must: Must;
  /** What this engine does besides: held to it here, and not asked of another implementation. */
  engine: EngineOnly;
}

export interface Must {
  outcome: "drawn" | "refused";
  /** Whether the spec as written (parsed, before anything is mended or respelt) is valid against the schema; null when it is not JSON. */
  validAsWritten: boolean | null;
  /** How many slips in the JSON were mended before it was read. */
  repairs: number;
  /** Where each message that refuses the spec, or says the picture has to be fixed, is about: the text before its first colon. */
  errors?: string[];
  mustFix?: string[];
  /** Whether the strict form of the spec draws the picture the spec does. Always true: a case fails when it is not. */
  strictFormDrawsTheSame?: boolean;
  /** What the picture means, counted: see `Probes`. */
  probes?: Probes;
  /** For the cases written for the suite: the spec in the format's own form. */
  normalised?: Record<string, unknown>;
}

/** What was read from the spec and what can be seen in the picture, as counts: a change of meaning changes one. */
export interface Probes {
  /** How many things of each kind the reader read, by the format's own words: `nodes.decision`, `edges.async`, `parts.ellipse`. */
  read: Record<string, number>;
  /** How many of the spec's labels are in the picture whole, and how many it has. */
  labels: [drawn: number, written: number];
  /** How many lines of the picture are dashed or dotted. */
  dashed: number;
  /** How many arrowheads the picture has: filled ones and open ones. */
  arrowheads: [filled: number, open: number];
  /** For a few labels, where in the picture each is written: across and down, as shares of its width and height. */
  where: Record<string, [number, number]>;
}

export interface EngineOnly {
  /** Where each warning and each note of advice is about. */
  warnings: string[];
  advice?: string[];
  /** Width and height of the figure in px, at the suite's width. */
  size?: [number, number];
  /** How many pieces of text the figure has, and how many elements in all. */
  texts?: number;
  elements?: number;
  /** Whether writing the spec in the format's own form changed anything but adding the version. */
  normalise?: "unchanged" | "changed";
}

export interface Suite {
  format: number;
  /** The width every case is drawn for, in px. */
  width: number;
  tolerance: { sizePx: number; sizeShare: number; elementsShare: number; whereShare: number };
  cases: Case[];
}

const HERE = new URL("./", import.meta.url);
const PACKAGE = new URL("../", import.meta.url);
const WIDTH = 680;
const TOLERANCE = { sizePx: 2, sizeShare: 0.02, elementsShare: 0.1, whereShare: 0.15 };

interface Written {
  id: string;
  about: string;
  spec?: unknown;
  text?: string;
}

function writtenCases(): Written[] {
  return JSON.parse(readFileSync(new URL("cases.json", HERE), "utf8")) as Written[];
}

/** The input of a case as the engine is given it: the file's text, a case's text, or a case's spec. */
export function inputOf(one: Pick<Case, "file" | "case">, written: readonly Written[]): unknown {
  if (one.file !== undefined) return readFileSync(new URL(one.file, PACKAGE), "utf8");
  const found = written.find((entry) => entry.id === one.case);
  if (found === undefined) throw new Error(`cases.json has no case "${one.case}"`);
  return found.text ?? found.spec;
}

/** Where a message is about: what stands before its first colon. */
function whereOf(message: string): string {
  const colon = message.indexOf(": ");
  if (colon < 0) return message;
  return message.slice(0, colon);
}

function wheres(messages: readonly string[]): string[] {
  return messages.map(whereOf).sort();
}

function parsed(input: unknown): { value: unknown } | undefined {
  if (typeof input !== "string") return { value: input };
  try {
    return { value: JSON.parse(input) };
  } catch {
    return undefined;
  }
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  const bag = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(bag).sort()) out[key] = sorted(bag[key]);
  return out;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

type Bag = Record<string, unknown>;

function isBag(value: unknown): value is Bag {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(read: Record<string, number>, what: string): void {
  read[what] = (read[what] ?? 0) + 1;
}

/** The lists of a spec whose entries are counted, and the key that says what kind each entry is. */
const COUNTED: Record<string, string | undefined> = {
  nodes: "kind",
  edges: "kind",
  groups: undefined,
  participants: "kind",
  messages: "kind",
  series: undefined,
  slices: undefined,
  functions: undefined,
  flows: undefined,
  panels: undefined,
  vectors: undefined,
  lines: undefined,
  points: undefined,
  angles: undefined,
  dims: "measure",
  steps: undefined,
};

const SHAPES = ["blob", "poly", "path", "ellipse", "rect", "capsule", "ring", "sector", "band", "tube", "tree", "link", "box", "sphere", "hemisphere", "cylinder", "cone", "frustum", "prism", "pyramid", "wedge", "plane", "extrude", "revolve"];

/** What the strict form of a spec holds, counted by kind, and every label it has. */
function readOf(spec: Bag): { read: Record<string, number>; labels: string[] } {
  const read: Record<string, number> = {};
  const labels: string[] = [];
  const walk = (value: unknown, list: string): void => {
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, list);
      return;
    }
    if (!isBag(value)) return;
    if (list === "parts" || list === "solids") {
      const shape = SHAPES.find((name) => value[name] !== undefined) ?? "none";
      count(read, `${list}.${shape}`);
    } else if (list in COUNTED) {
      const by = COUNTED[list];
      const kind = by === undefined ? undefined : value[by];
      // A message with no ends is a note; anything else with no kind is the usual kind.
      const usual = list === "messages" && value["from"] === undefined ? "note" : "usual";
      count(read, `${list}.${typeof kind === "string" ? kind : usual}`);
    }
    if (typeof value["label"] === "string" && value["label"] !== "" && list !== "steps") labels.push(value["label"]);
    for (const [key, entry] of Object.entries(value)) if (Array.isArray(entry)) walk(entry, key);
  };
  walk(spec, "");
  return { read, labels };
}

/** The text of a picture, piece by piece, with where each piece is written. */
function textsOf(svg: string): { text: string; x: number; y: number }[] {
  const texts: { text: string; x: number; y: number }[] = [];
  for (const match of svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]*)<\/text>/g)) {
    texts.push({ text: unescaped(match[3] ?? ""), x: Number(match[1]), y: Number(match[2]) });
  }
  return texts;
}

function unescaped(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

function squeezed(text: string): string {
  return text.replace(/\s+/g, "");
}

/** The most labels whose place in the picture is recorded. */
const PLACED = 4;

/** What a drawn picture shows of what its spec said, as counts and places: see `Probes`. */
export function probesOf(spec: Bag, svg: string, width: number, height: number): Probes {
  const { read, labels } = readOf(spec);
  const texts = textsOf(svg);
  // A label may be wrapped over several pieces of text: it is in the picture when its letters are, in order.
  const all = squeezed(texts.map((piece) => piece.text).join(""));
  const drawn = labels.filter((label) => all.includes(squeezed(label)));
  const where: Record<string, [number, number]> = {};
  for (const label of drawn) {
    if (Object.keys(where).length >= PLACED) break;
    const first = squeezed(label);
    const piece = texts.find((one) => one.text !== "" && first.startsWith(squeezed(one.text)));
    if (piece === undefined || label === "__proto__") continue;
    where[label] = [Math.round((piece.x / width) * 100) / 100, Math.round((piece.y / height) * 100) / 100];
  }
  const filled = (svg.match(/z" fill="(#[0-9A-Fa-f]+)" stroke="\1" stroke-width="1" stroke-linejoin="round"\/>/g) ?? []).length;
  const open = (svg.match(/" fill="none" stroke="#[0-9A-Fa-f]+" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"\/>/g) ?? []).length;
  return { read, labels: [drawn.length, labels.length], dashed: (svg.match(/stroke-dasharray="/g) ?? []).length, arrowheads: [filled, open], where };
}

/** What an engine does with one input, as the suite records it. */
export function observe(engine: Engine, input: unknown, keepNormalised: boolean): Expectation {
  const asWritten = parsed(input);
  const validAsWritten = asWritten === undefined ? null : engine.checkSpec(asWritten.value).length === 0;
  const result = engine.renderFigure(input, { maxWidth: WIDTH, id: "c" });
  const repairs = result.warnings.filter((warning) => warning.startsWith("spec: repaired")).length;
  if (!result.ok) return { must: { outcome: "refused", validAsWritten, repairs, errors: wheres(result.errors) }, engine: { warnings: wheres(result.warnings) } };
  const normalised = engine.normalise(input);
  if (!normalised.ok) throw new Error("a spec that is drawn has a form in the format");
  const strict = engine.renderFigure(normalised.spec, { maxWidth: WIDTH, id: "c" });
  const must: Must = {
    outcome: "drawn",
    validAsWritten,
    repairs,
    mustFix: wheres(result.mustFix),
    strictFormDrawsTheSame: strict.ok && strict.svg === result.svg,
    probes: probesOf(normalised.spec, result.svg, result.width, result.height),
  };
  if (keepNormalised) must.normalised = normalised.spec;
  const unchanged = asWritten !== undefined && sameJson(normalised.spec, { version: 1, ...(asWritten.value as object) });
  const only: EngineOnly = {
    warnings: wheres(result.warnings),
    advice: wheres(result.advice),
    size: [result.width, result.height],
    texts: (result.svg.match(/<text[ >]/g) ?? []).length,
    elements: (result.svg.match(/<[a-zA-Z]/g) ?? []).length,
    normalise: unchanged ? "unchanged" : "changed",
  };
  return { must, engine: only };
}

/** Every case there is, in the suite's order: the examples, the specs models wrote, then the cases written for it. */
function allCases(): Pick<Case, "id" | "about" | "file" | "case">[] {
  const cases: Pick<Case, "id" | "about" | "file" | "case">[] = [];
  for (const folder of ["examples/", "examples/motion/", "examples/live/", "examples/live3d/"]) {
    for (const name of readdirSync(new URL(folder, PACKAGE)).sort()) {
      if (!name.endsWith(".json") && !name.endsWith(".txt")) continue;
      cases.push({ id: `${folder.replace("examples/", "") || "example/"}${name.replace(/\.(json|txt)$/, "")}`, file: folder + name });
    }
  }
  for (const written of writtenCases()) cases.push({ id: `case/${written.id}`, about: written.about, case: written.id });
  return cases;
}

export function recordSuite(engine: Engine): Suite {
  const written = writtenCases();
  const cases = allCases().map((one) => ({ ...one, expect: observe(engine, inputOf(one, written), one.case !== undefined) }));
  return { format: 1, width: WIDTH, tolerance: TOLERANCE, cases };
}

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function near(expected: number, actual: number, px: number, share: number): boolean {
  return Math.abs(expected - actual) <= Math.max(px, expected * share);
}

type Say = (what: string, want: unknown, got: unknown) => void;

function probeDifferences(expected: Probes, actual: Probes | undefined, tolerance: Suite["tolerance"], say: Say): void {
  if (actual === undefined) return say("probes", expected, actual);
  if (!sameJson(expected.read, actual.read)) say("what was read", expected.read, actual.read);
  if (!sameJson(expected.labels, actual.labels)) say("labels drawn", expected.labels, actual.labels);
  if (expected.dashed !== actual.dashed) say("dashed lines", expected.dashed, actual.dashed);
  if (!sameJson(expected.arrowheads, actual.arrowheads)) say("arrowheads", expected.arrowheads, actual.arrowheads);
  for (const [label, [across, down]] of Object.entries(expected.where)) {
    const got = actual.where[label];
    const near = got !== undefined && Math.abs(got[0] - across) <= tolerance.whereShare && Math.abs(got[1] - down) <= tolerance.whereShare;
    if (!near) say(`where "${label}" is`, [across, down], got);
  }
}

/**
 * How what an engine did differs from what the suite expects of a case; nothing when it conforms. With
 * `mustOnly`, only what any implementation must match is compared.
 */
export function differences(expected: Expectation, actual: Expectation, tolerance: Suite["tolerance"], mustOnly = false): string[] {
  const out: string[] = [];
  const say: Say = (what, want, got) => {
    out.push(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const want = expected.must;
  const got = actual.must;
  if (want.outcome !== got.outcome) say("outcome", want.outcome, got.outcome);
  if (want.validAsWritten !== got.validAsWritten) say("valid as written", want.validAsWritten, got.validAsWritten);
  if (want.repairs !== got.repairs) say("repairs", want.repairs, got.repairs);
  for (const list of ["mustFix", "errors"] as const) {
    if (!sameList(want[list], got[list])) say(list, want[list] ?? [], got[list] ?? []);
  }
  if (want.outcome === "drawn" && got.outcome === "drawn") {
    if (got.strictFormDrawsTheSame !== true) say("the strict form draws the same", true, got.strictFormDrawsTheSame);
    if (want.probes !== undefined) probeDifferences(want.probes, got.probes, tolerance, say);
    if (want.normalised !== undefined && !sameJson(want.normalised, got.normalised)) say("normalised", want.normalised, got.normalised);
  }
  if (mustOnly || want.outcome !== got.outcome) return out;
  const mine = expected.engine;
  const theirs = actual.engine;
  for (const list of ["warnings", "advice"] as const) {
    if (!sameList(mine[list], theirs[list])) say(list, mine[list] ?? [], theirs[list] ?? []);
  }
  if (want.outcome !== "drawn") return out;
  const [width, height] = mine.size ?? [0, 0];
  const [gotWidth, gotHeight] = theirs.size ?? [0, 0];
  if (!near(width, gotWidth, tolerance.sizePx, tolerance.sizeShare) || !near(height, gotHeight, tolerance.sizePx, tolerance.sizeShare)) say("size", mine.size, theirs.size);
  if (mine.texts !== theirs.texts) say("texts", mine.texts, theirs.texts);
  if (!near(mine.elements ?? 0, theirs.elements ?? 0, 0, tolerance.elementsShare)) say("elements", mine.elements, theirs.elements);
  if (mine.normalise !== theirs.normalise) say("normalise", mine.normalise, theirs.normalise);
  return out;
}

export function readSuite(): Suite {
  return JSON.parse(readFileSync(new URL("suite.json", HERE), "utf8")) as Suite;
}

/** Runs every case of the suite with `engine`: for each case that does not conform, what differs. */
export function runSuite(engine: Engine, suite: Suite = readSuite(), mustOnly = false): { id: string; differences: string[] }[] {
  const written = writtenCases();
  const failed: { id: string; differences: string[] }[] = [];
  for (const one of suite.cases) {
    const actual = observe(engine, inputOf(one, written), one.expect.must.normalised !== undefined);
    const found = differences(one.expect, actual, suite.tolerance, mustOnly);
    if (found.length > 0) failed.push({ id: one.id, differences: found });
  }
  return failed;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf("--engine");
  const module = at >= 0 && args[at + 1] !== undefined ? pathToFileURL(args[at + 1]!).href : new URL("../src/index.ts", import.meta.url).href;
  const engine = (await import(module)) as Engine;
  if (args.includes("--write")) {
    const suite = recordSuite(engine);
    writeFileSync(new URL("suite.json", HERE), JSON.stringify(suite, null, 1) + "\n");
    console.log(`suite.json: ${suite.cases.length} cases recorded`);
    return;
  }
  const suite = readSuite();
  // Another build is held to what any implementation must match; this one, to everything.
  const failed = runSuite(engine, suite, args.includes("--must-only"));
  for (const one of failed) console.log(`${one.id}\n  ${one.differences.join("\n  ")}`);
  console.log(`${suite.cases.length - failed.length} of ${suite.cases.length} cases conform`);
  if (failed.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
