import { useState } from "react";
import { ConfirmButton } from "./Confirm.tsx";

/** A pasted copy's text, to edit as Markdown (MD1), in place of the copy. What was written stays here when it can't be saved, and is told as it is typed (`onWrite`), to be kept when another document is opened. */
export function CopyTextEditor({ text, written, onWrite, onSave, onCancel }: { text: string; written: string; onWrite: (draft: string) => void; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(written);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <form
      className="panel copy-text-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <label className="field">
        <span>Text <em>Markdown: # heading, **bold**, *italic*, - list, 1. numbered list, &gt; quote</em></span>
        <textarea value={draft} maxLength={1200000} autoFocus spellCheck onChange={(e) => (setDraft(e.target.value), onWrite(e.target.value))} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn" disabled={busy || !draft.trim() || draft === text}>{busy ? "Saving…" : "Save"}</button>
        <ConfirmButton className="btn ghost" ask="Leave without saving your edit?" yes="Leave it" skip={draft === text} disabled={busy} onConfirm={onCancel}>Cancel</ConfirmButton>
      </div>
    </form>
  );
}
