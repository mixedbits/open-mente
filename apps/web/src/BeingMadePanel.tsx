import type { ReactNode } from "react";
import type { Estimate, QueueItem } from "./api.ts";
import { ActionCost } from "./CostEstimate.tsx";
import { ModelOutputButton } from "./ModelOutputButton.tsx";
import { offersEditAgain, PromptFailureActions } from "./PromptChoice.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { PUT_BACK_LABEL, takenOutText, type ItemProgress } from "./queueItems.ts";

/**
 * The highlighted panel for something being made through the queue while the learner waits on its page (a lesson's
 * practice problems, PM1; a lesson, QL1): what it is, what is happening now, and a bar that keeps moving.
 */
export function BeingMadePanel({ title, now, hint, item }: {
  title: string;
  /** What is happening now: the queue's line about the item. */
  now: ReactNode;
  hint: string;
  /** The queue item being built, for its model output; null when the page follows none. */
  item: QueueItem | null;
}) {
  return (
    <div className="panel next working" role="status">
      {item && <ModelOutputButton item={item} title={title} />}
      <div>
        <h2>{title}</h2>
        <p className="practice-making-now">
          <span className="spinner" aria-hidden="true" />
          {now}
        </p>
        <div className="progress-running" aria-hidden="true">
          <span />
        </div>
        <p className="hint">{hint}</p>
      </div>
    </div>
  );
}

/**
 * The panel for something that couldn't be made, on the page that waited for it: what it is, the queue's line about
 * it (the reason, and how long it ran), and Try again with what that takes. The same for a lesson, practice
 * problems and a roadmap.
 */
export function CouldntBeMadePanel({ title, progress, message, cost, onRetry }: {
  title: string;
  /** The failed queue item, for the line the queue shows about it; null when the failure isn't an item's. */
  progress: ItemProgress | null;
  /** What went wrong, said when there is no item to say it. */
  message: string;
  cost: Estimate | null | undefined;
  /** Left out when the page has its own way to build again right beside the panel (one button, not two). */
  onRetry?: (() => void) | undefined;
}) {
  return (
    <div className="panel practice-making failed" role="alert">
      {progress && <ModelOutputButton item={progress.item} title={title} />}
      <h2>{title}</h2>
      <p>
        {progress && <QueueProgress {...progress} />}
        {!progress && <span className="error-text">{message}</span>}
      </p>
      {onRetry && (
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onRetry}>Try again</button>
          <ActionCost estimate={cost} />
        </div>
      )}
      {/* Built with an edited prompt (PX3): edit it again, or build it fresh. */}
      {progress && offersEditAgain(progress.item) && (
        <div className="actions">
          <PromptFailureActions item={progress.item} cost={cost} />
        </div>
      )}
    </div>
  );
}

/** The panel for something taken out of the queue before it was ready, on the page that waited for it. */
export function TakenOutPanel({ kind, cost, onPutBack }: { kind: "lesson" | "practice" | "checkpoint" | "diagnostic"; cost: Estimate | null | undefined; onPutBack: () => void }) {
  const { title, why } = takenOutText(kind);
  return (
    <div className="panel practice-making" role="status">
      <h2>{title}</h2>
      <p className="muted">{why}</p>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={onPutBack}>{PUT_BACK_LABEL}</button>
        <ActionCost estimate={cost} />
      </div>
    </div>
  );
}
