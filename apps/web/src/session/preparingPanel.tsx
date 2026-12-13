import type { Estimate, PrepareProgress } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { prepText } from "./steps.ts";

interface Preparing {
  preparing: boolean;
  cancelling: boolean;
  cancelled: boolean;
  prep: PrepareProgress | null;
  /** Why no lesson could be prepared. */
  problem: string;
  /** What preparing a lesson takes. */
  cost: Estimate | undefined;
  onCancel: () => void;
  onPrepare: () => void;
}

function beingPrepared({ cancelling, prep, onCancel }: Preparing) {
  return (
    <>
      <div>
        <h2>{cancelling ? "Cancelling…" : "Preparing your lesson"}</h2>
        <p className="muted thinking">{cancelling ? "Stopping the model" : prepText(prep)}</p>
        <p className="hint">Lessons are usually prepared ahead of your study times. This one is being made now.</p>
      </div>
      <button type="button" className="btn secondary" disabled={cancelling} onClick={onCancel}>Cancel</button>
    </>
  );
}

function preparationCancelled({ cost, onPrepare }: Preparing) {
  return (
    <>
      <div>
        <h2>Lesson preparation cancelled</h2>
        <p className="muted">Nothing was saved. Generate a lesson whenever you're ready.</p>
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={onPrepare}>Generate lesson</button>
        <ActionCost estimate={cost} />
      </div>
    </>
  );
}

function preparationFailed({ problem, cost, onPrepare }: Preparing) {
  return (
    <>
      <div>
        <h2>Couldn't prepare a lesson</h2>
        <p className="muted">{problem}</p>
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={onPrepare}>Try again</button>
        <ActionCost estimate={cost} />
      </div>
    </>
  );
}

function preparationState(p: Preparing) {
  if (p.preparing) return beingPrepared(p);
  if (p.cancelled) return preparationCancelled(p);
  return preparationFailed(p);
}

/** There is no lesson to show yet: one is being prepared, its preparation was cancelled, or it failed. */
export function preparingPanel(p: Preparing) {
  return (
    <div className="panel next working" aria-live="polite">
      {preparationState(p)}
    </div>
  );
}
