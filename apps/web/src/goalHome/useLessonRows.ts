import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";
import type { RowFacts } from "../conceptRow.ts";
import { keepReadings, useFetchingReadings } from "../courseDownload.ts";
import { isLesson } from "../queueItems.ts";

/** Each concept's latest finished lesson, by its session id, from the goal's finished lessons (newest first). */
export function latestLessons(lessons: readonly { id: string; conceptId: string }[]): Map<string, string> {
  const latest = new Map<string, string>();
  for (const l of lessons) if (!latest.has(l.conceptId)) latest.set(l.conceptId, l.id);
  return latest;
}

/** The latest finished lesson on each concept (LS1): read again from its row, at no cost. */
export function useLastLessons(goal: GoalSummary["goal"], summary: GoalSummary) {
  const [lastLesson, setLastLesson] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    api
      .getFinishedLessons(goal.slug)
      .then((r) => {
        if (live) setLastLesson(latestLessons(r.lessons));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [goal.slug, summary]);
  return lastLesson;
}

/** The flashcards due, under the concept each is on. */
function dueCardsByConcept(cards: api.DueCard[]): Map<string, api.DueCard[]> {
  const due = new Map<string, api.DueCard[]>();
  for (const card of cards) due.set(card.conceptId, [...(due.get(card.conceptId) ?? []), card]);
  return due;
}

/** A lesson just asked for, as the queue will list it: shown until the queue's own answer replaces it. */
function waitingItem(goal: GoalSummary["goal"], c: { id: string; title: string }): api.QueueItem {
  return { id: `new-${c.id}`, goalSlug: goal.slug, goalStatement: goal.statement, learnerId: "", learnerName: null, conceptId: c.id, conceptTitle: c.title, context: null, state: "waiting", stage: null, message: null };
}

/**
 * What each concept row shows (T4): the lesson queue (QU1), the goal's own lesson (under way or prepared ahead),
 * and the flashcards due on each concept. Looked at again every few seconds while a lesson of this goal is being built.
 */
export function useLessonRows(goal: GoalSummary["goal"], summary: GoalSummary, onQueued: (() => void) | undefined) {
  // The whole queue: a row says of its lesson what the toast and the Queue page say, which counts every item.
  const [queueView, setQueueView] = useState<api.LessonQueueView>({ items: [], held: false });
  const queueItems = queueView.items;
  // Lessons whose readings are being downloaded (GU4): not in the queue yet, and shown on their rows as being built.
  const fetching = useFetchingReadings();
  const fetched = summary.concepts.filter((c) => fetching.has(c.id)).map((c): api.QueueItem => ({ ...waitingItem(goal, c), state: "building", fetching: fetching.get(c.id)! }));
  // (A lesson's practice being made, PQ1, and a goal's roadmap being built, QP1, are in the queue too: neither is
  // a lesson waiting on a concept's row.)
  const queuedLessons = [...fetched, ...queueItems.filter((i) => isLesson(i) && !fetched.some((f) => f.conceptId === i.conceptId))];
  const [ownLesson, setOwnLesson] = useState<RowFacts["session"]>(null);
  const [dueByConcept, setDueByConcept] = useState<Map<string, api.DueCard[]>>(new Map());
  const [queueError, setQueueError] = useState<{ id: string; message: string } | null>(null);
  const [lookAgain, setLookAgain] = useState(0);
  // The goal's own lesson being written ("Start lesson"): its row is built once it's done.
  const [preparing, setPreparing] = useState(false);
  // Lessons set aside when another was opened (PK1): their rows go back to them.
  const [parked, setParked] = useState<api.SessionState["parked"]>([]);
  useEffect(() => {
    let live = true;
    void api
      .getLessonQueue()
      .then((q) => live && setQueueView(q))
      .catch(() => {});
    void api
      .getSession(goal.slug)
      .then((s) => {
        if (!live) return;
        setPreparing(!!s.preparing);
        setParked(s.parked ?? []);
        setOwnLesson(s.session ? { status: s.session.status, fresh: s.session.fresh, focusId: s.session.blueprint.focus?.conceptId ?? null } : null);
        setDueByConcept(dueCardsByConcept(s.dueCards));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [goal.slug, summary, lookAgain]);
  const building = preparing || queueItems.some((i) => i.goalSlug === goal.slug && (i.state === "waiting" || i.state === "building"));
  useEffect(() => {
    if (!building) return;
    const t = setInterval(() => setLookAgain((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [building]);
  const queue = (c: { id: string; title: string }) => {
    setQueueError(null);
    // Shown as queued at once; the queue's own answer replaces it.
    setQueueView((q) => ({ ...q, items: [...q.items, waitingItem(goal, c)] }));
    // Its readings first (GU4): the lesson is made from them.
    keepReadings(goal.slug, c.id)
      .then(() => api.queueLesson(goal.slug, c.id))
      .then((q) => {
        setQueueView(q);
        onQueued?.();
      })
      .catch((e: Error) => {
        setQueueView((q) => ({ ...q, items: q.items.filter((i) => i.id !== `new-${c.id}`) }));
        setQueueError({ id: c.id, message: e.message });
      });
  };
  const queueChange = (c: { id: string }, change: Promise<api.LessonQueueView>) => {
    setQueueError(null);
    change.then(setQueueView).catch((e: Error) => setQueueError({ id: c.id, message: e.message }));
  };
  /**
   * "Build it again" (QL1): a new lesson in place of the one there is, built first; the queue's toast takes over.
   * `context`: what the learner asked it to focus on (QF1). `prompt` (PX3): the writer's prompt chosen; none, a fresh
   * one. Returns why the queue refused it, or null.
   */
  const rebuild = async (c: { id: string }, context: string | null, prompt?: api.PromptChoice): Promise<string | null> => {
    setQueueError(null);
    try {
      // (A prompt chosen writes a lesson of its own, without the reading as its body.)
      if (!prompt) await keepReadings(goal.slug, c.id);
      setQueueView(await api.rebuildLesson(goal.slug, c.id, context, prompt));
      onQueued?.();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  /** A lesson asked for with a focus (RM1): built first, ahead of what waits. Returns why the queue refused it, or null. */
  const queueFirst = async (c: { id: string }, context: string | null): Promise<string | null> => {
    setQueueError(null);
    try {
      await keepReadings(goal.slug, c.id);
      setQueueView(await api.queueLessonFirst(goal.slug, c.id, context));
      onQueued?.();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  return { queueView, queuedLessons, ownLesson, dueByConcept, queueError, setLookAgain, parked, queue, queueFirst, queueChange, rebuild };
}
