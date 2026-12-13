import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { LessonQueueView, QueueItem } from "./api.ts";

/** Where a lesson's practice problems stand while they are made through the queue (PQ1). */
export type PracticeStatus =
  | { kind: "idle" }
  /** In the queue behind something else being built. */
  | { kind: "waiting" }
  | { kind: "making" }
  | { kind: "failed"; message: string };

const IDLE: PracticeStatus = { kind: "idle" };
const POLL_MS = 2000;

/** The queue's item for this lesson's practice, if it has one. */
const practiceItem = (view: LessonQueueView, sessionId: string): QueueItem | undefined =>
  view.items.find((item) => item.kind === "practice" && item.sessionId === sessionId);

function statusOf(item: QueueItem | undefined): PracticeStatus {
  if (!item) return IDLE;
  if (item.state === "failed") return { kind: "failed", message: item.message ?? "The practice problems couldn't be made." };
  if (item.state === "building") return { kind: "making" };
  return { kind: "waiting" };
}

/**
 * A lesson's practice problems, made through the lesson queue (PQ1) so they keep being made whatever page is open.
 * While `wanted` (the learner is on Practice and the problems are owed), it puts them in the queue and follows the
 * item there. When they are ready it calls `onReady` (the page takes the problems) and takes the item out.
 */
export function usePracticeQueue(opts: {
  sessionId: string | null;
  wanted: boolean;
  onReady: () => Promise<void>;
  /** The queue changed from here: whoever else shows it (the toast) reads it again. */
  onChanged?: (() => void) | undefined;
}): { status: PracticeStatus; retry: () => void } {
  const { sessionId, wanted } = opts;
  const [status, setStatus] = useState<PracticeStatus>(IDLE);
  const [attempt, setAttempt] = useState(0);
  // The latest callback, without restarting the effect when the page renders again.
  const onReady = useRef(opts.onReady);
  onReady.current = opts.onReady;
  const onChanged = useRef(opts.onChanged);
  onChanged.current = opts.onChanged;

  useEffect(() => {
    if (!wanted || !sessionId) {
      setStatus(IDLE);
      return;
    }
    let live = true;
    let taking = false;

    async function take(item: QueueItem) {
      if (taking) return;
      taking = true;
      await onReady.current();
      await api.unqueueLesson(item.id).catch(() => {});
      onChanged.current?.();
    }

    function follow(view: LessonQueueView) {
      if (!live) return;
      const item = practiceItem(view, sessionId!);
      if (item?.state === "ready") void take(item);
      else setStatus(statusOf(item));
    }

    setStatus({ kind: "waiting" });
    api.queuePractice(sessionId).then(
      (view) => {
        follow(view);
        onChanged.current?.();
      },
      (e: Error) => live && setStatus({ kind: "failed", message: e.message }),
    );
    const timer = setInterval(() => void api.getLessonQueue().then(follow, () => {}), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [wanted, sessionId, attempt]);

  return { status, retry: () => setAttempt((n) => n + 1) };
}
