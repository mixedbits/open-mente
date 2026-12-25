import { z } from "zod";
import { keepWrittenAnswer } from "../notes/notes.ts";
import { gradeChoice } from "../packs/choice.ts";
import { pluginPack } from "../packs/plugin/pack.ts";
import { hasProgramming } from "../packs/math/pack.ts";
import { gradeOpenAnswer, type GradePhoto } from "../session/grading.ts";
import { gradingKeyIdeas, MAX_CHECKS, moreChecks, type CheckQuestion } from "../session/lesson.ts";
import { itemWeight } from "../state/mastery.ts";
import type { SessionRow } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { photoToGrade, PHOTO_BASE64, PHOTO_BODY, unanswered, UNANSWERED } from "./photo.ts";
import { secondOpinionConfig } from "./practice.ts";
import { assetsOf, checksOf, graderError, toHttp, type CheckResult, type LessonContext } from "./session-context.ts";
import { sessionView } from "./session-view.ts";

const CheckAppealSchema = z.strictObject({ index: z.number().int().min(0).max(MAX_CHECKS - 1), reason: z.string().trim().max(1000).optional().nullable() });
/** `photo`: graded from a photo of handwritten work instead of `answer` (PH9); what the grader reads in it is kept as the answer. */
const CheckSchema = z.union([
  z.strictObject({ index: z.number().int().min(0).max(MAX_CHECKS - 1), answer: z.string().trim().min(1).max(6000) }),
  z.strictObject({ index: z.number().int().min(0).max(MAX_CHECKS - 1), answer: z.string().max(0).optional(), photo: z.string().max(PHOTO_BASE64) }),
]);
const MoreChecksSchema = z.strictObject({ count: z.number().int().min(1).max(3).default(2) });

interface CheckGrade {
  score: number;
  feedback: string;
  misconception?: string | null;
  model: string | null;
}

/** A multiple-choice check question as the item its key grades, or null for a written one. */
function choiceOf(q: CheckQuestion) {
  if (q.kind !== "choice") return null;
  return { type: "choice" as const, prompt: q.question, options: q.options ?? [], correct: q.correct ?? 0, mistakes: q.mistakes };
}
type Choice = ReturnType<typeof choiceOf>;

/** POST /check — grade an "explain why" answer against its rubric (grader model → LLM evidence). */
export async function answerCheck(ctx: LessonContext): Promise<void> {
  const { store, goal, assets, bp } = ctx;
  const body = CheckSchema.parse(await readJsonBody(ctx.req, PHOTO_BODY));
  const q = assets.lesson?.checkQuestions[body.index];
  if (!q || !bp.focus) throw new HttpError(404, "not_found", "Question not found.");
  // Multiple choice (MC2): graded by its key, no model; it counts half, as in practice (D102).
  const choice = choiceOf(q);
  if ("photo" in body && choice) throw new HttpError(422, "not_an_answer", "Choose one of the options.");
  if ("photo" in body && q.item) throw new HttpError(422, "not_an_answer", "Answer this one on its figure.");
  const photo = "photo" in body ? await photoToGrade(body.photo, ctx.config, ctx.deps.openrouterPrices) : undefined;
  if (choice && !(/^\d+$/.test(body.answer ?? "") && Number(body.answer) < choice.options.length)) throw new HttpError(422, "not_an_answer", "Choose one of the options.");
  const grade = await gradeCheck(ctx, q, choice, body.answer ?? "", photo);
  // Taught the other way while it was graded (GU4): that question isn't the lesson's any more.
  if (assetsOf(store.session(ctx.session.id)).lesson?.checkQuestions[body.index]?.question !== q.question) throw new HttpError(409, "conflict", "This lesson's questions changed while this was being graded. Answer the one there is now.");
  // The answer kept: what was typed, or what the grader read in the photo (PH9). A photo with no answer in it isn't counted.
  if (photo && unanswered((grade as { transcript?: string }).transcript)) throw new HttpError(422, "unreadable", UNANSWERED);
  const answer = photo ? ((grade as { transcript?: string }).transcript ?? "") : (body.answer ?? "");
  const before = checksOf(ctx.session).find((c) => c.index === body.index);
  noteWhatCheckShowed(ctx, { conceptId: bp.focus.conceptId, q, index: body.index, choice, grade, before });
  // In a research space the notebook is the center: what the learner wrote is kept there as their explanation.
  if (goal.space && !choice && !q.item) keepWrittenAnswer(store, goal.id, { sessionId: ctx.session.id, conceptId: bp.focus.conceptId, label: bp.focus.title, check: body.index }, q.question, answer, grade.score);
  const result: CheckResult = { index: body.index, answer, score: grade.score, feedback: grade.feedback, misconception: grade.misconception ?? null, model: grade.model, resubmitted: !!before };
  // Re-read: another request (a second opinion, another check, a step) may have written meanwhile.
  const s = store.session(ctx.session.id);
  store.updateSession(s.id, { progress: { ...s.progress, checks: [...checksOf(s).filter((c) => c.index !== body.index), result] } });
  await writeGoalWorkspace(store, ctx.home, goal.id);
  const key = choice ? { correctIndex: choice.correct } : {};
  sendJson(ctx.res, 200, { result, counted: !q.extra, rubric: q.rubric, answer: q.answer ?? null, ...key, ...(q.item ? { solution: q.item.solution } : {}) });
}

