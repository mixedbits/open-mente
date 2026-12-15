import { z } from "zod";
import type { ConceptView, Goal } from "../state/store.ts";
import type { Verifier } from "../verify/verifier.ts";
import { jsonCall, type LlmDeps } from "./llm.ts";
import { bandOf, gradeLabel, readingLevel, schoolGrade, tooHard } from "../learner/band.ts";
import { ASKS_FOR_CODE, LESSON_SYSTEM, lessonRequest, MORE_SYSTEM, moreChecksRequest, noCodeHere, type LessonOptions } from "./lesson-prompt.ts";
import { proveChecks, proveWorkedExamples, withoutEssays } from "./lesson-prove.ts";
import { LessonSchema, type CheckQuestion, type Lesson, type LessonFigure, type LessonReading, type VerifiedLesson } from "./lesson-schema.ts";

export { LessonSchema, MAX_CHECKS } from "./lesson-schema.ts";
export type { CheckQuestion, Lesson, LessonFigure, LessonReading, VerifiedLesson, WorkedExample } from "./lesson-schema.ts";
export { asksForCode, readiness } from "./lesson-prompt.ts";

/**
 * A lesson is long JSON. Thinking counts against the output limit, so the model thinks briefly
 * and the limit leaves room to spare; only the tokens used are paid for.
 */
const LESSON_CALL = { maxTokens: 48_000, effort: "low" } as const;

/** What a learner reads of a lesson as running text: its explanation, not its questions or cards. */
const lessonProse = (l: Lesson): string => [...(l.objectives ?? []), l.intro, ...(l.explore ?? []), ...l.sections.flatMap((s) => [s.body, s.rule ?? "", s.note ?? ""]), ...l.workedExamples.map((e) => `${e.problem}\n${e.steps}`), ...l.keyIdeas].join("\n");

interface WrittenLesson {
  value: Lesson;
  model: string;
  reading: LessonReading | undefined;
}

export async function generateLesson(deps: LlmDeps & { verifier?: Verifier }, goal: Goal, concept: ConceptView, opts: LessonOptions): Promise<{ lesson: VerifiedLesson; model: string }> {
  const { value, model, reading } = await writeLesson(deps, goal, lessonRequest(goal, concept, opts));
  const workedExamples = await proveWorkedExamples(deps.verifier, concept, value.workedExamples);
  const checkQuestions = await checksToAsk(deps, goal, concept, value.checkQuestions, opts.programming);
  const sections = placeFigures(value.sections, opts.figures);
  const standard = opts.standard?.trim();
  return { lesson: { ...value, sections, workedExamples, checkQuestions, ...(reading ? { reading } : {}), ...(standard ? { standard } : {}) }, model };
}

/**
 * The lesson as the model writes it. Written for a grade (D100): how hard it reads is measured by code, and a lesson
 * that reads above the grade's band is asked for once more, simpler. The second is kept either way; what it measures is shown.
 */
async function writeLesson(deps: LlmDeps, goal: Goal, user: string): Promise<WrittenLesson> {
  const first = await jsonCall(deps, "tutor", "lesson", LESSON_SYSTEM, user, LessonSchema, LESSON_CALL);
  const band = bandOf(goal.audienceGrade);
  const grade = schoolGrade(goal.audienceGrade);
  if (!band || !grade) return { value: first.value, model: first.model, reading: undefined };
  const level = readingLevel(lessonProse(first.value), goal.language);
  if (!level) return { value: first.value, model: first.model, reading: undefined };
  let kept: WrittenLesson = { value: first.value, model: first.model, reading: { grade: level.grade, sentenceWords: level.sentenceWords, for: grade, rewritten: false } };
  if (!tooHard(level, band)) return kept;
  try {
    let measured = `with sentences of about ${Math.round(level.sentenceWords)} words`;
    if (level.grade !== null) measured = `at about grade ${Math.round(level.grade)}`;
    const simpler = `${user}\n\nA first version of this lesson read ${measured}: too hard for ${gradeLabel(grade)}. Write the lesson with shorter sentences (about ${band.sentenceWords} words at most) and plainer words; say each needed term in everyday words when it first appears. JSON only.`;
    const again = await jsonCall(deps, "tutor", "lesson", LESSON_SYSTEM, simpler, LessonSchema, LESSON_CALL);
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
  const written = withoutEssays(goal, await proveChecks(deps.verifier, concept, questions, { ...deps, goal }));
  // A program asked for anyway, on a pure-math concept, is left out (unless nothing would be left).
  const plain = noCodeHere(concept, programming) ? written.filter((q) => !ASKS_FOR_CODE.test(q.question)) : written;
  const checks = plain.length ? plain : written;
  if (checks.length) return checks;
  // (A multiple-choice question that wasn't proved is never asked: its key would grade the learner.)
  return questions.filter((q) => q.kind !== "choice").map((q) => ({ ...q, answer: null, check: null, verified: false }));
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
      figures.push({ id: offered.id, caption: offered.caption, page: offered.page });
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
): Promise<{ checks: CheckQuestion[]; model: string }> {
  const user = moreChecksRequest(goal, concept, lesson, count, programming);
  const { value, model } = await jsonCall(deps, "tutor", "checks", MORE_SYSTEM, user, MoreSchema, { maxTokens: 6000 });
  const proved = withoutEssays(goal, await proveChecks(deps.verifier, concept, value.checkQuestions.slice(0, count)));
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
