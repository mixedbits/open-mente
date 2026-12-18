import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { ModelCallError } from "../models/runtime.ts";
import type { GradePhoto } from "../session/grading.ts";
import { withUsage } from "../usage/scope.ts";
import { practicePack } from "../packs/registry.ts";
import type { BaseItem, GradeResult } from "../packs/types.ts";
import type { Goal, ItemRow, Store } from "../state/store.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { photoToGrade, PHOTO_BASE64, PHOTO_BODY, unanswered, UNANSWERED } from "./photo.ts";
import { examFeature, gradeWorked, modelErrorMessage, publicItem, secondOpinionConfig, toHttp, workedItem, WORKED_TYPES, type PracticeContext, type WorkedProblem } from "./practice-shared.ts";

/** `working`: the steps written above the answer in math and science (PW1), kept with it; only the answer is checked. */
/** `worked`: the response is the steps and the answer together, in the check-in's box (PW2), graded by a model. */
/** `photo`: a worked answer graded from a photo of handwritten work instead (PH9); what the grader reads in it is kept as the response. */
const AttemptSchema = z.strictObject({ response: z.string().max(20_000), working: z.string().max(20_000).optional().nullable(), worked: z.boolean().optional(), photo: z.string().max(PHOTO_BASE64).optional() });
const AppealSchema = z.strictObject({ reason: z.string().trim().max(1000).optional().nullable() });

type Pack = NonNullable<ReturnType<typeof practicePack>>;

/** A problem being answered: its row, the pack that grades it, its content, and the goal it belongs to. */
interface Problem {
  row: ItemRow;
  pack: Pack;
  item: BaseItem;
  goal: Goal;
}

/** The answer a second opinion is asked on: the latest one, graded by a model and not looked at twice yet. */
function answerToAppeal(row: ItemRow) {
  if (row.examOpen) throw new HttpError(409, "exam", "Second opinions are available after the assessment is finished.");
  const pack = practicePack(row.pack);
  const item = pack?.schema.parse(row.body);
  const workedAnswer = WORKED_TYPES.has(row.type);
  if (!pack || !item || !(pack.appealable?.(item) || workedAnswer)) throw new HttpError(409, "not_appealable", "This answer was graded by code, so there's no second opinion to ask for.");
  const attempt = [...row.attempts].reverse().find((a) => a.kind === "answer" && a.response !== null);
  if (!attempt) throw new HttpError(409, "no_answer", "Answer the question first.");
  if (!attempt.model) throw new HttpError(409, "not_appealable", "This answer wasn't graded by a model, so there's no second opinion to ask for.");
  if (attempt.appeal) throw new HttpError(409, "conflict", "This answer already has a second opinion.");
  return { pack, item, workedAnswer, attempt };
}

/** `POST /api/items/:id/appeal` — "This grade looks wrong": a second model grades the latest answer afresh. */
export async function appealGrade({ deps, store, home, req, res }: PracticeContext, itemId: string): Promise<void> {
  try {
    const { reason } = AppealSchema.parse(await readJsonBody(req));
    const row = store.item(itemId);
    const { pack, item, workedAnswer, attempt } = answerToAppeal(row);
    const { goal } = store.conceptWithGoal(row.conceptId);
    const second = secondOpinionConfig(await loadConfig(home), attempt.model);
    if (!second.model) throw new HttpError(409, "no_model", "Connect a model first.");
    // A second opinion on an answer given in a standing exam belongs to the exam's cost (U2).
    const appealFeature = row.attempts[0]?.id === attempt.id ? examFeature(store, row.assessmentId) : undefined;
    const g = await withUsage({ goalId: goal.id, ...(appealFeature ? { feature: appealFeature } : {}) }, () => {
      if (workedAnswer) return gradeWorked({ streamer: deps.streamer, config: second.config }, goal, item as WorkedProblem, attempt.response!);
      return pack.grade(item, attempt.response!, { streamer: deps.streamer, config: second.config, verifier: deps.verifier, goal });
    });
    const { mastery } = store.appealAttempt(row.id, attempt.id, {
      reason: reason ?? null,
      score: g.score,
      correct: g.correct,
      feedback: g.feedback,
      model: g.model ?? second.model,
    });
    store.addJournal(goal.id, "practice", `Second opinion on a graded answer: ${Math.round(attempt.score * 100)}% → ${Math.round(g.score * 100)}%${reason ? ` (learner: ${reason.slice(0, 200)})` : ""}.`);
    await writeGoalWorkspace(store, home, goal.id);
    // Who actually graded it: a fallback could have landed back on the original model.
    sendJson(res, 200, { ...g, originalScore: attempt.score, differentModel: !!g.model && g.model !== attempt.model, mastery, item: publicItem(store.item(row.id)) });
  } catch (err) {
    toHttp(err);
  }
}

/**
 * Exam rules for a problem whose exam is open: no solutions, and none once the exam is being scored. A standing exam
 * takes one answer each; a checkpoint or starting-point check takes a changed answer until it is finished (CQ2).
 */