/** The grade of a check answer: by the key for a multiple-choice question, by its plugin for one on a figure, by the grader model otherwise. A failure is a 502. */
async function gradeCheck(ctx: LessonContext, q: CheckQuestion, choice: Choice, answer: string, photo: GradePhoto | undefined): Promise<CheckGrade> {
  const { goal, assets } = ctx;
  try {
    if (choice) return { ...gradeChoice(choice, answer), misconception: null, model: null };
    if (q.item) return { ...(await pluginPack.grade(q.item, answer, { ...ctx.llm, goal })), misconception: null, model: null };
    return await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => gradeOpenAnswer(ctx.llm, goal, { ...q, kind: q.kind === "problem" ? "problem" : "explain" }, answer, gradingKeyIdeas(assets.lesson!), photo));
  } catch (err) {
    graderError(err);
  }
}

/** Records what a graded check answer showed: the evidence it is (or the new score of the evidence it was), and the misconception. */
function noteWhatCheckShowed(ctx: LessonContext, shown: { conceptId: string; q: CheckQuestion; index: number; choice: Choice; grade: CheckGrade; before: CheckResult | undefined }): void {
  const { store } = ctx;
  const { conceptId, q, choice, grade, before } = shown;
  const artifactRef = `check:${ctx.session.id}:${shown.index}`;
  const first = !before;
  // Its answer shows with the grade, so a second one says nothing.
  const keyed = !!choice || !!q.item;
  // Only the lesson's own questions are mastery evidence: extra ones asked for while checking are practice
  // (a product decision), so asking for many can't raise mastery. A misconception they show is still noted.
  if (first && !q.extra) {
    store.recordEvidence(conceptId, {
      kind: keyed ? "problem" : "explain",
      score: grade.score,
      grader: keyed ? "deterministic" : "llm",
      note: q.question.slice(0, 200),
      artifactRef,
      ...(choice ? { weight: itemWeight("choice") } : {}),
    });
  }
  // Answered again: the latest answer is the one that counts (D92). It keeps the
  // question's place in time: answering again can't move it ahead of the practice done since.
  // (Not a question with a key: once answered it is shown. The first one counts.)
  if (before && !q.extra && !keyed) {
    store.rescoreEvidence(conceptId, artifactRef, grade.score);
    // What the earlier answer showed is no longer what the counted answer shows: cleared by a clean
    // answer, replaced by a different misunderstanding (the same one again stays as it is, once).
    if (before.misconception && before.misconception !== grade.misconception && (grade.misconception || grade.score >= 0.8)) {
      store.resolveMisconceptionNamed(conceptId, before.misconception);
    }
  }
  // What the answer that counts shows is what is noted: the first answer's, or the one given again.
  if (grade.misconception && (first || (!q.extra && grade.misconception !== before?.misconception))) store.addMisconception(conceptId, grade.misconception);
}

