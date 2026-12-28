import { z } from "zod";
import type { ConceptView, Goal, Grade } from "../state/store.ts";
import type { Verifier } from "../verify/verifier.ts";
import { jsonCall, LESSON_CALL, type LlmDeps } from "./llm.ts";
import { bandOf, gradeLabel, readingLevel, schoolGrade, tooHard, type ReadingLevel } from "../learner/band.ts";
import { recordCodeStep, withTemplate } from "../models/build-record.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";
import { templateFor, type ChosenTemplate, type PromptOverrides } from "../prompts/overrides.ts";
import { ASKS_FOR_CODE, LESSON_TEMPLATE, lessonRequest, lessonSystem, MORE_SYSTEM, moreChecksRequest, noCodeHere, type LessonOptions } from "./lesson-prompt.ts";
import { checkLessonFigures } from "./lesson-figures.ts";
import { lookAtFigure, tutorFigureLook } from "../draw/figure-look.ts";
import { LESSON_FIGURES_MOST, LESSON_LOOKS_PER_FIGURE, subjectFigureGuidance } from "../draw/figure-rule.ts";
import { withoutUnreadFigures } from "../plugins/taking-part.ts";
import { subjectFit } from "./subject-fit.ts";
import { examplesFound, proveChecks, proveWorkedExamples, withoutEssays } from "./lesson-prove.ts";
import { LessonSchema, objectiveId, type CheckQuestion, type Lesson, type LessonFigure, type LessonReading, type VerifiedLesson } from "./lesson-schema.ts";

export { gradingKeyIdeas, LessonSchema, MAX_CHECKS, teachPlaces } from "./lesson-schema.ts";
export type { CheckQuestion, LessonGrading, Lesson, LessonFigure, LessonReading, VerifiedLesson, WorkedExample } from "./lesson-schema.ts";
export { asksForCode, readiness } from "./lesson-prompt.ts";

/** What a learner reads of a lesson as running text: its explanation, not its questions or cards. */
const lessonProse = (l: Lesson): string => [...(l.objectives ?? []), l.intro, ...(l.explore ?? []), ...l.sections.flatMap((s) => [s.body, s.rule ?? "", s.note ?? ""]), ...l.workedExamples.map((e) => `${e.problem}\n${e.steps}`), ...l.keyIdeas].join("\n");

interface WrittenLesson {
  value: Lesson;
  model: string;
  reading: LessonReading | undefined;
}

/** The lesson writer's template a fresh lesson uses (PX5): the app's, or the one changed in Settings. */
export function lessonTemplate(overrides: PromptOverrides | undefined): ChosenTemplate {
  return templateFor("lesson", LESSON_TEMPLATE, overrides);
}

/**
 * The writer's prompt: the one chosen (PX3), or the one made from the goal, the learner and the concept as they are now,
 * its instructions from the lesson template in use (`overrides`, PX5).
 */
export function lessonPrompt(goal: Goal, concept: ConceptView, opts: LessonOptions, chosen: ChosenPrompt | null, overrides: PromptOverrides | undefined): { system: string; user: string } {
  if (chosen) return { system: chosen.system, user: chosen.user };
  return { system: lessonSystem(goal, concept, opts, lessonTemplate(overrides).pieces), user: lessonRequest(goal, concept, opts) };
}

/**
 * Write a lesson, and check it. `chosen` (PX3): the writer's prompt, in place of a fresh one; its second try and the
 * simpler rewrite build on it, and everything after it runs as usual.
 */
