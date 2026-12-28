import { z } from "zod";
import type { ConceptView, Goal } from "../state/store.ts";
import { VerifierError, type Verifier } from "../verify/verifier.ts";
import { jsonCall, type LlmDeps } from "./llm.ts";
import { keyCheckChoices, shuffleChoice, verifyChoice } from "../packs/choice.ts";
import { verifyMathChoice } from "../packs/math/pack.ts";
import { isTrivialCheck } from "../packs/math/items.ts";
import { isTrivialQuantityCheck } from "../packs/science/items.ts";
import type { PackContext } from "../packs/types.ts";
import { bandOf } from "../learner/band.ts";
import { recordCodeStep } from "../models/build-record.ts";
import type { CheckQuestion, Lesson, WorkedExample } from "./lesson-schema.ts";

type WrittenExample = Lesson["workedExamples"][number];
type WrittenCheck = Lesson["checkQuestions"][number];

/**
 * Prove worked examples: math and science answers with SymPy, programming examples by running their tests.
 * An example that fails is dropped; one that couldn't be checked is shown unmarked.
 */
export async function proveWorkedExamples(verifier: Verifier | undefined, concept: ConceptView, examples: WrittenExample[]): Promise<WorkedExample[]> {
  const proved: WorkedExample[] = [];
  for (const ex of examples) {
    const example = await provedExample(verifier, concept, ex);
    if (example) proved.push(example);
  }
  return proved;
}

/** What proving the worked examples found, as the record of the build says it (PX1). */
export function examplesFound(written: number, kept: readonly { verified: boolean }[]): string {
  const proved = kept.filter((e) => e.verified).length;
  const dropped = written - kept.length;
  const droppedText = dropped ? `; ${dropped} dropped, their answer not proved right` : "";
  return `${proved} of ${written} proved right by code${droppedText}.`;
}

/** One worked example, marked as verified when it was, or null when it is dropped. */
async function provedExample(verifier: Verifier | undefined, concept: ConceptView, ex: WrittenExample): Promise<WorkedExample | null> {
  if (concept.pack === "programming" && (ex.code || ex.tests)) return ranProgram(verifier, ex);
  if ((concept.pack === "math" || concept.pack === "science") && ex.answer && ex.check && verifier) {
    // A check that merely restates the answer proves nothing (as in practice): refused, not shown as checked.
    if (isTrivialLessonCheck(concept, ex.check, ex.answer, ex.variables ?? [])) return null;
    return computedExample(verifier, concept, ex, ex.answer, ex.check);
  }
  return { ...ex, verified: false };
}

/** A check that just writes the answer down (math or science), refused as practice refuses it. */
function isTrivialLessonCheck(concept: ConceptView, check: string, answer: string, variables: readonly string[]): boolean {
  if (concept.pack === "science") return isTrivialQuantityCheck(check);
  if (concept.pack === "math") return isTrivialCheck({ type: variables.length ? "expression" : "numeric", check, answer });
  return false;
}

/** Programming examples are run; one that can't show it works (no tests, failing, too slow) isn't shown. */
async function ranProgram(verifier: Verifier | undefined, ex: WrittenExample): Promise<WorkedExample | null> {
  if (!ex.code || !ex.tests) return null;
  if (!verifier) return { ...ex, verified: false };
  try {
    const r = await verifier.call<{ passed: number; total: number; error?: string }>("om_run_code", [ex.code, ex.tests], 5_000);
    if (r.error || r.total < 1 || r.passed !== r.total) return null;
    return { ...ex, verified: true };
  } catch (err) {
    // The example's own fault (an endless loop, broken tests, sys.exit): drop it. The checker
    // being unavailable or crashing isn't: show it, unmarked.
    if (err instanceof VerifierError && (err.kind === "timeout" || err.kind === "python")) return null;
    return { ...ex, verified: false };
  }
}

/** A worked example whose answer is computed independently: dropped when the computation disagrees, unmarked when it couldn't run. */
async function computedExample(verifier: Verifier, concept: ConceptView, ex: WrittenExample, answer: string, check: string): Promise<WorkedExample | null> {
  try {
    // Science: a quantity with its unit, within 1% (as the science pack checks its problems).
    const r =
      concept.pack === "science"
        ? await verifier.call<{ ok: boolean; reason?: string | null }>("om_check_quantity", [check, answer, 0.01])
        : await verifier.call<{ ok: boolean; reason?: string | null }>("om_check", ["expression", check, answer, ex.variables, 1e-9, 1e-9]);
    if (r.ok) return { ...ex, verified: true };
    // Only the check itself failing leaves the answer untested: shown, unmarked. A wrong answer, or one the
    // checker can't read or compare, is dropped.
    if (checkDidntRun(r.reason)) return { ...ex, verified: false };
    return null;
  } catch {
    return { ...ex, verified: false };
  }
}

