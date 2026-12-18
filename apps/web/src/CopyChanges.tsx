import { useId, useState, type FocusEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { ConfirmButton } from "./Confirm.tsx";
import type { CopyState } from "./api.ts";

/**
 * What a changed copy shows of its changes (RT3, D138): a mark in the margin by each changed passage, with what it read
 * before; the highlights found again, or kept when their passage was taken out; and the list of changes, with Undo
 * for the last and Undo all.
 */

/**
 * The mark by a changed passage. Pointing at it or focusing it shows what the passage read before, in a tip drawn
 * outside the text (so it is never part of what is selected or quoted); Escape hides it.
 */
export function ChangeMark({ before }: { before: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const tipId = useId();
  const show = (e: MouseEvent<HTMLButtonElement> | FocusEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt({ x: box.right + 10, y: box.top });
  };
  const hide = () => setAt(null);
  return (
    <>
      <button
        type="button"
        className="change-mark"
        aria-label="Changed in your copy: what it read before"
        aria-describedby={at ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => (at ? hide() : show(e))}
        onKeyDown={(e) => e.key === "Escape" && hide()}
      />
      {at && createPortal(<BeforeTip id={tipId} at={at} before={before} />, document.body)}
    </>
  );
}

/** What a changed passage read before, by its mark. */
export function BeforeTip({ id, at, before }: { id: string; at: { x: number; y: number }; before: string }) {
  return (
    <div id={id} role="tooltip" className="change-mark-tip" style={{ left: Math.max(8, Math.min(at.x, window.innerWidth - 380)), top: Math.max(8, Math.min(at.y, window.innerHeight - 220)) }}>
      <span className="hint">Before the change</span>
      <p>{before}</p>
    </div>
  );
}

/** The changed blocks' marks, by block. */
export const marksByBlock = (marks: CopyState["marks"]) => new Map(marks.map((m) => [m.block, m.before]));

/**
 * The highlights as the copy has them now: one found again is marked at its words now; one whose passage was taken out
 * is kept apart, to be shown with its own words.
 */
export function highlightsNow<T extends { id: number; quote: string | null }>(highlights: T[], found: CopyState["found"]): { marked: T[]; takenOut: T[] } {
  const now = new Map(found.map((f) => [f.noteId, f.quote]));
  const marked: T[] = [];
  const takenOut: T[] = [];
  for (const h of highlights) {
    if (!now.has(h.id)) marked.push(h);
    else if (now.get(h.id) === null) takenOut.push(h);
    else marked.push({ ...h, quote: now.get(h.id)! });
  }
  return { marked, takenOut };
}

/** Highlights whose passage was taken out of the copy: kept, with their words. */
export function TakenOutHighlights({ highlights }: { highlights: { id: number; quote: string | null }[] }) {
  if (!highlights.length) return null;
  return (
    <section className="taken-out" aria-label="Highlights whose passage was taken out">
      {highlights.map((h) => (
        <figure key={h.id} className="quote-card">
          <blockquote>{h.quote}</blockquote>
          <figcaption className="hint">Its passage was taken out of the copy. Your note is kept; Undo brings the passage back.</figcaption>
        </figure>
      ))}
    </section>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** How many of a change's lines are listed before the rest are folded away. */
const LINES_SHOWN = 4;

export function ChangeLines({ lines }: { lines: string[] }) {
  const rest = lines.slice(LINES_SHOWN);
  return (
    <ul className="fix-lines">
      {lines.slice(0, LINES_SHOWN).map((line, i) => <li key={i}>{line}</li>)}
      {rest.length > 0 && (
        <li>
          <details>
            <summary>{rest.length === 1 ? "1 more" : `${rest.length} more`}</summary>
            <ul>{rest.map((line, i) => <li key={i}>{line}</li>)}</ul>
          </details>
        </li>
      )}
    </ul>
  );
}

/**
 * The copy's changes, newest first: when, what, and by whom. **Undo** takes back the last; **Undo all** puts back the
 * copy as first read, asked in the page first. The original is never changed.
 */
export function ChangesList({ changes, busy, onUndo, onUndoAll, onClose }: { changes: CopyState["changes"]; busy: boolean; onUndo: () => void; onUndoAll: () => void; onClose: () => void }) {
  if (!changes.length) return null;
  const count = changes.length === 1 ? "the change" : `all ${changes.length} changes`;
  return (
    <section className="panel copy-changes-list" aria-label="Changes to your copy">
      <div className="head-row">
        <strong>Changes to your copy</strong>
        <button type="button" className="btn ghost small" onClick={onClose}>Close</button>
      </div>
      <ol>
        {[...changes].reverse().map((c) => (
          <li key={c.id}>
            <span className="hint">{when(c.madeAt)} · by the tutor, on your click</span>
            <ChangeLines lines={c.lines} />
          </li>
        ))}
      </ol>
      <p className="hint">The original stays as it is.</p>
      <div className="row-end">
        <button type="button" className="btn ghost small" disabled={busy} onClick={onUndo}>Undo the last</button>
        <ConfirmButton className="btn ghost small" disabled={busy} ask={`Undo ${count}, back to the copy as first read?`} yes="Undo all" onConfirm={onUndoAll}>Undo all</ConfirmButton>
      </div>
    </section>
  );
}