export async function generateLesson(
  deps: LlmDeps & { verifier?: Verifier },
  goal: Goal,
  concept: ConceptView,
  opts: LessonOptions,
  chosen: ChosenPrompt | null = null,
): Promise<{ lesson: VerifiedLesson; model: string }> {
  const prompt = lessonPrompt(goal, concept, opts, chosen, deps.config.prompts);
  const write = () => writeLesson(deps, goal, prompt.system, prompt.user);
  // A fresh lesson's record says which template its instructions were made from (PX5).
  const drafted = await withTemplate(chosen ? null : lessonTemplate(deps.config.prompts), prompt.system, write);
  const { model, reading } = drafted;
  // Its figures agree with what they state (GM3), before anything else is checked; each drawn figure is looked at once, its picture and the subject's guidance shown to the model (FE4, D166).
  const value = await placeDrawnFigures(deps, goal, concept, await checkLessonFigures(deps, drafted.value));
  const workedExamples = await proveWorkedExamples(deps.verifier, concept, value.workedExamples);
  if (value.workedExamples.length) recordCodeStep("Prove the worked examples", examplesFound(value.workedExamples.length, workedExamples));
  const asked = await checksToAsk(deps, goal, concept, value.checkQuestions, opts.programming);
  if (value.checkQuestions.length) recordCodeStep("Prove the check questions", checksFound(value.checkQuestions.length, asked));
  const sections = placeFigures(value.sections, opts.figures).map((section) => ({ ...section, body: withoutUnreadFigures(section.body) }));
  const standard = opts.standard?.trim();
  const written: VerifiedLesson = { ...value, sections, workedExamples, checkQuestions: asked, ...(reading ? { reading } : {}), ...(standard ? { standard } : {}) };
  const checkQuestions = await coverObjectives(deps, goal, concept, written, opts.programming);
  return { lesson: { ...written, checkQuestions }, model };
}

/**
 * The figures the writer drew (FE4), each put at the top of its section as a figure block, at most
 * `LESSON_FIGURES_MOST` a lesson. Each that needs it is looked at once (`lookAtFigure`, D166, D193): its picture, the engine's notes and the
 * subject's drawing guidance shown to the model, whose fix is kept only when the engine draws it without a must-fix note.
 */
async function placeDrawnFigures(deps: LlmDeps, goal: Goal, concept: ConceptView, lesson: Lesson): Promise<Lesson> {
  // The looks are recorded against the lesson's goal and session: a build runs in their usage scope (prepare.ts).
  const guidance = subjectFigureGuidance(subjectFit(goal, concept).figureSubjects);
  let placed = 0;
  let looks = 0;
  let fixed = 0;
  const sections: Lesson["sections"] = [];
  for (const { figure, ...section } of lesson.sections) {
    if (!figure || placed === LESSON_FIGURES_MOST) {
      sections.push(section);
      continue;
    }
    placed++;
    const request = `A figure for the section "${section.heading}" of a lesson on ${concept.title}`;
    const look = { ...tutorFigureLook(deps, request, {}, undefined, guidance), most: LESSON_LOOKS_PER_FIGURE };
    const looked = await lookAtFigure(figure, look);
    looks += looked.looks;
    if (looked.spec !== figure) fixed++;
    sections.push({ ...section, body: `\`\`\`figure\n${looked.spec}\n\`\`\`\n\n${section.body}` });
  }
  if (placed) recordCodeStep("Look at the drawn figures", `${placed} drawn, ${looks} looked at, ${fixed} fixed.`);
  return { ...lesson, sections };
}

/** What proving the check questions found (PX1). */
function checksFound(written: number, asked: readonly { verified?: boolean }[]): string {
  const proved = asked.filter((q) => q.verified).length;
  return `${asked.length} of ${written} kept, ${proved} with an answer proved by code.`;
}

/** What measuring how hard a lesson reads found (PX1). */
function readingFound(level: ReadingLevel, grade: Grade, hard: boolean): string {
  const said = `It reads ${measuredText(level)}, for ${gradeLabel(grade)}`;
  if (hard) return `${said}: too hard, so a simpler one was asked for.`;
  return `${said}.`;
}

function measuredText(level: ReadingLevel): string {
  if (level.grade !== null) return `at about grade ${Math.round(level.grade)}`;
  return `with sentences of about ${Math.round(level.sentenceWords)} words`;
}

/** The lesson's objectives that no check question serves (LQ1), with their ids. */
export function uncoveredObjectives(objectives: readonly string[] | undefined, checks: readonly { objective?: string | undefined }[]): { id: string; text: string }[] {
  const served = new Set(checks.map((q) => q.objective));
  return (objectives ?? []).map((text, i) => ({ id: objectiveId(i), text })).filter((o) => !served.has(o.id));
}

