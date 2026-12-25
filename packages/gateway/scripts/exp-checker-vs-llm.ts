/**
 * Experiment (not for merging): what would it cost to drop the math checker and ask the app's configured
 * grader model to check instead? Runs each sample job through the checker the desktop app ships and,
 * unless --checker-only, once through the grader model's chain (as `jsonCall` does for the multiple-choice
 * answer-key check), then writes tokens, cost, latency and agreement to docs/experiments/checker-vs-llm.json.
 *
 *   OPENMENTE_HOME=<scratch dir holding only credentials.json>  \
 *   EXP_CONFIG_DIR=<dir holding a copy of openmente.json5>        \
 *   EXP_APP=<path to OpenMente.app>                               \
 *   node scripts/exp-checker-vs-llm.ts [--checker-only]
 *
 * The jobs are generic math written for this experiment or taken from the gateway's own tests
 * (verify/verifier.test.ts, verify/science.test.ts); no learner data.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { loadConfig } from "../src/config.ts";
import { chainFor, createStreamer } from "../src/models/runtime.ts";
import { jsonCall } from "../src/session/llm.ts";
import { BUILTIN_PRICES } from "../src/usage/prices.ts";
import { setUsageRecorder, type ModelCallRecord } from "../src/usage/scope.ts";
import { Verifier } from "../src/verify/verifier.ts";

/** Stop asking the model once this much has been spent (the experiment's budget is about $3). */
const HARD_CAP_USD = 2.5;

type Kind = "lesson example proof" | "check question proof" | "practice item proof" | "choice proof" | "grading" | "science" | "code";

interface Job {
  id: string;
  kind: Kind;
  /** What is right, worked out by hand: the item/answer is correct (true) or not (false), by the app's rules (a balanced equation not in simplest form is accepted, as om_grade_balance does). */
  truth: boolean;
  /** One or more checker calls; the job passes when every call passes. */
  checker: { fn: Parameters<Verifier["call"]>[0]; args: unknown[]; pass: (r: any) => boolean }[];
  /** The request the model would get instead. */
  prompt: string;
}

const proofAsk =
  'Work the problem out yourself first; do not trust the stated answer. The stated answer is correct only if it equals yours (an equivalent form, or a rounding the problem allows, counts). Reply ONLY with JSON in a ```json code block: {"correct": true|false, "value": "<your own answer>"}';
const gradeAsk =
  'The expected answer has been proved right. Decide whether the learner\'s answer is mathematically the same (equivalent forms count; a number within the stated relative tolerance counts; if a unit is written it must be the right one). Reply ONLY with JSON in a ```json code block: {"correct": true|false, "value": "<the learner\'s answer as you read it>"}';

const proof = (problem: string, answer: string, steps?: string) =>
  `Check this ${steps ? "worked example" : "problem's answer key"}.\n\nProblem: ${problem}\n${steps ? `Worked steps: ${steps}\n` : ""}Stated answer: ${answer}\n\n${proofAsk}`;
const grade = (problem: string, expected: string, learner: string, tolerance: string) =>
  `Grade a learner's answer.\n\nProblem: ${problem}\nExpected answer: ${expected}\nRelative tolerance: ${tolerance}\nLearner's answer: ${learner}\n\n${gradeAsk}`;

const okCheck = (r: { ok: boolean }) => r.ok;
const okGrade = (r: { correct: boolean }) => r.correct;
const EXACT = 1e-9;
const exprCheck = (check: string, answer: string, vars: string[], rel = EXACT) => ({ fn: "om_check" as const, args: ["expression", check, answer, vars, rel, EXACT], pass: okCheck });
const numCheck = (check: string, answer: string, rel = EXACT) => ({ fn: "om_check" as const, args: ["numeric", check, answer, [], rel, EXACT], pass: okCheck });
const gradeCall = (kind: string, resp: string, expected: string, vars: string[], rel: number, check: string | null = null) => ({
  fn: "om_grade" as const,
  args: [kind, resp, expected, vars, rel, EXACT, check],
  pass: okGrade,
});
/** A multiple-choice proof as verifyMathChoice does it: the keyed value equals the check, no other value does. */
const choiceCalls = (check: string, values: string[], correct: number, vars: string[]) =>
  values.map((v, i) => ({ fn: "om_check" as const, args: [vars.length ? "expression" : "numeric", check, v, vars, EXACT, EXACT], pass: (r: { ok: boolean }) => (i === correct ? r.ok : !r.ok) }));
