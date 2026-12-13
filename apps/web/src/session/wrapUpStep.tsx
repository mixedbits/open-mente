import type { Estimate, PracticeItem, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { StretchTask } from "./LessonView.tsx";

/** The wrap-up: the stretch task, how practice went, a reflection, and the button that finishes the lesson. */
export function wrapUpStep({ session, items, reflection, busy, cost, onReflection, onFinish }: { session: SessionView; items: PracticeItem[]; reflection: string; busy: boolean; /** What finishing the lesson takes. */ cost: Estimate | undefined; onReflection: (text: string) => void; onFinish: () => void }) {
  return (
    <div className="panel">
      <h2>Wrap-up</h2>
      {session.lesson && <StretchTask lesson={session.lesson} />}
      <p className="muted">
        {items.length > 0 && `Practice: ${items.filter((i) => i.firstScore !== null && i.firstScore >= 1).length} of ${items.filter((i) => i.firstScore !== null).length} right first try. `}
        Your mistakes are turned into things to work on, and today's key ideas become flashcards for future warm-ups.
      </p>
      <label className="field">
        <span>One thing you learned or still find confusing <em>optional</em></span>
        <textarea rows={2} value={reflection} maxLength={2000} onChange={(e) => onReflection(e.target.value)} />
      </label>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onFinish}>{busy ? "Wrapping up…" : "Finish lesson"}</button>
        <ActionCost estimate={cost} />
      </div>
    </div>
  );
}
