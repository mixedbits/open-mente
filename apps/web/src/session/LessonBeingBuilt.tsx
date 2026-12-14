import type { ReactNode } from "react";
import type { Estimate } from "../api.ts";
import { BeingMadePanel, CouldntBeMadePanel, TakenOutPanel } from "../BeingMadePanel.tsx";
import { QueueProgress } from "../QueueProgress.tsx";
import { openingText, queueTitle, waitHint, type ItemProgress } from "../queueItems.ts";
import type { LessonBuildStatus } from "./opening.ts";

/** What is happening with the lesson now: the queue's line about its item, until it is built and being opened. */
function happeningNow(status: LessonBuildStatus, taking: boolean, progress: ItemProgress | null): ReactNode {
  if (taking || status.kind === "ready" || !progress) return <span className="thinking">{openingText("lesson")}</span>;
  return <QueueProgress {...progress} />;
}

/**
 * The lesson page while its lesson is built through the queue (QL1): what is happening, that it goes on in the
 * background, and a way to try again when it failed or was taken out of the queue.
 */
export function LessonBeingBuilt({ status, progress, taking, cost, onRetry }: {
  status: LessonBuildStatus;
  /** The queue item the page follows, for the line the queue shows about it; null when it is gone. */
  progress: ItemProgress | null;
  /** The built lesson is being taken off the shelf now (its item leaves the queue as it is). */
  taking: boolean;
  /** What building a lesson takes. */
  cost: Estimate | null | undefined;
  onRetry: () => void;
}) {
  if (taking) return beingBuilt(status, taking, progress);
  if (status.kind === "failed") {
    let title = "Your lesson couldn't be built";
    if (progress) title = queueTitle(progress.item);
    return <CouldntBeMadePanel title={title} progress={progress} message={status.message} cost={cost} onRetry={onRetry} />;
  }
  if (status.kind === "stopped") return <TakenOutPanel kind="lesson" cost={cost} onPutBack={onRetry} />;
  return beingBuilt(status, taking, progress);
}

function beingBuilt(status: LessonBuildStatus, taking: boolean, progress: ItemProgress | null) {
  return (
    <BeingMadePanel
      title={progress ? queueTitle(progress.item) : "Building your lesson"}
      now={happeningNow(status, taking, progress)}
      hint={waitHint("lesson")}
      item={progress?.item ?? null}
    />
  );
}