const choicePrompt = (question: string, options: string[], keyed: number) =>
  `Check this multiple-choice question's key.\n\nQuestion: ${question}\n${options.map((o, k) => `  ${k}) ${o}`).join("\n")}\nKeyed answer: ${keyed}\n\nWork it out yourself. The question is valid only if the keyed option is correct and no other option is also correct. Reply ONLY with JSON in a \`\`\`json code block: {"correct": true|false, "value": "<indexes of every correct option>"}`;

const JOBS: Job[] = [
  // Lesson worked examples (lesson-prove.ts: om_check "expression", exact).
  { id: "ex-product-rule", kind: "lesson example proof", truth: true, checker: [exprCheck("diff(x**3*sin(x), x)", "3x^2 sin(x) + x^3 cos(x)", ["x"])], prompt: proof("Differentiate f(x) = x^3 sin(x).", "3x^2 sin(x) + x^3 cos(x)", "Product rule: (x^3)' sin x + x^3 (sin x)' = 3x^2 sin x + x^3 cos x.") },
  { id: "ex-definite-integral", kind: "lesson example proof", truth: true, checker: [exprCheck("integrate(sin(x)**2, (x, 0, pi))", "pi/2", [])], prompt: proof("Evaluate the integral of sin^2(x) from 0 to pi.", "pi/2", "sin^2 x = (1 - cos 2x)/2, so the integral is [x/2 - sin(2x)/4] from 0 to pi = pi/2.") },
  { id: "ex-quadratic", kind: "lesson example proof", truth: true, checker: [exprCheck("solve(x**2 - 5*x + 6, x)", "x = 2, x = 3", ["x"])], prompt: proof("Solve x^2 - 5x + 6 = 0.", "x = 2, x = 3", "Factor: (x - 2)(x - 3) = 0.") },
  { id: "ex-chain-rule-wrong", kind: "lesson example proof", truth: false, checker: [exprCheck("diff(sin(x**2), x)", "cos(x^2)", ["x"])], prompt: proof("Differentiate f(x) = sin(x^2).", "cos(x^2)", "The derivative of sin is cos, so f'(x) = cos(x^2).") },
  { id: "ex-by-parts-wrong", kind: "lesson example proof", truth: false, checker: [exprCheck("integrate(x*exp(x), (x, 0, 1))", "2e - 1", [])], prompt: proof("Evaluate the integral of x e^x from 0 to 1.", "2e - 1", "By parts with u = x, dv = e^x dx: x e^x + e^x evaluated from 0 to 1 gives (e + e) - (0 + 1) = 2e - 1.") },
  { id: "ex-simplify", kind: "lesson example proof", truth: true, checker: [exprCheck("simplify((x**2 - 1)/(x - 1))", "x + 1", ["x"])], prompt: proof("Simplify (x^2 - 1)/(x - 1) for x != 1.", "x + 1", "x^2 - 1 = (x - 1)(x + 1); cancel x - 1.") },

  // Lesson check questions (lesson-prove.ts: om_check "expression", a rounding within 1e-3).
  { id: "cq-compound-interest", kind: "check question proof", truth: true, checker: [exprCheck("1000*Rational(105, 100)**10", "1628.89", [], 1e-3)], prompt: proof("$1000 is invested at 5% interest compounded yearly. What is it worth after 10 years, to the cent?", "$1628.89") },
  { id: "cq-circle-area-wrong", kind: "check question proof", truth: false, checker: [exprCheck("pi*3**2", "18.85", [], 1e-3)], prompt: proof("What is the area of a circle of radius 3, to two decimal places?", "18.85") },
  { id: "cq-derivative-at-point", kind: "check question proof", truth: true, checker: [exprCheck("diff(x**2*exp(x), x).subs(x, 1)", "8.15", [], 1e-3)], prompt: proof("For f(x) = x^2 e^x, find f'(1) to two decimal places.", "8.15") },

  // Practice items (packs/math/pack.ts verifyItem: om_check with the item's tolerance, or exact).
  { id: "pr-sqrt-tolerance", kind: "practice item proof", truth: true, checker: [numCheck("sqrt(50)", "7.07", 0.01)], prompt: proof("Find sqrt(50) to two decimal places (answers within 1% accepted).", "7.07") },
  { id: "pr-discount-tax-wrong", kind: "practice item proof", truth: false, checker: [numCheck("80*Rational(85, 100)*Rational(108, 100)", "74.40", EXACT)], prompt: proof("An $80 jacket is discounted 15%, then 8% sales tax is added to the discounted price. What is the final price?", "$74.40") },
  { id: "pr-log-derivative", kind: "practice item proof", truth: true, checker: [exprCheck("diff(log(x**2 + 1), x)", "2x/(x^2 + 1)", ["x"])], prompt: proof("Differentiate ln(x^2 + 1).", "2x/(x^2 + 1)") },
  { id: "pr-partial-fractions", kind: "practice item proof", truth: true, checker: [exprCheck("apart(1/(x*(x + 1)))", "1/x - 1/(x + 1)", ["x"])], prompt: proof("Decompose 1/(x(x + 1)) into partial fractions.", "1/x - 1/(x + 1)") },
  { id: "pr-normal-prob", kind: "practice item proof", truth: true, checker: [numCheck("Prob(Normal('X', 100, 15) < 130)", "0.9772", 1e-3)], prompt: proof("IQ scores are normal with mean 100 and standard deviation 15. What fraction score below 130? Give 4 decimal places.", "0.9772") },
  { id: "pr-binomial-variance-wrong", kind: "practice item proof", truth: false, checker: [numCheck("variance(Binomial('B', 20, Rational(3, 10)))", "6", EXACT)], prompt: proof("X is binomial with n = 20 and p = 0.3. What is Var(X)?", "6") },
  { id: "pr-binomial-exact", kind: "practice item proof", truth: true, checker: [numCheck("Prob(Eq(Binomial('B', 10, Rational(1, 2)), 5))", "0.246", 1e-3)], prompt: proof("A fair coin is flipped 10 times. What is the probability of exactly 5 heads, to 3 decimal places?", "0.246") },

  // Multiple choice (verifyMathChoice: one om_check per option).
  { id: "ch-valid", kind: "choice proof", truth: true, checker: choiceCalls("diff(exp(2*x), x)", ["2*exp(2*x)", "exp(2*x)", "2*x*exp(2*x - 1)", "exp(2*x)/2"], 0, ["x"]), prompt: choicePrompt("What is the derivative of e^(2x)?", ["2e^(2x)", "e^(2x)", "2x e^(2x - 1)", "e^(2x)/2"], 0) },
  { id: "ch-two-correct", kind: "choice proof", truth: false, checker: choiceCalls("sin(2*x)", ["2*sin(x)*cos(x)", "sin(x)*cos(x)", "2*sin(x)", "(sin(x) + cos(x))**2 - 1"], 0, ["x"]), prompt: choicePrompt("Which expression equals sin(2x)?", ["2 sin(x) cos(x)", "sin(x) cos(x)", "2 sin(x)", "(sin(x) + cos(x))^2 - 1"], 0) },

  // Grading a learner's answer (gradeMathItem: om_grade).
  { id: "gr-expanded-form", kind: "grading", truth: true, checker: [gradeCall("expression", "(x+1)^2", "x^2 + 2x + 1", ["x"], EXACT)], prompt: grade("Expand (x + 1)^2.", "x^2 + 2x + 1", "(x+1)^2", "exact") },
  { id: "gr-missing-term", kind: "grading", truth: false, checker: [gradeCall("expression", "x^2 + 1", "x^2 + 2x + 1", ["x"], EXACT)], prompt: grade("Expand (x + 1)^2.", "x^2 + 2x + 1", "x^2 + 1", "exact") },
  { id: "gr-close-number", kind: "grading", truth: false, checker: [gradeCall("numeric", "0.7", "0.75", [], 1e-6)], prompt: grade("What is 3/4 as a decimal?", "0.75", "0.7", "1e-6") },
  { id: "gr-sign-error", kind: "grading", truth: false, checker: [gradeCall("expression", "y = 12x + 16", "12*x - 16", ["x"], EXACT)], prompt: grade("Find the tangent line to y = x^3 at x = 2.", "12x - 16", "y = 12x + 16", "exact") },
  { id: "gr-radians-for-degrees", kind: "grading", truth: true, checker: [gradeCall("numeric", "0.785", "45°", [], 1e-3, "pi/4")], prompt: grade("What angle has tangent 1 (between 0 and 90 degrees)?", "45°", "0.785", "1e-3") },
  { id: "gr-wrong-unit", kind: "grading", truth: false, checker: [gradeCall("numeric", "20 cm", "20 cm^2", [], 1e-6, "4*5*cm**2")], prompt: grade("A rectangle is 4 cm by 5 cm. What is its area?", "20 cm^2", "20 cm", "1e-6") },
  { id: "gr-fraction-for-percent", kind: "grading", truth: true, checker: [gradeCall("numeric", "1/2", "50%", [], 1e-6, "Rational(1, 2)")], prompt: grade("What share of a fair coin's flips land heads?", "50%", "1/2", "1e-6") },

  // Science (packs/science/pack.ts: quantities with units, balanced equations).
  { id: "sci-free-fall", kind: "science", truth: true, checker: [{ fn: "om_check_quantity", args: ["sqrt(2*20*meter/(9.8*meter/second**2))", "2.02 s", 0.01], pass: okCheck }], prompt: proof("A stone is dropped from 20 m (g = 9.8 m/s^2, no air resistance). How long does it take to land? Answers within 1% accepted.", "2.02 s") },
  { id: "sci-free-fall-wrong-unit", kind: "science", truth: false, checker: [{ fn: "om_check_quantity", args: ["sqrt(2*20*meter/(9.8*meter/second**2))", "2.02 m", 0.01], pass: okCheck }], prompt: proof("A stone is dropped from 20 m (g = 9.8 m/s^2, no air resistance). How long does it take to land? Answers within 1% accepted.", "2.02 m") },
  { id: "sci-grade-ms", kind: "science", truth: true, checker: [{ fn: "om_grade_quantity", args: ["2020 ms", "2.02 s", 0.01, null], pass: okGrade }], prompt: grade("A stone is dropped from 20 m (g = 9.8 m/s^2). How long does it take to land?", "2.02 s", "2020 ms", "1%") },
  { id: "sci-grade-sci-notation", kind: "science", truth: true, checker: [{ fn: "om_grade_quantity", args: ["3.0 x 10^8 m/s", "299792458 m/s", 0.01, null], pass: okGrade }], prompt: grade("What is the speed of light in vacuum?", "299792458 m/s", "3.0 x 10^8 m/s", "1%") },
  { id: "sci-balance-not-simplest", kind: "science", truth: true, checker: [{ fn: "om_grade_balance", args: [["H2", "O2"], ["H2O"], "4 2 4"], pass: okGrade }], prompt: grade("Balance H2 + O2 -> H2O: give the coefficients in order (any balanced set of positive whole numbers is accepted).", "2, 1, 2", "4 2 4", "exact") },

  // Code (packs/math/pack.ts verifyItem for code items, lesson-prove.ts for programming examples: om_run_code).
  {
    id: "code-reference-passes",
    kind: "code",
    truth: true,
    checker: [{ fn: "om_run_code", args: ["def fact(n):\n    out = 1\n    for k in range(2, n + 1):\n        out *= k\n    return out\n", "assert fact(0) == 1\nassert fact(1) == 1\nassert fact(5) == 120\nassert fact(10) == 3628800"], pass: (r: { passed: number; total: number; error?: string }) => !r.error && r.passed === r.total }],
    prompt:
      'Would every test pass when this Python runs?\n\nCode:\ndef fact(n):\n    out = 1\n    for k in range(2, n + 1):\n        out *= k\n    return out\n\nTests:\nassert fact(0) == 1\nassert fact(1) == 1\nassert fact(5) == 120\nassert fact(10) == 3628800\n\nTrace it carefully. Reply ONLY with JSON in a ```json code block: {"correct": true|false, "value": "<tests passed>/<total>"}',
  },
  {
    id: "code-off-by-one",
    kind: "code",
    truth: false,
    checker: [{ fn: "om_run_code", args: ["def total(n):\n    return sum(range(n))\n", "assert total(1) == 1\nassert total(4) == 10\nassert total(0) == 0"], pass: (r: { passed: number; total: number; error?: string }) => !r.error && r.passed === r.total }],
    prompt:
      'Would every test pass when this Python runs?\n\nCode:\ndef total(n):\n    return sum(range(n))\n\nTests:\nassert total(1) == 1\nassert total(4) == 10\nassert total(0) == 0\n\nTrace it carefully. Reply ONLY with JSON in a ```json code block: {"correct": true|false, "value": "<tests passed>/<total>"}',
  },
];

