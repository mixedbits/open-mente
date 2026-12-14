import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { LessonQueueView, QueueItem } from "./api.ts";
import { itemProgress, type ItemProgress } from "./queueItems.ts";

/** Where a lesson's practice problems stand while they are made through the queue (PQ1). */
export type PracticeStatus =
  | { kind: "idle" }
  /** In the queue, behind something else. `progress`: its item, for the line the queue shows about it. */
  | { kind: "waiting"; progress: ItemProgress }
  | { kind: "making"; progress: ItemProgress }
  /** Made: the page is taking them, and shows them without a click. */
  | { kind: "ready"; progress: ItemProgress }
  /** Taken out of the queue before they were made (cancelled from the toast or the Queue page). */
  | { kind: "stopped" }
  /** `progress`: the failed item, for the queue's line about it; null when the queue couldn't be asked. */
  | { kind: "failed"; message: string; progress: ItemProgress | null };

const IDLE: PracticeStatus = { kind: "idle" };
const POLL_MS = 2000;

/** The queue's item for this lesson's practice, if it has one. */
const practiceItem = (view: LessonQueueView, sessionId: string): QueueItem | undefined =>
  view.items.find((item) => item.kind === "practice" && item.sessionId === sessionId);

export function statusOf(view: LessonQueueView, item: QueueItem): PracticeStatus {
  const progress = itemProgress(view, item);
  if (item.state === "failed") return { kind: "failed", message: item.message ?? "The practice problems couldn't be made.", progress };
  if (item.state === "ready") return { kind: "ready", progress };
  if (item.state === "building") return { kind: "making", progress };
  return { kind: "waiting", progress };
}

/**
 * A lesson's practice problems, made through the lesson queue (PQ1) so they keep being made whatever page is open.
 *
 * While the learner is on Practice (`atPractice`), every couple of seconds it looks at the queue's item for this
 * lesson and does the one thing that fits:
 * - the item is ready: the page takes the problems (`onReady`), and the item is taken out of the queue;
 * - the problems aren't owed any more (`pending` is false): nothing to do;
 * - the item is waiting, being made or failed: the status says so;
 * - there is no item: they are put in the queue, once. If the item then disappears (the learner cancelled it),
 *   the status is "stopped" and `retry` puts them in again.
 */
export function usePracticeQueue(opts: {
  sessionId: string | null;
  atPractice: boolean;
  /** The lesson's practice problems are still to be made. */
  pending: boolean;
  onReady: () => Promise<void>;
  /** The queue changed from here: whoever else shows it (the toast) reads it again. */
  onChanged?: (() => void) | undefined;
}): { status: PracticeStatus; retry: () => void } {
  const { sessionId, atPractice } = opts;
  const [status, setStatus] = useState<PracticeStatus>(IDLE);
  const [attempt, setAttempt] = useState(0);
  // The latest values, read by the loop below without restarting it when the page renders again.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!atPractice || !sessionId) {
      setStatus(IDLE);
      return;
    }
    let live = true;
    let busy = false;
    let asked = false;

    async function take(item: QueueItem) {
      await latest.current.onReady();
      await api.unqueueLesson(item.id);
      latest.current.onChanged?.();
    }

    async function ask() {
      asked = true;
      const view = await api.queuePractice(sessionId!);
      latest.current.onChanged?.();
      const item = practiceItem(view, sessionId!);
      if (live && item) setStatus(statusOf(view, item));
    }

    async function look() {
      const view = await api.getLessonQueue();
      if (!live) return;
      const item = practiceItem(view, sessionId!);
      if (item?.state === "ready") {
        setStatus(statusOf(view, item));
        return take(item);
      }
      if (!latest.current.pending) {
        // Made and taken, and nothing of it left in the queue: there is nothing more to look for.
        if (!item) clearInterval(timer);
        return setStatus(IDLE);
      }
      if (item) return setStatus(statusOf(view, item));
      if (asked) return setStatus({ kind: "stopped" });
      return ask();
    }

    /** One look at a time; a look that fails says so, and the next one tries again. */
    async function tick() {
      if (busy) return;
      busy = true;
      try {
        await look();
      } catch (e) {
        if (live) setStatus({ kind: "failed", message: (e as Error).message, progress: null });
      } finally {
        busy = false;
      }
    }

    const timer = setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [atPractice, sessionId, attempt]);

  /** Put the problems in the queue again (after a failure, or after they were cancelled), and start following anew. */
  function retry() {
    if (!sessionId) return;
    void api
      .queuePractice(sessionId)
      .catch(() => {})
      .finally(() => setAttempt((n) => n + 1));
  }

  return { status, retry };
}
