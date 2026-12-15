import { z } from "zod";
import { answerText } from "../packs/choice.ts";
import { practicePack } from "../packs/registry.ts";
import { diagnoseMistakes } from "../session/grading.ts";
import type { Store } from "../state/store.ts";
import { usageTotals } from "../usage/ledger.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { readJsonBody, sendJson } from "./http.ts";
import { checksOf, teachOf, type LessonContext, type TeachAttempt } from "./session-context.ts";

const CompleteSchema = z.strictObject({ reflection: z.string().trim().max(2000).optional().nullable() });

type Item = ReturnType<Store["item"]>;

/** The practice items with these ids; one that is gone is left out. */
function itemsOf(store: Store, ids: string[]): Item[] {
  return ids.flatMap((id) => {
    try {
      return [store.item(id)];
    } catch {
      return [];
    }
  });
}

/** The first attempt at each item that has one. */
function firstAttempts(items: Item[]) {
  return items.filter((i) => i.attempts.length > 0).map((i) => i.attempts[0]!);
}

/** The items whose first attempt was a wrong answer, as the diagnosis reads them: the problem, what was expected, what was given. */
function wrongFirstAnswers(items: Item[]) {
  return items.flatMap((item) => {
    const first = item.attempts[0];
    if (!first || first.kind !== "answer" || first.correct) return [];
    const pack = practicePack(item.pack);
    if (!pack) return [];
    const body = pack.schema.parse(item.body);
    return [{ prompt: body.prompt, expected: pack.expectedText(body), response: answerText(body, first.response ?? "") }];
  });
}

/** The misconceptions a concept has open now. */
function openMisconceptions(ctx: LessonContext, conceptId: string): string[] {
  return ctx.store.concepts(ctx.goal.id).find((c) => c.id === conceptId)?.openMisconceptions ?? [];
}

/**
 * What the wrong practice answers show about the lesson's concept: its misconceptions, noted on it, and the slips in
 * the steps, kept with the lesson's summary (GI4). A failed diagnosis is logged, not thrown.
 */
async function diagnoseFocus(ctx: LessonContext, items: Item[]): Promise<{ misconceptions: string[]; slips: string[] }> {
  const { store, goal } = ctx;
  const focus = ctx.bp.focus;
  const wrong = wrongFirstAnswers(items);
  if (!focus || !wrong.length) return { misconceptions: [], slips: [] };
  const known = openMisconceptions(ctx, focus.conceptId);
  try {
    const found = await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => diagnoseMistakes(ctx.llm, goal, focus.title, wrong, known));
    for (const m of found.misconceptions) store.addMisconception(focus.conceptId, m);
    return found;
  } catch (err) {
    console.error(`[session] diagnosis failed: ${(err as Error).message}`);
    return { misconceptions: [], slips: [] };
  }
}

/** Interleaved problems from an earlier concept are diagnosed against that concept. Best-effort, like the focus diagnosis. */
async function diagnoseReview(ctx: LessonContext, reviewItems: Item[]): Promise<void> {
  const { store, goal } = ctx;
  const reviewConcept = ctx.assets.reviewConcept;
  if (!reviewConcept) return;
  const wrong = wrongFirstAnswers(reviewItems);
  if (!wrong.length) return;
  const known = openMisconceptions(ctx, reviewConcept.id);
  try {
    const found = await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => diagnoseMistakes(ctx.llm, goal, reviewConcept.title, wrong, known));
    for (const m of found.misconceptions) store.addMisconception(reviewConcept.id, m);
  } catch {
    /* best-effort, like the focus diagnosis */
  }
}

/** Adds the lesson's flashcards (once per lesson) and says how many were new: one the concept already has isn't added again (WU1). */
function addLessonCards(ctx: LessonContext): number {
  const { store, assets } = ctx;
  const focus = ctx.bp.focus;
  if (!focus || !assets.lesson || ctx.session.progress.cardsAdded) return 0;
  const count = () => store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cards")!.n;
  const before = count();
  for (const c of assets.lesson.cards) store.addCard(focus.conceptId, c.front, c.back);
  return count() - before;
}

/** The interleaved problems in the summary, or null when the lesson had none. */
function reviewScore(ctx: LessonContext, reviewItems: Item[]) {
  if (!reviewItems.length) return null;
  const firsts = firstAttempts(reviewItems);
  return {
    concept: ctx.assets.reviewConcept?.title ?? null,
    answered: firsts.length,
    correct: firsts.filter((f) => f.kind === "answer" && f.correct).length,
    total: reviewItems.length,
  };
}

