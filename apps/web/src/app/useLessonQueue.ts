import { useEffect, useRef, useState } from "react";
import * as api from "../api.ts";
import { dismissalsKept, dismissalsWithout, toastItem } from "../LessonQueue.tsx";
import { readDismissals, writeDismissals, type Dismissals } from "./dismissals.ts";

/**
 * The lesson queue (QU1): how many lessons it holds, for the count beside its link.
 * Its toast (QU2) follows the learner from page to page: read often while lessons are being built.
 * `loading`: the app is still on its loading page, where the queue isn't read yet.
 */
export function useLessonQueue(loading: boolean) {
  const [queue, setQueue] = useState<api.LessonQueueView | null>(null);
  /** The goals a tutor's turn is under way in (JB1), as the queue's own read says. */
  const [tutorsAtWork, setTutorsAtWork] = useState<api.TutorAtWork[]>([]);
  const queued = queue?.items.length ?? 0;
  // Kept on this computer: a toast dismissed doesn't come back when the app is opened again (until its item changes).
  const [queueDismissed, setQueueDismissed] = useState<Dismissals>(() => readDismissals());
  useEffect(() => writeDismissals(queueDismissed), [queueDismissed]);
  const dismissQueued = (item: api.QueueItem) => setQueueDismissed((d) => new Map(d).set(item.id, item.state));
  /** Asked for again: its toast is shown again, if it had been dismissed. */
  const showQueued = (item: api.QueueItem) => setQueueDismissed((d) => dismissalsWithout(d, item.id));
  /** The queue as it is now: a dismissal its items have moved past is forgotten. */
  const takeQueue = (q: api.LessonQueueView) => {
    setQueue(q);
    setQueueDismissed((d) => dismissalsKept(d, q));
  };
  // Only the latest read counts: one sent before a change mustn't land after it and bring a lesson back.
  const queueReads = useRef(0);
  const readQueue = () => {
    const n = ++queueReads.current;
    return api
      .getLessonQueue()
      .then((q) => {
        if (n !== queueReads.current) return;
        setTutorsAtWork(q.turns ?? []);
        takeQueue(q);
      })
      .catch(() => {});
  };
  const queueChanged = (q: api.LessonQueueView) => {
    queueReads.current++;
    takeQueue(q);
  };
  const queueBusy = !!queue?.items.some((i) => i.state === "waiting" || i.state === "building") || tutorsAtWork.length > 0;
  useEffect(() => {
    if (loading) return;
    void readQueue();
    const timer = setInterval(() => void readQueue(), queueBusy ? 2000 : 10_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, queueBusy]);
  // On every page, the queue's own included, and for every learner: it follows the learner (QU2).
  const queueToast = toastItem(queue, queueDismissed);
  // The items whose model output is open on the Queue page (QO1), for debugging.
  const [outputsOpen, setOutputsOpen] = useState<ReadonlySet<string>>(new Set());
  const toggleOutput = (id: string) =>
    setOutputsOpen((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const showOutput = (id: string) => setOutputsOpen((open) => new Set(open).add(id));
  return { queue, queued, tutorsAtWork, dismissQueued, showQueued, readQueue, queueChanged, queueToast, outputsOpen, toggleOutput, showOutput };
}

export type LessonQueueState = ReturnType<typeof useLessonQueue>;

/** While `held` (the models are being changed), the queue is paused: the lesson being built is built again with the new model once that is done. */
export function useLessonQueueHeld(held: boolean) {
  useEffect(() => {
    if (!held) return;
    void api.holdLessonQueue(true).catch(() => {});
    const timer = setInterval(() => void api.holdLessonQueue(true).catch(() => {}), 20_000);
    return () => {
      clearInterval(timer);
      void api.holdLessonQueue(false).catch(() => {});
    };
  }, [held]);
}
