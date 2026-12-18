import { z } from "zod";
import { gradingKeyIdeas, teachPlaces } from "../session/lesson.ts";
import type { SessionAssets } from "../session/prepare.ts";
import { gradeSimplify, gradeTeachBack, keepExplanation, sentenceCount, studentQuestions, type Place } from "../session/teachback.ts";
import type { SessionRow } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { offersTeachBack } from "../learner/band.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { secondOpinionConfig } from "./practice.ts";
import { graderError, teachOf, type LessonContext, type TeachAttempt, type TeachSimplify } from "./session-context.ts";
import { audienceSafe } from "./session-view.ts";

// ----- Teach-back (F1–F2, the Feynman technique): explain it to someone below your level -----

const TeachSchema = z.strictObject({ explanation: z.string().trim().min(20, "Explain it in a few sentences at least.").max(6000) });
const TeachSimplifySchema = z.strictObject({ short: z.string().trim().min(10).max(1200), analogy: z.string().trim().min(10).max(1200) });
const TeachAnswerSchema = z.strictObject({ answers: z.array(z.string().trim().max(2000)).max(3) });

/** Places a teach-back gap can point back to: today's lesson sections, then the learner's sources for the concept. */
function placesOf(assets: SessionAssets): Place[] {
  return [
    // (The headings as built: a change in the conversation doesn't move where a gap points, LC1.)
    ...(assets.lesson ? teachPlaces(assets.lesson) : []).map((label) => ({ kind: "lesson" as const, label })),
    ...(assets.sources ?? []).map((x) => ({ kind: "source" as const, label: `${x.title}${x.locator ? `, ${x.locator}` : ""}` })),
  ];
}

/** What the teach-back's model calls are counted under. */
function teachUsage(ctx: LessonContext) {
  return { goalId: ctx.goal.id, sessionId: ctx.session.id, feature: "teach_back" as const };
}

/**
 * Grade an attempt and store it. The session's first graded attempt is evidence; later ones show the improvement only.
 * Returns the graded attempt, and the session as it is once stored.
 */
async function gradeAttempt(ctx: LessonContext, attempt: TeachAttempt): Promise<{ attempt: TeachAttempt; session: SessionRow }> {
  const { store, goal, assets } = ctx;
  const focus = ctx.bp.focus!;
  const concept = store.conceptWithGoal(focus.conceptId).concept;
  const g = await withUsage(teachUsage(ctx), () =>
    gradeTeachBack(ctx.llm, goal, {
      concept,
      audience: audienceSafe(store, focus.conceptId),
      keyIdeas: gradingKeyIdeas(assets.lesson!),
      places: placesOf(assets),
      explanation: attempt.explanation,
      questions: attempt.questions,
      answers: attempt.answers ?? [],
    }),
  ).catch(graderError);
  let s = store.session(ctx.session.id); // another request may have written meanwhile
  const counted = !teachOf(s).some((a) => a.result);
  if (counted) {
    store.recordEvidence(focus.conceptId, { kind: "explain", score: g.score, grader: "llm", note: "teach-back", artifactRef: `teach:${s.id}` });
    if (g.misconception) store.addMisconception(focus.conceptId, g.misconception);
  }
  const done: TeachAttempt = { ...attempt, result: { score: g.score, feedback: g.feedback, gaps: g.gaps, misconception: g.misconception, jargon: g.jargon, model: g.model, counted } };
  // The best explanation of each concept is kept (F4), whether or not this attempt counted.
  keepExplanation(store, focus.conceptId, attempt.explanation, g.score, "teach");
  s = store.updateSession(s.id, { progress: { ...s.progress, teach: [...teachOf(s).filter((a) => a.result), done] } });
  await writeGoalWorkspace(store, ctx.home, goal.id);
  return { attempt: done, session: s };
}

/** POST /teach — the learner's explanation; a student at the audience's level asks up to 3 questions. */
export async function teach(ctx: LessonContext): Promise<void> {
  const { store, goal, assets, bp } = ctx;
  let s = ctx.session;
  const { explanation } = TeachSchema.parse(await readJsonBody(ctx.req));
  if (!assets.lesson || !bp.focus) throw new HttpError(404, "not_found", "This lesson has nothing to teach back.");
  if (!offersTeachBack(goal)) throw new HttpError(409, "conflict", "A student in kindergarten to grade 2 isn't asked for a teach-back.");
  // The first attempt is the one that counts, so it can't be reworked after seeing the student's
  // questions: answer them first. Later attempts (shown, not counted) can be replaced freely.
  if (teachOf(s).some((a) => !a.result) && !teachOf(s).some((a) => a.result)) {
    throw new HttpError(409, "conflict", "Answer your student's questions first: your first explanation is the one that counts.");
  }
  const concept = store.conceptWithGoal(bp.focus.conceptId).concept;
  const { questions } = await withUsage(teachUsage(ctx), () => studentQuestions(ctx.llm, goal, concept, audienceSafe(store, bp.focus!.conceptId), explanation)).catch(graderError);
  let attempt: TeachAttempt = { explanation, questions };
  if (questions.length === 0) {
    // nothing to ask: grade it as it stands
    const graded = await gradeAttempt(ctx, attempt);
    attempt = graded.attempt;
    s = graded.session;
  } else {
    s = store.session(s.id);
    // One open attempt at a time: a new explanation replaces an unanswered one.
    s = store.updateSession(s.id, { progress: { ...s.progress, teach: [...teachOf(s).filter((a) => a.result), attempt] } });
  }
  sendJson(ctx.res, 200, { attempt, attempts: teachOf(s) });
}

