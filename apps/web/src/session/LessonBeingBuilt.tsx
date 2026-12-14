import type { ReactNode } from "react";
import type { Estimate } from "../api.ts";
import { BeingMadePanel } from "../BeingMadePanel.tsx";
import { ActionCost } from "../CostEstimate.tsx";
import { QueueProgress } from "../QueueProgress.tsx";
import { queueTitle, type ItemProgress } from "../queueItems.ts";
import type { LessonBuildStatus } from "./opening.ts";

/** What is happening with the lesson now: the queue's line about its item, until it is built and being opened. */
function happeningNow(status: LessonBuildStatus, taking: boolean, progress: ItemProgress | null): ReactNode {
  if (taking || status.kind === "ready" || !progress) return <span className="thinking">Opening your lesson</span>;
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
    return (
      <div className="panel practice-making failed" role="alert">
        <h2>Your lesson couldn&rsquo;t be built</h2>
        <p className="error-text">{status.message}</p>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onRetry}>Try again</button>
          <ActionCost estimate={cost} />
        </div>
      </div>
    );
  }

  if (status.kind === "stopped") {
    return (
      <div className="panel practice-making" role="status">
        <h2>Your lesson isn&rsquo;t being built</h2>
        <p className="muted">It was taken out of the queue before it was ready.</p>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onRetry}>Build it</button>
          <ActionCost estimate={cost} />
        </div>
      </div>
    );
  }

  return beingBuilt(status, taking, progress);
}

function beingBuilt(status: LessonBuildStatus, taking: boolean, progress: ItemProgress | null) {
  return (
    <BeingMadePanel
      title={progress ? queueTitle(progress.item) : "Building your lesson"}
      now={happeningNow(status, taking, progress)}
      hint="This runs in the background, ahead of the lessons that are waiting. You can go on to anything else: the note at the bottom of the window follows you and says when it’s ready. Stay here, and the lesson opens by itself."
    />
  );
}