/**
 * Every objective has a check (LQ1): one that has none after the questions are proved (the writer left it out, or its
 * question failed its proof) gets one more-checks call aimed at it, once. What that call can't cover stays uncovered.
 */
async function coverObjectives(deps: LlmDeps & { verifier?: Verifier }, goal: Goal, concept: ConceptView, lesson: VerifiedLesson, programming: boolean | undefined): Promise<CheckQuestion[]> {
  const missing = uncoveredObjectives(lesson.objectives, lesson.checkQuestions);
  const objectives = lesson.objectives?.length ?? 0;
  if (!missing.length) {
    if (objectives) recordCodeStep("Match check questions to objectives", `Every objective (${objectives}) has a check question.`);
    return lesson.checkQuestions;
  }
  recordCodeStep("Match check questions to objectives", `${missing.length} of ${objectives} objectives had no check question: more were asked for.`);
  let added: CheckQuestion[];
  try {
    added = (await moreChecks(deps, goal, concept, lesson, missing.length, !!programming, missing)).checks;
  } catch (err) {
    // The lesson stands with the questions it has.
    if (deps.signal?.aborted) throw err;
    return lesson.checkQuestions;
  }
  const aimed = added.filter((q) => servesMissing(q, missing)).map((q) => ownCheck(q, missing));
  // Written answers first, then the pick, as the lesson's own questions are ordered.
  const choices = lesson.checkQuestions.filter((q) => q.kind === "choice");
  return [...lesson.checkQuestions.filter((q) => q.kind !== "choice"), ...aimed, ...choices];
}

/** Whether a question written for the uncovered objectives serves one: it names one, or names none when only one was asked for. */
function servesMissing(q: CheckQuestion, missing: readonly { id: string }[]): boolean {
  if (q.objective) return missing.some((o) => o.id === q.objective);
  return missing.length === 1;
}

/** A question written to cover an objective, as one of the lesson's own: part of its check, not an extra question. */
function ownCheck(q: CheckQuestion, missing: readonly { id: string }[]): CheckQuestion {
  const { extra: _extra, ...own } = q;
  return { ...own, objective: q.objective ?? missing[0]!.id };
}

/**
 * The lesson as the model writes it. Written for a grade (D100): how hard it reads is measured by code, and a lesson
 * that reads above the grade's band is asked for once more, simpler. The second is kept either way; what it measures is shown.
 */
async function writeLesson(deps: LlmDeps, goal: Goal, system: string, user: string): Promise<WrittenLesson> {
  const first = await jsonCall(deps, "tutor", "lesson", system, user, LessonSchema, LESSON_CALL);
  const band = bandOf(goal.audienceGrade);
  const grade = schoolGrade(goal.audienceGrade);
  if (!band || !grade) return { value: first.value, model: first.model, reading: undefined };
  const level = readingLevel(lessonProse(first.value), goal.language);
  if (!level) return { value: first.value, model: first.model, reading: undefined };
  let kept: WrittenLesson = { value: first.value, model: first.model, reading: { grade: level.grade, sentenceWords: level.sentenceWords, for: grade, rewritten: false } };
  const hard = tooHard(level, band);
  recordCodeStep("Measure how hard it reads", readingFound(level, grade, hard));
  if (!hard) return kept;
  try {
    const measured = measuredText(level);
    const simpler = `${user}\n\nA first version of this lesson read ${measured}: too hard for ${gradeLabel(grade)}. Write the lesson with shorter sentences (about ${band.sentenceWords} words at most) and plainer words; say each needed term in everyday words when it first appears. JSON only.`;
    const again = await jsonCall(deps, "tutor", "lesson", system, simpler, LessonSchema, LESSON_CALL);
    kept = { ...kept, value: again.value, model: again.model };
    // (One too short to measure says nothing about how it reads, rather than the first one's number.)
    const second = readingLevel(lessonProse(again.value), goal.language);
    kept = { ...kept, reading: second ? { grade: second.grade, sentenceWords: second.sentenceWords, for: grade, rewritten: true } : undefined };
  } catch (err) {
    // The simpler one couldn't be written: the first is a lesson all the same, and is kept (its measure says how it reads).
    if (deps.signal?.aborted) throw err;
  }
  return kept;
}