/** POST /teach-answer — answers to the student's questions; then the whole exchange is graded. */
export async function answerStudent(ctx: LessonContext): Promise<void> {
  const { answers } = TeachAnswerSchema.parse(await readJsonBody(ctx.req));
  const open = teachOf(ctx.session).find((a) => !a.result);
  if (!open || !ctx.assets.lesson || !ctx.bp.focus) throw new HttpError(409, "conflict", "Explain it first.");
  const graded = await gradeAttempt(ctx, { ...open, answers: open.questions.map((_, i) => answers[i] ?? "") });
  sendJson(ctx.res, 200, { attempt: graded.attempt, attempts: teachOf(graded.session) });
}

/** POST /teach-simplify — F3: boil it down to three sentences and an analogy. Graded, shown, never evidence. */
export async function simplify(ctx: LessonContext): Promise<void> {
  const { store, goal, assets, bp } = ctx;
  const body = TeachSimplifySchema.parse(await readJsonBody(ctx.req));
  if (!assets.lesson || !bp.focus || !teachOf(ctx.session).some((a) => a.result)) throw new HttpError(409, "conflict", "Explain it in full first; then simplify.");
  const n = sentenceCount(body.short);
  if (n > 3) throw new HttpError(400, "too_long", `That's ${n} sentences. The short version is three at most.`);
  const focus = bp.focus;
  const g = await withUsage(teachUsage(ctx), () =>
    gradeSimplify(ctx.llm, goal, { concept: store.conceptWithGoal(focus.conceptId).concept, audience: audienceSafe(store, focus.conceptId), keyIdeas: gradingKeyIdeas(assets.lesson!), short: body.short, analogy: body.analogy }),
  ).catch(graderError);
  const simplified: TeachSimplify = { short: body.short, analogy: body.analogy, score: g.score, feedback: g.feedback };
  const s = store.session(ctx.session.id);
  store.updateSession(s.id, { progress: { ...s.progress, teachSimplify: simplified } });
  sendJson(ctx.res, 200, { simplify: simplified });
}

/** POST /teach-appeal — one second opinion, on the attempt that counted. */
export async function appealTeach(ctx: LessonContext): Promise<void> {
  const { store, goal, assets, bp } = ctx;
  const counted = teachOf(ctx.session).find((a) => a.result?.counted);
  if (!counted?.result || !assets.lesson || !bp.focus) throw new HttpError(409, "conflict", "There's no graded teach-back to look at again.");
  if (counted.appeal) throw new HttpError(409, "conflict", "This teach-back already has a second opinion.");
  const second = secondOpinionConfig(ctx.config, counted.result.model ?? null);
  if (!second.model) throw new HttpError(409, "no_model", "Connect a model first.");
  const focus = bp.focus;
  const g = await withUsage(teachUsage(ctx), () =>
    gradeTeachBack({ ...ctx.llm, config: second.config }, goal, {
      concept: store.conceptWithGoal(focus.conceptId).concept,
      audience: audienceSafe(store, focus.conceptId),
      keyIdeas: gradingKeyIdeas(assets.lesson!),
      places: placesOf(assets),
      explanation: counted.explanation,
      questions: counted.questions,
      answers: counted.answers ?? [],
    }),
  ).catch(graderError);
  let s = store.session(ctx.session.id);
  const now = teachOf(s);
  const target = now.find((a) => a.result?.counted);
  if (!target?.result || target.appeal) throw new HttpError(409, "conflict", "This teach-back already has a second opinion.");
  const updated: TeachAttempt = {
    ...target,
    result: { ...target.result, score: g.score, feedback: g.feedback, gaps: g.gaps, misconception: g.misconception, jargon: g.jargon },
    appeal: { originalScore: target.result.score, model: g.model },
  };
  store.rescoreEvidence(focus.conceptId, `teach:${s.id}`, g.score);
  // As for explain checks: a clean second grade clears the misconception the first one noted; a new one is recorded.
  if (target.result.misconception && g.score >= 0.8 && !g.misconception) {
    store.resolveMisconceptionNamed(focus.conceptId, target.result.misconception);
  }
  if (g.misconception && g.misconception !== target.result.misconception) store.addMisconception(focus.conceptId, g.misconception);
  // The kept explanation (F4) carries this attempt's grade when it is this attempt's text: keep it in step.
  store.db.run("UPDATE explanations SET score = ? WHERE concept_id = ? AND text = ?", g.score, focus.conceptId, target.explanation);
  s = store.updateSession(s.id, { progress: { ...s.progress, teach: now.map((a) => (a === target ? updated : a)) } });
  store.addJournal(goal.id, "session", `Second opinion on a teach-back: ${Math.round(target.result.score * 100)}% → ${Math.round(g.score * 100)}%.`);
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { attempt: updated, attempts: teachOf(s), differentModel: !!g.model && g.model !== target.result.model });
}
