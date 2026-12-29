import { isScanSource } from "../course/documents.ts";
import { bandOf, offersTeachBack } from "../learner/band.ts";
import type { Blueprint } from "../session/blueprint.ts";
import type { CheckQuestion, VerifiedLesson } from "../session/lesson.ts";
import { lessonVersions, type LessonVersion } from "../session/lesson-versions.ts";
import type { SessionAssets } from "../session/prepare.ts";
import { audienceFor, SIMPLIFY_RUBRIC, TEACH_RUBRIC, type Audience } from "../session/teachback.ts";
import type { SessionRow, Store } from "../state/store.ts";
import { usageTotals } from "../usage/ledger.ts";
import { publicItem } from "./practice.ts";
import { assetsOf, checksOf, teachOf, type CheckResult, type TeachSimplify } from "./session-context.ts";

/** A check question as the browser gets it: the rubric, the answer and the key only once it is answered. */
interface ShownCheckQuestion {
  question: string;
  kind?: "problem" | "explain" | "choice" | "figure";
  rubric?: string[];
  answer?: string | null;
  /** A plugin's question: why its answer is right, as Markdown. */
  solution?: string;
  options?: string[];
  correctIndex?: number;
  /** The objective it serves (LQ1), for the check's results by objective (GI3). */
  objective?: string;
}
type ShownLesson = Omit<VerifiedLesson, "checkQuestions"> & { checkQuestions: ShownCheckQuestion[] };

/** The audience for a teach-back; if standing can't be read, a newcomer (the page must still load). */
export function audienceSafe(store: Store, conceptId: string): Audience {
  try {
    return audienceFor(store, conceptId);
  } catch {
    return { label: "a curious friend who hasn't studied this", knows: "nothing about this subject; ordinary school knowledge only" };
  }
}

/** The lessons already finished on a lesson's concept (not counting this one), and the work on it so far. */
function priorOf(store: Store, s: SessionRow): { lessons: number; estimate: number | null } | null {
  const focus = (s.blueprint as Blueprint).focus;
  const concept = focus ? store.concepts(s.goalId).find((c) => c.id === focus.conceptId) : undefined;
  return concept ? { lessons: concept.lessons - (s.status === "done" ? 1 : 0), estimate: concept.mastery.estimate } : null;
}

/** Before it is answered: the question, its kind and a choice's options only (not the rubric, a problem's answer or the key). After: those too. */
function shownCheckQuestion(q: CheckQuestion, answered: boolean): ShownCheckQuestion {
  const shown = { question: q.question, kind: q.kind ?? "explain", ...(q.kind === "choice" ? { options: q.options ?? [] } : {}), ...(q.extra ? { extra: true } : {}), ...(q.objective ? { objective: q.objective } : {}) };
  if (!answered) return shown;
  return { ...shown, rubric: q.rubric, answer: q.answer ?? null, ...(q.kind === "choice" ? { correctIndex: q.correct ?? 0 } : {}), ...(q.item ? { solution: q.item.solution } : {}) };
}

/** The lesson with its check questions as the browser may see them now. */
export function shownLesson(lesson: VerifiedLesson | null, checks: CheckResult[]): ShownLesson | null {
  if (!lesson) return null;
  return {
    ...lesson,
    checkQuestions: lesson.checkQuestions.map((q, i) => shownCheckQuestion(q, checks.some((c) => c.index === i))),
  };
}

/** The practice items with these ids, as the browser sees them; one that is gone is left out. */
function publicItems(store: Store, ids: string[]) {
  return ids.flatMap((id) => {
    try {
      return [publicItem(store.item(id))];
    } catch {
      return [];
    }
  });
}

/** Teach-back (F1): who to explain to, the rubric, and the attempts so far. Only with a lesson, and not for a K–2 student. */
function teachView(store: Store, s: SessionRow, assets: SessionAssets) {
  const focus = (s.blueprint as Blueprint).focus;
  if (!assets.lesson || !focus) return null;
  if (!offersTeachBack(store.getGoal(s.goalId))) return null;
  return {
    audience: audienceSafe(store, focus.conceptId),
    rubric: TEACH_RUBRIC,
    attempts: teachOf(s),
    simplify: (s.progress.teachSimplify as TeachSimplify | undefined) ?? null,
    simplifyRubric: SIMPLIFY_RUBRIC,
  };
}