function checkExamAllows(store: Store, row: ItemRow, reveal: boolean): void {
  if (reveal) throw new HttpError(409, "exam", "Solutions show after you finish.");
  if (store.db.get("SELECT 1 FROM standing_exams WHERE id = ? AND status = 'grading'", row.assessmentId)) {
    throw new HttpError(409, "exam", "This exam is finished and being scored.");
  }
  if (row.standingExam && row.attempts.some((a) => a.kind === "answer")) throw new HttpError(409, "exam", "You've already answered this one.");
}

/** A question of an open checkpoint or starting-point check, not a standing exam's: its answer can be changed (CQ2). */
const inOpenCheck = (row: ItemRow) => row.examOpen && !row.standingExam;

/**
 * The answers sent to an open check's questions while they are graded (CQ2), by the number each was sent with. Of two
 * answers to one question graded at once (the phone and the computer), the one sent last is kept: an earlier one is
 * refused while a later one is still being graded or once it is recorded. A later one that fails doesn't count.
 */
class CheckAnswers {
  #sent = 0;
  readonly #items = new Map<string, { grading: Set<number>; recorded: number }>();

  /** Note an answer sent to a question; the number to check it by once it is graded. */
  send(itemId: string): number {
    this.#sent += 1;
    const entry = this.#items.get(itemId) ?? { grading: new Set<number>(), recorded: 0 };
    entry.grading.add(this.#sent);
    this.#items.set(itemId, entry);
    return this.#sent;
  }

  /** Refuse a graded answer when a later one is still being graded, or has been recorded. */
  checkLatest(itemId: string, sent: number): void {
    const entry = this.#items.get(itemId);
    const laterGrading = [...(entry?.grading ?? [])].some((n) => n > sent);
    const laterRecorded = (entry?.recorded ?? 0) > sent;
    if (laterGrading || laterRecorded) {
      throw new HttpError(409, "exam", "A newer answer to this question was sent while this one was being graded, so the newer one is kept.");
    }
  }

  /** The answer sent as `sent` is recorded. */
  recorded(itemId: string, sent: number): void {
    const entry = this.#items.get(itemId);
    if (entry) entry.recorded = Math.max(entry.recorded, sent);
  }

  /** Done with an answer (recorded or not); a question with none left being graded is forgotten. */
  done(itemId: string, sent: number): void {
    const entry = this.#items.get(itemId);
    if (!entry) return;
    entry.grading.delete(sent);
    if (entry.grading.size === 0) this.#items.delete(itemId);
  }
}

/** One record of answers being graded per gateway (per store), so that two in one process don't share it. */
const checkAnswersByStore = new WeakMap<Store, CheckAnswers>();
function checkAnswersFor(store: Store): CheckAnswers {
  let found = checkAnswersByStore.get(store);
  if (!found) {
    found = new CheckAnswers();
    checkAnswersByStore.set(store, found);
  }
  return found;
}

/** What is recorded of one go at a problem: what was written, and how it was graded. */
interface Graded {
  response: string | null;
  working: string | null;
  feedback: GradeResult;
}

/** The answer as it was sent, once it is known that it can be graded the way it asks to be. */
function readAnswer({ deps }: PracticeContext, { row, pack, item, goal }: Problem, body: unknown) {
  const parsed = AttemptSchema.parse(body);
  const response = parsed.response;
  const working = parsed.working?.trim() ? parsed.working : null;
  // Steps and answer in one box (PW2): only for a problem that is answered that way here; otherwise the answer line.
  const worked = !!parsed.worked && workedItem(row, goal);
  if (parsed.worked && !worked) throw new HttpError(409, "not_worked", "This problem takes its answer on the answer line.");
  // From a photo (PH9): only a worked answer, which a model grades.
  if (parsed.photo && !worked) throw new HttpError(409, "not_worked", "Only a problem you work out can be graded from a photo.");
  if (worked && !parsed.photo && !response.trim()) throw new HttpError(422, "not_an_answer", "Write your working and your answer first.");
  const refusal = worked ? null : pack.precheck?.(item, response);
  if (refusal) throw new HttpError(422, "not_an_answer", refusal);
  if (pack.needsVerifier && !deps.verifier && !worked) throw new HttpError(503, "verifier", "The checker isn't available.");
  return { response, working, worked, photo: parsed.photo };
}

/** Grade the answer: a worked one by a model (the working and the result), any other as its pack grades it. */
async function gradeResponse({ deps, store }: PracticeContext, { row, pack, item, goal }: Problem, config: Config, answer: { response: string; worked: boolean }, photo: GradePhoto | undefined): Promise<GradeResult & { transcript?: string }> {
  // Billed to the item's goal; an answer in a standing exam or original work is billed to that feature (U2).
  // Only while the exam is open: practising one of its questions afterwards is ordinary practice.
  const feature = row.examOpen ? examFeature(store, row.assessmentId) : undefined;
  try {
    return await withUsage({ goalId: goal.id, ...(feature ? { feature } : {}) }, () => {
      if (answer.worked) return gradeWorked({ streamer: deps.streamer, config }, goal, item as WorkedProblem, answer.response, photo);
      return pack.grade(item, answer.response, { streamer: deps.streamer, config, verifier: deps.verifier, goal });
    });
  } catch (err) {
    if (answer.worked && err instanceof ModelCallError) throw new HttpError(502, "grader", modelErrorMessage(err));
    throw err;
  }
}

/** Check and grade an answer. An answer that couldn't be read is refused here, so nothing is recorded of it. */
async function gradeAnswer(ctx: PracticeContext, problem: Problem, body: unknown): Promise<Graded> {
  const answer = readAnswer(ctx, problem, body);
  const config = await loadConfig(ctx.home);
  if (answer.worked && !config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  const photo = answer.photo ? await photoToGrade(answer.photo, config, ctx.deps.openrouterPrices) : undefined;
  const feedback = await gradeResponse(ctx, problem, config, answer, photo);
  let response = answer.response;
  // What the photo says is the answer kept, as if it had been typed.
  if (photo) {
    // A photo with no answer in it isn't counted, as an answer that couldn't be read isn't (CK8).
    if (unanswered(feedback.transcript)) throw new HttpError(422, "unreadable", UNANSWERED);
    response = feedback.transcript ?? "";
  }
  // Not read is not wrong (CK8): nothing is recorded, not even as a first attempt; it's written again.
  if (feedback.unreadable) throw new HttpError(422, "unreadable", `${feedback.feedback} It isn't counted: write it again.`);
  return { response, working: answer.working, feedback };
}

/** After grading an exam's answer: the exam is still open, and (in a standing exam) the question still unanswered; otherwise the answer is refused. */
function checkExamStillTakes(store: PracticeContext["store"], itemId: string): void {
  const now = store.item(itemId);
  if (!now.examOpen) throw new HttpError(409, "exam", "This check was finished before this answer was in, so it isn't counted.");
  checkExamAllows(store, now, false);
}

/** `POST /api/items/:id/attempt` and `…/reveal`: an answer to a problem, graded and recorded; or its solution shown. */
export async function answerOrReveal(ctx: PracticeContext, itemId: string, reveal: boolean): Promise<void> {
  const { store, home, req, res } = ctx;
  try {
    const row = store.item(itemId);
    const pack = practicePack(row.pack);
    if (!pack) throw new HttpError(409, "pack_unsupported", "This problem can't be graded.");
    const item = pack.schema.parse(row.body);
    const { goal } = store.conceptWithGoal(row.conceptId);
    if (row.examOpen) checkExamAllows(store, row, reveal);
    const body = await readJsonBody(req, PHOTO_BODY);
    // An answer to an open check's question (CQ2): it may replace one given, so only the latest sent is kept.
    const checkAnswers = checkAnswersFor(store);
    const sent = !reveal && inOpenCheck(row) ? checkAnswers.send(row.id) : null;
    let counted: boolean;
    let mastery: ReturnType<Store["recordAttempt"]>["mastery"];
    let feedback: GradeResult;
    try {
      let graded: Graded;
      if (reveal) {
        // Looking at the solution before answering counts as not knowing it (first time only).
        graded = { response: null, working: null, feedback: { correct: false, score: 0, feedback: "Solution shown.", grader: "deterministic" } };
      } else {
        graded = await gradeAnswer(ctx, { row, pack, item, goal }, body);
      }
      // Grading takes a while: an exam finished meanwhile, a standing exam's question answered meanwhile, or a newer
      // answer sent meanwhile on another device (the phone, PH11), takes no answer for it. (Checked and recorded with no wait in between.)
      if (row.examOpen) checkExamStillTakes(store, row.id);
      if (sent !== null) checkAnswers.checkLatest(row.id, sent);
      feedback = graded.feedback;
      ({ counted, mastery } = store.recordAttempt(row.id, {
        kind: reveal ? "reveal" : "answer",
        response: graded.response,
        working: graded.working,
        score: feedback.score,
        correct: feedback.correct,
        feedback: feedback.feedback,
        grader: feedback.grader,
        model: feedback.model ?? null,
      }));
      if (sent !== null) checkAnswers.recorded(row.id, sent);
    } finally {
      if (sent !== null) checkAnswers.done(row.id, sent);
    }
    await writeGoalWorkspace(store, home, goal.id);
    // During an exam the grade is kept back until the assessment is finished.
    if (row.examOpen) sendJson(res, 200, { recorded: true, correct: false, score: 0, feedback: "", counted, item: publicItem(store.item(row.id)) });
    else sendJson(res, 200, { ...feedback, counted, mastery, item: publicItem(store.item(row.id)) });
  } catch (err) {
    toHttp(err);
  }
}
