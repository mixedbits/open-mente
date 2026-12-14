import type { ReactNode } from "react";
import type { Estimate } from "./api.ts";
import { BeingMadePanel, CouldntBeMadePanel, TakenOutPanel } from "./BeingMadePanel.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { openingText, queueTitle, waitHint } from "./queueItems.ts";
import type { PracticeStatus } from "./usePracticeQueue.ts";

/**
 * The Practice step while its problems are made through the queue (PQ1): what is happening, that it goes on in
 * the background, and a way to try again when it failed or was taken out of the queue.
 */
export function PracticeBeingMade({ status, cost, onRetry }: { status: PracticeStatus; /** What making the problems takes. */ cost: Estimate | null | undefined; onRetry: () => void }) {
  if (status.kind === "idle") return null;

  if (status.kind === "failed") {
    let title = "Your practice problems couldn't be made";
    if (status.progress) title = queueTitle(status.progress.item);
    return <CouldntBeMadePanel title={title} progress={status.progress} message={status.message} cost={cost} onRetry={onRetry} />;
  }
  if (status.kind === "stopped") return <TakenOutPanel kind="practice" cost={cost} onPutBack={onRetry} />;

  // What is happening now: the queue's line about the item, until the problems are made and being opened.
  let now: ReactNode = <QueueProgress {...status.progress} />;
  if (status.kind === "ready") now = <span className="thinking">{openingText("practice")}</span>;
  return (
    <>
      <BeingMadePanel title={queueTitle(status.progress.item)} now={now} hint={waitHint("practice")} item={status.progress.item} />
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