/** The lesson's check score as a percentage: its own questions, not extra ones asked for while checking. Null with none answered. */
function checkScore(ctx: LessonContext): number | null {
  const checks = checksOf(ctx.session).filter((c) => !ctx.assets.lesson?.checkQuestions[c.index]?.extra);
  if (!checks.length) return null;
  return Math.round((checks.reduce((a, c) => a + c.score, 0) / checks.length) * 100);
}

/** The minutes since the lesson was started (at least one), or null if it never was. */
function minutesSpent(startedAt: string | null): number | null {
  if (!startedAt) return null;
  return Math.max(1, Math.round((Date.now() - new Date(startedAt).getTime()) / 60_000));
}

/** Where the concept stands after this lesson: whether the roadmap moves on, or the next lesson stays on it. */
function standingAfter(ctx: LessonContext) {
  const focus = ctx.bp.focus;
  if (!focus) return null;
  const concept = ctx.store.concepts(ctx.goal.id).find((c) => c.id === focus.conceptId);
  if (!concept) return null;
  return { estimate: concept.mastery.estimate, mastered: concept.status === "mastered", proficient: concept.status === "proficient" };
}

/** What the lesson came to, as kept with it and shown at the end. */
function lessonSummary(ctx: LessonContext, done: { items: Item[]; reviewItems: Item[]; newMisconceptions: string[]; slips: string[]; cardsAdded: number; reflection: string | null | undefined }) {
  const s = ctx.session;
  const firsts = firstAttempts(done.items);
  return {
    concept: ctx.bp.focus?.title ?? null,
    review: reviewScore(ctx, done.reviewItems),
    practice: { answered: firsts.length, correct: firsts.filter((f) => f.correct).length, total: done.items.length },
    check: checkScore(ctx),
    reviews: (s.progress.reviews as number | undefined) ?? 0,
    newMisconceptions: done.newMisconceptions,
    // Slips in the steps, apart from trouble with the idea (GI4).
    slips: done.slips,
    cardsAdded: done.cardsAdded,
    reflection: done.reflection ?? null,
    minutes: minutesSpent(s.startedAt),
    standing: standingAfter(ctx),
  };
}

/** The journal's line about a finished lesson. */
function journalLine(summary: ReturnType<typeof lessonSummary>, taught: TeachAttempt | undefined, reflection: string | null | undefined): string {
  const parts = [
    summary.practice.answered ? `practice ${summary.practice.correct}/${summary.practice.answered} right first try` : null,
    summary.check !== null ? `check answers ${summary.check}%` : null,
    taught?.result ? `teach-back ${Math.round(taught.result.score * 100)}%` : null,
    summary.reviews ? `${summary.reviews} reviews` : null,
    summary.newMisconceptions.length ? `to work on: ${summary.newMisconceptions.join("; ")}` : null,
  ].filter(Boolean);
  return `Lesson on ${summary.concept ?? "reviews"}: ${parts.join(", ") || "done"}.${reflection ? ` Reflection: ${reflection}` : ""}`;
}

/** POST /complete — diagnose mistakes, add flashcards, journal, and prepare the next session. */
export async function completeLesson(ctx: LessonContext): Promise<void> {
  const { deps, store, goal, assets } = ctx;
  const s = ctx.session;
  const { reflection } = CompleteSchema.parse(await readJsonBody(ctx.req));
  // Practice still waiting or being made isn't waited for: the lesson ends with what was answered.
  deps.lessonQueue?.dropPractice(s.id);
  ctx.preparer.stopPractice(s.id);
  const items = itemsOf(store, assets.itemIds);
  const diagnosis = await diagnoseFocus(ctx, items);
  const cardsAdded = addLessonCards(ctx);
  // Interleaved problems from an earlier concept: counted in the summary, and diagnosed against that concept.
  const reviewItems = itemsOf(store, assets.reviewItemIds ?? []);
  await diagnoseReview(ctx, reviewItems);
  const summary = lessonSummary(ctx, { items, reviewItems, newMisconceptions: diagnosis.misconceptions, slips: diagnosis.slips, cardsAdded, reflection });
  store.updateSession(s.id, { status: "done", endedAt: true, summary, progress: { ...s.progress, cardsAdded: true } });
  const taught = teachOf(s).find((a) => a.result?.counted);
  store.addJournal(goal.id, "session", journalLine(summary, taught, reflection));
  await writeGoalWorkspace(store, ctx.home, goal.id);
  // In the background: note what this session showed about the learner (its own errors are logged).
  void deps.transcript?.afterSession(s.id); // once: only an active session can be completed
  deps.scheduler?.kick(goal.id);
  sendJson(ctx.res, 200, { summary, usage: usageTotals(store.db, { sessionId: s.id }) });
}