/** The example's check errored: nothing was computed to hold its answer to. */
function checkDidntRun(reason: string | null | undefined): boolean {
  return /^check didn't run/.test(reason ?? "");
}

/** The checker computed the answer and it is another: the stated one is wrong, not merely unread. */
function answerDisagrees(reason: string | null | undefined): boolean {
  return /^stated answer [\s\S]+ != computed/.test(reason ?? "");
}

/**
 * Prove check problems' answers as worked examples are proved: one whose computation disagrees with
 * its stated answer is dropped (its answer would grade the learner wrongly); one that couldn't be
 * proved is kept without its answer.
 */
export async function proveChecks(
  verifier: Verifier | undefined,
  concept: ConceptView,
  questions: Lesson["checkQuestions"],
  /** To have an independent model answer the multiple-choice questions; without it none is asked. */
  llm?: LlmDeps & { goal: Goal },
): Promise<CheckQuestion[]> {
  const proved: CheckQuestion[] = [];
  for (const q of questions) {
    const check = await provedCheck(verifier, concept, q, !!llm);
    if (check) proved.push(check);
  }
  // Math and science problems: the grader works each answer out again from the question alone, as a multiple-choice
  // key is checked. A question the independent answer disagrees with is ambiguous or miskeyed, so it isn't asked.
  const checked = llm && verifier ? await answeredAgain(verifier, concept, proved, llm) : proved;
  // Multiple choice: an independent model must choose the keyed answer, as for practice (packs/choice.ts).
  // If that can't be asked, the questions go: a key nobody checked isn't used to grade.
  const choices = checked.filter((q) => q.kind === "choice");
  if (!choices.length || !llm) return checked;
  let reasons: (string | null)[];
  try {
    reasons = await keyCheckChoices(choices.map((q) => ({ type: "choice" as const, prompt: q.question, options: q.options!, correct: q.correct! })), llm as unknown as PackContext);
  } catch {
    reasons = choices.map(() => "the answer-key check couldn't run");
  }
  // Written answers first, then the pick: a lesson's questions keep that order wherever they show.
  return [...checked.filter((q) => q.kind !== "choice"), ...choices.filter((_, i) => !reasons[i])];
}

/** One check question as it may be asked, or null when it isn't. A multiple-choice one is asked only when its key can be checked. */
async function provedCheck(verifier: Verifier | undefined, concept: ConceptView, q: WrittenCheck, keyCanBeChecked: boolean): Promise<CheckQuestion | null> {
  if (q.kind === "choice") {
    if (!keyCanBeChecked) return null;
    return proveChoice(verifier, concept, q);
  }
  // Not proved: neither the grader nor the learner is given an answer that may be wrong.
  const unproved: CheckQuestion = { ...q, answer: null, verified: false };
  if (q.kind !== "problem" || !q.answer || !q.check || !verifier || (concept.pack !== "math" && concept.pack !== "science")) return unproved;
  // A check that merely writes down the answer proves nothing (as in practice): refused.
  if (isTrivialLessonCheck(concept, q.check, q.answer, q.variables ?? [])) return null;
  try {
    const r = await computeAnswer(verifier, concept, q, q.answer, q.check);
    if (r.ok) return { ...q, verified: true };
    // The stated answer is wrong: the question would grade the learner wrongly, so it isn't asked.
    if (answerDisagrees(r.reason)) return null;
    // It couldn't be checked (an answer the checker can't read, a check that didn't run): asked with no answer to hold to.
    return unproved;
  } catch {
    return unproved;
  }
}

/** Science: a quantity with its unit, within 1% (as the science pack checks its problems). Math: exact, or a rounding of it. */
function computeAnswer(verifier: Verifier, concept: ConceptView, q: WrittenCheck, answer: string, check: string) {
  if (concept.pack === "science") {
    return verifier.call<{ ok: boolean; reason?: string | null }>("om_check_quantity", [check, answer, 0.01]);
  }
  return verifier.call<{ ok: boolean; reason?: string | null }>("om_check", ["expression", check, answer, q.variables ?? [], 1e-3, 1e-9]);
}

const AnswersSchema = z.object({ answers: z.array(z.union([z.string(), z.number()])).max(20) });

