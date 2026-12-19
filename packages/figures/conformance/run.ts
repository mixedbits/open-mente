/**
 * The conformance suite's runner. `suite.json` lists every case with what is expected of it; this draws each case
 * with an engine and compares.
 *
 *   node conformance/run.ts                    check this package's engine against suite.json
 *   node conformance/run.ts --engine ./x.ts    check another build: a module with the three functions below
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

export interface Expectation {
  outcome: "drawn" | "refused";
  /** Whether the spec as written (parsed, before anything is mended or respelt) is valid against the schema; null when it is not JSON. */
  validAsWritten: boolean | null;
  /** How many slips in the JSON were mended before it was read. */
  repairs: number;
  /** Where each message is about: the text before its first colon. */
  warnings: string[];
  mustFix?: string[];
  advice?: string[];
  errors?: string[];
  /** Width and height of the figure in px, at the suite's width. */
  size?: [number, number];
  /** How many pieces of text the figure has, and how many elements in all. */
  texts?: number;
  elements?: number;
  /** Whether writing the spec in the format's own form changed anything but adding the version. */
  normalise?: "unchanged" | "changed";
  /** For the cases written for the suite: the spec in the format's own form. */
  normalised?: Record<string, unknown>;
}

export interface Suite {
  format: number;
  /** The width every case is drawn for, in px. */
  width: number;
  tolerance: { sizePx: number; sizeShare: number; elementsShare: number };
  cases: Case[];
}

const HERE = new URL("./", import.meta.url);
const PACKAGE = new URL("../", import.meta.url);
const WIDTH = 680;
const TOLERANCE = { sizePx: 2, sizeShare: 0.02, elementsShare: 0.1 };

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

/** What an engine does with one input, as the suite records it. */
export function observe(engine: Engine, input: unknown, keepNormalised: boolean): Expectation {
  const asWritten = parsed(input);
  const validAsWritten = asWritten === undefined ? null : engine.checkSpec(asWritten.value).length === 0;
  const result = engine.renderFigure(input, { maxWidth: WIDTH, id: "c" });
  const repairs = result.warnings.filter((warning) => warning.startsWith("spec: repaired")).length;
  if (!result.ok) return { outcome: "refused", validAsWritten, repairs, warnings: wheres(result.warnings), errors: wheres(result.errors) };
  const expectation: Expectation = {
    outcome: "drawn",
    validAsWritten,
    repairs,
    warnings: wheres(result.warnings),
    mustFix: wheres(result.mustFix),
    advice: wheres(result.advice),
    size: [result.width, result.height],
    texts: (result.svg.match(/<text[ >]/g) ?? []).length,
    elements: (result.svg.match(/<[a-zA-Z]/g) ?? []).length,
  };
  const normalised = engine.normalise(input);
  if (!normalised.ok) throw new Error("a spec that is drawn has a form in the format");
  const unchanged = asWritten !== undefined && sameJson(normalised.spec, { version: 1, ...(asWritten.value as object) });
  expectation.normalise = unchanged ? "unchanged" : "changed";
  if (keepNormalised) expectation.normalised = normalised.spec;
  return expectation;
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

/** How what an engine did differs from what the suite expects of a case; nothing when it conforms. */
export function differences(expected: Expectation, actual: Expectation, tolerance: Suite["tolerance"]): string[] {
  const out: string[] = [];
  const say = (what: string, want: unknown, got: unknown): void => {
    out.push(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  if (expected.outcome !== actual.outcome) say("outcome", expected.outcome, actual.outcome);
  if (expected.validAsWritten !== actual.validAsWritten) say("valid as written", expected.validAsWritten, actual.validAsWritten);
  if (expected.repairs !== actual.repairs) say("repairs", expected.repairs, actual.repairs);
  for (const list of ["warnings", "mustFix", "advice", "errors"] as const) {
    if (!sameList(expected[list], actual[list])) say(list, expected[list] ?? [], actual[list] ?? []);
  }
  if (expected.outcome !== "drawn" || actual.outcome !== "drawn") return out;
  const [width, height] = expected.size ?? [0, 0];
  const [gotWidth, gotHeight] = actual.size ?? [0, 0];
  if (!near(width, gotWidth, tolerance.sizePx, tolerance.sizeShare) || !near(height, gotHeight, tolerance.sizePx, tolerance.sizeShare)) say("size", expected.size, actual.size);
  if (expected.texts !== actual.texts) say("texts", expected.texts, actual.texts);
  if (!near(expected.elements ?? 0, actual.elements ?? 0, 0, tolerance.elementsShare)) say("elements", expected.elements, actual.elements);
  if (expected.normalise !== actual.normalise) say("normalise", expected.normalise, actual.normalise);
  if (expected.normalised !== undefined && !sameJson(expected.normalised, actual.normalised)) say("normalised", expected.normalised, actual.normalised);
  return out;
}

export function readSuite(): Suite {
  return JSON.parse(readFileSync(new URL("suite.json", HERE), "utf8")) as Suite;
}

/** Runs every case of the suite with `engine`: for each case that does not conform, what differs. */
export function runSuite(engine: Engine, suite: Suite = readSuite()): { id: string; differences: string[] }[] {
  const written = writtenCases();
  const failed: { id: string; differences: string[] }[] = [];
  for (const one of suite.cases) {
    const actual = observe(engine, inputOf(one, written), one.expect.normalised !== undefined);
    const found = differences(one.expect, actual, suite.tolerance);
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
  const failed = runSuite(engine, suite);
  for (const one of failed) console.log(`${one.id}\n  ${one.differences.join("\n  ")}`);
  console.log(`${suite.cases.length - failed.length} of ${suite.cases.length} cases conform`);
  if (failed.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
