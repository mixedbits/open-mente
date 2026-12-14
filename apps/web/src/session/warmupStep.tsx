import type { DueCard, PrepareProgress } from "../api.ts";
import { Reviews } from "../Reviews.tsx";
import { prepText } from "./steps.ts";

/** The warm-up: flashcards from what was studied before, while the lesson may still be being prepared. */
export function warmupStep({ slug, cards, preparing, prep, cancelling, inQueue, onDone, onCancel }: { slug: string; cards: DueCard[]; /** The lesson is being prepared meanwhile. */ preparing: boolean; prep: PrepareProgress | null; cancelling: boolean; /** The lesson is in the queue meanwhile (QL1). */ inQueue: boolean; onDone: () => void; onCancel: () => void }) {
  return (
    <>
      <Reviews
        slug={slug}
        cards={cards}
        onDone={onDone}
      />
      {inQueue && !preparing && (
        <p className="hint">
          <span className="thinking">Your lesson is being built through the queue (in the background)</span>
        </p>
      )}
      {preparing && (
        <p className="hint">
          <span className="thinking">{prepText(prep)} (in the background)</span>{" "}
          <button type="button" className="btn ghost small" disabled={cancelling} onClick={onCancel}>Cancel</button>
        </p>
      )}
    </>
  );
}