/** The grader works out a lesson's check problem answers from the questions alone (LQ2). */
export const CHECK_ANSWERS_SYSTEM = `You are a careful subject expert solving problems from a lesson's check. Work out each problem's final answer yourself from the question alone: you aren't shown any answer key or working. Reply ONLY with JSON in a \`\`\`json code block: { "answers": ["...", ...] } in order, each the final answer only: for math a bare value, a list [a, b] or an expression (no "x =", no "+ C"); for a physical quantity its value with its unit (9.8 m/s^2).`;

/**
 * Work each proved problem's answer out again from the question alone, in one call to the grader. A readable answer
 * that disagrees with the proved one drops the question; if the check can't run, the code proof stands.
 */
async function answeredAgain(verifier: Verifier, concept: ConceptView, checks: CheckQuestion[], llm: LlmDeps & { goal: Goal }): Promise<CheckQuestion[]> {
  const problems = checks
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => q.kind === "problem" && q.verified && q.answer && (concept.pack === "math" || concept.pack === "science"));
  if (!problems.length) return checks;
  const user = ["Work out each problem's answer from the question alone. Give only the final answer for each, in order.", ...problems.map(({ q }, n) => `${n + 1}. ${q.question}`)].join("\n\n");
  let answers: (string | number)[];
  try {
    const { value } = await jsonCall(llm, "grader", "proofs", CHECK_ANSWERS_SYSTEM, user, AnswersSchema, { maxTokens: 2500 });
    answers = value.answers;
  } catch {
    recordCodeStep("Work out the check answers", "An independent model couldn't be asked: the answers proved by code stand.");
    return checks;
  }
  const dropped = new Set<number>();
  for (let n = 0; n < problems.length; n++) {
    const { q, i } = problems[n]!;
    const answer = answers[n];
    const independent = answer === undefined || answer === null ? "" : String(answer).trim();
    // Nothing readable to compare: the answer proved by code stands.
    if (!independent) continue;
    if (!(await answerAgrees(verifier, concept, q, independent))) dropped.add(i);
  }
  recordCodeStep("Work out the check answers", `${problems.length - dropped.size} of ${problems.length} agreed with an independent answer${dropped.size ? `; ${dropped.size} dropped, a different answer` : ""}.`);
  return checks.filter((_, i) => !dropped.has(i));
}

/** Whether an independent answer is the proved one; unreadable or a checker failure keeps the code proof. */
async function answerAgrees(verifier: Verifier, concept: ConceptView, q: CheckQuestion, independent: string): Promise<boolean> {
  try {
    const r =
      concept.pack === "science"
        ? await verifier.call<{ correct: boolean; unreadable?: boolean }>("om_grade_quantity", [independent, q.answer!, 0.01])
        : await verifier.call<{ correct: boolean; unreadable?: boolean }>("om_grade", ["expression", independent, q.answer!, q.variables ?? [], 1e-3, 1e-9, q.check ?? null]);
    return r.correct || !!r.unreadable;
  } catch {
    return true;
  }
}

/**
 * A multiple-choice check question, proved and with its options shuffled, or null when it can't be
 * asked. Math with `values` and `check`: by the math checker, as a practice item is (D102).
 */
async function proveChoice(verifier: Verifier | undefined, concept: ConceptView, q: Lesson["checkQuestions"][number]): Promise<CheckQuestion | null> {
  if (!q.options || q.options.length < 3 || q.correct === null || q.correct === undefined) return null;
  const item = { type: "choice" as const, prompt: q.question, options: q.options, correct: q.correct, mistakes: q.mistakes, values: q.values, check: q.check, variables: q.variables ?? [] };
  try {
    if (concept.pack === "math" && (item.values?.length || item.check)) {
      // Written to be proved by the math checker: without it, it isn't asked (as in practice).
      if (!verifier) return null;
      const r = await verifyMathChoice(verifier, item);
      if ("reason" in r) return null;
      return { ...q, options: r.item.options, correct: r.item.correct, mistakes: r.item.mistakes, values: r.item.values, answer: null, verified: true };
    }
    if (verifyChoice(item)) return null;
    const s = shuffleChoice(item);
    return { ...q, options: s.options, correct: s.correct, mistakes: s.mistakes, values: null, check: null, answer: null, verified: false };
  } catch {
    return null;
  }
}

/**
 * For a student in kindergarten to grade 2 (LR5), the questions that ask for an explanation are left out when the
 * writer wrote them anyway, as long as one that is answered with a number or a pick remains.
 */
export function withoutEssays<Q extends Pick<CheckQuestion, "kind">>(goal: Goal, checks: Q[]): Q[] {
  if (bandOf(goal.audienceGrade)?.id !== "k2") return checks;
  const short = checks.filter((q) => q.kind === "problem" || q.kind === "choice");
  return short.length ? short : checks;
}