const SYSTEM = "You are a careful mathematics and science checker for a tutoring app. You verify answers exactly and never assume a stated answer is right.";
const ReplySchema = z.object({ correct: z.boolean(), value: z.coerce.string() });

/**
 * USD for one call at the provider's list price, from the gateway's built-in table (usage/prices.ts, checked against
 * the provider's published price page; for the configured model: $4 per million input tokens, $20 output, $0.20
 * cache reads, $5 cache writes).
 */
function costOf(r: ModelCallRecord): number {
  const p = BUILTIN_PRICES[r.provider]?.[r.model];
  if (!p) throw new Error(`no built-in price for ${r.provider}/${r.model}`);
  return (r.input * p.input + r.output * p.output + r.cacheRead * p.cacheRead + r.cacheWrite * p.cacheWrite) / 1e6;
}

async function runChecker(v: Verifier, job: Job) {
  const t0 = performance.now();
  const raw: unknown[] = [];
  let pass = true;
  for (const c of job.checker) {
    const r = await v.call(c.fn, c.args);
    raw.push(r);
    if (!c.pass(r)) pass = false;
  }
  return { pass, ms: performance.now() - t0, calls: job.checker.length, raw };
}

async function main() {
  const checkerOnly = process.argv.includes("--checker-only");
  const app = process.env.EXP_APP;
  if (!app) throw new Error("Set EXP_APP to the built OpenMente.app");
  const verifier = new Verifier({ checkerDir: join(app, "Contents/Resources/checker"), checkerBin: join(app, "Contents/MacOS/openmente-checker") });

  const coldStart = performance.now();
  await verifier.call("om_check", ["numeric", "1 + 1", "2", [], EXACT, EXACT]);
  const coldMs = performance.now() - coldStart;

  let deps: { streamer: ReturnType<typeof createStreamer>; config: Awaited<ReturnType<typeof loadConfig>> } | null = null;
  let chain: string[] = [];
  if (!checkerOnly) {
    if (!process.env.OPENMENTE_HOME || !process.env.EXP_CONFIG_DIR) throw new Error("Set OPENMENTE_HOME (scratch, credentials only) and EXP_CONFIG_DIR (a copy of the config)");
    const config = await loadConfig(process.env.EXP_CONFIG_DIR);
    chain = chainFor(config, "grader");
    deps = { streamer: createStreamer(), config };
  }

  const calls: ModelCallRecord[] = [];
  setUsageRecorder((r) => calls.push(r));
  let spent = 0;
  const results = [];
  for (const job of JOBS) {
    const checker = await runChecker(verifier, job);
    let llm: Record<string, unknown> | null = null;
    if (deps && spent < HARD_CAP_USD) {
      const before = calls.length;
      const t0 = performance.now();
      try {
        const { value } = await jsonCall(deps, "grader", "answer_check", SYSTEM, job.prompt, ReplySchema, { maxTokens: 16_000 });
        llm = { correct: value.correct, value: value.value };
      } catch (err) {
        llm = { error: (err as Error).message };
      }
      const mine = calls.slice(before);
      const usage = mine.reduce((s, r) => ({ input: s.input + r.input + r.cacheRead + r.cacheWrite, output: s.output + r.output, usd: s.usd + costOf(r) }), { input: 0, output: 0, usd: 0 });
      spent += usage.usd;
      llm = { ...llm, ...usage, ms: performance.now() - t0, attempts: mine.length };
      // The model's name is printed, not kept in the results file.
      if (results.length === 0) console.log(`model: ${mine[0]?.provider}/${mine[0]?.model}`);
    }
    results.push({ id: job.id, kind: job.kind, truth: job.truth, checker, llm });
    console.log(`${job.id.padEnd(28)} truth=${job.truth} checker=${checker.pass} (${checker.ms.toFixed(0)} ms)${llm ? ` llm=${llm.correct ?? "err"} in=${llm.input} out=${llm.output} $${(llm.usd as number).toFixed(4)} ${((llm.ms as number) / 1000).toFixed(1)} s` : ""}  [spent $${spent.toFixed(3)}]`);
  }
  setUsageRecorder(null);
  await verifier.close();

  const outDir = join(import.meta.dirname, "../../../docs/experiments");
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, checkerOnly ? "checker-vs-llm.checker-only.json" : "checker-vs-llm.json");
  writeFileSync(file, `${JSON.stringify({ ranAt: new Date().toISOString(), chain: chain.length ? "the grader role's configured model" : null, checkerColdStartMs: coldMs, spentUsd: spent, results }, null, 2)}\n`);
  console.log(`cold start ${coldMs.toFixed(0)} ms; spent $${spent.toFixed(4)}; wrote ${file}`);
}

await main();