/** POST /check-appeal — a second opinion on an "explain in your own words" answer (one per check). */
export async function appealCheck(ctx: LessonContext): Promise<void> {
  const { store, goal, assets, bp } = ctx;
  const body = CheckAppealSchema.parse(await readJsonBody(ctx.req));
  const q = assets.lesson?.checkQuestions[body.index];
  const prior = checksOf(ctx.session).find((c) => c.index === body.index);
  if (!q || !prior || !bp.focus) throw new HttpError(404, "not_found", "Answer that question first.");
  if (q.kind === "choice" || q.item) throw new HttpError(409, "not_appealable", "This answer was checked against the answer key, so there's no second opinion to ask for.");
  if (prior.appeal) throw new HttpError(409, "conflict", "This answer already has a second opinion.");
  // An answer written after seeing the rubric and the feedback doesn't get a second grader as well.
  if (prior.resubmitted) throw new HttpError(409, "resubmitted", "An answer given again can't get a second opinion.");
  const second = secondOpinionConfig(ctx.config, prior.model ?? null);
  if (!second.model) throw new HttpError(409, "no_model", "Connect a model first.");
  let grade;
  try {
    grade = await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => gradeOpenAnswer({ ...ctx.llm, config: second.config }, goal, { ...q, kind: q.kind === "problem" ? "problem" : "explain" }, prior.answer, gradingKeyIdeas(assets.lesson!)));
  } catch (err) {
    graderError(err);
  }
  // Re-read after the slow call, and re-check: another request may have appealed or written meanwhile.
  const s = store.session(ctx.session.id);
  const fresh = checksOf(s).find((c) => c.index === body.index);
  if (!fresh || fresh.appeal || fresh.resubmitted) throw new HttpError(409, "conflict", "This answer changed while it was being re-graded.");
  // The counted evidence (if this check made it) takes the new score.
  store.rescoreEvidence(bp.focus.conceptId, `check:${s.id}:${body.index}`, grade.score);
  // A clean second grade clears the misconception the first one noted.
  if (prior.misconception && grade.score >= 0.8 && !grade.misconception) {
    store.resolveMisconceptionNamed(bp.focus.conceptId, prior.misconception);
  }
  const result: CheckResult = {
    ...fresh,
    score: grade.score,
    feedback: grade.feedback,
    misconception: grade.misconception ?? null,
    appeal: { reason: body.reason ?? null, originalScore: prior.score, originalFeedback: prior.feedback, model: grade.model },
  };
  store.updateSession(s.id, { progress: { ...s.progress, checks: [...checksOf(s).filter((c) => c.index !== body.index), result] } });
  store.addJournal(goal.id, "session", `Second opinion on a check answer: ${Math.round(prior.score * 100)}% → ${Math.round(grade.score * 100)}%.`);
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { result, differentModel: !!prior.model && !!grade.model && grade.model !== prior.model });
}

/**
 * POST /more-checks — more check questions while checking (CK2): one call to the tutor's model, proved
 * like the lesson's own, added after the ones there. A lesson holds at most MAX_CHECKS.
 */
export async function addMoreChecks(ctx: LessonContext): Promise<void> {
  const { deps, store, goal, assets, bp } = ctx;
  const { count } = MoreChecksSchema.parse(await readJsonBody(ctx.req));
  const lesson = assets.lesson;
  if (!lesson || !bp.focus) throw new HttpError(404, "not_found", "This lesson has no check questions to add to.");
  const room = MAX_CHECKS - lesson.checkQuestions.length;
  if (room <= 0) throw new HttpError(409, "conflict", "This lesson has as many check questions as it holds.");
  const concept = store.conceptWithGoal(bp.focus.conceptId).concept;
  const llm = { ...ctx.llm, ...(deps.verifier ? { verifier: deps.verifier } : {}) };
  const made = await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => moreChecks(llm, goal, concept, lesson, Math.min(count, room), hasProgramming(concept))).catch(graderError);
  if (made.checks.length === 0) throw new HttpError(502, "model", "No new check questions could be made just now. Try again.");
  // The lesson as it is now: added after whatever it holds (another request may have added some),
  // and only while it is still under way (it may have been finished or replaced meanwhile).
  let s: SessionRow;
  try {
    s = store.session(ctx.session.id);
  } catch (err) {
    toHttp(err);
  }
  const now = assetsOf(s);
  if (!now.lesson || s.status !== "active") throw new HttpError(409, "conflict", "This lesson changed.");
  const checkQuestions = [...now.lesson.checkQuestions, ...made.checks].slice(0, MAX_CHECKS);
  s = store.updateSession(s.id, { assets: { ...now, lesson: { ...now.lesson, checkQuestions } } });
  sendJson(ctx.res, 200, { session: sessionView(store, s, true), added: Math.min(made.checks.length, checkQuestions.length - now.lesson.checkQuestions.length) });
}
