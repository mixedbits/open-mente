import { useState } from "react";
import * as api from "../api.ts";
import type { PracticeItem } from "../api.ts";
import { ActionCost, useActionEstimates } from "../CostEstimate.tsx";

const pct = (s: number) => `${Math.round(s * 100)}%`;

/**
 * "This grade looks wrong": another model grades the latest answer again from scratch, and its
 * grade replaces the first one (up or down). One per answer.
 */
export function SecondOpinion({ item, onUpdate }: { item: PracticeItem; onUpdate: (i: PracticeItem) => void }) {
  const costs = useActionEstimates();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sameModel, setSameModel] = useState(false);
  const latest = [...item.attempts].reverse().find((a) => a.kind === "answer");
  if (!item.appealable || !latest) return null;

  if (latest.appeal) {
    return (
      <div className="second-opinion" aria-live="polite">
        <div>
          <strong>Second opinion: {pct(latest.score)}</strong> (first grade {pct(latest.appeal.originalScore)})
          {latest.appeal.model && <> · <code>{latest.appeal.model}</code></>}
        </div>
        <p>{latest.appeal.feedback}</p>
        <span className="hint">
          {sameModel ? "Only one model is connected, so it graded your answer again from scratch. " : ""}This grade replaces the first one.
        </span>
      </div>
    );
  }

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.appeal(item.id, reason.trim() || null);
      setSameModel(!r.differentModel);
      onUpdate(r.item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return open ? (
    <div className="second-opinion">
      <label className="field">
        <span>What did the grader miss? <em>— optional</em></span>
        <textarea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <span className="hint">A different model grades your answer again from scratch. Its grade replaces this one, even if it's lower.</span>
      <div className="actions">
        <button type="button" className="btn secondary small" disabled={busy} onClick={() => void ask()}>{busy ? "Getting a second opinion…" : "Get a second opinion"}</button>
        <ActionCost estimate={costs?.appeal} />
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  ) : (
    <button type="button" className="btn ghost small appeal" onClick={() => setOpen(true)}>This grade looks wrong</button>
  );
}
