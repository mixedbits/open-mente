import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { AssessmentView, LessonQueueView, QueueItem } from "./api.ts";
import { checkpointItem, itemProgress, type ItemProgress } from "./queueItems.ts";

/** Where a check stands while it is made through the queue: a milestone's checkpoint (CQ1), or the starting-point check (PQ2). */
export type CheckpointStatus =
  | { kind: "idle" }
  /** In the queue behind something else, or being made. `progress`: its item, for the line the queue shows about it. */
  | { kind: "making"; progress: ItemProgress }
  /** Made: the page is taking it, and shows it without a click. */
  | { kind: "ready"; progress: ItemProgress }
  /** Taken out of the queue before it was made (cancelled from the toast or the Queue page). */
  | { kind: "stopped" }
  /** `progress`: the failed item, for the queue's line about it; null when the queue couldn't be asked. */
  | { kind: "failed"; message: string; progress: ItemProgress | null };

const POLL_MS = 2000;

/**
 * How a check is put in the queue again: a failed item is tried again as it is (with the pledge it was asked for
 * with, and the prompt chosen for it: a check made again, PX4); one taken out is asked for anew.
 */
export function askAgain(status: CheckpointStatus, slug: string, milestoneId: string | null, pledge: boolean): Promise<LessonQueueView> {
  const failed = status.kind === "failed" ? status.progress?.item : undefined;
  if (failed) return api.retryQueuedLesson(failed.id);
  return api.queueCheckpoint(slug, milestoneId, pledge);
}

function statusOf(view: LessonQueueView, item: QueueItem): CheckpointStatus {
  const progress = itemProgress(view, item);
  if (item.state === "failed") return { kind: "failed", message: item.message ?? "The check couldn't be made.", progress };
  if (item.state === "ready") return { kind: "ready", progress };
  return { kind: "making", progress };
}

/**
 * A check made through the lesson queue, so it keeps being made whatever page is open: a milestone's checkpoint (CQ1),
 * or with no milestone the goal's starting-point check (PQ2).
 *
 * Once `go` is set (the learner pressed Start, with the pledge where one is needed), the check is put in the
 * queue, once, and every couple of seconds the queue's item for it is looked at:
 * - ready: the page takes the check (`onReady`), and the item is taken out of the queue;
 * - waiting, being made or failed: the status says so;
 * - gone before it was ready (the learner cancelled it): the status is "stopped", and `retry` puts it in again.
 */
export function useCheckpointQueue(opts: {
  slug: string;
  /** The milestone whose checkpoint it is; null for the starting-point check. */
  milestoneId: string | null;
  go: boolean;
  pledge: boolean;
  onReady: (assessment: AssessmentView) => void;
  /** The queue changed from here: whoever else shows it (the toast) reads it again. */
  onChanged?: (() => void) | undefined;
}): { status: CheckpointStatus; retry: () => void; retryError: string | null } {
  const { slug, milestoneId, go } = opts;
  const [status, setStatus] = useState<CheckpointStatus>({ kind: "idle" });
  // Why trying again was refused (a pledge not given, a check started meanwhile): said, not swallowed.
  const [retryError, setRetryError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The latest values, read by the loop below without restarting it when the page renders again.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!go) return;
    let live = true;
    let busy = false;
    let asked = false;

    async function take(item: QueueItem) {
      const assessment = await api.getAssessment(item.assessmentId!);
      // Taken: the item leaves the queue (the checkpoint stays open, to be taken).
      await api.unqueueLesson(item.id);
      latest.current.onChanged?.();
      if (live) {
        clearInterval(timer);
        latest.current.onReady(assessment);
      }
    }

    async function ask() {
      asked = true;
      const view = await api.queueCheckpoint(slug, milestoneId, latest.current.pledge);
      latest.current.onChanged?.();
      const item = checkpointItem(view.items, slug, milestoneId);
      if (live && item) setStatus(statusOf(view, item));
    }

    async function look() {
      const view = await api.getLessonQueue();
      if (!live) return;
      const item = checkpointItem(view.items, slug, milestoneId);
      if (item?.state === "ready" && item.assessmentId) {
        setStatus(statusOf(view, item));
        // (If taking it fails, the next look takes it again.)
        return take(item);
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
  }, [slug, milestoneId, go, attempt]);

  /** Put the check in the queue again (after a failure, or after it was cancelled), and follow it anew. */
  function retry() {
    setRetryError(null);
    askAgain(status, slug, milestoneId, latest.current.pledge).then(
      () => {
        setStatus({ kind: "idle" });
        latest.current.onChanged?.();
        setAttempt((n) => n + 1);
      },
      (e: Error) => setRetryError(e.message),
    );
  }

  return { status, retry, retryError };
}