/** The lesson's check questions as they are asked: proved, without essays for the youngest, without a program on a pure-math concept. */
async function checksToAsk(deps: LlmDeps & { verifier?: Verifier }, goal: Goal, concept: ConceptView, questions: Lesson["checkQuestions"], programming: boolean | undefined): Promise<CheckQuestion[]> {
  const proved = await proveChecks(deps.verifier, concept, questions, { ...deps, goal });
  const written = withoutEssays(goal, proved.checks);
  // A program asked for anyway, on a pure-math concept, is left out (unless nothing would be left).
  const plain = noCodeHere(concept, programming) ? written.filter((q) => !ASKS_FOR_CODE.test(q.question)) : written;
  const checks = plain.length ? plain : written;
  if (checks.length) return checks;
  // Only questions kept unproved may be asked without an answer: one refused (a check that restated the answer), one
  // whose computation contradicted its answer, or one an independent answer disagreed with is never brought back.
  // (A multiple-choice question that wasn't proved is never asked either: its key would grade the learner.)
  return proved.unproved.map((q) => ({ ...q, answer: null, check: null, verified: false }));
}

/** Figures: only ones that were offered, by their codes, each once, two a section at most; what the page needs to show them. */
function placeFigures(sections: Lesson["sections"], offeredFigures: LessonOptions["figures"]): Lesson["sections"] {
  const used = new Set<string>();
  return sections.map((s) => {
    if (!s.figures) return s;
    const figures: LessonFigure[] = [];
    for (const f of s.figures) {
      const offered = offeredFigures?.find((o) => o.code.toLowerCase() === (f.code ?? "").toLowerCase());
      if (!offered || used.has(offered.id) || figures.length === 2) continue;
      used.add(offered.id);
      figures.push({ id: offered.id, caption: offered.caption, page: offered.page, ...(offered.from ? { from: offered.from } : {}) });
    }
    return { ...s, figures };
  });
}

const MoreSchema = z.object({ checkQuestions: LessonSchema.in.shape.checkQuestions });

/** More check questions while checking (CK2): one call, proved like the lesson's own, at most `count` of them. */
export async function moreChecks(
  deps: LlmDeps & { verifier?: Verifier },
  goal: Goal,
  concept: ConceptView,
  lesson: VerifiedLesson,
  count: number,
  /** The concept is about programming (CK9): only then may a math check ask for code. */
  programming = false,
  /** Objectives no check question serves yet (LQ1), to aim the questions at. */
  aim: readonly { id: string; text: string }[] = [],
): Promise<{ checks: CheckQuestion[]; model: string }> {
  const user = moreChecksRequest(goal, concept, lesson, count, programming, aim);
  const { value, model } = await jsonCall(deps, "tutor", "checks", MORE_SYSTEM, user, MoreSchema, { maxTokens: 6000 });
  // A multiple-choice question isn't written here (D102): only problems and explanations are proved and kept.
  const written = value.checkQuestions.slice(0, count).filter((q) => q.kind !== "choice");
  const proved = withoutEssays(goal, (await proveChecks(deps.verifier, concept, written, { ...deps, goal })).checks);
  // Not asked twice, nor twice in this reply.
  const asked = new Set(lesson.checkQuestions.map((q) => q.question.trim().toLowerCase()));
  const checks = proved.filter((q) => {
    // A program asked for anyway, on a pure-math concept: left out.
    if (noCodeHere(concept, programming) && ASKS_FOR_CODE.test(q.question)) return false;
    const key = q.question.trim().toLowerCase();
    if (asked.has(key)) return false;
    asked.add(key);
    return true;
  });
  return { checks: checks.map((q) => ({ ...q, extra: true })), model };
}
