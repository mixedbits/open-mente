import type { Estimate } from "./api.ts";
import { BeingMadePanel } from "./BeingMadePanel.tsx";
import { ActionCost } from "./CostEstimate.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { queueTitle } from "./queueItems.ts";
import type { PracticeStatus } from "./usePracticeQueue.ts";

/**
 * The Practice step while its problems are made through the queue (PQ1): what is happening, that it goes on in
 * the background, and a way to try again when it failed.
 */
export function PracticeBeingMade({ status, cost, onRetry }: { status: PracticeStatus; /** What making the problems takes. */ cost: Estimate | null | undefined; onRetry: () => void }) {
  if (status.kind === "idle") return null;

  if (status.kind === "failed") {
    return (
      <div className="panel practice-making failed" role="alert">
        <h2>Your practice problems couldn&rsquo;t be made</h2>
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
        <h2>Your practice problems aren&rsquo;t being made</h2>
        <p className="muted">They were taken out of the queue before they were ready.</p>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onRetry}>Make them</button>
          <ActionCost estimate={cost} />
        </div>
      </div>
    );
  }

  return (
    <>
      <BeingMadePanel
        title={queueTitle(status.progress.item)}
        now={<QueueProgress {...status.progress} />}
        hint="This runs in the background. You can go on to anything else: the note at the bottom of the window follows you and says when they’re ready."
      />
      <PracticePlaceholders />
    </>
  );
}

/** Where the problems will be: empty cards, so the page shows what is on its way. */
function PracticePlaceholders() {
  return (
    <div className="practice-placeholders" aria-hidden="true">
      {[1, 2, 3].map((n) => (
        <div key={n} className="practice-placeholder">
          <span className="placeholder-label">Problem {n}</span>
          <span className="placeholder-line" />
          <span className="placeholder-line short" />
        </div>
      ))}
    </div>
  );
}
