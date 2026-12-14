import type { ReactNode } from "react";
import type { Estimate, PracticeItem, SessionView } from "../api.ts";
import { ItemCard } from "../Practice.tsx";
import { PracticeBeingMade } from "../PracticeBeingMade.tsx";
import type { PracticeStatus } from "../usePracticeQueue.ts";

/** The practice problems, those mixed in from an earlier concept, and the way on to the wrap-up. */
export function practiceStep({ session, phoneButton, status, cost, items, reviewItems, onRetry, onItem, onReviewItem, onAsk, onWrapUp }: {
  session: SessionView;
  /** The button that opens answering on the phone. */
  phoneButton: ReactNode;
  /** Where the making of the problems stands. */
  status: PracticeStatus;
  /** What making the problems takes. */
  cost: Estimate | undefined;
  items: PracticeItem[];
  reviewItems: PracticeItem[];
  onRetry: () => void;
  /** A problem was answered: the list takes it as it is now. */
  onItem: (item: PracticeItem) => void;
  onReviewItem: (item: PracticeItem) => void;
  /** Put a problem to the tutor. */
  onAsk: (text: string) => void;
  onWrapUp: () => void;
}) {
  // The problems have arrived: the "being made" panel and its empty cards go at once, though the status follows a moment later.
  const arrived = !session.practicePending && (status.kind === "waiting" || status.kind === "making" || status.kind === "ready");
  return (
    <>
      <div className="step-tools">{phoneButton}</div>
      {!arrived && <PracticeBeingMade status={status} cost={cost} onRetry={onRetry} />}
      {!session.practicePending && items.length === 0 && <p className="muted">No practice problems could be made for this lesson.</p>}
      {items.map((item, i) => (
        <ItemCard key={item.id} item={item} n={i + 1} onUpdate={onItem} onAsk={onAsk} band={session.band ?? null} />
      ))}
      {reviewItems.length > 0 && (
        <>
          <h2 className="section-title">From earlier: {session.reviewConcept?.title}</h2>
          <p className="hint">Mixing in an older topic helps it stick.</p>
          {reviewItems.map((item, i) => (
            <ItemCard key={item.id} item={item} n={items.length + i + 1} onUpdate={onReviewItem} onAsk={onAsk} band={session.band ?? null} />
          ))}
        </>
      )}
      <div className="actions">
        {items.length > 0 ? (
          <button type="button" className="btn" onClick={onWrapUp}>Finish practice</button>
        ) : (
          <button type="button" className="btn ghost" onClick={onWrapUp}>Skip practice</button>
        )}
      </div>
    </>
  );
}