/** The conversation, each reply that changed the lesson (LC1) marked with the version it made. */
function withChanges(messages: { id: number; role: "user" | "assistant"; text: string; ts: string }[], versions: LessonVersion[]) {
  return messages.map((m) => {
    const made = versions.find((v) => v.kind === "change" && v.messageId === m.id);
    if (!made) return m;
    return { ...m, change: { n: made.n, summary: made.summary } };
  });
}

/** What the browser sees. Check-question rubrics stay hidden until that question is answered. */
export function sessionView(store: Store, s: SessionRow, fresh: boolean) {
  const assets = assetsOf(s);
  const checks = checksOf(s);
  const lesson = shownLesson(assets.lesson, checks);
  const currentFocus = (s.blueprint as Blueprint).focus;
  const focusConcept = currentFocus ? store.concepts(s.goalId).find((c) => c.id === currentFocus.conceptId) : undefined;
  // (Those of the lesson written in a guided one's place aren't the reading's, GU4.)
  const versions = assets.lesson?.guided ? [] : lessonVersions(store.db, s.id);
  return {
    id: s.id,
    status: s.status,
    fresh,
    // A lesson already started or studied keeps its text; its goals changed on the calendar since (CAL4).
    goalsChanged: !!currentFocus && !!focusConcept && focusConcept.masteryCriteria !== currentFocus.masteryCriteria,
    error: s.error,
    blueprint: s.blueprint as Blueprint,
    // The age band the page is laid out for (D101): the goal's grade as it is now, so a change shows at once. Null: no grade.
    band: bandOf(store.getGoal(s.goalId).audienceGrade)?.id ?? null,
    // Where the learner stands on the concept this lesson is about: a second lesson on it says why there is one.
    prior: priorOf(store, s),
    lesson,
    // It has been taught the other way too (GU2): what was highlighted may be in that one.
    switched: !!assets.otherLesson,
    // The lesson has practice still to be made, when the learner gets to it (PD1).
    practicePending: !!assets.practicePending,
    items: publicItems(store, assets.itemIds),
    // Interleaved problems from an earlier concept.
    reviewItems: publicItems(store, assets.reviewItemIds ?? []),
    reviewConcept: assets.reviewConcept ?? null,
    // The learner's own sources for this concept, and the reading this session assigned (N1).
    // Each marked with whether it has a saved copy to read in the lesson (RL1a).
    sources: withCopy(store, s.goalId, assets.sources ?? []),
    reading: assets.reading ? withCopy(store, s.goalId, [assets.reading])[0]! : null,
    // Problems the learner reported in the lesson, and what the tutor made of each (L2).
    reports: assets.reports ?? [],
    teach: teachView(store, s, assets),
    progress: {
      step: (s.progress.step as string | undefined) ?? null,
      reached: (s.progress.reached as string | undefined) ?? (s.progress.step as string | undefined) ?? null,
      checks,
      reviews: (s.progress.reviews as number | undefined) ?? 0,
    },
    messages: withChanges(store.tutorMessages(s.id), versions),
    // The lesson's versions (LC1): empty until its text is first changed.
    versions,
    summary: s.summary,
    usage: usageTotals(store.db, { sessionId: s.id }),
    preparedAt: s.preparedAt,
    startedAt: s.startedAt,
  };
}

/**
 * The lesson's resources, each with whether it has a saved copy, still in its goal's library, to open in the lesson
 * (RL1a), and whether that copy is a scan's pages (GU3a).
 */
function withCopy<S extends { id: number }>(store: Store, goalId: string, sources: readonly S[]): (S & { copy: boolean; scan?: true })[] {
  if (!sources.length) return [];
  const ids = sources.map((x) => x.id);
  const kept = new Set(
    store.db
      .all<{ id: number }>(`SELECT s.id FROM library_sources s JOIN snapshots sn ON sn.source_id = s.id WHERE s.goal_id = ? AND s.status = 'active' AND s.id IN (${ids.map(() => "?").join(",")})`, goalId, ...ids)
      .map((r) => r.id),
  );
  const active = new Set(store.db.all<{ id: number }>(`SELECT id FROM library_sources WHERE goal_id = ? AND status = 'active' AND id IN (${ids.map(() => "?").join(",")})`, goalId, ...ids).map((r) => r.id));
  // A scan's copy is its pages, with no text (GU3a).
  return sources.map((x) => (kept.has(x.id) ? { ...x, copy: true } : active.has(x.id) && isScanSource(store, x.id) ? { ...x, copy: true, scan: true as const } : { ...x, copy: false }));
}
